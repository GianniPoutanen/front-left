// Every page and form. Runs the same on Node and on Cloudflare.
import { Problem, wallClock } from './store.js';
import { DEMO_MAIL, createLogins } from './login.js';
import { SESSION_DAYS } from './store.js';
import { templateById } from './templates.js';
import * as views from './views.js';
import { passDetails } from './wallet.js';

export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  // Once someone has visited over HTTPS, their browser never goes back to an open connection.
  'Strict-Transport-Security': 'max-age=31536000',
  // Private links live in the address, so never pass them on to other sites.
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

// Browsers check where a form ends up, so only the page with the pay button may lead to PayPal.
const TO_PAYPAL = { 'Content-Security-Policy': HEADERS['Content-Security-Policy'].replace("form-action 'self'", "form-action 'self' https://*.paypal.com") };

export class HttpError extends Error { constructor(status, text) { super(text); this.status = status; } }

/** Remembers which side of the demo someone logged in to. It is only pretend, so it protects nothing. */
export const sideCookie = (side, secure) => `side=${side}; Path=/; Max-Age=${side ? 604800 : 0}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 60_000) throw new HttpError(413, 'That was too much text.');
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

/** Collects t0_name, t0_s1_start and so on into a list of tickets with their times. */
function readTickets(form) {
  const tickets = [];
  for (const [key, value] of Object.entries(form)) {
    const [, t, field, s, part, q, asked] = key.match(/^t(\d{1,2})_(?:(id|name|places|area|info|price)|s(\d{1,2})_(id|start|end|open)|q(\d{1,2})_(id|text|required|door))$/) ?? [];
    if (t === undefined) continue;
    const ticket = (tickets[t] ??= { times: [], questions: [] });
    if (field) ticket[field] = value;
    else if (asked) (ticket.questions[q] ??= {})[asked] = value;
    else (ticket.times[s] ??= {})[part] = value;
  }
  return tickets.filter(Boolean).map((t) => ({ ...t, times: t.times.filter(Boolean), questions: t.questions.filter(Boolean) }));
}
/** Collects numbered fields, so c0_person and c0_reach become the first of a list. */
function readRows(form, prefix, parts) {
  const rows = [];
  for (const [key, value] of Object.entries(form)) {
    const [, start, i, part] = key.match(/^([a-z])(\d{1,2})_([a-z]+)$/) ?? [];
    if (start === prefix && parts.includes(part)) (rows[i] ??= {})[part] = value;
  }
  return rows.filter(Boolean);
}
const readContacts = (form) => readRows(form, 'c', ['job', 'person', 'reach']);
const readPlace = (form) => ({ ...form, areas: readRows(form, 'a', ['name', 'capacity']), holds: readRows(form, 'h', ['what', 'area', 'places']), contacts: readContacts(form) });
/** What was typed in the venue editor, to show again next to what is wrong with it. */
const placeAgain = (typed) => ({ ...typed, areas: typed.areas.length ? typed.areas : [{ capacity: typed.capacity }], tasks: String(typed.tasks ?? '').split('\n'), access: String(typed.access ?? '').split('\n') });
/** The event form sends areas and held places as one hidden field each. */
function listField(text) {
  try { const list = JSON.parse(text || '[]'); return Array.isArray(list) ? list.filter((a) => a && typeof a === 'object') : []; } catch { return []; }
}
/** Collects q0_text, q0_required and so on into a list of questions. */
function readQuestions(form) {
  const questions = [];
  for (const [key, value] of Object.entries(form)) {
    const [, i, part] = key.match(/^q(\d{1,2})_(id|text|required|door)$/) ?? [];
    if (i !== undefined) (questions[i] ??= {})[part] = value;
  }
  return questions.filter(Boolean);
}
const readAnswers = (form) => Object.fromEntries(Object.entries(form).filter(([key]) => /^answer_\d+$/.test(key)).map(([key, value]) => [key.slice(7), value]));

/** The form always shows at least one ticket with one time. */
const showTickets = (tickets) => (tickets.length ? tickets : [{}]).map((t) => ({ ...t, times: t.times?.length ? t.times : [{}] }));

export function checkSameSite(req) {
  const site = req.headers['sec-fetch-site'];
  const { origin, host } = req.headers;
  if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'That came from another site.');
  if (origin && origin !== `http://${host}` && origin !== `https://${host}`) throw new HttpError(403, 'That came from another site.');
}

function nextSaturdayEvening(now) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 21, 19, 0);
  date.setDate(date.getDate() + ((6 - date.getDay() + 7) % 7));
  return wallClock(date);
}

const MOVES = new Map(Object.entries({
  moved: 'Your timetables moved too, and every job is ready to tick off again.',
  left: 'Your timetables stayed where they are.',
  old: 'That question was out of date, so nothing changed.',
}));
const TELL_GUESTS = "Saved. People have already booked, and we don't send messages yet, so they will only see the change if they open their ticket again. Please tell them about it.";

/**
 * Gives back a function that answers one request, in the style of node:http.
 * files are the public files to serve, if nothing else does.
 * shareHost replaces "localhost" in links, so they also open on other phones.
 * payments takes PayPal test payments. Without it, only the demo's pretend ones work.
 * wallet makes Google Wallet links. Without it, that link isn't shown.
 * demo makes a fresh set of sample events, for starting again.
 * online means each visitor has their own demo, and only the browser that started it is the organiser.
 */
export function createHandler(store, { files = {}, wallet, payments, shareHost = '', demo, online = false, now = () => new Date() } = {}) {
  // Its own cookie, so trying the demo never loses someone's real events on the same computer.
  const ME = demo ? 'demo' : 'me';
  const logins = createLogins(store, now);
  /** Only ever goes to a page of this app, whatever the address says. */
  const safeNext = (text) => (/^\/(?!\/)[\w./-]{1,200}$/.test(text ?? '') ? text : '');

  return async (req, res) => {
    let me = null, side = '', account = null, person = null;
    const letIn = (event) => store.doorList(event).guests.reduce((sum, g) => sum + g.arrived, 0);
    const send = (status, body, headers = {}) => { res.writeHead(status, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', ...cookies(), ...headers }); res.end(strip(String(body))); };
    const json = (status, body) => send(status, JSON.stringify(body), { 'Content-Type': 'application/json' });
    const go = (to) => { res.writeHead(303, { ...HEADERS, ...cookies(), Location: to }); res.end(); };
    const need = (thing) => { if (!thing) throw new HttpError(404, 'We could not find that. Check the link is complete.'); return thing; };
    let wantsJson = false;
    const strip = (body) => (demo ? body.replace(/<body[^>]*>/, (tag) => `${tag}<div class="demo"><span><strong>Demo.</strong> Everything here is made up.${online ? ' Please don\'t enter real details. It is wiped after 7 days.' : ''}</span>${req.url === '/' && me ? '<form method="post" action="/reset"><button>Start again</button></form>' : ''}</div>${side ? views.sideNav(side, req.url.split('?')[0]) : ''}`) : account && !/^\/[cd]\//.test(req.url) ? body.replace(/<body[^>]*>/, (tag) => `${tag}${views.accountNav(store.eventsOf(account.organiser).length > 0, req.url.split('?')[0])}`) : body);
    const showOrder = (id, error) => {
      const order = need(store.orderByToken(id));
      return order.status === 'paid' ? go(`/t/${store.buyerAddress(order.booking_token, person)}`) : send(error ? 422 : 200, views.checkout({ order, demo: Boolean(demo), paypal: Boolean(payments), error }), payments ? TO_PAYPAL : {});
    };
    const showTicket = (id, error) => {
      const booking = need(store.bookingByToken(id));
      const open = store.passOf(booking);
      return send(error ? 422 : 200, views.ticket({ booking, error, demo: Boolean(demo), wallet: Boolean(wallet), pass: demo && passDetails(booking), account: !demo && Boolean(account), login: !demo && !account, link: link(`/t/${id}`), kept: store.hasTicket(person, booking),
        canPass: !store.whyNotPass(booking), friendLink: open && link(`/t/${open}/friend`) }));
    };
    /** The page a friend gets from a link. What it says about the ticket is all they may know before accepting. */
    const showPass = (id, { values, error } = {}) => {
      const pass = store.passByToken(id, person);
      if (pass?.address) return go(`/t/${pass.address}`);
      if (!pass || pass.used || pass.problem) return send(pass ? 410 : 404, views.passEnded(pass));
      return send(error ? 422 : 200, views.friend({ pass, error, values: values ?? { name: person?.name ?? '', answers: {} }, key: store.newKey(), logIn: pass.paid && !person, demo: Boolean(demo) }));
    };
    let link;
    const afterPayPal = async (id) => {
      try {
        const answer = await payments.settle(id);
        return showOrder(id, { declined: "PayPal couldn't take that payment. Nothing was charged. Try again, or pay another way.", unpaid: "PayPal says you haven't paid yet. Nothing was charged." }[answer]);
      } catch (error) {
        if (error instanceof Problem) return showOrder(id, error.message);
        throw error;
      }
    };
    let setCookies = [];
    const cookies = () => (setCookies.length ? { 'Set-Cookie': setCookies } : {});

    try {
      const url = new URL(req.url, 'http://localhost');
      const [area = '', id = '', action = '', extra] = url.pathname.slice(1).split('/');
      if (extra !== undefined) need(null);
      const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : 'localhost';
      const linkHost = shareHost && /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? shareHost : host;
      link = (path) => `${req.secure ? 'https' : 'http'}://${linkHost}${path}`;
      const isPost = req.method === 'POST';
      if (!isPost && req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'That is not something this page can do.');
      if (isPost) checkSameSite(req);
      const cookie = (name) => (req.headers.cookie ?? '').match(new RegExp(`(?:^|; )${name}=([\\w.-]*)`))?.[1] ?? '';
      const route = `${isPost ? 'POST' : 'GET'} ${area}${action && `/${action}`}`;

      if (!isPost && Object.hasOwn(files, area) && !id) {
        const { type, body } = files[area];
        res.writeHead(200, { ...HEADERS, 'Content-Type': type.startsWith('image/') ? type : `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
        return res.end(body);
      }

      me = store.organiserByToken(cookie(ME)) ?? (demo && !online ? store.firstOrganiser() : null);
      // Over HTTPS, the __Host- name stops any other site or an open connection from setting this cookie.
      const LOGIN = req.secure ? '__Host-login' : 'login';
      const setLogin = (value) => { setCookies.push(`${LOGIN}=${value}; Path=/; Max-Age=${value ? SESSION_DAYS * 86_400 : 0}; HttpOnly; SameSite=Lax${req.secure ? '; Secure' : ''}`); };
      // Before accounts, a browser remembered its events with a cookie. Those wait to be added to an account.
      let loose = null;
      if (!demo) {
        if (me && store.isLocked(me.id)) me = null;
        account = store.accountBySession(cookie(LOGIN));
        if (account) { loose = me; me = account.organiser; }
      }
      const signIn = (organiser) => {
        me = organiser;
        setCookies = [`${ME}=${organiser?.token ?? ''}; Path=/; Max-Age=${organiser ? 31536000 : 0}; HttpOnly; SameSite=Lax${req.secure ? '; Secure' : ''}`];
      };
      // Older versions kept lists in these cookies. Move them over once, then clear them.
      if (!demo && !account && ['', 'new', 'm'].includes(area) && (cookie('events') || cookie('places'))) {
        const owner = store.adopt(me, cookie('events').split('.'), cookie('places').split('.'));
        if (owner && owner.id !== me?.id) signIn(owner);
        setCookies.push('events=; Path=/; Max-Age=0', 'places=; Path=/; Max-Age=0');
      }

      // The demo has two sides. Someone who only has a link to one event is on neither.
      side = demo && me && ['guest', 'organiser'].includes(cookie('side')) ? cookie('side') : '';
      person = side === 'guest' ? store.firstPerson() : account?.person ?? null;
      if (demo && side !== 'organiser') {
        if (route === 'GET ') return send(200, person ? views.whatsOn({ person, events: store.whatsOn() }) : views.login({ online }));
        if (area === 'new' || area === 'new-venue') return go('/');
      }

      // What is left at the old address of a ticket that was passed to a friend.
      const passed = area === 't' && action !== 'friend' ? store.passedOn(id, person) : null;
      if (passed?.address) return go(`/t/${passed.address}`);
      if (!demo) {
        const toLogin = (as = '') => go(`/login${as && `?as=${as}`}${!isPost && url.pathname !== '/' ? `${as ? '&' : '?'}next=${safeNext(url.pathname)}` : ''}`);
        // Every page of an event or venue passes here, so none of them can forget to check whose it is.
        if (area === 'm' || area === 'p') {
          const thing = need(area === 'm' ? store.eventByManageToken(id) : store.placeByToken(id));
          if (store.isLocked(thing.organiser_id) && thing.organiser_id !== me?.id) return account ? need(null) : toLogin();
        }
        // A paid ticket belongs to an account, so its link is no use to anyone else.
        if (passed) {
          if (passed.paid && !passed.byThem) return account ? need(null) : toLogin('guest');
        } else if (area === 't' && action !== 'friend') {
          const booking = need(store.bookingByToken(id));
          if (booking.cents > 0 && !store.hasTicket(person, booking)) return account ? need(null) : toLogin('guest');
        }
        if (area === 'o' && need(store.orderByToken(id)).person_id !== person?.id) return account ? need(null) : toLogin('guest');
        if (area === 'me' && store.isLocked(need(store.organiserByToken(id)).id)) need(null);
        if (['new', 'new-venue', 'tickets', 'account'].includes(area) && !account) return toLogin();

        const next = safeNext(url.searchParams.get('next'));
        const as = url.searchParams.get('as') === 'guest' ? 'guest' : 'organiser';
        const open = !req.secure && !/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
        const landing = next || (as === 'guest' ? '/tickets' : '/');
        const from = req.from ?? '';
        /** Shows the form again with what went wrong. Passwords and codes are never sent back. */
        const retry = async (work, again) => {
          try { return await work(); } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, again(error.message));
          }
        };
        const accountPage = (more) => views.account({ account, paypal: payments && { email: store.paypalFor(account.organiser_id) }, ...more });

        switch (route) {
          case 'GET ':
            if (!account && !me) return send(200, views.welcome({ test: Boolean(payments) }));
            if (account && !loose && url.searchParams.get('as') !== 'organiser' && store.eventsOf(me).length + store.placesOf(me).length === 0 && store.ticketsFor(person).length > 0) return go('/tickets');
            break;
          case 'GET login':
          case 'POST login': {
            if (id) need(null);
            if (account && !isPost) return go(landing);
            const form = { next, as, open, test: Boolean(payments) };
            if (!isPost) return send(200, views.logIn(form));
            const values = await readForm(req);
            return await retry(async () => { setLogin(await logins.logIn(values, from)); return go(landing); }, (error) => views.logIn({ ...form, error, email: values.email }));
          }
          // Only while payments are pretend, so it can't be left on by accident once money is real.
          case 'POST demo-guest':
            need(payments && !id);
            if (!account) setLogin(await logins.demoGuest(from));
            return go(next || '/tickets');
          case 'GET signup':
          case 'POST signup': {
            if (id) need(null);
            if (account && !isPost) return go(landing);
            const form = { next, as, open, test: Boolean(payments) };
            if (!isPost) return send(200, views.signUp(form));
            const values = await readForm(req);
            return await retry(async () => {
              const { session, code } = await logins.signUp(values, from);
              setLogin(session);
              return send(200, views.recoveryCode({ code, next: landing, fresh: true }));
            }, (error) => views.signUp({ ...form, error, values }));
          }
          case 'GET forgot':
          case 'POST forgot': {
            if (id) need(null);
            if (!isPost) return send(200, views.forgot({ open }));
            const values = await readForm(req);
            return await retry(async () => {
              const { session, code } = await logins.reset(values, from);
              setLogin(session);
              return send(200, views.recoveryCode({ code, next: '/' }));
            }, (error) => views.forgot({ open, error, email: values.email }));
          }
          case 'POST logout':
            store.endSession(cookie(LOGIN));
            setLogin('');
            return go('/');
          case 'GET tickets':
            return send(200, views.yourTickets({ tickets: store.ticketsFor(person), passed: store.passedFrom(person), real: true }));
          case 'GET account':
            if (id) need(null);
            return send(200, accountPage({ saved: url.searchParams.get('saved') }));
          case 'POST account':
            if (id === 'password') {
              const values = await readForm(req);
              return await retry(async () => { setLogin(await logins.change(account, values, from)); return go('/account?saved=password'); }, (error) => accountPage({ error }));
            }
            // Where the money goes can't be changed by someone who just finds a logged in phone.
            if (id === 'paypal') {
              need(payments);
              const values = await readForm(req);
              return await retry(async () => {
                const email = values.paypal?.trim() ? store.readEmail(values.paypal) : '';
                await logins.confirm(account, values, from);
                store.setPayPal(account.id, email);
                return go('/account?saved=paypal');
              }, (error) => accountPage({ error }));
            }
            if (id === 'code') {
              const values = await readForm(req);
              return await retry(async () => send(200, views.recoveryCode({ code: await logins.renewCode(account, values, from), next: '/account' })), (error) => accountPage({ error }));
            }
            if (id === 'others') { store.endOtherSessions(account.id, cookie(LOGIN)); return go('/account?saved=others'); }
            if (id === 'claim') {
              if (loose) { store.joinOrganisers(loose, me); setCookies.push('me=; Path=/; Max-Age=0'); }
              return go('/');
            }
            need(null);
            break;
          case 'POST t/keep':
            if (!account) return go('/login?as=guest');
            store.keepTicket(person, need(store.bookingByToken(id)));
            return go(`/t/${id}`);
          case 'POST me/open':
            // Someone logged in takes an old list into their account, instead of logging in with the link.
            if (account) { store.joinOrganisers(need(store.organiserByToken(id)), me); return go('/'); }
            break;
        }
      }

      switch (route) {
        case 'GET ':
          return send(200, views.home({ account, loose: account ? loose && { events: store.eventsOf(loose).length, places: store.placesOf(loose).length } : null, events: store.eventsOf(me), places: store.placesOf(me), link: !account && me && link(`/me/${me.token}`), renewed: url.searchParams.has('renewed') }));

        case 'GET login':
          need(demo);
          return go('/');
        case 'POST login': {
          const chosen = (await readForm(req)).side;
          need(demo && me && ['guest', 'organiser'].includes(chosen));
          setCookies.push(sideCookie(chosen, req.secure));
          return go('/');
        }
        case 'POST logout':
          need(demo);
          setCookies.push(sideCookie('', req.secure));
          return go('/');
        case 'GET tickets':
          need(demo);
          return person ? send(200, views.yourTickets({ tickets: store.ticketsFor(person), passed: store.passedFrom(person) })) : go('/');

        case 'POST reset': {
          need(demo && me);
          const old = store;
          store = await demo();
          old.close();
          if (online) signIn(store.firstOrganiser());
          return go('/');
        }

        case 'GET new': {
          if (!id) return send(200, views.newEvent({ places: store.placesOf(me) }));
          const template = need(templateById(id));
          return send(200, views.eventForm({ template, places: store.placesOf(me), action: `/new/${id}`, submit: 'Save and check it', back: { href: '/new', label: 'Start another way' },
            values: { ...template, tickets: [{ name: template.title, places: template.capacity, times: [{ start: nextSaturdayEvening(now()), end: '22:00' }] }], place: '' } }));
        }
        case 'POST new': {
          const template = need(templateById(id));
          const values = await readForm(req);
          values.tickets = readTickets(values);
          if (values.areas !== undefined) values.areas = listField(values.areas);
          if (values.holds !== undefined) values.holds = listField(values.holds);
          values.questions = readQuestions(values);
          try {
            const event = store.createEvent(template.id, { ...values, tasks: template.tasks }, me);
            if (!me) signIn(store.adopt(null, [event.manage_token], []));
            return go(`/m/${event.manage_token}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.eventForm({ template, places: store.placesOf(me), values: { ...values, tickets: showTickets(values.tickets) }, action: `/new/${id}`, submit: 'Save and check it', back: { href: '/new', label: 'Start another way' }, error: error.message, start: error.page }));
          }
        }

        // Opening bookings can fail, and then the dashboard comes back saying why.
        case 'GET m':
        case 'POST m/open': {
          const event = need(store.eventByManageToken(id));
          const show = (status, more) => send(status, views.manage({ event, arrived: letIn(event), venue: store.venueOf(event), timetables: store.timetablesOf(event), move: store.moveOffer(event),
            locked: store.isLocked(event.organiser_id), links: { guest: link(`/e/${event.slug}`), manage: link(`/m/${event.manage_token}`) }, ...more }));
          if (isPost) {
            const open = (await readForm(req)).open === '1';
            try {
              store.setOpen(event, open);
              return go(`/m/${id}${open && event.draft ? '?saved=opened' : ''}`);
            } catch (error) {
              if (!(error instanceof Problem)) throw error;
              return show(422, { error: error.message });
            }
          }
          const saved = url.searchParams.get('saved');
          return show(200, { check: url.searchParams.has('check'), notice: MOVES.get(saved) ?? (saved === 'opened' ? 'Bookings are open. Share the link for guests to get started.' : saved === 'changed' && event.booked > 0 ? TELL_GUESTS : saved ? 'Saved.' : '') });
        }
        // How far to move them is remembered here, never taken from the form.
        case 'POST m/move': {
          const event = need(store.eventByManageToken(id));
          const { key, answer } = await readForm(req);
          need(['move', 'leave'].includes(answer));
          return go(`/m/${id}?saved=${store.answerMove(event, key, answer === 'move') || 'old'}`);
        }
        case 'GET m/tickets':
        case 'POST m/held': {
          const event = need(store.eventByManageToken(id));
          const show = (status, more) => send(status, views.tickets({ event, held: store.heldPlaces(event), link: (b) => link(`/t/${b.token}`), key: store.newKey(), ...more }));
          if (!isPost) return show(200, { added: Number(url.searchParams.get('added')) });
          const values = await readForm(req);
          try {
            if (values.remove) { store.removeHeld(event, values.remove); return go(`/m/${id}/tickets#held`); }
            return go(`/m/${id}/tickets?added=${store.addHeld(event, values).id}#held`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return show(422, { values, error: error.message });
          }
        }
        case 'GET m/checklist':
          return send(200, views[action]({ event: need(store.eventByManageToken(id)), venue: store.venueOf(store.eventByManageToken(id)) }));
        case 'GET m/schedule':
        case 'POST m/schedule': {
          const event = need(store.eventByManageToken(id));
          const query = Object.fromEntries(['t', 'day', 'by'].map((name) => [name, url.searchParams.get(name) ?? '']));
          const show = (status, more) => {
            const timetables = store.timetablesOf(event);
            const shown = { ...query, ...more };
            const one = timetables.find((x) => String(x.id) === String(shown.t));
            const crew = one && store.crewToken(event, one.id);
            return send(status, views.schedule({ event, venue: store.venueOf(event), timetables, today: wallClock(now()), crewLink: crew && link(`/c/${crew}`), ...shown }));
          };
          if (!isPost) return show(200);
          const values = await readForm(req);
          const back = (t, day, hash = '') => go(`/m/${id}/schedule?${new URLSearchParams(Object.entries({ t, day, by: values.by }).filter(([, v]) => v))}${hash}`);
          const { t, day, entry } = values;
          try {
            switch (values.do) {
              case 'new': return back(store.addTimetable(event, values), day);
              case 'change': store.changeTimetable(event, t, values); return back(t, day);
              case 'copy': return back(store.copyTimetable(event, t), day);
              case 'remove': store.removeTimetable(event, t); return back('', day);
              case 'add': return back(t, store.addEntries(event, t, { ...values, days: Object.keys(values).filter((k) => k.startsWith('on_')).map((k) => k.slice(3)) }).day);
              case 'edit': return back(t, store.changeEntry(event, entry, { ...values, day: values.date }));
              case 'drop': store.removeEntry(event, entry); return back(t, day);
              case 'drop-alike': store.removeEntry(event, entry, true); return back(t, day);
              case 'tick': store.tickEntry(event, entry, values.done === '1'); return back(t, day);
              case 'crew-make': store.makeCrewLink(event, t); return back(t, day, '#crew');
              case 'crew-new': store.renewCrewLink(event, t); return back(t, day, '#crew');
              case 'crew-off': store.endCrewLink(event, t); return back(t, day, '#crew');
              default: return need(null);
            }
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return show(422, { t, day, by: values.by, typed: values, error: error.message });
          }
        }
        case 'GET m/access': {
          const event = need(store.eventByManageToken(id));
          return send(200, views.access({ event, arrived: letIn(event), links: { door: link(`/d/${event.door_token}`) } }));
        }
        case 'GET m/sales': {
          const event = need(store.eventByManageToken(id));
          return send(200, views.sales({ event, guests: store.guests(event.id), loose: store.looseMoney(event) }));
        }
        case 'GET m/preview': {
          const event = need(store.eventByManageToken(id));
          return send(200, views.eventPage({ event: store.preview(event), values: { size: 1, name: '', answers: {} }, preview: `/m/${id}` }));
        }
        case 'GET m/edit':
        case 'POST m/edit': {
          const event = need(store.eventByManageToken(id));
          const places = store.placesOf(me);
          const linked = places.find((p) => p.id === store.venueOf(event).place_id);
          const form = { places, template: templateById(event.template) ?? templateById('blank'), action: `/m/${id}/edit`, submit: 'Save changes', editing: true, back: { href: `/m/${id}`, label: 'Back to dashboard' } };
          if (!isPost) return send(200, views.eventForm({ ...form, values: { ...event, saved: linked?.token, tickets: event.tickets.map((t, i) => (i === 0 && !t.name ? { ...t, name: event.title } : t)) } }));
          const values = await readForm(req);
          values.tickets = readTickets(values);
          if (values.areas !== undefined) values.areas = listField(values.areas);
          if (values.holds !== undefined) values.holds = listField(values.holds);
          values.questions = readQuestions(values);
          try {
            const saved = store.updateEvent(event, values);
            const picked = places.find((p) => p.token === values.saved);
            if (values.saved !== undefined && picked?.id !== linked?.id) store.switchPlace(event, picked);
            const plan = (e) => JSON.stringify([e.place, e.about, e.after_info, e.contact, e.tickets.map((t) => [t.id, t.area, t.info, t.times.map((time) => [time.start, time.end, time.open])])]);
            const changed = plan(saved) !== plan(event);
            const times = (e) => JSON.stringify(e.loads.map((t) => [t.start, t.end]));
            return go(`/m/${id}?saved=${changed ? 'changed' : 'yes'}${times(saved) !== times(event) ? '&check=days' : ''}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.eventForm({ ...form, values: { ...values, tickets: showTickets(values.tickets) }, error: error.message, start: error.page }));
          }
        }
        case 'GET m/venue':
        case 'POST m/venue': {
          const event = need(store.eventByManageToken(id));
          const show = (status, more) => send(status, views.venue({ event, venue: store.venueOf(event), guests: store.guests(event.id), now: wallClock(now()), places: store.placesOf(me), ...more }));
          if (!isPost) return show(200, { saved: url.searchParams.get('saved'), tell: url.searchParams.has('moved') && TELL_GUESTS });
          const values = await readForm(req);
          values.contacts = readContacts(values);
          try {
            const after = store.saveVenue(event, values);
            const moved = after.place !== event.place && event.booked > 0 ? '&moved=yes' : '';
            if (values.remember !== '1') return go(`/m/${id}/venue?saved=yes${moved}`);
            if (!me) signIn(store.newOrganiser());
            store.savePlace(after, me);
            return go(`/m/${id}/venue?saved=place${moved}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return show(422, { venue: { ...store.venueOf(event), ...values, tasks: store.venueOf(event).tasks }, error: error.message });
          }
        }
        case 'POST m/task': {
          const event = need(store.eventByManageToken(id));
          const values = await readForm(req);
          if (values.add !== undefined) store.addTask(event, values.add);
          else if (values.remove) store.removeTask(event, values.id);
          else store.setTask(event, values.id, values.done === '1');
          return go(`/m/${id}/checklist`);
        }

        // Opening the link only shows a page. Nothing changes until the button is pressed.
        case 'GET me': {
          const owner = need(store.organiserByToken(id));
          if (owner.id === me?.id) return go('/');
          const count = (o) => ({ events: store.eventsOf(o).length, places: store.placesOf(o).length });
          return send(200, views.openHere({ token: id, theirs: count(owner), mine: count(me) }));
        }
        case 'POST me/open': {
          const owner = need(store.organiserByToken(id));
          if (me && me.id !== owner.id) store.joinOrganisers(me, owner);
          signIn(owner);
          if (demo) setCookies.push(sideCookie('organiser', req.secure));
          return go('/');
        }
        case 'POST me/renew':
          signIn(store.renewOrganiser(need(store.organiserByToken(id))));
          return go('/?renewed=yes#devices');
        case 'POST me/leave':
          need(store.organiserByToken(id));
          signIn(null);
          return go('/');

        // Not under /p/, because everything there is a private link to one venue.
        case 'GET new-venue':
          if (id) need(null);
          return send(200, views.place({ place: { areas: [{ capacity: 50 }], holds: [], contacts: [], access: [], tasks: [] } }));
        case 'POST new-venue': {
          if (id) need(null);
          const values = readPlace(await readForm(req));
          try {
            const { owner, place } = store.createPlace(me, values);
            if (!me) signIn(owner);
            return go(`/p/${place.token}?saved=new`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.place({ place: placeAgain(values), error: error.message }));
          }
        }
        case 'GET p':
          return send(200, views.place({ place: need(store.placeByToken(id)), saved: url.searchParams.get('saved') }));
        case 'POST p': {
          const place = need(store.placeByToken(id));
          const values = readPlace(await readForm(req));
          try {
            store.updatePlace(place, values);
            return go(`/p/${id}?saved=yes`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.place({ place: { ...place, ...placeAgain(values) }, error: error.message }));
          }
        }
        case 'POST p/remove':
          store.removePlace(need(store.placeByToken(id)));
          return go('/');

        case 'GET e': {
          const event = need(store.eventBySlug(id));
          // Nothing about a draft is shown until the organiser opens it.
          if (event.draft) return send(200, views.notYet());
          return send(200, views.eventPage({ event, values: { size: 1, name: person?.name ?? '', email: account?.email, phone: account?.email.endsWith(`@${DEMO_MAIL}`) ? '0400 000 000' : '', answers: {} }, person, logIn: !demo && !account, test: Boolean(payments), key: store.newKey() }));
        }
        case 'POST e/book': {
          const values = await readForm(req);
          values.answers = readAnswers(values);
          try {
            if (!demo && !account) {
              const { tickets } = need(store.eventBySlug(id));
              const wanted = tickets.length === 1 ? tickets[0] : tickets.find((t) => String(t.id) === values.ticket);
              if (wanted?.cents > 0) return go(`/login?as=guest&next=/e/${id}`);
            }
            const booking = need(store.book(id, values, person));
            if (booking.isOrder) return go(`/o/${booking.token}`);
            if (person && !booking.passedOn) store.keepTicket(person, booking);
            return go(`/t/${booking.token}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            const event = store.eventBySlug(id);
            if (event.draft) return send(422, views.notYet());
            return send(422, views.eventPage({ event, values: { ...values, size: Number(values.size) || 1 }, person, logIn: !demo && !account, test: Boolean(payments), error: error.message, key: store.newKey() }));
          }
        }

        // Someone on their way to paying. Card details are never typed here or sent to us.
        case 'GET o': {
          if (!payments) return showOrder(id);
          // Picks up a payment whose answer never reached us.
          return store.paymentOf(id)?.pay_state ? await afterPayPal(id) : showOrder(id);
        }
        // PayPal sends people back here. Coming here proves nothing, so we ask PayPal ourselves.
        case 'GET o/done':
          need(payments);
          return await afterPayPal(id);
        case 'POST o/pay': {
          // Only the demo can say something is paid just because a button was pressed.
          if (payments) {
            try {
              const to = await payments.start(id, link);
              if (!to) return go(`/o/${id}`);
              res.writeHead(303, { ...HEADERS, Location: to });
              return res.end();
            } catch (error) {
              if (error instanceof Problem) return showOrder(id, error.message);
              throw error;
            }
          }
          need(demo);
          const order = need(store.orderByToken(id));
          // Already paid, and maybe passed to a friend since, so don't put it back in this account.
          if (order.status === 'paid') return showOrder(id);
          if (order.status !== 'pending') return send(422, views.checkout({ order, demo: true }));
          const booking = need(store.completeOrder(id, { cents: order.cents }));
          if (person) store.keepTicket(person, booking);
          return go(`/t/${booking.token}`);
        }
        case 'POST o/cancel': {
          const order = need(store.orderByToken(id));
          try { await (payments ?? { cancel: store.cancelOrder }).cancel(id); } catch (error) {
            if (error instanceof Problem) return showOrder(id, error.message);
            throw error;
          }
          if (store.orderByToken(id).status === 'paid') return go(`/o/${id}`);
          return go(`/e/${order.event.slug}`);
        }

        case 'GET t':
          return passed ? send(410, views.passedOn(passed)) : showTicket(id);
        case 'POST t/pass':
        case 'POST t/unpass':
          // They may press a button on an old page after their friend has accepted.
          if (passed) return go(`/t/${id}`);
          try {
            need(action === 'pass' ? store.makePass(id) : store.cancelPass(id));
            return go(`/t/${id}#pass`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return showTicket(id, error.message);
          }
        // Under t, so the online demo also knows whose copy this link belongs to.
        case 'GET t/friend':
          return showPass(id);
        case 'POST t/friend': {
          const values = await readForm(req);
          values.answers = readAnswers(values);
          if (!demo && !person && store.passByToken(id)?.paid) return go(`/login?as=guest&next=/t/${id}/friend`);
          try {
            const accepted = store.acceptPass(id, values, person);
            return accepted ? go(`/t/${accepted.token}`) : showPass(id);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return showPass(id, { values, error: error.message });
          }
        }
        // The link is made when it is pressed, so nothing about a ticket is sent to Google before that.
        case 'GET t/wallet': {
          const booking = need(store.bookingByToken(id));
          need(wallet && !demo && booking.size > 0 && !booking.cancelled && !booking.event.finished);
          res.writeHead(303, { ...HEADERS, Location: wallet.link(booking, booking.cents > 0 && req.secure ? link(`/t/${id}`) : '') });
          return res.end();
        }
        case 'POST t/handback': {
          const values = await readForm(req);
          if (passed) return go(`/t/${id}`);
          try {
            need(store.handBack(id, values.count, values.from));
            return go(`/t/${id}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return showTicket(id, error.message);
          }
        }

        // One timetable, for crew without an account. A link that was replaced or turned off is simply not found.
        case 'GET c':
          return send(200, views.crew({ ...need(store.crewView(id)), path: `/c/${id}`, today: wallClock(now()), day: url.searchParams.get('day') }));
        case 'POST c/tick': {
          const seen = need(store.crewView(id));
          const { entry, done, day } = await readForm(req);
          try {
            store.crewTick(seen, entry, done === '1');
            return go(`/c/${id}${day ? `?${new URLSearchParams({ day })}` : ''}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.crew({ ...seen, path: `/c/${id}`, today: wallClock(now()), day, error: error.message }));
          }
        }

        case 'GET d':
          return send(200, views.door(need(store.eventByDoorToken(id))));
        case 'GET d/list':
        case 'POST d/arrive':
        case 'POST d/walkin': {
          wantsJson = true;
          const event = need(store.eventByDoorToken(id));
          if (isPost) {
            const values = await readForm(req);
            if (action === 'arrive') store.setArrived(event, values.id, values.time, values.arrived);
            else store.addWalkIn(event, values);
          }
          return json(200, store.doorList(event));
        }
      }
      need(null);
    } catch (error) {
      const known = error instanceof HttpError || error instanceof Problem;
      const status = error instanceof HttpError ? error.status : error instanceof Problem ? 422 : 500;
      if (!known) console.error(error);
      if (res.headersSent) return res.end();
      const text = known ? error.message : 'Something broke on our side. Please try again.';
      if (wantsJson) return json(status, { error: text });
      return send(status, views.message(status === 404 ? 'Nothing here' : 'That did not work', text));
    }
  };
}
