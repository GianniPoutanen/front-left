// Decides when an order counts as paid. Only PayPal's own answer to our server can do that.
import { createHash } from 'node:crypto';
import { Problem } from './store.js';
import { PayPalError } from './paypal.js';

const hash = (token) => createHash('sha256').update(`payment ${token}`).digest('hex');
/** The number on PayPal's receipt. One for each order, so PayPal refuses to charge for the same order twice. */
const receiptFor = (token) => `TEST-${hash(token).slice(0, 10).toUpperCase()}`;
const GONE = ['ORDER_EXPIRED', 'RESOURCE_NOT_FOUND', 'INVALID_RESOURCE_ID'];

export function createPayments(store, paypal, { log = console.error } = {}) {
  // Two tabs, or a tab and the regular check, never work on the same order at once.
  const busy = new Map();
  function alone(token, work) {
    const mine = (busy.get(token) ?? Promise.resolve()).catch(() => {}).then(work);
    busy.set(token, mine);
    return mine.finally(() => { if (busy.get(token) === mine) busy.delete(token); });
  }
  /** Turns PayPal's trouble into something a guest can read. The log gets no names or links. */
  function plain(error, text) {
    if (!(error instanceof PayPalError)) return error;
    log(error.message);
    return new Problem(text);
  }

  /** Gives back paid, waiting, declined, unpaid or ended. Throws when PayPal gives no clear answer, and changes nothing. */
  async function check(token) {
    const order = store.paymentOf(token);
    if (!order || !order.paypal_id) return order?.status === 'paid' ? 'paid' : 'unpaid';
    if (order.status === 'paid') return 'paid';
    if (order.status === 'refund') return 'ended';
    // Nobody is charged once their places have gone back to others.
    const held = () => store.orderByToken(token).status === 'pending';
    let declined = false;
    const take = async () => {
      // Written down first, so if we lose the answer we know to go back and ask.
      store.setPayment(token, 'sent');
      try { await paypal.take(order.paypal_id); } catch (error) {
        // A clear no means nothing was taken. No clear answer means we still have to find out.
        if (!(error instanceof PayPalError) || !error.issue) throw error;
        if (error.issue === 'ORDER_ALREADY_CAPTURED') return;
        declined = !['ORDER_NOT_APPROVED', 'PAYER_ACTION_REQUIRED'].includes(error.issue);
        if (declined) log(error.message);
      }
    };
    if (!order.pay_state) {
      if (!held()) return 'ended';
      await take();
    }
    const see = async () => {
      try { return await paypal.look(order.paypal_id); } catch (error) {
        if (GONE.includes(error.issue) && order.pay_state !== 'waiting') return { state: 'unpaid' };
        throw error;
      }
    };
    let found = await see();
    if (found.state === 'approved' && order.pay_state === 'sent' && held()) { await take(); found = await see(); }

    if (found.state === 'paid') {
      if (found.mark !== hash(token) || found.cents !== order.cents) throw new Error('A PayPal payment does not match its order.');
      return store.completeOrder(token, { cents: found.cents, receipt: receiptFor(token) }) ? 'paid' : 'ended';
    }
    if (found.state === 'waiting') { store.setPayment(token, 'waiting'); return 'waiting'; }
    store.setPayment(token, '');
    if (found.state === 'refunded') store.cancelOrder(token);
    if (found.state === 'refunded' || !held()) return 'ended';
    return declined || found.state === 'failed' ? 'declined' : 'unpaid';
  }
  const settle = (token) => alone(token, () => check(token));

  return {
    settle: (token) => settle(token).catch((error) => { throw plain(error, "We can't reach PayPal to check your payment. Don't pay again. Open this page again in a few minutes."); }),
    /** Gives back PayPal's page to send the guest to, or nothing if this order can't be paid for now. */
    start: (token, link) => alone(token, async () => {
      const order = store.paymentOf(token);
      if (order?.pay_state && ['waiting', 'paid', 'ended'].includes(await check(token))) return null;
      const now = store.orderByToken(token);
      if (now?.status !== 'pending') return null;
      const payTo = store.paypalFor(now.event.organiser_id);
      if (!payTo) throw new Problem("This event can't take payments right now. Nothing was charged.");
      const made = await paypal.create({ payTo, cents: now.cents, about: `${now.size} x ${now.event.title}`, mark: hash(token), receipt: receiptFor(token), back: link(`/o/${token}/done`), cancel: link(`/o/${token}`) });
      store.setPayment(token, '', made.id);
      return made.url;
    }).catch((error) => { throw plain(error, "PayPal couldn't start this payment. Nothing was charged. Try again soon, or contact the organiser."); }),
    /** Only lets the places go once it is certain no money was taken. */
    cancel: (token) => alone(token, async () => {
      if (store.paymentOf(token)?.pay_state) await check(token);
      if (store.paymentOf(token)?.pay_state) throw new Problem("PayPal is still checking your payment, so this can't be cancelled yet.");
      store.cancelOrder(token);
    }).catch((error) => { throw plain(error, "We can't reach PayPal to check this order, so it isn't cancelled yet. Try again in a few minutes."); }),
    /** Finds payments whose answer never reached us. Run it now and then. */
    async sweep() {
      for (const token of store.unsettled()) await settle(token).catch((error) => log(error.message));
    },
  };
}
