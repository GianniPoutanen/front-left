// Runs the online demo against a small stand-in for Cloudflare. It does not replace trying it in Cloudflare's own runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

registerHooks({
  resolve: (name, context, next) => (name === 'cloudflare:workers'
    ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true }
    : next(name, context)),
});
const { default: worker, Demo } = await import('../src/worker.js');

function storage() {
  let db = new DatabaseSync(':memory:');
  const run = (text, ...values) => {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT)/i.test(text)) throw new Error('Cloudflare does not allow this');
    if (!values.length && /;\s*\S/.test(text)) { db.exec(text); return []; }
    return db.prepare(text).all(...values);
  };
  return {
    alarm: null,
    sql: { exec: (...args) => { const rows = run(...args); return { toArray: () => rows, one: () => { assert.equal(rows.length, 1); return rows[0]; } }; } },
    transactionSync(work) {
      db.exec('BEGIN');
      try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    async deleteAll() { db.close(); db = new DatabaseSync(':memory:'); this.alarm = null; },
    async setAlarm(time) { this.alarm = time; },
  };
}

const cookiesOf = (answer) => answer.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

function cloudflare() {
  const kept = new Map(), awake = new Map();
  const env = { STARTS: { limit: async () => ({ success: true }) }, CHANGES: { limit: async () => ({ success: true }) } };
  env.DEMO = {
    getByName(name) {
      if (!kept.has(name)) kept.set(name, storage());
      if (!awake.has(name)) awake.set(name, new Demo({ storage: kept.get(name), blockConcurrencyWhile: (work) => work() }, env));
      return awake.get(name);
    },
  };
  const ask = (path, { cookie = '', body, ...headers } = {}) => {
    const request = new Request(`https://demo.example${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { host: 'demo.example', cookie, ...headers } });
    request.cf = { timezone: 'Australia/Brisbane' };
    return worker.fetch(request, env);
  };
  const start = async () => {
    const answer = await ask('/login', { body: { side: 'organiser' } });
    assert.equal(answer.status, 303);
    assert.match(answer.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Secure/);
    return cookiesOf(answer);
  };
  return { env, kept, awake, ask, start };
}
const pathOf = (page, pattern) => new URL(page.match(pattern)[1], 'https://demo.example').pathname;
const linkFor = async (cf, cookie, title) => {
  const home = await (await cf.ask('/', { cookie })).text();
  return home.match(new RegExp(`href="(/m/[^"]+)"[^>]*>(?:(?!</a>)[\\s\\S])*${title}`))[1];
};

test('nothing is made until the demo is started, and made-up links find nothing', async () => {
  const cf = cloudflare();
  assert.match(await (await cf.ask('/')).text(), /Log in as a guest/);
  assert.equal(cf.kept.size, 0);
  const wrong = await cf.ask(`/e/anything.${'a'.repeat(20)}`);
  assert.equal(wrong.status, 404);
  assert.match(await wrong.text(), /has ended/);
  assert.equal((await cf.ask('/e/anything')).status, 404);
  assert.equal((await cf.ask('/login', { body: { side: 'guest' }, 'sec-fetch-site': 'cross-site' })).status, 403);
});

test('each visitor has their own copy, and guests can book in it from another phone', async () => {
  const cf = cloudflare();
  const [ana, ben] = [await cf.start(), await cf.start()];
  const [hers, his] = [await linkFor(cf, ana, 'Loose Cables'), await linkFor(cf, ben, 'Loose Cables')];
  assert.notEqual(hers, his);
  const dashboard = await (await cf.ask(hers, { cookie: ana })).text();
  assert.match(dashboard, /https:\/\/demo\.example\/e\//);
  const guest = pathOf(dashboard, /value="(https:\/\/demo\.example\/e\/[^"]+)"/);
  const page = await (await cf.ask(guest)).text();
  assert.match(page, /Loose Cables/);
  assert.doesNotMatch(page, /Start again/, 'a guest is not the organiser');
  const fields = Object.fromEntries([...page.matchAll(/<input[^>]*>/g)].map(([tag]) => [tag.match(/name="([^"]*)"/)?.[1], tag.match(/value="([^"]*)"/)?.[1] ?? '']).filter(([name]) => name));
  const booked = await cf.ask(`${guest}/book`, { body: { ...fields, name: 'Robin', size: '2' } });
  assert.equal(booked.status, 303, await booked.clone().text());
  assert.match(await (await cf.ask(booked.headers.get('location'))).text(), /Robin/);
  assert.match(await (await cf.ask(hers, { cookie: ana })).text(), /Robin/);
  assert.doesNotMatch(await (await cf.ask(his, { cookie: ben })).text(), /Robin/);
});

test('a demo survives sleeping, starts again and wipes itself', async () => {
  const cf = cloudflare();
  let cookie = await cf.start();
  const old = await linkFor(cf, cookie, 'Open mic');
  cf.awake.clear();
  assert.equal((await cf.ask(old, { cookie })).status, 200);
  const again = await cf.ask('/reset', { cookie, body: { go: '1' } });
  assert.equal(again.status, 303);
  cookie = `${cookiesOf(again)}; side=organiser`;
  assert.equal((await cf.ask(old, { cookie })).status, 404);
  assert.equal((await cf.ask(await linkFor(cf, cookie, 'Open mic'), { cookie })).status, 200);
  const [name] = cf.kept.keys();
  assert.ok(cf.kept.get(name).alarm > Date.now() + 6 * 86_400_000);
  await cf.env.DEMO.getByName(name).alarm();
  assert.match(await (await cf.ask('/', { cookie })).text(), /has ended/);
  const fresh = await cf.ask('/login', { cookie, body: { side: 'guest' } });
  assert.match(await (await cf.ask('/', { cookie: cookiesOf(fresh) })).text(), /What's on, Casey/);
  assert.equal(cf.kept.size, 2, 'logging in again makes a new demo');
});

test('too many starts are turned away', async () => {
  const cf = cloudflare();
  cf.env.STARTS.limit = async () => ({ success: false });
  assert.equal((await cf.ask('/login', { body: { side: 'guest' } })).status, 429);
  assert.equal(cf.kept.size, 0);
});

test('swapping sides keeps the same demo', async () => {
  const cf = cloudflare();
  const cookie = await cf.start();
  const out = await cf.ask('/logout', { cookie, body: { go: '1' } });
  assert.match(out.headers.get('set-cookie'), /^side=;/);
  const demo = cookie.split('; ')[0];
  assert.match(await (await cf.ask('/', { cookie: demo })).text(), /Log in as a guest/);
  const back = await cf.ask('/login', { cookie: demo, body: { side: 'guest' } });
  assert.equal(cookiesOf(back), 'side=guest');
  assert.match(await (await cf.ask('/tickets', { cookie: `${demo}; side=guest` })).text(), /Open mic/);
  assert.equal(cf.kept.size, 1);
});
