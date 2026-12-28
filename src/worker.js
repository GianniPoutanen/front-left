// Runs the demo on Cloudflare. Each visitor gets their own Durable Object, which holds their copy of the sample events.
import { DurableObject } from 'cloudflare:workers';
import { randomBytes } from 'node:crypto';
import { HEADERS, HttpError, checkSameSite, createHandler, sideCookie } from './app.js';
import { createStore } from './store.js';
import { fillDemo } from './demo.js';
import { login } from './views.js';

const LASTS = 7 * 86_400_000;
const page = (status, body, headers = {}) => new Response(String(body), { status, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', ...headers } });
const go = (to, cookies = []) => new Response(null, { status: 303, headers: [...Object.entries({ ...HEADERS, Location: to }), ...cookies.map((c) => ['Set-Cookie', c])] });

/** Every link and the cookie end in the id of the demo they belong to. */
const demoIn = (text) => text.match(/\.([0-9a-f]{20})$/)?.[1];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [area, id = ''] = url.pathname.slice(1).split('/');
    const isPost = request.method === 'POST';
    const cookie = (request.headers.get('cookie') ?? '').match(/(?:^|; )demo=([\w.-]*)/)?.[1] ?? '';
    const mine = demoIn(cookie);
    // Logging in makes a demo, unless this browser already has one that is still going.
    const starting = isPost && url.pathname === '/login' && !(mine && await env.DEMO.getByName(mine).going());
    const from = request.headers.get('cf-connecting-ip') ?? 'local';

    if (isPost && !(await (starting ? env.STARTS : env.CHANGES).limit({ key: from })).success) {
      return starting ? page(429, login({ online: true, busy: true })) : new Response('Too many changes at once. Wait a minute and try again.', { status: 429 });
    }
    if (starting) {
      try { checkSameSite({ headers: Object.fromEntries(request.headers) }); } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        return new Response(error.message, { status: error.status });
      }
      if (Number(request.headers.get('content-length')) > 1000) return new Response('That was too much text.', { status: 413 });
      const side = new URLSearchParams(await request.text()).get('side') === 'organiser' ? 'organiser' : 'guest';
      const demo = randomBytes(10).toString('hex');
      const token = await env.DEMO.getByName(demo).start(demo, request.cf?.timezone);
      const secure = url.protocol === 'https:';
      return go('/', [`demo=${token}; Path=/; Max-Age=${LASTS / 1000}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`, sideCookie(side, secure)]);
    }

    const isLink = ['e', 'm', 'd', 'c', 't', 'o', 'p', 'me'].includes(area);
    const demo = isLink ? demoIn(id) : mine;
    if (demo) return env.DEMO.getByName(demo).fetch(request);
    if (url.pathname === '/') return page(200, login({ online: true }));
    return isLink ? page(404, login({ online: true, ended: true })) : go('/');
  },
};

export class Demo extends DurableObject {
  #handle = null;

  constructor(ctx, env) {
    super(ctx, env);
    // A made-up link must not create anything, so only look for a demo here.
    const [found] = ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'demo'").toArray();
    if (!found) return;
    const { id, zone } = ctx.storage.sql.exec('SELECT id, zone FROM demo').one();
    this.#use(this.#open(id, clockIn(zone)), id, zone);
  }

  /** Whether this demo has been started and not wiped yet. */
  going() { return Boolean(this.#handle); }

  /** Makes the sample events, with dates that suit the visitor's own time zone. */
  async start(id, zone) {
    const store = await this.#fresh(id, zone);
    this.#use(store, id, zone);
    return store.firstOrganiser().token;
  }

  #fresh(id, zone) {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.ctx.storage.deleteAll();
      const store = fillDemo((clock) => this.#open(id, clock), clockIn(zone));
      this.ctx.storage.sql.exec('CREATE TABLE demo (id TEXT, zone TEXT)');
      this.ctx.storage.sql.exec('INSERT INTO demo VALUES (?, ?)', id, zone ?? 'UTC');
      await this.ctx.storage.setAlarm(Date.now() + LASTS);
      return store;
    });
  }

  #use(store, id, zone) {
    this.#handle = createHandler(store, { online: true, now: clockIn(zone), demo: () => this.#fresh(id, zone) });
  }

  #open(id, clock) {
    const { sql } = this.ctx.storage;
    return createStore({
      exec: (text) => { sql.exec(text); },
      prepare: (text) => ({
        get: (...values) => sql.exec(text, ...values).toArray()[0],
        all: (...values) => sql.exec(text, ...values).toArray(),
        run: (...values) => {
          sql.exec(text, ...values);
          return { get lastInsertRowid() { return sql.exec('SELECT last_insert_rowid() AS id').one().id; } };
        },
      }),
      transaction: (work) => this.ctx.storage.transactionSync(work),
      close: () => {},
    }, clock, { suffix: `.${id}`, payments: true });
  }

  async fetch(request) {
    if (!this.#handle) return page(404, login({ online: true, ended: true }), { 'Set-Cookie': 'demo=; Path=/; Max-Age=0' });
    const url = new URL(request.url);
    const req = { method: request.method, url: url.pathname + url.search, headers: Object.fromEntries(request.headers), secure: url.protocol === 'https:', [Symbol.asyncIterator]: () => (request.body ?? new Blob([]).stream())[Symbol.asyncIterator]() };
    let status = 200, body = null;
    const headers = new Headers();
    await this.#handle(req, {
      headersSent: false,
      writeHead(code, values) {
        status = code;
        this.headersSent = true;
        for (const [name, value] of Object.entries(values)) for (const one of [value].flat()) headers.append(name, one);
      },
      end(text = null) { body = text; },
    });
    return new Response(body, { status, headers });
  }

  async alarm() {
    this.#handle = null;
    await this.ctx.storage.deleteAll();
  }
}

/** Cloudflare's clock is always UTC. This gives a date whose hours and minutes read as they would for the visitor. */
function clockIn(zone) {
  let format;
  const options = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' };
  try { format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: zone ?? 'UTC' }); } catch { format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }); }
  return () => {
    const part = Object.fromEntries(format.formatToParts(new Date()).map((p) => [p.type, Number(p.value)]));
    return new Date(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  };
}
