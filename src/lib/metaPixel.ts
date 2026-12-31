// Meta Pixel event tracking.
//
// The pixel base code lives in index.html as the official snippet Meta provides.
// That snippet assigns `window.fbq` synchronously and queues every call made
// before `fbevents.js` has finished downloading, so `fbq` already exists by the
// time React mounts and early events are buffered rather than lost.
//
// That queueing is also the trap this module guards against. `window.fbq` exists
// as soon as the inline snippet runs, which is *before* `fbevents.js` has been
// downloaded — so the mere presence of `fbq` proves nothing. When the script is
// blocked (ad-blocker, CSP, offline) every event lands on `fbq.queue` and is
// never transmitted, with no error anywhere. `whenPixelReady` therefore fires the
// event as before and arms a 5-second watchdog: if `fbevents.js` still has not
// loaded by then, it reports the failure via `console.error` instead of
// swallowing it. The watchdog is also the only signal available when the inline
// snippet itself was stripped and `fbq` never appeared at all.
//
// The only npm dependency is Meta's Conversions API Parameter Builder, used
// solely to write the _fbc/_fbp cookies from the most reliable sources.
import * as capiParamBuilderNamespace from 'meta-capi-param-builder-clientjs';

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    /**
     * Set by the pixel base code in index.html once `fbevents.js` has actually
     * finished loading. This — not `window.fbq` — is what proves the pixel is
     * live and the queued events are being sent.
     */
    __fbEventsLoaded?: boolean;
    /** Set by the base code when `fbevents.js` fails to download. */
    __fbEventsError?: boolean;
    /**
     * Event id generated inline in index.html for the initial browser PageView,
     * so the matching server-side copy can reuse it and Meta deduplicates the two.
     */
    __fbPageViewId?: string;
  }
}

// The store's Pixel id. Kept as a literal — matching the base code in index.html
// and the meta-capi default — because index.html is static HTML and cannot import
// this module. Change it in all three places together.
const META_PIXEL_ID = '2383915162384483';

// How long to wait for the pixel to become genuinely live before reporting the
// failure. Long enough to absorb a slow mobile download of `fbevents.js`, short
// enough that a blocked pixel is flagged while the session is still open.
const PIXEL_READY_TIMEOUT_MS = 5000;
const PIXEL_READY_POLL_MS = 100;

type Fbq = (...args: unknown[]) => void;

// True only once `fbevents.js` itself is running — not merely the inline shim.
//
// The `callMethod` fallback covers a stale cached index.html that still has the
// original Meta snippet (without the __fbEventsLoaded hook): that is the
// property fbevents.js defines when it takes over the queue, so it is the one
// internals-based signal that does not rely on our own flag.
function isPixelLive(): boolean {
  if (window.__fbEventsLoaded === true) return true;
  const fbq = window.fbq as { callMethod?: unknown } | undefined;
  return typeof fbq?.callMethod === 'function';
}

let hasReportedPixelFailure = false;
let pixelWatchArmed = false;

/** Reports the failure once per session instead of on every dropped event. */
function reportPixelFailure(reason: string): void {
  if (hasReportedPixelFailure) return;
  hasReportedPixelFailure = true;
  console.error(
    `[metaPixel] ${reason} Meta Pixel events are queued but never sent — ` +
      'check for an ad-blocker, a CSP/firewall block on connect.facebook.net, or an offline connection.',
  );
}

// Starts the load watchdog. Armed once: the failure is reported once, and later
// events must not spawn duplicate timers.
function watchPixelLoad(): void {
  if (isPixelLive() || pixelWatchArmed) return;
  pixelWatchArmed = true;

  const deadline = Date.now() + PIXEL_READY_TIMEOUT_MS;
  const check = () => {
    if (isPixelLive()) return;
    if (Date.now() >= deadline) {
      reportPixelFailure(`fbevents.js did not load within ${PIXEL_READY_TIMEOUT_MS / 1000}s.`);
      return;
    }
    window.setTimeout(check, PIXEL_READY_POLL_MS);
  };
  window.setTimeout(check, PIXEL_READY_POLL_MS);
}

// Runs `fire` with `fbq` as soon as the shim is available (which queues the event
// for replay, exactly as before) and then verifies the pixel actually went live.
// When the shim never appears at all, the same watchdog reports that instead of
// letting the event vanish.
function whenPixelReady(fire: (fbq: Fbq) => void): void {
  const ready = window.fbq;
  if (typeof ready === 'function') {
    fire(ready);
    watchPixelLoad();
    return;
  }

  const deadline = Date.now() + PIXEL_READY_TIMEOUT_MS;
  const poll = () => {
    const fbq = window.fbq;
    if (typeof fbq === 'function') {
      fire(fbq);
      watchPixelLoad();
      return;
    }
    if (Date.now() >= deadline) {
      reportPixelFailure('window.fbq was never defined (the inline base code is missing or blocked).');
      return;
    }
    window.setTimeout(poll, PIXEL_READY_POLL_MS);
  };
  poll();
}

// ---------------------------------------------------------------------------
// Conversions API (server-side) mirror
// ---------------------------------------------------------------------------
//
// Every Pixel event is mirrored to the `meta-capi` Edge Function with the SAME
// event_id, so Meta deduplicates the two copies instead of counting each twice.
// This is what lifts Event Match Quality: the server copy survives ad-blockers,
// iOS tracking limits and the 7-day browser cookie window, and it carries the
// hashed identifiers plus _fbp/_fbc the browser alone cannot supply.

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const CAPI_ENDPOINT = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/meta-capi` : null;

// Stable first-party id for this browser, used as the CAPI `external_id`. Sent
// as-is; the Edge Function hashes it before it reaches Meta.
const EXTERNAL_ID_KEY = 'yusr_external_id';

let hasReportedCapiFailure = false;
function reportCapiFailure(reason: string): void {
  if (hasReportedCapiFailure) return;
  hasReportedCapiFailure = true;
  console.error(
    `[metaPixel] ${reason} Server-side (Conversions API) events are not being sent — ` +
      'check the meta-capi function deployment and the META_CAPI_ACCESS_TOKEN secret.',
  );
}

// UUID when the platform allows it (secure context), otherwise a unique-enough
// fallback. Only uniqueness matters: it is the dedup key shared with Meta.
function newEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the time-based id below.
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// _fbc/_fbp are forwarded to the Conversions API exactly as the browser stores
// them, so they are read raw. decodeURIComponent would rewrite the click id
// inside _fbc and make Meta flag the server copy as "modified fbcId".
function readRawCookie(name: string): string | null {
  const pattern = new RegExp(`(?:^|; )${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=([^;]*)`);
  const match = document.cookie.match(pattern);
  return match ? match[1] : null;
}

// Shape of a valid _fbc/_fbp: fb.<subdomainIndex>.<creationTime>.<id>. Only used
// to reject a corrupt cookie, never to rewrite one.
const FBC_FBP_PATTERN = /^fb\.\d{1,2}\.\d{10,16}\.[^\s;]{1,300}$/;

// Meta accepts an _fbc built as fb.<subdomainIndex>.<creationTime>.<fbclid>. Only
// used as a fallback when the Parameter Builder could not write the cookie (it
// was blocked). The fbclid is read from the landing URL without decoding, so a
// mixed-case click id is preserved exactly, and the result is persisted so every
// later event on this browser reuses the same value.
const FBC_COOKIE_MAX_AGE = 60 * 60 * 24 * 90;

function readFbclid(): string | null {
  const match = window.location.search.match(/[?&]fbclid=([^&#]+)/);
  return match ? match[1] : null;
}

function getFbc(): string | null {
  const existing = readRawCookie('_fbc');
  if (existing && FBC_FBP_PATTERN.test(existing)) return existing;
  const fbclid = readFbclid();
  if (!fbclid) return null;
  const fbc = `fb.1.${Date.now()}.${fbclid}`;
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `_fbc=${fbc}; path=/; max-age=${FBC_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  } catch {
    // Cookie write blocked: the value is still sent with this event.
  }
  return fbc;
}

function getExternalId(): string | null {
  try {
    const existing = window.localStorage.getItem(EXTERNAL_ID_KEY);
    if (existing) return existing;
    const created = newEventId();
    window.localStorage.setItem(EXTERNAL_ID_KEY, created);
    return created;
  } catch {
    // Private mode or storage disabled: events still send, just without this id.
    return null;
  }
}

export interface CapiUserData {
  email?: string | null;
  phone?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

// --- Conversions API Parameter Builder (client) -----------------------------
//
// The SDK writes the _fbp/_fbc cookies from the most reliable sources available:
// the browser id the Pixel already assigned, the fbclid in the landing URL, and
// — inside the Facebook/Instagram in-app browsers — a backup click id fetched
// through Extended Browser Properties. Running it once per load is what lets the
// server-side events carry an fbc/fbp the raw cookie alone cannot supply.

interface CapiParamBuilder {
  processAndCollectAllParams: (
    url?: string | null,
    getIpFn?: (() => string | Promise<string>) | null,
  ) => Promise<Record<string, string>>;
}

// The package is a UMD bundle, so the API may land on the import namespace or on
// its `default` depending on how the bundler unwraps it. Resolve whichever.
const capiParamBuilder = (
  (capiParamBuilderNamespace as { default?: CapiParamBuilder }).default ??
  capiParamBuilderNamespace
) as unknown as CapiParamBuilder | null;

let clickIdsCollected = false;
function ensureClickIdsCollected(): void {
  if (clickIdsCollected) return;
  clickIdsCollected = true;
  try {
    // Called once per load. The synchronous part writes _fbc (from the URL's
    // fbclid) and _fbp before it returns; the awaited part adds the in-app
    // backup click id. The result is read back from the cookies in sendToCapi.
    void capiParamBuilder?.processAndCollectAllParams(window.location.href)?.catch(() => {});
  } catch {
    // SDK blocked or unavailable: the cookies the Pixel wrote are still read.
  }
}

// Identity the customer has already given at checkout, kept on their own device.
// Events that fire *before* checkout — AddToCart — can then carry the same hashed
// match keys as Purchase instead of only the anonymous _fbp/_fbc, which is what
// keeps their Event Match Quality on par.
const CUSTOMER_KEY = 'yusr_customer';

export function rememberCustomer(identity: CapiUserData): void {
  const email = identity.email?.trim() || null;
  const phone = identity.phone?.trim() || null;
  if (!email && !phone) return;
  try {
    window.localStorage.setItem(
      CUSTOMER_KEY,
      JSON.stringify({
        email,
        phone,
        firstName: identity.firstName?.trim() || null,
        lastName: identity.lastName?.trim() || null,
      }),
    );
  } catch {
    // Storage disabled: later events simply keep the anonymous match keys.
  }
  // Keep the Pixel's own Advanced Matching in step with what was just stored.
  syncAdvancedMatching();
}

function getRememberedCustomer(): CapiUserData | undefined {
  try {
    const raw = window.localStorage.getItem(CUSTOMER_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CapiUserData;
    return parsed?.email || parsed?.phone ? parsed : undefined;
  } catch {
    return undefined;
  }
}

// --- Browser Advanced Matching ----------------------------------------------
//
// The Pixel hashes identity client-side, so — unlike the server copy — it takes
// the RAW email/phone/name. Registering them on the Pixel lifts the match quality
// of the browser events and lets Meta stitch them to the server copies. Meta
// allows fbq('init') to be called again with the same id, so this refreshes the
// matching data whenever the customer's identity changes.

// Meta wants the phone with its country code and digits only; a bare 10-digit
// number is assumed Indian, matching the store's market (same rule as the server).
function normalizePhoneForPixel(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

let advancedMatchingSignature = '';

function syncAdvancedMatching(): void {
  const identity = getRememberedCustomer();
  const params: Record<string, string> = {};
  const email = identity?.email?.trim().toLowerCase();
  const phone = normalizePhoneForPixel(identity?.phone);
  const firstName = identity?.firstName?.trim().toLowerCase();
  const lastName = identity?.lastName?.trim().toLowerCase();
  const externalId = getExternalId();
  if (email) params.em = email;
  if (phone) params.ph = phone;
  if (firstName) params.fn = firstName;
  if (lastName) params.ln = lastName;
  if (externalId) params.external_id = externalId;
  if (!params.em && !params.ph && !params.fn && !params.ln && !params.external_id) return;

  // fbq('init') is idempotent for a given id but re-runs its hashing work, so
  // only call it when the matching data actually changed.
  const signature = JSON.stringify(params);
  if (signature === advancedMatchingSignature) return;
  advancedMatchingSignature = signature;

  whenPixelReady((fbq) => fbq('init', META_PIXEL_ID, params));
}

// Fire-and-forget: tracking must never block or break checkout. `keepalive`
// keeps the request alive if the page happens to unload (e.g. the WhatsApp tab
// opening on purchase). The IP and User-Agent are added by the Edge Function
// from the request itself.
function sendToCapi(
  event: string,
  eventId: string,
  params: Record<string, unknown> | undefined,
  userData: CapiUserData | undefined,
): void {
  if (!CAPI_ENDPOINT || !SUPABASE_ANON_KEY) {
    reportCapiFailure('The Supabase endpoint is not configured (VITE_SUPABASE_URL / ANON_KEY).');
    return;
  }

  // Make sure the Parameter Builder has written _fbc/_fbp before we read them,
  // so every event (not just Purchase) carries the strongest click/browser ids.
  ensureClickIdsCollected();

  const body = JSON.stringify({
    event_name: event,
    event_id: eventId,
    // Full page URL the event happened on. Meta blocks events whose
    // event_source_url is missing, so it must accompany every event.
    event_source_url: window.location.href,
    user_data: {
      email: userData?.email ?? null,
      phone: userData?.phone ?? null,
      first_name: userData?.firstName ?? null,
      last_name: userData?.lastName ?? null,
      external_id: getExternalId(),
      fbp: readRawCookie('_fbp'),
      fbc: getFbc(),
    },
    custom_data: params ?? {},
  });

  void fetch(CAPI_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    keepalive: true,
    body,
  })
    .then((res) => {
      if (!res.ok) reportCapiFailure(`The meta-capi function responded with ${res.status}.`);
    })
    .catch(() => {
      reportCapiFailure('The meta-capi function could not be reached.');
    });
}

// Queues the browser `fbq('track', ...)` with the shared event_id and mirrors
// the same event to the Conversions API. When the caller has no identity to
// pass (everything before a confirmed Purchase), the identity the customer has
// already given on this device is used instead, so those events carry the same
// hashed match keys rather than going out anonymous.
function track(
  event: string,
  params?: Record<string, unknown>,
  userData?: CapiUserData,
  eventIdOverride?: string,
): void {
  // Refresh the Pixel's Advanced Matching first, so this event goes out with the
  // strongest identity we hold (an update happens only when the data changed).
  syncAdvancedMatching();

  // A caller holding a stable identity for the event (Purchase, keyed on the
  // order id) supplies its own id so a retry or a repeated verification reuses
  // it and Meta deduplicates instead of counting the order twice. Every other
  // event keeps generating a fresh random id.
  const eventId = eventIdOverride ?? newEventId();

  whenPixelReady((fbq) => {
    // The 4th argument is Meta's eventID, which pairs this browser copy with the
    // server copy sent below.
    fbq('track', event, params ?? {}, { eventID: eventId });
  });

  sendToCapi(event, eventId, params, userData ?? getRememberedCustomer());
}

export interface PixelLine {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

const CURRENCY = 'INR';

function toContents(lines: PixelLine[]) {
  return lines.map((line) => ({
    id: line.id,
    quantity: line.quantity,
    item_price: line.price,
  }));
}

// Only for SPA route changes. The base code in index.html already sends the
// PageView for the initial load, so App.tsx skips it on mount and calls this for
// every navigation after that.
export function trackPageView(): void {
  track('PageView');
}

// Sends only the server-side twin of the initial browser PageView: the base code
// in index.html fired that copy with an event_id it generated inline
// (window.__fbPageViewId), so reusing it here lets Meta deduplicate the two.
export function trackInitialPageView(): void {
  // A returning visitor already has identity stored, so register it on the Pixel
  // before the first event of the session.
  syncAdvancedMatching();
  const eventId = window.__fbPageViewId ?? newEventId();
  sendToCapi('PageView', eventId, undefined, undefined);
}

export function trackViewContent(product: { id: string; name: string; price: number }): void {
  track('ViewContent', {
    content_ids: [product.id],
    content_name: product.name,
    content_type: 'product',
    currency: CURRENCY,
    value: product.price,
  });
}

export function trackAddToCart(
  product: { id: string; name: string; price: number },
  quantity = 1,
): void {
  track('AddToCart', {
    content_ids: [product.id],
    content_name: product.name,
    content_type: 'product',
    contents: toContents([
      { id: product.id, name: product.name, price: product.price, quantity },
    ]),
    currency: CURRENCY,
    value: product.price * quantity,
  });
}

export function trackInitiateCheckout(lines: PixelLine[], value: number): void {
  track('InitiateCheckout', {
    content_ids: lines.map((line) => line.id),
    contents: toContents(lines),
    content_type: 'product',
    num_items: lines.reduce((sum, line) => sum + line.quantity, 0),
    currency: CURRENCY,
    value,
  });
}

// The customer committed their payment details. Meta uses this to attribute the
// payment step between InitiateCheckout and Purchase.
export function trackAddPaymentInfo(lines: PixelLine[], value: number): void {
  track('AddPaymentInfo', {
    content_ids: lines.map((line) => line.id),
    contents: toContents(lines),
    content_type: 'product',
    num_items: lines.reduce((sum, line) => sum + line.quantity, 0),
    currency: CURRENCY,
    value,
  });
}

export function trackPurchase(
  lines: PixelLine[],
  value: number,
  userData?: CapiUserData,
  orderId?: string,
): void {
  track(
    'Purchase',
    {
      content_ids: lines.map((line) => line.id),
      contents: toContents(lines),
      content_type: 'product',
      num_items: lines.reduce((sum, line) => sum + line.quantity, 0),
      currency: CURRENCY,
      value,
      // Authoritative order id (COD order_number or prepaid DB id). Sent on both
      // copies so Meta can attribute the order, and — via the deterministic
      // event id below — so a repeated send for the same order dedups to one.
      ...(orderId ? { order_id: orderId } : {}),
    },
    userData,
    orderId ? `purchase-${orderId}` : undefined,
  );
}
