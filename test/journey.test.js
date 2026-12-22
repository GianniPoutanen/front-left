import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openStore, Problem } from '../src/store.js';
import { createApp } from '../src/server.js';

let clock = new Date(2027, 0, 10, 12, 0);
const store = openStore(':memory:', () => clock);
const server = createApp(store);
let base;
before(async () => { await new Promise((done) => server.listen(0, '127.0.0.1', done)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); server.closeAllConnections(); store.close(); });

const details = { title: 'Trivia', starts_at: '2027-02-20T19:00', place: 'Bowls club', about: '', ask: '1', question: 'Team name', capacity: '10' };
const make = (more = {}) => store.createEvent('trivia', { ...details, ...more });
const get = (path, headers) => fetch(base + path, { headers, redirect: 'manual' });
const post = (path, body, headers) => fetch(base + path, { method: 'POST', body: new URLSearchParams(body), headers, redirect: 'manual' });
const problem = (pattern) => (error) => error instanceof Problem && pattern.test(error.message);

test('the whole journey: create, share, book, check in', async () => {
  assert.match(await (await get('/')).text(), /Trivia night/);
  const form = await (await get('/new/trivia')).text();
  assert.match(form, /name="starts_at"/);

  const created = await post('/new/trivia', details);
  assert.equal(created.status, 303);
  const managePath = created.headers.get('location');
  const cookie = created.headers.get('set-cookie').split(';')[0];
  const managePage = await (await get(managePath)).text();
  const guestPath = managePage.match(/value="http:\/\/[^/]+(\/e\/[^"]+)"/)[1];
  const doorPath = managePage.match(/value="http:\/\/[^/]+(\/d\/[^"]+)"/)[1];
  assert.match(await (await get('/', { cookie })).text(), /Your events/);

  const guestPage = await (await get(guestPath)).text();
  assert.ok(!guestPage.includes(managePath) && !guestPage.includes(doorPath), 'guests never see private links');
  const booked = await post(`${guestPath}/book`, { name: 'Sam', size: '3', answer: 'Quizzy Rascals', key: 'one' });
  assert.equal(booked.status, 303);
  assert.match(await (await get(booked.headers.get('location'))).text(), /You&#39;re in, Sam|You're in, Sam/);
  assert.match(await (await get(managePath)).text(), /Quizzy Rascals/);

  let list = await (await get(`${doorPath}/list`)).json();
  assert.deepEqual([list.guests[0].name, list.guests[0].size, list.left], ['Sam', 3, 7]);
  list = await (await post(`${doorPath}/arrive`, { id: list.guests[0].id, arrived: 2 })).json();
  assert.equal(list.guests[0].arrived, 2);
  list = await (await post(`${doorPath}/walkin`, { key: 'walk' })).json();
  assert.equal(list.left, 6);
});

test('never sells more places than there are', () => {
  const event = make({ capacity: '3' });
  store.book(event.slug, { name: 'A', size: 2 });
  assert.throws(() => store.book(event.slug, { name: 'B', size: 2 }), problem(/Only 1 place is left/));
  store.book(event.slug, { name: 'C', size: 1 });
  assert.throws(() => store.book(event.slug, { name: 'D', size: 1 }), problem(/filled up/));
  assert.throws(() => store.addWalkIn(event, {}), problem(/Full/));
  assert.equal(store.eventBySlug(event.slug).left, 0);
});

test('a crowd booking at once still fits', async () => {
  const event = make({ capacity: '5' });
  const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => post(`/e/${event.slug}/book`, { name: `G${i}`, size: '1', key: `crowd${i}` })));
  assert.equal(replies.filter((r) => r.status === 303).length, 5);
  assert.equal(store.eventBySlug(event.slug).booked, 5);
});

test('sending the same form twice books once', () => {
  const event = make();
  const first = store.book(event.slug, { name: 'A', size: 2, key: 'same' });
  assert.equal(store.book(event.slug, { name: 'A', size: 2, key: 'same' }).token, first.token);
  store.addWalkIn(event, { key: 'w' }); store.addWalkIn(event, { key: 'w' });
  assert.equal(store.eventBySlug(event.slug).booked, 3);
});

test('handing back frees places, once', () => {
  const event = make();
  const { token } = store.book(event.slug, { name: 'A', size: 3 });
  assert.equal(store.handBack(token, 1, 3).size, 2);
  assert.throws(() => store.handBack(token, 1, 3), problem(/already changed/));
  store.setArrived(event, store.guests(event.id)[0].id, 1);
  assert.throws(() => store.handBack(token, 1, 2), problem(/already inside/));
  assert.equal(store.eventBySlug(event.slug).booked, 2);
});

test('the door cannot touch another event or let in too many', () => {
  const mine = make(); const other = make();
  store.book(other.slug, { name: 'A', size: 2 });
  const [guest] = store.guests(other.id);
  assert.throws(() => store.setArrived(mine, guest.id, 1), problem(/changed/));
  assert.throws(() => store.setArrived(other, guest.id, 3), problem(/changed/));
  assert.throws(() => store.setArrived(other, guest.id, 'lots'), problem(/changed/));
});

test('undoing a walk-in frees the place', () => {
  const event = make({ capacity: '1' });
  store.addWalkIn(event, {});
  store.setArrived(event, store.guests(event.id)[0].id, 0);
  assert.equal(store.eventBySlug(event.slug).left, 1);
  assert.equal(store.guests(event.id).length, 0);
});

test('bookings stop when paused or started, but the door still works', () => {
  const event = make();
  store.setOpen(event, false);
  assert.throws(() => store.book(event.slug, { name: 'A', size: 1 }), problem(/closed/));
  store.setOpen(event, true);
  const before = clock;
  clock = new Date(2027, 1, 20, 19, 1);
  assert.throws(() => store.book(event.slug, { name: 'A', size: 1 }), problem(/closed/));
  store.addWalkIn(event, {});
  clock = before;
  assert.equal(store.eventBySlug(event.slug).booked, 1);
});

test('bad details are explained and nothing is saved', async () => {
  for (const [change, words] of [[{ title: ' ' }, /name/], [{ starts_at: '2027-02-31T19:00' }, /date/], [{ starts_at: '2020-01-01T19:00' }, /already gone/], [{ place: '' }, /where/], [{ capacity: '0' }, /between/], [{ capacity: '1.5' }, /between/], [{ question: '' }, /question/]])
    assert.throws(() => make(change), problem(words));
  const reply = await post('/new/trivia', { ...details, place: '' });
  assert.equal(reply.status, 422);
  assert.match(await reply.text(), /value="Trivia"/, 'keeps what they typed');
  const event = make();
  store.book(event.slug, { name: 'A', size: 4 });
  assert.throws(() => store.updateEvent(event, { ...details, capacity: '3' }), problem(/already booked/));
});

test('text from people is never treated as code', async () => {
  const event = make({ title: '<script>alert(1)</script>', about: '"><img src=x onerror=1>' });
  const page = await (await get(`/e/${event.slug}`)).text();
  assert.ok(!page.includes('<script>alert') && !page.includes('<img src=x'));
});

test('other sites cannot send forms, and wrong links find nothing', async () => {
  const event = make();
  assert.equal((await post(`/e/${event.slug}/book`, { name: 'A', size: 1 }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(`/e/${event.slug}/book`, { name: 'A', size: 1 }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  for (const path of ['/m/nope', '/d/nope', '/d/nope/list', '/t/nope', '/e/nope', '/new/nope', '/what', `/m/${event.door_token}`, `/e/${event.slug}/x/y`]) assert.equal((await get(path)).status, 404, path);
  assert.equal((await post(`/e/${event.slug}/book`, { name: 'x'.repeat(30_000) })).status, 413);
});

test('shared links use an address other phones can open', async () => {
  const shared = createApp(store, { shareHost: '192.168.1.20:3000' });
  await new Promise((done) => shared.listen(0, '127.0.0.1', done));
  const event = make();
  const page = await (await fetch(`http://127.0.0.1:${shared.address().port}/m/${event.manage_token}`)).text();
  assert.match(page, new RegExp(`value="http://192.168.1.20:3000/e/${event.slug}"`));
  shared.close(); shared.closeAllConnections();
});
