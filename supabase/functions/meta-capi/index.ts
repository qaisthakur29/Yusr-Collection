// Sends server-side events to the Meta Conversions API so they survive the
// things that keep browser-only Pixel coverage low: ad blockers, iOS tracking
// restrictions and the 7-day browser cookie window.
//
// The browser mirrors every Pixel event here with the SAME event_id, so Meta
// deduplicates the two copies instead of counting each twice. All personal data
// is SHA-256 hashed before it leaves this function, and the IP address and
// User-Agent are read from the request itself — never trusted from the body.
//
// Required secret: META_CAPI_ACCESS_TOKEN.
// Optional secret: META_PIXEL_ID (defaults to the store's pixel).
// Optional secret: META_CAPI_TEST_EVENT_CODE — when set, events are tagged so
// they appear in Events Manager > Test Events. Clear it after verifying.

const GRAPH_VERSION = 'v21.0';
const DEFAULT_PIXEL_ID = '2383915162384483';
// Meta blocks events with no event_source_url, so every payload carries one;
// this origin is the fallback when the client does not report the page URL.
const DEFAULT_EVENT_SOURCE_URL = 'https://yusrcollection.store';

// Only events the storefront actually sends; anything else is refused so this
// function cannot be used as an open relay into the ad account.
const ALLOWED_EVENTS = new Set([
  'PageView',
  'ViewContent',
  'AddToCart',
  'InitiateCheckout',
  'AddPaymentInfo',
  'Purchase',
]);

// Origins that must always work, so a stale ALLOWED_ORIGINS secret or a domain
// change can never silently break tracking. The vercel.app entry is kept during
// the move to the custom domain.
const ALWAYS_ALLOWED_ORIGINS = [
  'https://yusrcollection.store',
  'https://www.yusrcollection.store',
  'https://yusr-collection-hj48.vercel.app',
  'http://localhost:3000',
];

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const reflectAny = configured.length === 0 || configured.includes('*');
  const allowed = new Set([...ALWAYS_ALLOWED_ORIGINS, ...configured]);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': ALLOW_HEADERS,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };

  if (reflectAny || allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin || '*';
  }

  return headers;
}

function json(body: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

// SHA-256 in lowercase hex, which is the exact format Meta expects for hashed
// matching fields.
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function clean(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

// _fbc/_fbp must reach Meta byte-for-byte: Meta matches the fbclid inside fbc
// against the click it recorded, so any trim, lowercasing, decoding or
// truncation makes it flag the value as "modified". Validate the shape only and
// drop an invalid value — never rewrite a valid one.
const FBC_FBP_PATTERN = /^fb\.\d{1,2}\.\d{10,16}\.[^\s;]{1,300}$/;

function rawClickId(value: unknown): string | null {
  return typeof value === 'string' && FBC_FBP_PATTERN.test(value) ? value : null;
}

// Meta hashes a lower-cased, trimmed address; anything without an @ is dropped
// rather than hashed into a matching field that can never match.
function normalizeEmail(value: unknown): string | null {
  const email = clean(value, 200)?.toLowerCase() ?? null;
  return email && email.includes('@') ? email : null;
}

// Digits only, with the country code. A bare 10-digit number is assumed to be
// Indian, matching the store's market.
function normalizePhone(value: unknown): string | null {
  const raw = clean(value, 32);
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

function normalizeName(value: unknown): string | null {
  return clean(value, 60)?.toLowerCase() ?? null;
}

// The page URL is metadata Meta validates, so only an absolute http(s) URL is
// accepted; anything else falls back to the store origin in the handler.
function normalizeEventSourceUrl(value: unknown): string | null {
  const raw = clean(value, 1024);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

// Rebuilds custom_data from known fields only, bounded in size, so a tampered
// client cannot push arbitrary payloads through the ad account.
function sanitizeCustomData(value: unknown): Record<string, unknown> {
  const src = (value ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  const asNumber = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const amount = asNumber(src.value);
  if (amount !== undefined) out.value = amount;

  const currency = clean(src.currency, 4);
  if (currency) out.currency = currency.toUpperCase();

  const contentType = clean(src.content_type, 32);
  if (contentType) out.content_type = contentType;

  const contentName = clean(src.content_name, 200);
  if (contentName) out.content_name = contentName;

  // Meta's standard Purchase commerce field. Passed through so the server copy
  // carries the same order identity as the browser copy. It never affects
  // deduplication, which is keyed on event_id.
  const orderId = clean(src.order_id, 64);
  if (orderId) out.order_id = orderId;

  const numItems = asNumber(src.num_items);
  if (numItems !== undefined) out.num_items = Math.floor(numItems);

  if (Array.isArray(src.content_ids)) {
    out.content_ids = src.content_ids
      .slice(0, 50)
      .map((id) => String(id).slice(0, 100))
      .filter(Boolean);
  }

  if (Array.isArray(src.contents)) {
    out.contents = src.contents.slice(0, 50).map((raw) => {
      const line = (raw ?? {}) as Record<string, unknown>;
      return {
        id: String(line.id ?? '').slice(0, 100),
        quantity: Math.max(1, Math.floor(asNumber(line.quantity) ?? 1)),
        item_price: asNumber(line.item_price) ?? 0,
      };
    });
  }

  return out;
}

const PIXEL_ID = /^\d{6,20}$/;

Deno.serve(async (req) => {
  const headers = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, headers);

  try {
    const pixelId = Deno.env.get('META_PIXEL_ID') ?? DEFAULT_PIXEL_ID;
    const accessToken = Deno.env.get('META_CAPI_ACCESS_TOKEN');
    // Opt-in testing aid: only present while META_CAPI_TEST_EVENT_CODE is set.
    const testEventCode = Deno.env.get('META_CAPI_TEST_EVENT_CODE') ?? null;
    if (!PIXEL_ID.test(pixelId) || !accessToken) {
      console.error('meta-capi: missing or invalid server configuration');
      return json({ error: 'Server configuration error' }, 500, headers);
    }

    const body = await req.json().catch(() => null);

    const eventName = typeof body?.event_name === 'string' ? body.event_name : '';
    if (!ALLOWED_EVENTS.has(eventName)) {
      return json({ error: 'Unsupported event' }, 400, headers);
    }

    const eventId = clean(body?.event_id, 128);
    if (!eventId) return json({ error: 'Missing event_id' }, 400, headers);

    // Read from the request, never the body: the client cannot spoof these.
    const clientIp = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null;
    const clientUserAgent = req.headers.get('user-agent') ?? null;
    // Always present, so Meta never blocks the event for a missing source URL.
    const eventSourceUrl =
      normalizeEventSourceUrl(body?.event_source_url) ?? DEFAULT_EVENT_SOURCE_URL;

    const userData = (body?.user_data ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(userData.email);
    const phone = normalizePhone(userData.phone);
    const firstName = normalizeName(userData.first_name);
    const lastName = normalizeName(userData.last_name);
    const externalId = clean(userData.external_id, 128);
    const fbp = rawClickId(userData.fbp);
    const fbc = rawClickId(userData.fbc);

    const hashed: Record<string, unknown> = {};
    if (email) hashed.em = [await sha256Hex(email)];
    if (phone) hashed.ph = [await sha256Hex(phone)];
    if (firstName) hashed.fn = [await sha256Hex(firstName)];
    if (lastName) hashed.ln = [await sha256Hex(lastName)];
    if (externalId) hashed.external_id = [await sha256Hex(externalId)];
    // fbp/fbc and the network fields are sent as-is: Meta expects the raw value.
    if (fbp) hashed.fbp = fbp;
    if (fbc) hashed.fbc = fbc;
    if (clientIp) hashed.client_ip_address = clientIp;
    if (clientUserAgent) hashed.client_user_agent = clientUserAgent;

    const payload: Record<string, unknown> = {
      data: [
        {
          event_name: eventName,
          event_id: eventId,
          event_time: Math.floor(Date.now() / 1000),
          event_source_url: eventSourceUrl,
          action_source: 'website',
          user_data: hashed,
          custom_data: sanitizeCustomData(body?.custom_data),
        },
      ],
    };
    if (testEventCode) payload.test_event_code = testEventCode;

    const graphUrl = `https://graph.facebook.com/${GRAPH_VERSION}/${pixelId}/events`;
    const response = await fetch(graphUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    });

    const result = await response.json().catch(() => null);

    if (!response.ok || result?.error) {
      console.error(
        'meta-capi: graph rejected event',
        response.status,
        result?.error?.message ?? '',
      );
      return json({ error: 'Meta rejected the event' }, 502, headers);
    }

    return json(
      {
        received: true,
        events_received: result?.events_received ?? null,
        fbtrace_id: result?.fbtrace_id ?? null,
      },
      200,
      headers,
    );
  } catch (err) {
    console.error('meta-capi: unexpected error', err);
    return json({ error: 'Unexpected error' }, 500, headers);
  }
});
