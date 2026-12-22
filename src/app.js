// Every page and form. Runs the same on Node and on Cloudflare.
import { Problem, wallClock } from './store.js';
import { templateById } from './templates.js';
import * as views from './views.js';

export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  // Private links live in the address, so never pass them on to other sites.
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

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
    const [, t, field, s, part] = key.match(/^t(\d{1,2})_(?:(id|name|places)|s(\d{1,2})_(id|start|end|open))$/) ?? [];
    if (t === undefined) continue;
    const ticket = (tickets[t] ??= { times: [] });
    if (field) ticket[field] = value;
    else (ticket.times[s] ??= {})[part] = value;
  }
  return tickets.filter(Boolean).map((t) => ({ ...t, times: t.times.filter(Boolean) }));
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

const TELL_GUESTS = "Saved. People have already booked, and we don't send messages yet, so they will only see the change if they open their ticket again. Please tell them about it.";

/**
 * Gives back a function that answers one request, in the style of node:http.
 * files are the public files to serve, if nothing else does.
 * shareHost replaces "localhost" in links, so they also open on other phones.
 * demo makes a fresh set of sample events, for starting again.
 * online means each visitor has their own demo, and only the browser that started it is the organiser.
 */
export function createHandler(store, { files = {}, shareHost = '', demo, online = false, now = () => new Date() } = {}) {
  // Its own cookie, so trying the demo never loses someone's real events on the same computer.
  const ME = demo ? 'demo' : 'me';

  return async (req, res) => {
    let me = null, side = '';
    const send = (status, body, headers = {}) => { res.writeHead(status, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', ...cookies(), ...headers }); res.end(strip(String(body))); };
    const json = (status, body) => send(status, JSON.stringify(body), { 'Content-Type': 'application/json' });
    const go = (to) => { res.writeHead(303, { ...HEADERS, ...cookies(), Location: to }); res.end(); };
    const need = (thing) => { if (!thing) throw new HttpError(404, 'We could not find that. Check the link is complete.'); return thing; };
    let wantsJson = false;
    const strip = (body) => (demo ? body.replace(/<body[^>]*>/, (tag) => `${tag}<div class="demo"><span><strong>Demo.</strong> Everything here is made up.${online ? ' Please don\'t enter real details. It is wiped after 7 days.' : ''}</span>${req.url === '/' && me ? '<form method="post" action="/reset"><button>Start again</button></form>' : ''}</div>${side ? views.sideNav(side, req.url.split('?')[0]) : ''}`) : body);
    let setCookies = [];
    const cookies = () => (setCookies.length ? { 'Set-Cookie': setCookies } : {});

    try {
      const url = new URL(req.url, 'http://localhost');
      const [area = '', id = '', action = '', extra] = url.pathname.slice(1).split('/');
      if (extra !== undefined) need(null);
      const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : 'localhost';
      const linkHost = shareHost && /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? shareHost : host;
      const link = (path) => `${req.secure ? 'https' : 'http'}://${linkHost}${path}`;
      const isPost = req.method === 'POST';
      if (!isPost && req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'That is not something this page can do.');
      if (isPost) checkSameSite(req);
      const cookie = (name) => (req.headers.cookie ?? '').match(new RegExp(`(?:^|; )${name}=([\\w.-]*)`))?.[1] ?? '';
      const route = `${isPost ? 'POST' : 'GET'} ${area}${action && `/${action}`}`;

      if (!isPost && Object.hasOwn(files, area) && !id) return send(200, files[area].body, { 'Content-Type': `${files[area].type}; charset=utf-8`, 'Cache-Control': 'no-cache' });

      me = store.organiserByToken(cookie(ME)) ?? (demo && !online ? store.firstOrganiser() : null);
      const signIn = (organiser) => {
        me = organiser;
        setCookies = [`${ME}=${organiser?.token ?? ''}; Path=/; Max-Age=${organiser ? 31536000 : 0}; HttpOnly; SameSite=Lax${req.secure ? '; Secure' : ''}`];
      };
      // Older versions kept lists in these cookies. Move them over once, then clear them.
      if (!demo && ['', 'new', 'm'].includes(area) && (cookie('events') || cookie('places'))) {
        const owner = store.adopt(me, cookie('events').split('.'), cookie('places').split('.'));
        if (owner && owner.id !== me?.id) signIn(owner);
        setCookies.push('events=; Path=/; Max-Age=0', 'places=; Path=/; Max-Age=0');
      }

      // The demo has two sides. Someone who only has a link to one event is on neither.
      side = demo && me && ['guest', 'organiser'].includes(cookie('side')) ? cookie('side') : '';
      const person = side === 'guest' ? store.firstPerson() : null;
      if (demo && side !== 'organiser') {
        if (route === 'GET ') return send(200, person ? views.whatsOn({ person, events: store.whatsOn() }) : views.login({ online }));
        if (area === 'new') return go('/');
      }

      switch (route) {
        case 'GET ':
          return send(200, views.home({ events: store.eventsOf(me), places: store.placesOf(me), link: me && link(`/me/${me.token}`), renewed: url.searchParams.has('renewed') }));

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
          return person ? send(200, views.yourTickets({ tickets: store.ticketsFor(person) })) : go('/');

        case 'POST reset': {
          need(demo && me);
          const old = store;
          store = await demo();
          old.close();
          if (online) signIn(store.firstOrganiser());
          return go('/');
        }

        case 'GET new': {
          const template = need(templateById(id));
          return send(200, views.eventForm({ template, places: store.placesOf(me), action: `/new/${id}`, submit: 'Save and check it', back: { href: '/', label: 'Change type' },
            values: { ...template, tickets: [{ name: template.title, places: template.capacity, times: [{ start: nextSaturdayEvening(now()), end: '22:00' }] }], place: '' } }));
        }
        case 'POST new': {
          const template = need(templateById(id));
          const values = await readForm(req);
          values.tickets = readTickets(values);
          values.questions = readQuestions(values);
          try {
            const event = store.createEvent(template.id, { ...values, tasks: template.tasks }, me);
            if (!me) signIn(store.adopt(null, [event.manage_token], []));
            return go(`/m/${event.manage_token}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.eventForm({ template, places: store.placesOf(me), values: { ...values, tickets: showTickets(values.tickets) }, action: `/new/${id}`, submit: 'Save and check it', back: { href: '/', label: 'Change type' }, error: error.message, start: error.page }));
          }
        }

        // Opening bookings can fail, and then the dashboard comes back saying why.
        case 'GET m':
        case 'POST m/open': {
          const event = need(store.eventByManageToken(id));
          const show = (status, more) => send(status, views.manage({ event, guests: store.guests(event.id), venue: store.venueOf(event),
            links: { guest: link(`/e/${event.slug}`), door: link(`/d/${event.door_token}`), manage: link(`/m/${event.manage_token}`) }, ...more }));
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
          return show(200, { notice: saved === 'opened' ? 'Bookings are open. Share the link for guests to get started.' : saved === 'changed' && event.booked > 0 ? TELL_GUESTS : saved ? 'Saved.' : '' });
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
          values.questions = readQuestions(values);
          try {
            const saved = store.updateEvent(event, values);
            const picked = places.find((p) => p.token === values.saved);
            if (values.saved !== undefined && picked?.id !== linked?.id) store.switchPlace(event, picked);
            const plan = (e) => JSON.stringify([e.place, e.about, e.after_info, e.contact, e.tickets.map((t) => [t.id, t.times.map((time) => [time.start, time.end, time.open])])]);
            const changed = plan(saved) !== plan(event);
            return go(`/m/${id}?saved=${changed ? 'changed' : 'yes'}`);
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
          return go(values.from === 'dashboard' ? `/m/${id}#venue` : `/m/${id}/venue#tasks`);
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

        case 'GET p':
          return send(200, views.place({ place: need(store.placeByToken(id)), saved: url.searchParams.has('saved') }));
        case 'POST p': {
          const place = need(store.placeByToken(id));
          const values = await readForm(req);
          try {
            store.updatePlace(place, values);
            return go(`/p/${id}?saved=yes`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.place({ place: { ...place, ...values, tasks: String(values.tasks ?? '').split('\n') }, error: error.message }));
          }
        }
        case 'POST p/remove':
          store.removePlace(need(store.placeByToken(id)));
          return go('/');

        case 'GET e': {
          const event = need(store.eventBySlug(id));
          // Nothing about a draft is shown until the organiser opens it.
          if (event.draft) return send(200, views.notYet());
          return send(200, views.eventPage({ event, values: { size: 1, name: person?.name ?? '', answers: {} }, person, key: store.newKey() }));
        }
        case 'POST e/book': {
          const values = await readForm(req);
          values.answers = readAnswers(values);
          try {
            const booking = need(store.book(id, values));
            if (person) store.keepTicket(person, booking);
            return go(`/t/${booking.token}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            const event = store.eventBySlug(id);
            if (event.draft) return send(422, views.notYet());
            return send(422, views.eventPage({ event, values: { ...values, size: Number(values.size) || 1 }, person, error: error.message, key: store.newKey() }));
          }
        }

        case 'GET t':
          return send(200, views.ticket({ booking: need(store.bookingByToken(id)), link: link(`/t/${id}`), kept: person && store.ticketsFor(person).some((b) => b.token === id) }));
        case 'POST t/handback': {
          const values = await readForm(req);
          try {
            need(store.handBack(id, values.count, values.from));
            return go(`/t/${id}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.ticket({ booking: need(store.bookingByToken(id)), link: link(`/t/${id}`), error: error.message }));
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
