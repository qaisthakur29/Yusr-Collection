// Emails the store owner after Razorpay verification updates the order payment ID.
//
// Wired to a Postgres trigger that fires after the verified payment update and
// POSTs the row as `record`. The payload comes from Postgres itself, so these
// fields are the source of truth and this function only formats them for Resend.
//
// Required secret: RESEND_API_KEY.
// Optional secret: RESEND_FROM (defaults to a sender on the verified domain).

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
// Internal alert recipient; never customer-facing, so it is fixed here.
const NOTIFY_TO = 'yusrrcollections@gmail.com';
// Sender must belong to the domain verified in Resend.
const DEFAULT_FROM = 'Yusr Collection <orders@yusrcollection.store>';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Everything interpolated into the email is HTML-escaped: a product or customer
// name must never be able to inject markup into the notification.
function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

function formatAmount(value: unknown): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? `₹${amount.toLocaleString('en-IN')}` : '—';
}

function renderItems(items: unknown): string {
  if (!Array.isArray(items) || items.length === 0) {
    return '<li style="color:#666666;">No item details</li>';
  }
  return items
    .map((raw) => {
      const item = (raw ?? {}) as { name?: unknown; size?: unknown; quantity?: unknown };
      const name = escapeHtml(item.name ?? 'Item');
      const size = item.size ? escapeHtml(item.size) : '—';
      const quantity = Number(item.quantity) || 1;
      return `<li>${name} — Size: ${size} | Qty: ${quantity}</li>`;
    })
    .join('');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const apiKey = Deno.env.get('RESEND_API_KEY');
    if (!apiKey) {
      console.error('notify-new-order: missing RESEND_API_KEY');
      return json({ error: 'Server configuration error' }, 500);
    }

    const body = await req.json().catch(() => null);
    const record = body?.record as Record<string, unknown> | null | undefined;

    // Defensive: ignore malformed payloads rather than sending a nonsense email.
    if (!record || (body?.table !== undefined && body.table !== 'orders')) {
      return json({ skipped: true }, 200);
    }

    const orderNumber = typeof record.order_number === 'string' ? record.order_number : 'N/A';
    const customerName =
      typeof record.customer_name === 'string' ? record.customer_name : 'Unknown';
    const paymentMethod =
      String(record.payment_method ?? '').toUpperCase() === 'COD' ? 'COD' : 'Prepaid';
    const total = formatAmount(record.total_amount);
    const paymentRows = paymentMethod === 'COD'
      ? `
              <tr>
                <td style="padding:6px 0; color:#666666;">Advance paid</td>
                <td style="padding:6px 0; font-weight:700;">${formatAmount(record.advance_paid)}</td>
              </tr>
              <tr>
                <td style="padding:6px 0; color:#666666;">COD balance</td>
                <td style="padding:6px 0; font-weight:700;">${formatAmount(record.cod_remaining)}</td>
              </tr>
              <tr>
                <td style="padding:6px 0; color:#666666;">Advance payment ID</td>
                <td style="padding:6px 0; font-weight:700; word-break:break-all;">${escapeHtml(record.advance_payment_id)}</td>
              </tr>`
      : '';
    const itemsHtml = renderItems(record.items);

    const html = `
      <div style="margin:0; padding:24px; background:#F9F6F0; font-family:'Helvetica Neue',Arial,sans-serif;">
        <div style="max-width:560px; margin:0 auto; background:#ffffff; border:1px solid #E5E5E5; border-radius:12px; overflow:hidden;">
          <div style="background:#C62828; padding:20px 24px;">
            <div style="color:#ffffff; font-size:13px; font-weight:700; letter-spacing:1.5px; text-transform:uppercase;">
              New order received
            </div>
          </div>
          <div style="padding:24px; color:#1A1A1A; font-size:14px; line-height:1.6;">
            <table style="width:100%; border-collapse:collapse;">
              <tr>
                <td style="padding:6px 0; color:#666666; width:150px;">Order number</td>
                <td style="padding:6px 0; font-weight:700;">${escapeHtml(orderNumber)}</td>
              </tr>
              <tr>
                <td style="padding:6px 0; color:#666666;">Customer name</td>
                <td style="padding:6px 0; font-weight:700;">${escapeHtml(customerName)}</td>
              </tr>
              <tr>
                <td style="padding:6px 0; color:#666666;">Total</td>
                <td style="padding:6px 0; font-weight:700;">${total}</td>
              </tr>
              <tr>
                <td style="padding:6px 0; color:#666666;">Payment</td>
                <td style="padding:6px 0; font-weight:700;">${paymentMethod}</td>
              </tr>
              ${paymentRows}
            </table>
            <div style="margin-top:20px; padding-top:16px; border-top:1px solid #E5E5E5;">
              <div style="color:#666666; font-size:12px; letter-spacing:1px; text-transform:uppercase; margin-bottom:8px;">
                Items
              </div>
              <ul style="margin:0; padding-left:18px;">${itemsHtml}</ul>
            </div>
          </div>
        </div>
      </div>`;

    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: Deno.env.get('RESEND_FROM') ?? DEFAULT_FROM,
        to: [NOTIFY_TO],
        subject: `New ${paymentMethod} order ${orderNumber} — ${customerName}`,
        html,
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('notify-new-order: resend rejected request', res.status, detail);
      return json({ error: 'Could not send notification' }, 502);
    }

    const sent = await res.json().catch(() => null);
    return json({ sent: true, id: sent?.id ?? null }, 200);
  } catch (err) {
    console.error('notify-new-order: unexpected error', err);
    return json({ error: 'Unexpected error' }, 500);
  }
});
