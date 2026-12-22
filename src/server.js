import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openStore, Problem, wallClock } from './store.js';
import { templateById } from './templates.js';
import * as views from './views.js';

const publicFile = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url));
const TYPES = { 'style.css': 'text/css', 'app.js': 'text/javascript', 'door.js': 'text/javascript' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  // Private links live in the address, so never pass them on to other sites.
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

class HttpError extends Error { constructor(status, text) { super(text); this.status = status; } }

async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20_000) throw new HttpError(413, 'That was too much text.');
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

function checkSameSite(req) {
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

/** shareHost replaces "localhost" in links, so they also open on other phones. */
export function createApp(store, { shareHost = '' } = {}) {
  const files = Object.fromEntries(Object.keys(TYPES).map((name) => [name, publicFile(name)]));

  return createServer(async (req, res) => {
    const send = (status, body, headers = {}) => { res.writeHead(status, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', ...headers }); res.end(String(body)); };
    const json = (status, body) => send(status, JSON.stringify(body), { 'Content-Type': 'application/json' });
    const go = (to, headers = {}) => { res.writeHead(303, { ...HEADERS, Location: to, ...headers }); res.end(); };
    const need = (thing) => { if (!thing) throw new HttpError(404, 'We could not find that. Check the link is complete.'); return thing; };
    let wantsJson = false;

    try {
      const url = new URL(req.url, 'http://localhost');
      const [area = '', id = '', action = '', extra] = url.pathname.slice(1).split('/');
      if (extra !== undefined) need(null);
      const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : 'localhost';
      const linkHost = shareHost && /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? shareHost : host;
      const link = (path) => `http://${linkHost}${path}`;
      const isPost = req.method === 'POST';
      if (!isPost && req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'That is not something this page can do.');
      if (isPost) checkSameSite(req);
      const cookie = (req.headers.cookie ?? '').match(/(?:^|; )events=([\w.-]*)/)?.[1] ?? '';
      const myTokens = cookie.split('.').filter(Boolean).slice(0, 20);
      const route = `${isPost ? 'POST' : 'GET'} ${area}${action && `/${action}`}`;

      if (!isPost && TYPES[area] && !id) return send(200, files[area], { 'Content-Type': `${TYPES[area]}; charset=utf-8`, 'Cache-Control': 'no-cache' });

      switch (route) {
        case 'GET ':
          return send(200, views.home(myTokens.map(store.eventByManageToken).filter(Boolean)));

        case 'GET new': {
          const template = need(templateById(id));
          return send(200, views.eventForm({ template, action: `/new/${id}`, submit: 'Open bookings', back: { href: '/', label: 'Change type' },
            values: { ...template, starts_at: nextSaturdayEvening(new Date()), place: '', ask: Boolean(template.question) } }));
        }
        case 'POST new': {
          const template = need(templateById(id));
          const values = await readForm(req);
          try {
            const event = store.createEvent(template.id, values);
            const tokens = [event.manage_token, ...myTokens].slice(0, 20).join('.');
            return go(`/m/${event.manage_token}`, { 'Set-Cookie': `events=${tokens}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax` });
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.eventForm({ template, values, action: `/new/${id}`, submit: 'Open bookings', back: { href: '/', label: 'Change type' }, error: error.message }));
          }
        }

        case 'GET m': {
          const event = need(store.eventByManageToken(id));
          const notice = url.searchParams.get('saved') === 'changed' && event.booked > 0 ? 'Saved. People have already booked, and we don\'t send messages yet, so please tell them about the change.' : url.searchParams.has('saved') ? 'Saved.' : '';
          return send(200, views.manage({ event, guests: store.guests(event.id), notice,
            links: { guest: link(`/e/${event.slug}`), door: link(`/d/${event.door_token}`), manage: link(`/m/${event.manage_token}`) } }));
        }
        case 'GET m/edit':
        case 'POST m/edit': {
          const event = need(store.eventByManageToken(id));
          const form = { template: templateById(event.template) ?? templateById('blank'), action: `/m/${id}/edit`, submit: 'Save changes', back: { href: `/m/${id}`, label: 'Back to event' }, booked: event.booked };
          if (!isPost) return send(200, views.eventForm({ ...form, values: { ...event, ask: Boolean(event.question) } }));
          const values = await readForm(req);
          try {
            const saved = store.updateEvent(event, values);
            const changed = saved.starts_at !== event.starts_at || saved.place !== event.place;
            return go(`/m/${id}?saved=${changed ? 'changed' : 'yes'}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.eventForm({ ...form, values, error: error.message }));
          }
        }
        case 'POST m/open': {
          const event = need(store.eventByManageToken(id));
          store.setOpen(event, (await readForm(req)).open === '1');
          return go(`/m/${id}`);
        }

        case 'GET e':
          return send(200, views.eventPage({ event: need(store.eventBySlug(id)), values: { size: 1, name: '', answer: '' }, key: store.newKey() }));
        case 'POST e/book': {
          const values = await readForm(req);
          try {
            return go(`/t/${need(store.book(id, values)).token}`);
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            return send(422, views.eventPage({ event: need(store.eventBySlug(id)), values: { ...values, size: Number(values.size) || 1 }, error: error.message, key: store.newKey() }));
          }
        }

        case 'GET t':
          return send(200, views.ticket({ booking: need(store.bookingByToken(id)), link: link(`/t/${id}`) }));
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
            if (action === 'arrive') store.setArrived(event, values.id, values.arrived);
            else store.addWalkIn(event, values);
          }
          return json(200, { guests: store.guests(event.id), left: store.eventByDoorToken(id).left });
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
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const share = process.argv.includes('--share');
  const port = Number(process.env.PORT) || 3000;
  mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
  const store = openStore(process.env.DB_PATH || fileURLToPath(new URL('../data/app.db', import.meta.url)));
  const address = share && Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
  const shareHost = address ? `${address}:${port}` : '';
  createApp(store, { shareHost }).listen(port, share ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Open http://localhost:${port}`);
    if (shareHost) console.log(`On the same Wi-Fi: http://${shareHost}`);
  });
}
