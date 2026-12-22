// Talks to PayPal's test system. It can't take real money: the real address isn't in here on purpose.
import { randomUUID } from 'node:crypto';

const API = 'https://api-m.sandbox.paypal.com';
const SITE = 'https://www.sandbox.paypal.com';
const CURRENCY = 'AUD';
const dollars = (cents) => (cents / 100).toFixed(2);

/** issue is PayPal's own name for what went wrong, or empty when it gave no clear answer. */
export class PayPalError extends Error { constructor(text, issue = '') { super(text); this.issue = issue; } }

export function createPayPal({ id, secret, fetch: ask = fetch }) {
  if (!id || !secret) throw new Error('PayPal needs a client id and a secret.');
  let pass = null;

  async function send(path, options) {
    let reply, body;
    try {
      reply = await ask(API + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      body = await reply.json();
    } catch { throw new PayPalError('PayPal could not be reached.'); }
    return { status: reply.status, ok: reply.ok, body: body ?? {} };
  }
  async function logIn() {
    if (pass && pass.until > Date.now()) return pass.token;
    const { ok, status, body } = await send('/v1/oauth2/token', {
      method: 'POST', body: 'grant_type=client_credentials',
      headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!ok || !body.access_token) throw new PayPalError(`PayPal did not accept the test keys (${status}).`);
    pass = { token: body.access_token, until: Date.now() + (Number(body.expires_in) - 60) * 1000 };
    return pass.token;
  }
  /** once makes PayPal treat a repeat of the same request as the same request. */
  async function call(method, path, { body, once } = {}) {
    for (let go = 1; ; go++) {
      const reply = await send(path, { method, body: body && JSON.stringify(body), headers: { Authorization: `Bearer ${await logIn()}`, 'Content-Type': 'application/json', ...(once && { 'PayPal-Request-Id': once }) } });
      if (reply.status === 401 && go === 1) { pass = null; continue; }
      if (reply.ok) return reply.body;
      const issue = reply.status < 500 ? reply.body.details?.[0]?.issue ?? reply.body.name ?? '' : '';
      throw new PayPalError(`PayPal said no: ${reply.status} ${issue} (reference ${reply.body.debug_id ?? 'none'}).`, issue);
    }
  }

  return {
    /** Starts a payment that goes to payTo. Gives back where to send the guest. PayPal isn't told who they are. */
    async create({ payTo, cents, about, mark, receipt, back, cancel }) {
      const order = await call('POST', '/v2/checkout/orders', {
        once: randomUUID(),
        body: {
          intent: 'CAPTURE',
          purchase_units: [{ amount: { currency_code: CURRENCY, value: dollars(cents) }, payee: { email_address: payTo }, description: about.slice(0, 127), custom_id: mark, invoice_id: receipt }],
          payment_source: { paypal: { experience_context: { brand_name: 'Front Left', locale: 'en-AU', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW', payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED', return_url: back, cancel_url: cancel } } },
        },
      });
      const url = order.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href ?? '';
      // Guests are only ever sent to PayPal's own test site.
      if (!order.id || !url.startsWith(`${SITE}/`)) throw new PayPalError('PayPal gave no payment page.');
      return { id: order.id, url };
    },
    /** Takes the money the guest agreed to. Look at the order afterwards to see what really happened. */
    async take(orderId) {
      await call('POST', `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { once: `take-${orderId}`, body: {} });
    },
    /** state is paid, waiting, failed, refunded, approved or unpaid. */
    async look(orderId) {
      const order = await call('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
      const unit = order.purchase_units?.[0] ?? {};
      const captures = unit.payments?.captures ?? [];
      const is = (...names) => captures.find((c) => names.includes(c.status));
      const paid = is('COMPLETED', 'PARTIALLY_REFUNDED');
      const [state, capture] = paid ? ['paid', paid] : is('PENDING') ? ['waiting'] : is('REFUNDED') ? ['refunded'] : captures.length ? ['failed'] : [order.status === 'APPROVED' ? 'approved' : 'unpaid'];
      return { state, mark: unit.custom_id, cents: capture?.amount?.currency_code === CURRENCY ? Math.round(Number(capture.amount.value) * 100) : null };
    },
  };
}
