import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { accessNotes, finish, openFinish, peak, spanText, summary, warnings } from '../public/schedule.js';
import { Problem } from '../src/store.js';
import { openDemo, openStore } from '../src/local.js';
import { createApp } from '../src/server.js';
import { createSeal, newKey } from '../src/seal.js';
import { createWallet } from '../src/wallet.js';
import { createPayPal } from '../src/paypal.js';
import { createPayments } from '../src/payments.js';
import { MAX_ENTRIES, MAX_TIMETABLES, daysOf } from '../src/timetables.js';

let clock = new Date(2027, 0, 10, 12, 0);
const key = newKey();
const store = openStore(':memory:', () => clock, { key });
const server = createApp(store);
let base, session;
before(async () => { await new Promise((done) => server.listen(0, '127.0.0.1', done)); base = `http://127.0.0.1:${server.address().port}`; session = await signUp('org@example.com'); });
after(() => { server.close(); server.closeAllConnections(); store.close(); });

const details = { title: 'Trivia', place: 'Bowls club', about: '', capacity: '10' };
const formTimes = { t0_s0_start: '2027-02-20T19:00', t0_s0_end: '22:00' };
const at = (start, end) => ({ start: start.length > 5 ? start : `2027-02-20T${start}`, end });
const ticket = (name, places, ...times) => ({ name, places, times });
const draft = (more = {}) => store.createEvent('trivia', { tickets: [ticket('', '', at('19:00', '22:00'))], ...details, ...more });
const make = (more) => { const event = draft(more); store.setOpen(event, true); return store.eventBySlug(event.slug); };
const ids = (event) => event.tickets.map((t) => ({ ...t, times: t.times.map((x) => ({ id: x.id, start: x.start, end: x.end.slice(11), open: x.open })) }));
// Asks as an organiser who is logged in, unless other cookies are given.
const get = (path, headers) => fetch(base + path, { headers: { cookie: session, ...headers }, redirect: 'manual' });
const post = (path, body, headers) => fetch(base + path, { method: 'POST', body: new URLSearchParams(body), headers: { cookie: session ?? '', ...headers }, redirect: 'manual' });
const PASSWORD = 'violet kettle parade';
const loginCookie = (reply) => reply.headers.getSetCookie().find((c) => /^login=[^;]/.test(c))?.split(';')[0];
async function signUp(email, name = 'Org') {
  const reply = await post('/signup', { name, email, password: PASSWORD }, { cookie: '' });
  assert.equal(reply.status, 200);
  return loginCookie(reply);
}
const arrive = (event, n, on = event, row = store.doorList(on).guests[0]) => store.setArrived(event, row.id, row.time, n);
const problem = (pattern) => (error) => error instanceof Problem && pattern.test(error.message);

test('the whole journey: create, share, book, check in', async () => {
  assert.match(await (await get('/new')).text(), /Trivia night/);
  const form = await (await get('/new/trivia')).text();
  assert.match(form, /name="t0_s0_start"/);

  const created = await post('/new/trivia', { ...details, ...formTimes, q0_text: 'Team name', q0_door: '1', q1_text: 'Phone number', q1_required: '1' });
  assert.equal(created.status, 303);
  const managePath = created.headers.get('location');
  await post(`${managePath}/open`, { open: '1' });
  const managePage = await (await get(managePath)).text();
  const guestPath = managePage.match(/value="http:\/\/[^/]+(\/e\/[^"]+)"/)[1];
  const doorPath = (await (await get(`${managePath}/access`)).text()).match(/value="http:\/\/[^/]+(\/d\/[^"]+)"/)[1];
  assert.match(await (await get('/')).text(), /Your events/);

  const guestPage = await (await get(guestPath)).text();
  assert.ok(!guestPage.includes(managePath) && !guestPage.includes(doorPath), 'guests never see private links');
  const [team, phone] = [...guestPage.matchAll(/name="(answer_\d+)"/g)].map((m) => m[1]);
  const missed = await post(`${guestPath}/book`, { name: 'Sam', size: '3', [team]: 'Quizzy Rascals', key: 'one' });
  assert.equal(missed.status, 422);
  const missedPage = await missed.text();
  assert.match(missedPage, /Please answer &quot;Phone number&quot;/);
  assert.match(missedPage, /value="Quizzy Rascals"/, 'keeps the other answers');
  const booked = await post(`${guestPath}/book`, { name: 'Sam', size: '3', [team]: 'Quizzy Rascals', [phone]: '555 0100', key: 'one' });
  assert.equal(booked.status, 303);
  assert.match(await (await get(booked.headers.get('location'))).text(), /You&#39;re in, Sam|You're in, Sam/);
  assert.match(await (await get(`${managePath}/sales`)).text(), /Quizzy Rascals/);

  let list = await (await get(`${doorPath}/list`)).json();
  assert.equal(list.guests[0].answer, 'Quizzy Rascals', 'the door never gets the phone number');
  assert.deepEqual([list.guests[0].name, list.guests[0].size, list.sessions[0].tickets[0].left], ['Sam', 3, 7]);
  list = await (await post(`${doorPath}/arrive`, { id: list.guests[0].id, time: list.guests[0].time, arrived: 2 })).json();
  assert.equal(list.guests[0].arrived, 2);
  list = await (await post(`${doorPath}/walkin`, { key: 'walk' })).json();
  assert.equal(list.sessions[0].tickets[0].left, 6);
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
  arrive(event, 1);
  assert.throws(() => store.handBack(token, 1, 2), problem(/already inside/));
  assert.equal(store.eventBySlug(event.slug).booked, 2);
});

test('the door cannot touch another event or let in too many', () => {
  const mine = make(); const other = make();
  store.book(other.slug, { name: 'A', size: 2 });
  assert.throws(() => arrive(mine, 1, other), problem(/changed/));
  assert.throws(() => arrive(other, 3), problem(/changed/));
  assert.throws(() => arrive(other, 'lots'), problem(/changed/));
});

test('undoing a walk-in frees the place', () => {
  const event = make({ capacity: '1' });
  store.addWalkIn(event, {});
  arrive(event, 0);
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
  for (const [change, words] of [[{ title: ' ' }, /name/], [{ tickets: [] }, /date/], [{ tickets: [ticket('', '', at('2027-02-31T19:00', '20:00'))] }, /date/], [{ tickets: [ticket('', '', at('2020-01-01T19:00', '20:00'))] }, /already gone/], [{ tickets: [ticket('', '', at('19:00', ''))] }, /finish/], [{ tickets: [ticket('', '', at('19:00', '19:00'))] }, /different/], [{ tickets: [ticket('', '', at('19:00', '21:00'), at('20:00', '22:00'))] }, /overlap/], [{ tickets: [ticket('A', 5, at('19:00', '21:00')), ticket('a', 5, at('19:00', '21:00'))] }, /look the same/], [{ tickets: [ticket('A', 5, at('19:00', '21:00')), ticket('B', '', at('19:00', '21:00'))] }, /how many places/], [{ place: '' }, /where/], [{ capacity: '0' }, /between/], [{ capacity: '1.5' }, /between/], [{ questions: [{ text: ' ' }] }, /question/], [{ questions: Array(6).fill({ text: 'Q' }) }, /5 questions/]])
    assert.throws(() => make(change), problem(words));
  const reply = await post('/new/trivia', { ...details, ...formTimes, place: '' });
  assert.equal(reply.status, 422);
  assert.match(await reply.text(), /value="Trivia"/, 'keeps what they typed');
  const event = make();
  store.book(event.slug, { name: 'A', size: 4 });
  assert.throws(() => store.updateEvent(event, { ...details, tickets: ids(event), capacity: '3' }), problem(/already booked/));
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
  assert.equal((await post(`/e/${event.slug}/book`, { name: 'x'.repeat(70_000) })).status, 413);
});

test('shared links use an address other phones can open', async () => {
  const shared = createApp(store, { shareHost: '192.168.1.20:3000' });
  await new Promise((done) => shared.listen(0, '127.0.0.1', done));
  const event = make();
  const page = await (await fetch(`http://127.0.0.1:${shared.address().port}/m/${event.manage_token}`)).text();
  assert.match(page, new RegExp(`value="http://192.168.1.20:3000/e/${event.slug}"`));
  shared.close(); shared.closeAllConnections();
});

test('overlapping sessions share the room, and sessions that only touch do not', () => {
  const event = make({ capacity: '10', tickets: [ticket('Early', 10, at('17:00', '19:00')), ticket('Middle', 10, at('18:00', '20:00')), ticket('Late', 10, at('19:00', '21:00'))] });
  const [early, middle, late] = event.tickets;
  store.book(event.slug, { name: 'A', size: 7, ticket: early.id });
  assert.throws(() => store.book(event.slug, { name: 'B', size: 4, ticket: middle.id }), problem(/Only 3 places/));
  store.book(event.slug, { name: 'C', size: 8, ticket: late.id });
  assert.deepEqual(store.eventBySlug(event.slug).tickets.map((t) => t.left), [3, 2, 2], 'middle is held back by the busier side');
  assert.throws(() => store.book(event.slug, { name: 'D', size: 1 }), problem(/Pick which one/));
});

test('a weekend pass takes a place on every day', () => {
  const sat = at('2027-02-20T10:00', '17:00'); const sun = at('2027-02-21T10:00', '17:00');
  const event = make({ capacity: '10', tickets: [ticket('Weekend', 10, sat, sun), ticket('Sunday', 10, sun)] });
  const [weekend, sunday] = event.tickets;
  store.book(event.slug, { name: 'A', size: 6, ticket: weekend.id });
  store.book(event.slug, { name: 'B', size: 3, ticket: sunday.id });
  assert.equal(store.eventBySlug(event.slug).tickets[0].left, 1);

  // Arriving on Saturday does not mark anyone as there on Sunday.
  const saturdayRow = store.doorList(event).guests.find((g) => g.name === 'A' && g.time === weekend.times[0].id);
  store.setArrived(event, saturdayRow.id, saturdayRow.time, 6);
  const list = store.doorList(event);
  assert.deepEqual(list.guests.filter((g) => g.name === 'A').map((g) => g.arrived).sort(), [0, 6]);
  assert.equal(list.sessions.length, 2);

  // A walk-in on Saturday only takes a Saturday place.
  store.addWalkIn(event, { time: weekend.times[0].id });
  const after = store.eventBySlug(event.slug).tickets[0];
  assert.deepEqual(after.times.map((t) => t.left), [3, 1]);
});

test('each night closes when it starts, not the whole run', () => {
  const event = make({ tickets: [ticket('', 10, at('2027-02-20T19:00', '21:00')), ticket('', 10, at('2027-02-21T19:00', '21:00'))] });
  const before = clock;
  clock = new Date(2027, 1, 20, 21, 30);
  const [first, second] = event.tickets;
  assert.throws(() => store.book(event.slug, { name: 'A', size: 1, ticket: first.id }), problem(/closed for that one/));
  store.book(event.slug, { name: 'A', size: 1, ticket: second.id });
  assert.throws(() => store.addWalkIn(event, { time: first.times[0].id }), problem(/finished/));
  assert.match(store.doorList(event).current, /^2027-02-21/, 'the door opens on the next night');
  clock = before;
});

test('changes cannot strand people who have booked', () => {
  const tickets = [ticket('Early', 10, at('17:00', '18:00')), ticket('Late', 10, at('19:00', '20:00'))];
  let event = make({ tickets });
  store.book(event.slug, { name: 'A', size: 6, ticket: event.tickets[0].id });
  store.book(event.slug, { name: 'B', size: 6, ticket: event.tickets[1].id });
  const save = (change) => { const copy = ids(event); change(copy); return store.updateEvent(event, { ...details, tickets: copy }); };
  assert.throws(() => save((t) => t.pop()), problem(/People have booked Late/));
  assert.throws(() => save((t) => { t[1].places = 5; }), problem(/already booked for Late/));
  assert.throws(() => save((t) => { t[1].times[0].start = '2027-02-20T17:30'; }), problem(/12 people are already booked/));
  assert.equal(store.eventBySlug(event.slug).tickets[1].times[0].start, '2027-02-20T19:00', 'a refused change saves nothing');
  event = save((t) => { t[0].name = 'First'; t.push(ticket('Extra', 4, at('21:00', '22:00'))); });
  assert.deepEqual(event.tickets.map((t) => t.name), ['First', 'Late', 'Extra']);
  assert.equal(event.booked, 12);
});

test('finishing after midnight still overlaps correctly, and warnings are right', () => {
  assert.equal(finish('2027-02-28T22:00', '01:00'), '2027-03-01T01:00');
  const load = (start, end, n) => ({ start: `2027-02-20T${start}`, end: `2027-02-20T${end}`, n });
  assert.equal(peak([load('17:00', '19:00', 60), load('18:00', '20:00', 60), load('20:00', '21:00', 90)]), 120);
  assert.deepEqual(warnings(100, [load('17:00', '19:00', 60), load('18:00', '20:00', 60)]), [{ kind: 'over', start: '2027-02-20T18:00', end: '2027-02-20T19:00', total: 120 }]);
  assert.deepEqual(warnings(100, [load('17:00', '19:00', 80), load('19:00', '20:00', 80)]), [{ kind: 'swap', start: '2027-02-20T19:00', leaving: 80, arriving: 80 }]);
  assert.deepEqual(warnings(100, [load('17:00', '19:00', 80), load('19:15', '20:00', 80)]), []);
});

test('several tickets can be made, chosen and edited through the pages', async () => {
  const form = { ...details, t0_name: 'Early', t0_places: '6', t0_s0_start: '2027-02-20T17:00', t0_s0_end: '19:00', t1_name: 'Late', t1_places: '6', t1_s0_start: '2027-02-20T18:00', t1_s0_end: '20:00' };
  const manage = (await post('/new/trivia', form)).headers.get('location');
  const event = store.eventByManageToken(manage.slice(3));
  store.setOpen(event, true);
  assert.match(await (await get(`${manage}/tickets`)).text(), /how full each moment is/);
  assert.match(await (await get(`/e/${event.slug}`)).text(), /type="radio"/);
  const booked = await post(`/e/${event.slug}/book`, { name: 'Sam', size: '2', ticket: event.tickets[1].id });
  assert.match(await (await get(booked.headers.get('location'))).text(), /Late/);
  const edit = await (await get(`${manage}/edit`)).text();
  const fields = Object.fromEntries([...edit.matchAll(/name="(t\d[^"]*)"[^>]*? value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  assert.equal(fields.t1_s0_id, String(event.tickets[1].times[0].id));
  const wrong = await post('/new/trivia', { ...form, t1_places: '' });
  assert.equal(wrong.status, 422);
  assert.match(await wrong.text(), /value="Late"/);
});

test('events saved by the first version still open', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tickets-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE events (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, manage_token TEXT NOT NULL UNIQUE, door_token TEXT NOT NULL UNIQUE, template TEXT NOT NULL, title TEXT NOT NULL, starts_at TEXT NOT NULL, place TEXT NOT NULL, about TEXT NOT NULL, question TEXT NOT NULL, capacity INTEGER NOT NULL CHECK (capacity > 0), is_open INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE bookings (id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id), token TEXT NOT NULL UNIQUE, form_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, answer TEXT NOT NULL, size INTEGER NOT NULL CHECK (size >= 0), arrived INTEGER NOT NULL DEFAULT 0 CHECK (arrived >= 0 AND arrived <= size), is_walk_in INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    INSERT INTO events VALUES (1, 'old', 'm', 'd', 'trivia', 'Old', '2027-02-20T22:30', 'Hall', '', '', 20, 1, '');
    INSERT INTO bookings VALUES (1, 1, 't', 'k', 'Sam', '', 3, 2, 0, '');`);
  old.close();
  // Opening it twice proves the upgrade only happens once.
  // Answers the first version saved are kept too.
  const withAnswer = new DatabaseSync(file);
  withAnswer.exec("UPDATE events SET question = 'Team'; UPDATE bookings SET answer = 'Foxes'");
  withAnswer.close();
  for (const left of [17, 16]) {
    const opened = openStore(file, () => clock);
    const event = opened.eventBySlug('old');
    assert.deepEqual([event.left, event.tickets[0].times[0].end], [left, '2027-02-21T01:30']);
    const sam = opened.doorList(event).guests.find((g) => g.name === 'Sam');
    assert.deepEqual([sam.arrived, sam.answer, event.questions.map((q) => q.text)], [2, 'Foxes', ['Team']]);
    opened.book('old', { name: 'New', size: 1 });
    opened.close();
  }
});

test('the first ticket is named after the event unless it is renamed', async () => {
  assert.equal(make().tickets[0].name, 'Trivia');
  const renamed = make({ tickets: [ticket('General entry', '', at('19:00', '22:00'))] });
  assert.equal(renamed.tickets[0].name, 'General entry');
  assert.match(await (await get(`/e/${renamed.slug}`)).text(), /General entry/);
  assert.match(await (await get('/new/trivia')).text(), /name="t0_name" value="Trivia night"/);

  // Two nights may share a name, and the guest list says which night.
  const nights = make({ tickets: [ticket('Show', 5, at('2027-02-20T19:00', '21:00')), ticket('Show', 5, at('2027-02-21T19:00', '21:00'))] });
  store.book(nights.slug, { name: 'Sam', size: 1, ticket: nights.tickets[1].id });
  assert.match(await (await get(`/m/${nights.manage_token}/sales`)).text(), /Show, Sun 21 Feb/);
});

test('no end time holds the room all night, and never shows a made-up finish', async () => {
  assert.equal(openFinish('2027-02-20T19:00'), '2027-02-21T06:00');
  assert.equal(openFinish('2027-02-21T00:30'), '2027-02-21T06:00');
  const open = { start: '2027-02-20T19:00', open: '1' };
  const event = make({ capacity: '10', tickets: [ticket('Party', 10, open), ticket('Late', 10, at('22:00', '01:00')), ticket('Brunch', 10, at('2027-02-21T10:00', '12:00'))] });
  store.book(event.slug, { name: 'A', size: 8, ticket: event.tickets[0].id });
  assert.deepEqual(store.eventBySlug(event.slug).tickets.map((t) => t.left), [2, 2, 10]);
  assert.equal(spanText(event.tickets[0].times[0]), 'Sat 20 Feb, 7:00 pm');
  assert.equal(summary(event.loads.slice(0, 2)), 'Sat 20 Feb, from 7:00 pm');
  assert.equal(warnings(10, event.tickets.flatMap((t) => t.times.map((x) => ({ ...x, n: t.places })))).length, 1);

  const made = (await post('/new/trivia', { ...details, t0_s0_start: '2027-02-20T19:00', t0_s0_open: '1' })).headers.get('location');
  const page = await (await get(made)).text();
  assert.match(page, /Sat 20 Feb, 7:00 pm, Bowls club/);
  assert.ok(!page.includes('6:00 am'));
  assert.match(await (await get(`${made}/edit`)).text(), /name="t0_s0_open" value="1" checked/);
});

test('changing questions never loses an answer', () => {
  let event = make({ questions: [{ text: 'Team name', door: '1' }, { text: 'Diet' }] });
  const [team, diet] = event.questions;
  const { token } = store.book(event.slug, { name: 'Sam', size: 1, answers: { [team.id]: 'Foxes', [diet.id]: 'Vegan', 999: 'ignored' } });
  event = store.updateEvent(event, { ...details, tickets: ids(event), questions: [{ id: diet.id, text: 'Any dietary needs?', required: '1' }, { text: 'Phone' }] });
  assert.deepEqual(event.questions.map((q) => [q.text, q.required]), [['Any dietary needs?', 1], ['Phone', 0]]);
  assert.equal(event.questions[0].id, diet.id);
  assert.deepEqual(store.bookingByToken(token).answers.map((a) => a.answer), ['Vegan', 'Foxes']);
  assert.equal(store.doorList(event).guests[0].answer, '', 'a removed question leaves the door list');
});

test('guest information gets bold labels, and unfinished prompts are hidden', async () => {
  const event = make({ about: 'Bring a friend\nParking: Behind the <hall>\nKids:' });
  const page = await (await get(`/e/${event.slug}`)).text();
  assert.match(page, /<strong>Parking:<\/strong> Behind the &lt;hall&gt;/);
  assert.ok(!page.includes('Kids:'));
});

test('a mistake on the second page comes back to the second page', async () => {
  const wrong = await (await post('/new/trivia', { ...details, ...formTimes, q0_text: '' })).text();
  assert.match(wrong, /data-start="guests"/);
  assert.match(await (await post('/new/trivia', { ...details, ...formTimes, place: '' })).text(), /data-start="tickets"/);
});

test('private details are on the ticket only, and go when it is handed back', async () => {
  const event = make({ contact: 'host@example.com', after_info: 'Getting in: code 4471\nVideo link: https://example.com/a?b=1&c=2\njavascript:alert(1)' });
  const secret = /4471|host@example|example\.com/;
  const publicPage = await (await get(`/e/${event.slug}`)).text();
  assert.doesNotMatch(publicPage, secret);
  assert.match(publicPage, /More details will be on your ticket/);
  assert.doesNotMatch(await (await get(`/d/${event.door_token}/list`)).text(), secret);
  const { token } = store.book(event.slug, { name: 'Sam', size: 1 });
  const ticketPage = await (await get(`/t/${token}`)).text();
  assert.match(ticketPage, /<strong>Getting in:<\/strong> code 4471/);
  assert.match(ticketPage, /href="mailto:host@example\.com"/);
  assert.match(ticketPage, /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/);
  assert.doesNotMatch(ticketPage, /href="javascript/);
  store.handBack(token, 1, 1);
  assert.doesNotMatch(await (await get(`/t/${token}`)).text(), secret);
});

test('access times are checked for each day', () => {
  const span = (start, end, open = 0) => ({ start, end, open });
  const night = [span('2027-02-20T19:00', '2027-02-20T22:00')];
  const bad = (...args) => accessNotes(...args).map((n) => n.bad);
  assert.deepEqual(accessNotes(night, '17:30', '23:00').map((n) => n.text), ['Sat 20 Feb: 1 hour 30 minutes to set up before the 7:00 pm start.', 'Sat 20 Feb: 1 hour to pack down after the 10:00 pm finish.']);
  assert.deepEqual(bad(night, '19:30', '21:30'), [true, true]);
  assert.deepEqual(bad(night, '', '00:30'), [false], 'half past midnight is after the event');
  assert.match(accessNotes(night, '', '18:00')[0].text, /before it starts/);
  assert.match(accessNotes([span('2027-02-20T19:00', '2027-02-21T06:00', 1)], '', '23:00')[0].text, /no end time/);
  assert.deepEqual(bad([...night, span('2027-02-21T10:00', '2027-02-21T12:00')], '11:00', ''), [false, true]);
  assert.deepEqual(accessNotes(night, '', ''), []);
});

test('the venue page works, stays private, and never copies names', async () => {
  const manage = (await post('/new/trivia', { ...details, ...formTimes, q0_text: 'Diet' })).headers.get('location');
  const event = store.eventByManageToken(manage.slice(3));
  store.setOpen(event, true);
  store.book(event.slug, { name: 'Robin Secret', size: 3, answers: { [event.questions[0].id]: 'Vegan' } });
  assert.equal(store.venueOf(event).tasks.length, 5, 'starts from the template');

  await post(`${manage}/task`, { add: 'Borrow a bell' });
  await post(`${manage}/task`, { add: 'borrow a BELL' });
  const { tasks } = store.venueOf(event);
  assert.equal(tasks.length, 6);
  await post(`${manage}/task`, { id: tasks[0].id, done: '1' });
  await post(`${manage}/task`, { id: tasks[1].id, remove: '1' });
  assert.match(await (await get(manage)).text(), /1 of 5 done/);

  assert.equal((await post(`${manage}/venue`, { person: 'Jo', reach: '0400 111 222', notes: 'Alarm 9911', get_in: '17:00', out_by: '21:30' })).status, 303);
  const page = await (await get(`${manage}/venue`)).text();
  assert.match(page, /Alarm 9911/);
  assert.match(page, /3 people booked/);
  assert.match(page, /it finishes at 10:00 pm, but you need to be out by 9:30 pm/);
  assert.ok(!page.includes('Robin Secret'));
  assert.match(await (await get(`${manage}/schedule`)).text(), /by 9:30 pm/);
  for (const path of [`/e/${event.slug}`, `/d/${event.door_token}`, `/d/${event.door_token}/list`]) assert.doesNotMatch(await (await get(path)).text(), /9911|0400 111|bell/);
  assert.equal((await get(`/m/${event.door_token}/venue`)).status, 404);
  assert.equal((await post(`${manage}/venue`, { get_in: '25:00' })).status, 422);

  // One event can't touch another's list.
  store.setTask(make(), tasks[2].id, true); store.removeTask(make(), tasks[2].id);
  assert.equal(store.venueOf(event).tasks.find((t) => t.id === tasks[2].id).done, 0);
});

test('a saved place fills in the next event, and stays separate from it', async () => {
  const cookies = {};
  const keep = (reply) => { for (const c of reply.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); cookies[k] = v; } return reply; };
  const cookie = () => ({ cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') });
  const form = { ...details, ...formTimes, place: 'Green St Hall', capacity: '80', about: 'Fun\nParking: Out the back', after_info: 'Getting in: code 4471\nOn the day: be early' };
  const own = member(), other = member();
  const { get, post } = own;
  const first = keep(await post('/new/trivia', form, cookie())).headers.get('location');
  await post(`${first}/task`, { add: 'Turn off the alarm' });
  const contact = { person: 'Jo', reach: '0400 111 222', notes: 'Key safe', get_in: '17:00', out_by: '23:00' };
  await post(`${first}/venue`, contact);
  const mine = () => store.placesOf(ownerOf(own));
  assert.equal(mine().length, 0, 'only saved when asked');
  keep(await post(`${first}/venue`, { ...contact, remember: '1' }, cookie()));

  const [place] = mine();
  assert.deepEqual([place.name, place.capacity, place.about, place.after_info, place.tasks], ['Green St Hall', 80, 'Parking: Out the back', 'Getting in: code 4471', ['Turn off the alarm']]);
  assert.match(await (await get('/', cookie())).text(), /Your saved venues/);
  assert.match(await (await get('/new/class', cookie())).text(), /Green St Hall/);
  assert.doesNotMatch(await (await other.get('/new/class')).text(), /Green St Hall|4471/, 'nobody else sees it');

  const second = keep(await post('/new/class', { ...form, place: 'Fitzroy', saved: place.token }, cookie())).headers.get('location');
  const event = store.eventByManageToken(second.slice(3));
  const venue = store.venueOf(event);
  assert.deepEqual([venue.person, venue.get_in], ['Jo', '17:00']);
  assert.ok(venue.tasks.some((t) => t.text === 'Turn off the alarm') && venue.tasks.some((t) => t.text === 'First aid kit'));

  // Saving again updates the same place, keeps its name, and blanks don't wipe it.
  keep(await post(`${second}/venue`, { ...contact, person: 'Kim', reach: '', remember: '1' }, cookie()));
  assert.equal(mine().length, 1);
  assert.deepEqual([store.placeByToken(place.token).name, store.placeByToken(place.token).contacts], ['Green St Hall', [{ job: '', person: 'Kim', reach: '' }, { job: '', person: 'Jo', reach: '0400 111 222' }]], 'a new contact joins the old one, and does not take their number');
  assert.equal(store.venueOf(store.eventByManageToken(first.slice(3))).person, 'Jo', 'the earlier event is untouched');

  // Someone else with the links can't open or change anything.
  for (const path of [second, `${second}/venue`, `${second}/sales`, `/p/${place.token}`]) assert.equal((await other.get(path)).status, 404, path);
  assert.equal((await other.post(`${second}/venue`, { ...contact, person: 'Helper', remember: '1' })).status, 404);
  assert.equal((await other.post(`/p/${place.token}/remove`)).status, 404);
  assert.equal(store.placeByToken(place.token).person, 'Kim');

  const edit = { name: 'Hall', capacity: '70', tasks: 'One\nTwo\nOne' };
  assert.equal((await post(`/p/${place.token}`, { ...edit, capacity: '0' })).status, 422);
  assert.equal((await post(`/p/${place.token}`, edit)).status, 303);
  assert.deepEqual(store.placeByToken(place.token).tasks, ['One', 'Two']);
  await post(`/p/${place.token}/remove`, {});
  assert.equal((await get(`/p/${place.token}`)).status, 404);
  assert.equal(store.venueOf(event).person, 'Kim', 'events outlive the place');
});

let members = 0;
/** Someone with their own account, logged in on their own browser. */
function member() {
  const email = `member${++members}@example.com`;
  const account = store.createAccount({ name: 'Member', email, password: 'not a hash', recovery: `${members}` });
  return device({ login: store.startSession(account.id) });
}
const ownerOf = (browser) => store.accountBySession(browser.cookies.login).organiser;

/** A browser that keeps its own cookies. */
function device(cookies = {}) {
  const keep = (reply) => {
    for (const line of reply.headers.getSetCookie()) {
      const [, name, value] = line.match(/^(\w+)=([^;]*)/);
      if (/Max-Age=0/.test(line)) delete cookies[name]; else cookies[name] = value;
    }
    return reply;
  };
  const cookie = () => ({ cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') });
  return { cookies, get: async (path) => keep(await get(path, cookie())), post: async (path, body = {}) => keep(await post(path, body, cookie())), home: async function home() { return (await this.get('/')).text(); } };
}

test('before an account, one private link opens everything on another device', async () => {
  // Browsers that were used before accounts existed.
  const early = (...titles) => {
    const owner = store.newOrganiser();
    for (const title of titles) store.createEvent('trivia', { tickets: [ticket('', '', at('19:00', '22:00'))], ...details, title }, owner);
    return device({ me: owner.token });
  };
  const laptop = early('Quiz', 'Bingo');
  assert.match(await laptop.home(), /Protect these with an account/);
  const link = (await laptop.home()).match(/\/me\/[\w-]+/)[0];

  // Looking at the link, as a chat app's preview does, changes nothing.
  const phone = device();
  assert.match(await (await phone.get(link)).text(), /This link has 2 events/);
  assert.deepEqual(phone.cookies, {});
  await phone.post(`${link}/open`);
  assert.match(await phone.home(), /Quiz[^]*|Bingo[^]*/);
  assert.equal((await phone.post('/new/class', { ...details, ...formTimes })).headers.get('location'), '/login', 'new events need an account');

  // A device with its own events is told before they are joined.
  const tablet = early('Picnic');
  assert.match(await (await tablet.get(link)).text(), /already has 1 event/);
  assert.doesNotMatch(await laptop.home(), /Picnic/);
  await tablet.post(`${link}/open`);
  assert.match(await laptop.home(), /Picnic/);

  // A new link shuts out the old one.
  await laptop.post(`${link}/renew`);
  assert.equal((await phone.get(link)).status, 404);
  assert.doesNotMatch(await phone.home(), /Quiz/);
  assert.match(await laptop.home(), /Quiz/);

  const fresh = (await laptop.home()).match(/\/me\/[\w-]+/)[0];
  await laptop.post(`${fresh}/leave`);
  assert.doesNotMatch(await laptop.home(), /Quiz/);
  await laptop.post(`${fresh}/open`);
  assert.match(await laptop.home(), /Quiz/);
  assert.equal((await post(`${fresh}/open`, {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
});

test('lists kept by older versions move over, but owned events cannot be claimed', async () => {
  const old = make({ title: 'Older event' });
  const browser = device({ events: `gone.${old.manage_token}`, places: '' });
  assert.match(await browser.home(), /Older event/);
  assert.deepEqual(Object.keys(browser.cookies), ['me']);
  assert.match(await browser.home(), /Older event/);

  // A helper who has one event's link can't use it to reach the organiser's list.
  const helper = device({ events: old.manage_token });
  assert.doesNotMatch(await helper.home(), /Older event/);
  const guestPage = await (await get(`/e/${old.slug}`)).text();
  const managePage = await (await get(`/m/${old.manage_token}`)).text();
  for (const page of [guestPage, managePage]) assert.ok(!page.includes(browser.cookies.me));
});

test('a saved venue can be picked while editing an event', async () => {
  const me = member();
  const hall = { ...details, ...formTimes, place: 'Hall', capacity: '80' };
  const create = async (form) => (await me.post('/new/trivia', form)).headers.get('location');
  const first = await create(hall);
  assert.match(await (await me.get('/new/trivia')).text(), /None yet/);
  await me.post(`${first}/task`, { add: 'Alarm' });
  await me.post(`${first}/venue`, { person: 'Jo', get_in: '17:00', remember: '1' });
  const [place] = store.placesOf(ownerOf(me));

  const path = await create({ ...hall, place: 'Park' });
  await me.post(`${path}/venue`, { person: 'Ranger', reach: '0400 999' });
  const event = store.eventByManageToken(path.slice(3));
  const form = await (await me.get(`${path}/edit`)).text();
  assert.match(form, new RegExp(`<option value="${place.token}"`));
  const ids = { t0_id: event.tickets[0].id, t0_s0_id: event.tickets[0].times[0].id };
  const edit = (more, who = me) => who.post(`${path}/edit`, { ...hall, ...ids, ...more });

  assert.equal((await edit({ saved: place.token })).status, 303);
  let venue = store.venueOf(event);
  assert.deepEqual([venue.person, venue.reach, venue.get_in, venue.place_id], ['Jo', '', '17:00', place.id], 'nothing is left from the last venue');
  assert.ok(venue.tasks.some((t) => t.text === 'Alarm'));
  assert.match(await (await me.get(`${path}/edit`)).text(), new RegExp(`<option value="${place.token}" selected`));

  // Saving again, or a helper saving, leaves the venue details alone.
  await me.post(`${path}/venue`, { person: 'Kim' });
  await edit({ saved: place.token });
  await edit({ saved: '' }, member());
  await edit({ saved: 'made-up' }, member());
  venue = store.venueOf(event);
  assert.deepEqual([venue.person, venue.place_id], ['Kim', place.id]);
  await edit({ place: 'Beach', saved: '' });
  assert.equal(store.venueOf(event).place_id, null);
});

test('a new event is a draft until the organiser opens it', async () => {
  const path = (await post('/new/trivia', { ...details, ...formTimes, title: 'Secret quiz', after_info: 'Getting in: code 4471' })).headers.get('location');
  const event = store.eventByManageToken(path.slice(3));
  const dash = await (await get(path)).text();
  assert.match(dash, /Draft/);
  assert.match(dash, /Before you open/);
  assert.match(await (await get(`${path}/tickets`)).text(), /how full it could get/, 'one ticket still gets the timeline');
  assert.ok(!dash.includes(`/e/${event.slug}`), 'the guest link waits until it works');
  assert.doesNotMatch(await (await get(`/e/${event.slug}`)).text(), /Secret quiz|Bowls club/);
  const early = await post(`/e/${event.slug}/book`, { name: 'Sam', size: 1 });
  assert.equal(early.status, 422);
  assert.doesNotMatch(await early.text(), /Secret quiz/);

  const preview = await (await get(`${path}/preview`)).text();
  assert.match(preview, /How many of you/);
  assert.match(preview, /code 4471/);
  assert.doesNotMatch(preview, /\/book"|Book my place/, 'nothing can be booked from the preview');
  assert.equal((await get(`/m/${event.slug}/preview`)).status, 404);

  await post(`${path}/open`, { open: '1' });
  assert.match(await (await get(path)).text(), new RegExp(`/e/${event.slug}`));
  assert.equal((await post(`/e/${event.slug}/book`, { name: 'Sam', size: 1 })).status, 303);
  await post(`${path}/open`, { open: '0' });
  assert.equal(store.eventBySlug(event.slug).draft, false, 'pausing is not the same as a draft');
  assert.match(await (await get(`/e/${event.slug}`)).text(), /paused/);
});

test('a draft whose date has gone cannot be opened', async () => {
  const event = draft();
  const before = clock;
  clock = new Date(2027, 1, 20, 19, 1);
  const reply = await post(`/m/${event.manage_token}/open`, { open: '1' });
  clock = before;
  assert.equal(reply.status, 422);
  assert.match(await reply.text(), /date has already gone/);
  assert.equal(store.eventBySlug(event.slug).draft, true);
});

test('the venue page changes the location and room limit', async () => {
  const event = make();
  const path = `/m/${event.manage_token}`;
  store.book(event.slug, { name: 'Sam', size: 4 });
  const reply = await post(`${path}/venue`, { place: 'Town hall', capacity: '25' });
  assert.match(reply.headers.get('location'), /moved/, 'reminds the organiser to tell people');
  let now = store.eventBySlug(event.slug);
  assert.deepEqual([now.place, now.capacity, now.left], ['Town hall', 25, 21]);
  assert.match(await (await get(path)).text(), /Town hall/);
  for (const bad of [{ place: '', capacity: '25' }, { place: 'X', capacity: '3' }, { place: 'X', capacity: '0' }]) assert.equal((await post(`${path}/venue`, bad)).status, 422);
  now = store.eventBySlug(event.slug);
  assert.deepEqual([now.place, now.capacity], ['Town hall', 25], 'a refused change leaves nothing behind');
  const [task] = store.venueOf(event).tasks.length ? store.venueOf(event).tasks : (store.addTask(event, 'Bins'), store.venueOf(event).tasks);
  assert.equal((await post(`${path}/task`, { id: task.id, done: '1' })).headers.get('location'), `${path}/checklist`);
});

test('moving to a new location does not overwrite the saved venue', async () => {
  const me = member();
  const path = (await me.post('/new/trivia', { ...details, ...formTimes })).headers.get('location');
  const save = (more) => me.post(`${path}/venue`, { place: 'Bowls club', capacity: '10', person: 'Jo', remember: '1', ...more });
  await save({});
  await save({ place: 'Town hall', person: 'Kim' });
  assert.deepEqual(store.placesOf(ownerOf(me)).map((p) => [p.name, p.person]), [['Bowls club', 'Jo'], ['Town hall', 'Kim']]);
});

test('the demo has something at every stage, whatever the time of day', () => {
  for (const time of [[2027, 0, 13, 0, 5], [2027, 0, 15, 12, 0], [2027, 5, 30, 23, 55]]) {
    const demo = openDemo(() => new Date(...time));
    const events = demo.eventsOf(demo.firstOrganiser());
    assert.equal(events.length, 8);
    assert.equal(events.filter((e) => e.draft).length, 1);
    assert.equal(events.filter((e) => e.finished).length, 1);
    const mic = events.find((e) => e.title === 'Open mic');
    assert.ok(!mic.canBook && !mic.finished, 'one is under way');
    const { guests } = demo.doorList(mic);
    assert.ok(guests.some((g) => g.arrived === g.size) && guests.some((g) => g.arrived === 0));
    assert.equal(demo.placesOf(demo.firstOrganiser()).length, 1);
    demo.close();
  }
});

test('the demo can start again, and leaves real cookies alone', async () => {
  const app = createApp(openDemo(), { demo: () => openDemo() });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${app.address().port}`;
  const home = () => fetch(`${at}/`, { headers: { cookie: 'me=real-token; events=real; side=organiser' } });
  const first = await home();
  assert.deepEqual(first.headers.getSetCookie(), []);
  const page = await first.text();
  assert.match(page, /Loose Cables/);
  assert.match(page, /made up/);
  const body = new URLSearchParams({ ...details, ...formTimes, title: 'Added in the demo' });
  await fetch(`${at}/new/trivia`, { method: 'POST', body, redirect: 'manual', headers: { cookie: 'side=organiser' } });
  assert.match(await (await home()).text(), /Added in the demo/);
  assert.equal((await fetch(`${at}/reset`, { method: 'POST', redirect: 'manual' })).status, 303);
  assert.doesNotMatch(await (await home()).text(), /Added in the demo/);
  app.close(); app.closeAllConnections();
  assert.equal((await post('/reset', {})).status, 404, 'the real app has nothing to reset');
  assert.doesNotMatch(await (await get('/')).text(), /made up/);
});

test('the demo has a guest side and an organiser side that share events', async () => {
  const app = createApp(openDemo(), { demo: () => openDemo() });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  const ask = (path, side, body) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), redirect: 'manual', headers: { cookie: side ? `side=${side}` : '' } });
  const read = async (...args) => (await ask(...args)).text();

  for (const as of ['', 'guest', 'organiser']) assert.doesNotMatch(await read('/', as), /undefined|null|\[object/);
  assert.match(await read('/'), /Log in as a guest[\s\S]*Log in as an organiser/);
  assert.match((await ask('/login', '', { side: 'guest' })).headers.get('set-cookie'), /^side=guest;/);
  assert.equal((await ask('/login', '', { side: 'admin' })).status, 404);
  assert.match((await ask('/logout', 'guest', { go: '1' })).headers.get('set-cookie'), /^side=; .*Max-Age=0/);

  const mine = await read('/', 'organiser');
  const order = ['Open mic', 'Trivia at the Bowlo', 'Loose Cables', 'Community open day', 'Beginner pottery', 'Past events', 'Zine and record fair'].map((name) => mine.indexOf(name));
  assert.ok(order[0] > 0 && !order.includes(-1));
  const [mic, , , , pottery, past, zine] = order;
  assert.ok(mic < pottery && pottery < past && past < zine, 'what is coming up is first, then the past');
  assert.match(mine, /href="\/new">New event/);
  assert.doesNotMatch(mine, /href="\/new\/trivia"/, 'the examples have their own page');
  const ways = [...(await read('/new', 'organiser')).matchAll(/href="\/new\/(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ways, ['blank', 'trivia', 'class', 'free'], 'from scratch is first');
  for (const way of ways) assert.equal((await ask(`/new/${way}`, 'organiser')).status, 200);
  assert.equal((await ask('/new', 'guest')).headers.get('location'), '/');

  const on = await read('/', 'guest');
  for (const [title, there] of [['Loose Cables', true], ['Trivia at the Bowlo', true], ['Beginner pottery', false], ['Open mic', false], ['Zine and record', false]]) assert.equal(on.includes(title), there, title);
  assert.doesNotMatch(on, /\/m\//, 'guests get no organiser links');
  assert.equal((await ask('/new/trivia', 'guest')).headers.get('location'), '/');
  assert.equal((await ask('/tickets', 'organiser')).headers.get('location'), '/');
  assert.match(await read('/tickets', 'guest'), /Open mic[\s\S]*Where you've been[\s\S]*Zine and record/);

  const path = on.match(/href="(\/e\/trivia[^"]+)"/)[1];
  const form = await read(path, 'guest');
  assert.match(form, /name="name" value="Casey"/);
  assert.match(form, /<nav class="side"/);
  assert.doesNotMatch(await read(path), /<nav class="side"/, 'someone with only the link is on neither side');
  const team = form.match(/name="(answer_\d+)"/)[1];
  const ticket = (await ask(`${path}/book`, 'guest', { name: 'Casey', size: '2', [team]: 'Front Row', key: 'casey' })).headers.get('location');
  assert.match(await read(ticket, 'guest'), /saved in/);
  assert.match(await read('/tickets', 'guest'), /Trivia at the Bowlo/);
  const dashboard = (await read('/', 'organiser')).match(/href="(\/m\/[^"]+)">(?:(?!<\/a>)[\s\S])*<strong>Trivia at/)[1];
  assert.match(await read(`${dashboard}/sales`, 'organiser'), /Casey/);
  assert.equal((await ask(`${ticket}/handback`, 'guest', { count: '2', from: '2' })).status, 303);
  assert.doesNotMatch(await read('/tickets', 'guest'), /Trivia at the Bowlo/);
  for (const page of ['/', '/tickets', path, dashboard]) assert.match(await read(page, 'guest'), /class="demo"/);

  app.close(); app.closeAllConnections();
  const real = await post('/login', { side: 'guest' }, { cookie: '' });
  assert.equal(real.status, 422, 'the real app has no pretend login');
  assert.deepEqual(real.headers.getSetCookie(), []);
  assert.equal((await get('/tickets', { cookie: '' })).headers.get('location'), '/login?next=/tickets');
});

test('the dashboard leads to a page for each section', async () => {
  const event = make();
  const base = `/m/${event.manage_token}`;
  store.book(event.slug, { name: 'Section Sam', size: 2 });
  const dashboard = await (await get(base)).text();
  assert.doesNotMatch(dashboard, /For the door|\/d\//, 'the door link is not on the dashboard');
  const sections = [...dashboard.matchAll(/class="section" href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sections, ['tickets', 'schedule', 'venue', 'checklist', 'access', 'sales'].map((name) => `${base}/${name}`));
  for (const path of sections) {
    const reply = await get(path);
    assert.equal(reply.status, 200, path);
    assert.doesNotMatch(await reply.text(), /undefined|null|\[object/, path);
    assert.equal((await get(path.replace(event.manage_token, event.door_token))).status, 404, 'needs the private link');
  }
  assert.match(await (await get(`${base}/access`)).text(), new RegExp(`/d/${event.door_token}`));
  assert.match(await (await get(`${base}/sales`)).text(), /Section Sam/);
  assert.equal((await get(`${base}/budget`)).status, 404, 'later sections have no page yet');
  for (const [, src] of dashboard.matchAll(/<img src="([^"]+)"/g)) {
    const image = await get(src);
    assert.match(image.headers.get('content-type'), /^image\/(webp|png)$/, src);
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.ok(bytes.subarray(0, 4).equals(Buffer.from('RIFF')) || bytes.subarray(1, 4).equals(Buffer.from('PNG')), `${src} arrives whole`);
  }
});

test('a venue can be saved before there is any event', async () => {
  const me = member();
  const choices = await (await me.get('/new')).text();
  assert.match(choices, /href="\/new-venue">Add a venue/);
  const blank = await (await me.get('/new-venue')).text();
  assert.match(blank, /New venue/);
  assert.doesNotMatch(blank, /undefined|null|\[object|Remove this venue/);

  const hall = { name: 'Scout hall', capacity: '80', person: 'Jo', get_in: '16:00', about: 'Parking: Out the back', tasks: 'Turn off the urn' };
  for (const bad of [{ name: '' }, { capacity: '0' }, { get_in: '25:00' }]) {
    const reply = await me.post('/new-venue', { ...hall, c0_person: 'Kept <b>', ...bad });
    assert.equal(reply.status, 422);
    assert.match(await reply.text(), /Kept &lt;b&gt;/, 'what was typed is kept, and escaped');
    assert.equal(store.placesOf(ownerOf(me)).length, 0, 'a refused venue leaves nothing behind');
  }
  const saved = (await me.post('/new-venue', hall)).headers.get('location');
  assert.match(saved, /^\/p\/[\w-]+\?saved=new$/);
  assert.match(await (await me.get(saved)).text(), /Scout hall is saved/);
  assert.equal(store.placesOf(ownerOf(me)).length, 1);

  assert.equal((await me.post('/new-venue', { ...hall, name: 'SCOUT HALL' })).status, 422, 'no two with the same name');
  assert.equal((await me.post(saved.split('?')[0], { ...hall, capacity: '90' })).status, 303, 'its own name is fine');
  assert.equal((await member().post('/new-venue', hall)).status, 303, 'someone else can use that name');
  assert.match(await (await me.get('/new/blank')).text(), /Scout hall/, 'ready to pick');
  assert.match(await (await me.get('/new')).text(), /Scout hall/);
  assert.equal((await me.get('/new-venue/x')).status, 404);
});

test('areas each have their own limit, and the total is them added up', () => {
  const areas = [{ name: 'Stalls', capacity: '10' }, { name: 'Balcony', capacity: '4' }];
  const seat = (name, area, places, ...times) => ({ ...ticket(name, places, ...times), area });
  const tickets = [seat('Adult', 'Stalls', 10, at('19:00', '22:00')), seat('Child', 'Stalls', 10, at('19:00', '22:00')), seat('Balcony', 'Balcony', 9, at('19:00', '22:00'))];
  const event = make({ areas, tickets, capacity: '999' });
  assert.equal(event.capacity, 14, 'a typed total is ignored');
  const [adult, child, balcony] = event.tickets;
  assert.deepEqual(event.tickets.map((t) => t.left), [10, 10, 4]);
  store.book(event.slug, { name: 'A', size: 7, ticket: adult.id });
  assert.throws(() => store.book(event.slug, { name: 'B', size: 4, ticket: child.id }), problem(/Only 3 places/));
  store.book(event.slug, { name: 'C', size: 3, ticket: child.id });
  assert.deepEqual(store.eventBySlug(event.slug).tickets.map((t) => t.left), [0, 0, 4], 'a full stalls leaves the balcony alone');
  assert.throws(() => store.book(event.slug, { name: 'D', size: 5, ticket: balcony.id }), problem(/Only 4 places/));
  store.book(event.slug, { name: 'D', size: 4, ticket: balcony.id });

  const now = store.eventBySlug(event.slug);
  assert.throws(() => store.updateEvent(now, { ...details, areas: [{ name: 'Stalls', capacity: 9 }, { name: 'Balcony', capacity: 40 }], tickets: ids(now) }), problem(/in Stalls/), 'room elsewhere does not help');
  assert.equal(store.updateEvent(now, { ...details, tickets: ids(now) }).capacity, 14, 'areas stay when they are not sent');
  assert.equal(store.saveVenue(now, { place: 'Renamed', capacity: '500' }).capacity, 14, 'the venue page cannot go around the areas');
  for (const bad of [[{ name: '', capacity: 3 }, areas[0]], [areas[0], { name: 'STALLS', capacity: 3 }], [areas[0], { name: 'Bar', capacity: 0 }]]) assert.throws(() => draft({ areas: bad, tickets }), problem(/area|fit/));
  assert.throws(() => draft({ areas, tickets: [ticket('Lost', 5, at('19:00', '22:00'))] }), problem(/Pick an area/));
});

test('a venue with areas can be saved and used for an event', async () => {
  const me = member();
  const theatre = { name: 'Theatre', a0_name: 'Stalls', a0_capacity: '180', a1_name: 'Balcony', a1_capacity: '60' };
  assert.equal((await me.post('/new-venue', { ...theatre, a1_name: '' })).status, 422);
  const path = (await me.post('/new-venue', theatre)).headers.get('location').split('?')[0];
  const place = store.placeByToken(path.slice(3));
  assert.deepEqual([place.capacity, place.areas.length], [240, 2]);
  assert.match(await (await me.get(path)).text(), /Fits 240 in total/);
  assert.match(await (await me.get('/new')).text(), /Fits 240: Stalls 180, Balcony 60/);

  const form = { ...details, ...formTimes, saved: place.token, areas: JSON.stringify(place.areas), t0_name: 'Stalls', t0_area: 'Stalls', t0_places: '180' };
  const base = (await me.post('/new/blank', form)).headers.get('location');
  const event = store.eventByManageToken(base.slice(3));
  assert.deepEqual([event.capacity, event.tickets[0].places, event.tickets[0].area], [240, 180, 'Stalls']);
  for (const page of ['', '/tickets', '/venue', '/edit']) assert.doesNotMatch(await (await me.get(base + page)).text(), /undefined|null<|\[object/);
  assert.equal((await me.post('/new/blank', { ...form, areas: 'not json', t0_area: '' })).status, 303, 'nonsense counts as no areas');

  // An event can leave its areas behind when it moves to a place that is typed in.
  const moved = (await me.post('/new/blank', { ...form, title: 'Moving' })).headers.get('location');
  const [time] = store.eventByManageToken(moved.slice(3)).tickets;
  assert.equal((await me.post(`${moved}/edit`, { ...form, title: 'Moving', saved: '', place: 'Park', areas: '[]', capacity: '70', t0_id: String(time.id), t0_s0_id: String(time.times[0].id) })).status, 303);
  assert.deepEqual([store.eventByManageToken(moved.slice(3)).capacity, store.eventByManageToken(moved.slice(3)).areas], [70, []]);

  // Changing the venue later leaves the event alone, and saving from the event doesn't undo the change.
  await me.post(path, { ...theatre, a0_capacity: '150' });
  assert.equal(store.eventByManageToken(base.slice(3)).capacity, 240);
  await me.post(`${base}/venue`, { place: event.place, person: 'Jo', remember: '1' });
  assert.deepEqual([store.placeByToken(place.token).capacity, store.placeByToken(place.token).person], [210, 'Jo']);
});

test('held back places come off what can be booked', () => {
  const crew = (places, area = '') => ({ what: 'Crew', area, places });
  const event = make({ capacity: '10', holds: [crew(2), { what: 'Wheelchair spaces', places: '1' }] });
  assert.deepEqual([event.capacity, event.tickets[0].places, event.left], [10, 7, 7]);
  store.book(event.slug, { name: 'A', size: 6 });
  assert.throws(() => store.book(event.slug, { name: 'B', size: 2 }), problem(/Only 1 place/));
  const save = (holds) => store.updateEvent(store.eventBySlug(event.slug), { ...details, tickets: ids(event), ...(holds && { holds }) });
  assert.throws(() => save([crew(5)]), problem(/already booked/), 'booked places cannot be held');
  assert.equal(save(undefined).left, 1, 'they stay when they are not sent');
  assert.equal(save([]).left, 4, 'letting them go puts them back on sale');
  save([crew(2)]);
  const now = store.eventBySlug(event.slug);
  assert.throws(() => store.saveVenue(now, { place: 'Hall', capacity: '7' }), problem(/already booked/));
  assert.equal(store.saveVenue(now, { place: 'Hall', capacity: '12' }).left, 4);

  for (const [bad, words] of [[[crew(10)], /every place/], [[crew(0)], /how many/], [[{ what: ' ', places: 1 }], /who the held/]]) assert.throws(() => draft({ holds: bad }), problem(words));

  const areas = [{ name: 'Stalls', capacity: 10 }, { name: 'Balcony', capacity: 4 }];
  const both = areas.map((a) => ({ ...ticket(a.name, a.capacity, at('19:00', '22:00')), area: a.name }));
  assert.deepEqual(make({ areas, tickets: both, holds: [crew(3, 'Stalls')] }).tickets.map((t) => t.left), [7, 4], 'only that area gives them up');
  assert.throws(() => draft({ areas, tickets: both, holds: [crew(3)] }), problem(/Pick an area for Crew/));
  assert.throws(() => draft({ areas, tickets: both, holds: [crew(4, 'Balcony')] }), problem(/every place in Balcony/));
});

test('contacts, access and held places carry from a venue to its events', async () => {
  const me = member();
  const venue = { name: 'Playhouse', a0_capacity: '100', c0_job: 'Bookings', c0_person: 'Ana', c0_reach: 'ana@example.com', c1_job: 'Sound', c1_reach: '0400 555 111', c2_job: '', access: 'Ramp <at> the side\nHearing loop\nHearing loop', h0_what: 'Crew', h0_places: '4' };
  const refused = await me.post('/new-venue', { ...venue, c2_job: 'Cleaner' });
  assert.equal(refused.status, 422);
  const again = await refused.text();
  for (const kept of ['ana@example.com', 'Ramp &lt;at&gt; the side', 'value="Crew"', 'Cleaner']) assert.ok(again.includes(kept), kept);
  const path = (await me.post('/new-venue', venue)).headers.get('location').split('?')[0];
  const place = store.placeByToken(path.slice(3));
  assert.deepEqual([place.contacts.length, place.access, place.holds], [2, ['Ramp <at> the side', 'Hearing loop'], [{ what: 'Crew', area: '', places: 4 }]]);

  const form = { ...details, ...formTimes, place: 'Playhouse', capacity: '100', saved: place.token, holds: JSON.stringify(place.holds) };
  const base = (await me.post('/new/blank', form)).headers.get('location');
  const event = () => store.eventByManageToken(base.slice(3));
  assert.deepEqual([event().left, event().tickets[0].places], [0, 96], 'still a draft');
  assert.deepEqual(store.venueOf(event()).contacts, place.contacts);
  store.setOpen(event(), true);
  const page = await (await get(`/e/${event().slug}`)).text();
  assert.match(page, /Ramp &lt;at&gt; the side/);
  for (const secret of ['ana@example.com', '0400 555 111', 'Crew']) assert.ok(!page.includes(secret), `guests never see ${secret}`);
  const booked = store.book(event().slug, { name: 'A', size: 1 });
  assert.match(await (await get(`/t/${booked.token}`)).text(), /Hearing loop/);
  for (const part of ['', '/tickets', '/venue', '/edit']) assert.doesNotMatch(await (await me.get(base + part)).text(), /undefined|null<|\[object/);

  // Saving from the event adds to the venue. It never takes away what was saved there.
  await me.post(`${base}/venue`, { place: 'Playhouse', capacity: '100', c0_job: 'Sound', c0_person: 'Lee', c0_reach: '0400 555 222', access: 'Lift', remember: '1' });
  const after = store.placeByToken(place.token);
  assert.deepEqual(after.contacts.map((c) => [c.job, c.person, c.reach]), [['Sound', 'Lee', '0400 555 222'], ['Bookings', 'Ana', 'ana@example.com']]);
  assert.deepEqual([after.access, after.holds], [['Ramp <at> the side', 'Hearing loop', 'Lift'], place.holds]);
  assert.deepEqual(event().access, ['Lift'], 'the event has only what was typed');

  // Moving somewhere typed in must not promise guests a lift.
  const [t] = event().tickets;
  await me.post(`${base}/edit`, { ...form, saved: '', place: 'Park', holds: '[]', t0_id: String(t.id), t0_s0_id: String(t.times[0].id) });
  assert.deepEqual([event().place, event().access, event().holds], ['Park', [], []]);
});

test('one contact saved before there were several is kept', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'front-left-')), 'contacts.db');
  let old = openStore(file);
  const event = old.createEvent('blank', { ...details, tickets: [ticket('', '', at('2099-01-01T19:00', '22:00'))] });
  old.saveVenue(event, { person: 'Jo', reach: '0400 111 222' });
  old.close();
  const db = new DatabaseSync(file);
  db.exec('ALTER TABLE venues DROP COLUMN contacts');
  db.close();
  old = openStore(file);
  assert.deepEqual(old.venueOf(event).contacts, [{ job: '', person: 'Jo', reach: '0400 111 222' }]);
  old.close();
});

test('a ticket can have its own description and questions', async () => {
  const asks = (...texts) => texts.map((text) => ({ text }));
  const workshop = { ...ticket('Workshop', 5, at('19:00', '22:00')), info: 'Bring <old> clothes', questions: [{ text: 'Shoe size', required: '1', door: '1' }, ...asks('Left handed?')] };
  const event = make({ questions: asks('How did you hear?'), tickets: [workshop, ticket('Watching', 5, at('19:00', '22:00'))] });
  const [does, looks] = event.tickets;
  assert.deepEqual([event.questions.length, does.questions.length, looks.questions.length], [1, 2, 0]);

  const page = await (await get(`/e/${event.slug}`)).text();
  assert.match(page, /Bring &lt;old&gt; clothes/);
  assert.match(page, new RegExp(`data-for-ticket="${does.id}"`));
  assert.doesNotMatch(page, new RegExp(`data-for-ticket="${looks.id}"`));
  assert.doesNotMatch(page, / required[^>]*name="answer_|name="answer_[^>]* required/, 'without scripts, a question for another ticket cannot block a booking');

  // Only people with that ticket are asked, and only their answers are taken.
  const [size] = does.questions;
  assert.throws(() => store.book(event.slug, { name: 'A', size: 1, ticket: does.id }), problem(/Shoe size/));
  const watching = store.book(event.slug, { name: 'Wen', size: 1, ticket: looks.id, answers: { [size.id]: 'sneaky' } });
  assert.deepEqual(watching.answers, []);
  const doing = store.book(event.slug, { name: 'Dee', size: 1, ticket: does.id, answers: { [size.id]: '42' } });
  assert.match(await (await get(`/t/${doing.token}`)).text(), /Bring &lt;old&gt; clothes/);
  assert.equal(store.doorList(event).guests.find((g) => g.name === 'Dee').answer, '42');

  // Saving again keeps the same questions, and a removed one keeps its answers.
  const save = (change) => store.updateEvent(store.eventBySlug(event.slug), { ...details, questions: event.questions, tickets: ids(store.eventBySlug(event.slug)).map(change) });
  assert.deepEqual(save((t) => t).tickets[0].questions, does.questions);
  // A question id from another ticket makes a new question instead of moving the old one.
  const moved = save((t) => ({ ...t, questions: does.questions }));
  assert.deepEqual(moved.tickets[0].questions, does.questions);
  assert.notEqual(moved.tickets[1].questions[0].id, size.id);
  save((t) => ({ ...t, questions: [] }));
  assert.equal(store.bookingByToken(doing.token).answers[0].answer, '42');
  assert.equal(store.eventBySlug(event.slug).questions.length, 1, 'the ones for everybody stay');

  assert.throws(() => save((t) => ({ ...t, questions: asks(' ') })), problem(/Write your question/));
  assert.throws(() => save((t) => ({ ...t, questions: asks('1', '2', '3', '4', '5', '6') })), problem(/5 questions/));
});

test('the event form carries each ticket\'s description and questions', async () => {
  const me = member();
  const two = { ...details, t0_name: 'Floor', t0_places: '5', t0_s0_start: '2027-02-20T19:00', t0_s0_end: '22:00', t0_info: 'Standing', t0_q0_text: 'Kept <i>', t0_q0_required: '1', t1_name: 'Seats', t1_places: '5', t1_s0_start: '2027-02-20T19:00', t1_s0_end: '22:00' };
  const refused = await me.post('/new/blank', { ...two, t1_q0_text: '' });
  assert.equal(refused.status, 422);
  const again = await refused.text();
  assert.match(again, /Kept &lt;i&gt;/);
  assert.match(again, /data-start="tickets"/, 'opens on the page with the mistake');
  const base = (await me.post('/new/blank', two)).headers.get('location');
  const [floor, seats] = store.eventByManageToken(base.slice(3)).tickets;
  assert.deepEqual([floor.info, floor.questions.map((q) => [q.text, q.required]), seats.info, seats.questions], ['Standing', [['Kept <i>', 1]], '', []]);
  assert.match(await (await me.get(`${base}/tickets`)).text(), /1 question of its own/);
  for (const part of ['', '/tickets', '/venue', '/edit', '/preview']) assert.doesNotMatch(await (await me.get(base + part)).text(), /undefined|null<|\[object/);
});

test('a person can be put in a held place without taking one off sale', async () => {
  const me = member();
  const event = make({ capacity: '10', holds: [{ what: 'Wheelchair spaces', places: 2 }, { what: 'Crew', places: 1 }], tickets: [ticket('Early', 7, at('17:00', '19:00')), ticket('Late', 7, at('19:00', '21:00'))] });
  const [early, late] = event.tickets;
  const [chairs, crew] = event.holds;
  const add = (more) => store.addHeld(event, { hold: chairs.id, ticket: early.id, name: 'Robin', size: 2, ...more });
  const now = () => store.eventBySlug(event.slug);
  const robin = add({ key: 'once' });
  assert.equal(add({ key: 'once' }).token, robin.token, 'sent twice, booked once');
  assert.deepEqual(now().tickets.map((t) => [t.left, t.booked]), [[7, 0], [7, 0]], 'nothing came off sale');
  assert.throws(() => add({ size: 1 }), problem(/Wheelchair spaces is full/));
  assert.equal(add({ ticket: late.id, name: 'Sam' }).size, 2, 'the same space is free again later');
  for (const [bad, words] of [[{ name: ' ' }, /who is going/], [{ hold: 'nope' }, /changed/], [{ ticket: '' }, /which ticket/], [{ hold: crew.id, size: 2 }, /Only 1 place is left in Crew/], [{ hold: crew.id, size: 0 }, /how many/]]) assert.throws(() => add(bad), problem(words));

  // The room can be full on both sides at once, and never more than it fits.
  store.book(event.slug, { name: 'Public', size: 7, ticket: early.id });
  add({ hold: crew.id, name: 'Lee', size: 1 });
  assert.throws(() => store.book(event.slug, { name: 'Over', size: 1, ticket: early.id }), problem(/filled up/));
  assert.equal(store.doorList(event).guests.filter((g) => g.time === early.times[0].id).reduce((n, g) => n + g.size, 0), 10);
  assert.equal(store.doorList(event).guests.find((g) => g.name === 'Robin').answer, 'Wheelchair spaces');

  // Changes that would strand someone are refused. A rename is fine.
  const save = (holds, tickets = ids(now())) => store.updateEvent(now(), { ...details, tickets, holds });
  assert.throws(() => save([crew]), problem(/Robin is booked into Wheelchair spaces/));
  assert.throws(() => save([{ ...chairs, places: 1 }, crew]), problem(/2 people are booked into Wheelchair spaces/));
  assert.throws(() => save([chairs, crew], ids(now()).slice(0, 1)), problem(/People have booked/), 'a ticket with only held people counts as booked');
  assert.equal(save([{ ...chairs, what: 'Step-free seats' }, crew]).holds[0].id, chairs.id);
  assert.equal(store.doorList(event).guests.find((g) => g.name === 'Robin').answer, 'Step-free seats');
  assert.deepEqual(save([{ what: 'step-free seats', places: 2, id: '' }, { what: 'Crew', places: 1 }]).holds.map((h) => h.id), [chairs.id, crew.id], 'without ids, names match them up');

  // The ticket never says what the place was held for.
  const page = await (await get(`/t/${robin.token}`)).text();
  assert.match(page, /You.{1,6}re in, Robin/);
  assert.doesNotMatch(page, /Step-free seats|Wheelchair/);

  // Handing back frees the held place, not one on sale.
  store.handBack(robin.token, 1, 2);
  assert.deepEqual([now().tickets[0].left, store.heldPlaces(now())[0].tickets[0].left], [0, 1]);
  const base = `/m/${event.manage_token}`;
  assert.equal((await me.post(`${base}/held`, { remove: String(robin.id) })).status, 303);
  assert.match(await (await get(`/t/${robin.token}`)).text(), /This ticket was cancelled/);
  assert.equal(store.heldPlaces(now())[0].tickets[0].left, 2);
});

test('held places on the tickets page', async () => {
  const me = member();
  const event = draft({ capacity: '10', holds: [{ what: 'Crew <b>', places: 2 }] });
  const base = `/m/${event.manage_token}`;
  const [hold] = event.holds;
  const refused = await me.post(`${base}/held`, { hold: hold.id, name: 'Kim <i>', size: '5' });
  assert.equal(refused.status, 422);
  const again = await refused.text();
  assert.match(again, /Only 2 places are left in Crew &lt;b&gt;/);
  assert.match(again, /value="Kim &lt;i&gt;"/);
  const reply = await me.post(`${base}/held`, { hold: hold.id, name: 'Kim <i>', size: '1' });
  assert.equal(reply.status, 303, 'works before bookings open');
  const page = await (await me.get(reply.headers.get('location'))).text();
  assert.match(page, /Kim &lt;i&gt; is in/);
  assert.match(page, /1 of 2 used/);
  for (const part of ['', '/tickets', '/sales', '/venue', '/edit']) assert.doesNotMatch(await (await me.get(base + part)).text(), /undefined|null<|\[object|NaN/);

  // Someone else's event can't be used to remove them.
  const [kim] = store.heldPlaces(store.eventByManageToken(event.manage_token))[0].people;
  await me.post(`/m/${draft().manage_token}/held`, { remove: String(kim.id) });
  assert.equal(store.bookingByToken(kim.token).size, 1);
  store.setOpen(event, true);
  store.setArrived(event, kim.id, event.tickets[0].times[0].id, 1);
  assert.equal((await me.post(`${base}/held`, { remove: String(kim.id) })).status, 422, 'someone inside stays');
});

// ---- Paid tickets ----
const buyer = { name: 'Ana', size: 2, email: 'ana.secret@example.com', phone: '+61 (0)400-555-111' };
function shop(t, file = ':memory:') {
  const paidStore = openStore(file, () => clock, { key, payments: true });
  t.after(() => paidStore.close());
  const sell = (more = {}, ticketMore = {}) => {
    const event = paidStore.createEvent('blank', { ...details, tickets: [{ ...ticket('Seat', 10, at('19:00', '22:00')), price: '12.50', ...ticketMore }], ...more });
    paidStore.setOpen(event, true);
    return paidStore.eventBySlug(event.slug);
  };
  return { paidStore, sell };
}
const later = (minutes) => { const was = clock; clock = new Date(clock.getTime() + minutes * 60_000); return () => { clock = was; }; };

test('a paid ticket needs a price that makes sense and somewhere to send it', (t) => {
  const { paidStore, sell } = shop(t);
  assert.deepEqual(['', '0', '$5', '12.5', '999.99'].map((price) => sell({}, { price }).tickets[0].cents), [0, 0, 500, 1250, 99999]);
  for (const price of ['0.5', '-3', '1e3', '12.345', 'ten', '1000.01', '1,000']) assert.throws(() => sell({}, { price }), problem(/price|costs|cost/), price);
  const event = sell();
  for (const email of ['', 'ana', 'a@b', 'a b@example.com', 'a@example.com, b@example.com', 'a@example.com\nBcc: x@example.com', '<a@example.com>', `${'a'.repeat(250)}@example.com`]) assert.throws(() => paidStore.book(event.slug, { ...buyer, email }), problem(/email/), email);
  for (const phone of ['', '123', 'call me', '0400 555 111 ext 5 <b>']) assert.throws(() => paidStore.book(event.slug, { ...buyer, phone }), problem(/phone/), phone);
});

test('nobody gets a place without paying, and places wait while they do', (t) => {
  const { paidStore, sell } = shop(t);
  const event = sell({ capacity: '3' });
  const now = () => paidStore.eventBySlug(event.slug);
  const order = paidStore.book(event.slug, { ...buyer, key: 'same', cents: 1, price: 0 });
  assert.deepEqual([order.isOrder, order.cents, order.status], [true, 2500, 'pending'], 'the price comes from the event, whatever is sent');
  assert.equal(paidStore.book(event.slug, { ...buyer, key: 'same' }).token, order.token, 'sent twice, ordered once');
  assert.deepEqual([now().left, now().booked, paidStore.guests(event.id).length], [1, 0, 0]);
  assert.throws(() => paidStore.book(event.slug, buyer), problem(/Only 1 place/));
  assert.throws(() => paidStore.completeOrder(order.token, { cents: 1 }), /different amount/);
  assert.equal(now().booked, 0);

  // A new price doesn't change what someone already agreed to.
  paidStore.updateEvent(now(), { ...details, capacity: '3', tickets: ids(now()).map((x) => ({ ...x, price: '99' })) });
  const booking = paidStore.completeOrder(order.token, { cents: 2500 });
  assert.equal(paidStore.completeOrder(order.token, { cents: 2500 }).token, booking.token, 'told twice, booked once');
  assert.deepEqual([booking.cents, booking.size, now().booked, now().left], [2500, 2, 2, 1]);
  assert.throws(() => paidStore.handBack(booking.token, 1, 2), problem(/can't be handed back/));
});

test('money that comes late never oversells', (t) => {
  const { paidStore, sell } = shop(t);
  const event = sell({ capacity: '2' });
  const slow = paidStore.book(event.slug, { ...buyer, key: 'slow' });
  const back = later(31);
  try {
    assert.equal(paidStore.orderByToken(slow.token).status, 'expired');
    assert.equal(paidStore.eventBySlug(event.slug).left, 2, 'the places are free again');
    const quick = paidStore.book(event.slug, { ...buyer, key: 'quick' });
    paidStore.completeOrder(quick.token, { cents: quick.cents });
    assert.equal(paidStore.completeOrder(slow.token, { cents: slow.cents }), null);
    assert.equal(paidStore.orderByToken(slow.token).status, 'refund');
    assert.equal(paidStore.eventBySlug(event.slug).booked, 2);
    const roomy = sell({ capacity: '9' });
    const late = paidStore.book(roomy.slug, { ...buyer, key: 'late' });
    later(31);
    assert.equal(paidStore.completeOrder(late.token, { cents: late.cents }).size, 2, 'late but there is still room');
  } finally { back(); }
});

test('a stolen database does not give away contact details', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'front-left-'));
  const { paidStore, sell } = shop(t, join(folder, 'paid.db'));
  const event = sell();
  const waiting = paidStore.book(event.slug, { ...buyer, key: 'one' });
  const paid = paidStore.book(event.slug, { ...buyer, key: 'two' });
  const booking = paidStore.completeOrder(paid.token, { cents: paid.cents });
  const files = readdirSync(folder);
  assert.ok(files.length > 0);
  for (const name of files) {
    const raw = readFileSync(join(folder, name)).toString('latin1');
    for (const secret of ['ana.secret', '400555111', '400-555-111', '+61']) assert.ok(!raw.includes(secret), `${secret} is in ${name}`);
  }
  // Everything the store hands out is masked too.
  const out = JSON.stringify([waiting, paid, booking, paidStore.guests(event.id), paidStore.doorList(event), paidStore.orderByToken(waiting.token)]);
  assert.doesNotMatch(out, /ana\.secret|400555111|v1\./);
  assert.deepEqual([booking.email, booking.phone], ['a•••@example.com', '••• 111']);
  assert.doesNotMatch(JSON.stringify(paidStore.doorList(event)), /example\.com|111|2500|12\.5/, 'the door gets no contact or money details');

  // Locked text can't be opened with another key, changed, or moved to someone else.
  const seal = createSeal(key);
  const locked = seal.lock('ana@example.com', 'one email');
  assert.equal(seal.open(locked, 'one email'), 'ana@example.com');
  assert.notEqual(seal.lock('ana@example.com', 'one email'), locked, 'the same email never looks the same twice');
  assert.throws(() => createSeal(newKey()).open(locked, 'one email'));
  assert.throws(() => seal.open(locked, 'two email'));
  assert.throws(() => seal.open(locked.slice(0, -3) + (locked.endsWith('AAA') ? 'BBB' : 'AAA'), 'one email'));
  assert.throws(() => createSeal(Buffer.from('short')));
});

test('contact details are forgotten after the event', (t) => {
  const { paidStore, sell } = shop(t);
  const event = sell();
  const order = paidStore.book(event.slug, buyer);
  const booking = paidStore.completeOrder(order.token, { cents: order.cents });
  const unpaid = paidStore.book(event.slug, { ...buyer, key: 'unpaid' });
  const was = clock;
  try {
    clock = new Date(2027, 2, 20, 12, 0);
    paidStore.forgetOld();
    assert.equal(paidStore.bookingByToken(booking.token).email, 'a•••@example.com', 'still there within 30 days');
    assert.equal(paidStore.orderByToken(unpaid.token), null, 'orders nobody paid for go after a day');
    clock = new Date(2027, 2, 23, 12, 0);
    paidStore.forgetOld();
    const after = paidStore.bookingByToken(booking.token);
    assert.deepEqual([after.email, after.phone, after.cents], ['', '', 2500], 'the sale stays, the details go');
  } finally { clock = was; }
});

test('without payments connected, paid tickets stay off sale', async () => {
  const seat = { ...ticket('Seat', 10, at('19:00', '22:00')), price: '10' };
  const event = draft({ tickets: [seat] });
  assert.throws(() => store.setOpen(event, true), problem(/payments aren't connected/));
  const free = make();
  assert.throws(() => store.updateEvent(free, { ...details, tickets: ids(free).map((x) => ({ ...x, price: '10' })) }), problem(/payments aren't connected/));
  assert.doesNotMatch(await (await get(`/e/${free.slug}`)).text(), /name="email"|name="phone"/, 'free bookings never ask for contact details');
});

test('buying a ticket in the demo, and trying to skip paying outside it', async (t) => {
  const { paidStore, sell } = shop(t);
  // On the real side this is a buyer with an account. The organiser's pages here belong to nobody yet.
  const account = paidStore.createAccount({ name: 'Ana', email: 'ana.login@example.com', password: 'x', recovery: 'y' });
  const login = `login=${paidStore.startSession(account.id)}`;
  const open = async (options) => {
    const app = createApp(paidStore, options);
    await new Promise((done) => app.listen(0, '127.0.0.1', done));
    t.after(() => { app.close(); app.closeAllConnections(); });
    const url = `http://127.0.0.1:${app.address().port}`;
    return (path, body, headers) => fetch(url + path, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie: options.demo ? 'side=guest' : login, ...headers }, redirect: 'manual' });
  };
  const real = await open({}), pretend = await open({ demo: () => paidStore });
  const event = sell({ tickets: [{ ...ticket('Seat', 5, at('19:00', '22:00')), price: '12.50' }, ticket('Stand', 5, at('19:00', '22:00'))] });
  const [seat, stand] = event.tickets;
  const form = { ...buyer, size: '2', ticket: String(seat.id) };

  const page = await (await real(`/e/${event.slug}`)).text();
  assert.match(page, /name="email"[^>]*value="ana\.login@example\.com"/, 'filled in for the person whose account it is');
  const stranger = await (await real(`/e/${event.slug}`, null, { cookie: '' })).text();
  assert.match(stranger, /You need an account to buy/);
  assert.doesNotMatch(stranger, /name="phone"/, 'nothing is asked for before they log in');
  const refused = await real(`/e/${event.slug}/book`, form, { cookie: '' });
  assert.equal(refused.headers.get('location'), `/login?as=guest&next=/e/${event.slug}`);
  assert.match(page, /\$12\.50/);
  assert.doesNotMatch(page, /name="email"[^>]* required/, 'the free ticket must still work without scripts');
  assert.match((await real(`/e/${event.slug}/book`, { name: 'Free', size: '1', ticket: String(stand.id) })).headers.get('location'), /^\/t\//);
  const wrong = await real(`/e/${event.slug}/book`, { ...form, email: 'oops"><script>' });
  assert.equal(wrong.status, 422);
  assert.doesNotMatch(await wrong.text(), /oops"><script>/);

  const order = (await real(`/e/${event.slug}/book`, form)).headers.get('location');
  assert.match(order, /^\/o\//);
  assert.equal((await real(`${order}/pay`, {})).status, 404, 'saying it is paid does nothing in the real app');
  assert.equal(paidStore.guests(event.id).length, 1);
  assert.equal((await real(order, null, { cookie: '' })).status, 303, 'an order only opens for its buyer');
  assert.equal((await pretend(`${order}/pay`, {}, { origin: 'https://elsewhere.example' })).status, 403);
  const shownOrder = await (await pretend(order)).text();
  assert.match(shownOrder, /This payment is pretend/);
  assert.match(shownOrder, /\$25/);
  assert.doesNotMatch(shownOrder, /ana\.secret|card number|cvc/i);

  const ticketPath = (await pretend(`${order}/pay`, { cents: '1' })).headers.get('location');
  const mine = await (await pretend(ticketPath)).text();
  assert.match(mine, /\$25 paid/);
  assert.match(mine, /See it in Google Wallet/);
  assert.doesNotMatch(mine, /ana\.secret|handback|undefined|\[object/);
  assert.equal((await pretend(order)).headers.get('location'), ticketPath, 'going back leads to the ticket');
  const base = `/m/${event.manage_token}`;
  const salesPage = await (await real(`${base}/sales`)).text();
  assert.match(salesPage, /\$25[\s\S]*in ticket sales/);
  assert.match(salesPage, /a•••@example\.com/);
  for (const part of ['', '/sales', '/tickets', '/access', '/edit']) assert.doesNotMatch(await (await real(base + part)).text(), /ana\.secret|400555111|undefined|NaN/, part);

  // Letting go frees the places, and a cancelled order can't be paid.
  const second = (await pretend(`/e/${event.slug}/book`, form)).headers.get('location');
  await pretend(`${second}/cancel`, {});
  assert.equal(paidStore.eventBySlug(event.slug).tickets[0].left, 3);
  assert.equal((await pretend(`${second}/pay`, {})).status, 422);
  assert.equal(paidStore.guests(event.id).length, 2);

  const limited = await open({ bookingsPerMinute: 2 });
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await limited(`/e/${event.slug}/book`, { name: 'x' })).status);
  assert.ok(codes.includes(429), 'one address cannot flood an event with orders');
});

// ---- Accounts ----
const outsider = { cookie: '' };
/** The same database behind its own server, so its limits on tries start fresh. */
async function serve(t, options = {}) {
  const app = createApp(store, { now: () => clock, ...options });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); });
  return (path, body, cookie = '', headers = {}) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie, ...headers }, redirect: 'manual' });
}
const codeIn = (page) => page.match(/value="([A-Z0-9]{5}(?:-[A-Z0-9]{5}){3})"/)[1];

test('signing up, logging in and logging out', async (t) => {
  const ask = await serve(t);
  assert.match(await (await ask('/')).text(), /Organiser[\s\S]*Guest/);
  const form = { name: 'Rae', email: ' Rae@Example.com ', password: PASSWORD };
  for (const bad of [{ password: 'short' }, { password: 'password123' }, { password: '1111111111' }, { password: 'rae@example.com' }, { email: 'nope' }, { name: ' ' }]) {
    const reply = await ask('/signup', { ...form, ...bad });
    assert.equal(reply.status, 422, JSON.stringify(bad));
    assert.deepEqual(reply.headers.getSetCookie(), []);
    assert.ok(!(await reply.text()).includes(`value="${bad.password ?? PASSWORD}"`), 'a password is never sent back');
  }
  const made = await ask('/signup', form);
  assert.match(made.headers.getSetCookie()[0], /^login=[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/);
  assert.ok(codeIn(await made.text()));
  assert.equal((await ask('/signup', { ...form, email: 'RAE@example.com' })).status, 422, 'one account for each email');

  const one = await ask('/login', { email: 'rae@example.com', password: 'violet kettle parades' });
  const two = await ask('/login', { email: 'nobody@example.com', password: PASSWORD });
  const plain = async (reply) => (await reply.text()).replace(/value="[^"]*"/g, '');
  assert.deepEqual([one.status, two.status], [422, 422]);
  assert.equal(await plain(one), await plain(two), 'a wrong password and a missing account look the same');

  const cookie = loginCookie(await ask('/login', { email: 'RAE@example.com', password: PASSWORD }));
  assert.match(await (await ask('/account', null, cookie)).text(), /rae@example\.com/);
  await ask('/logout', { x: '1' }, cookie);
  assert.equal((await ask('/account', null, cookie)).headers.get('location'), '/login?next=/account', 'the old cookie is dead, not just forgotten');
  assert.equal((await ask('/login', form, '', { 'sec-fetch-site': 'cross-site' })).status, 403);

  // Only ever sends people on to its own pages.
  for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', '/%0d%0aSet-Cookie:x', '/%2F/evil.example', 'javascript:alert(1)']) {
    const to = (await ask(`/login?next=${next}`, { email: 'rae@example.com', password: PASSWORD })).headers.get('location');
    assert.ok(to === '/' || new URL(to, 'http://here.example').host === 'here.example', `${next} became ${to}`);
  }
  assert.equal((await ask('/login?next=/new/blank', form)).headers.get('location'), '/new/blank');
});

test('guessing passwords and recovery codes is stopped', async (t) => {
  const ask = await serve(t);
  await ask('/signup', { name: 'Uma', email: 'uma@example.com', password: PASSWORD });
  const guess = (password) => ask('/login', { email: 'uma@example.com', password });
  await Promise.all(Array.from({ length: 8 }, (_, i) => guess(`wrong guess ${i}`)));
  const right = await guess(PASSWORD);
  assert.equal(right.status, 422, 'even the right password waits');
  assert.match(await right.text(), /Too many tries/);
  assert.match(await (await ask('/forgot', { email: 'uma@example.com', code: 'AAAAA-AAAAA-AAAAA-AAAAA', password: PASSWORD })).text(), /Too many tries/, 'the recovery code is not a way around');
  const back = later(16);
  try { assert.equal((await guess(PASSWORD)).status, 303); } finally { back(); }
});

test('a recovery code works once, and a new password logs out everyone else', async (t) => {
  const ask = await serve(t);
  const email = 'ivy@example.com';
  const made = await ask('/signup', { name: 'Ivy', email, password: PASSWORD });
  const thief = loginCookie(made);
  const code = codeIn(await made.text());
  const fresh = 'amber window ladder';
  assert.equal((await ask('/forgot', { email, code: 'AAAAA-AAAAA-AAAAA-AAAAA', password: fresh })).status, 422);
  assert.equal((await ask('/forgot', { email: 'org@example.com', code, password: fresh })).status, 422, "not for someone else's account");
  // Sent twice at once, it still only works once.
  const both = await Promise.all([1, 2].map(() => ask('/forgot', { email, code: code.toLowerCase().replaceAll('-', ' '), password: fresh })));
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 422]);
  assert.equal((await ask('/account', null, thief)).status, 303);
  assert.equal((await ask('/login', { email, password: PASSWORD })).status, 422);
  const mine = loginCookie(await ask('/login', { email, password: fresh }));
  const other = loginCookie(await ask('/login', { email, password: fresh }));

  assert.equal((await ask('/account/password', { current: 'not my password', password: PASSWORD }, mine)).status, 422);
  assert.equal((await ask('/account/code', { current: 'not my password' }, mine)).status, 422);
  assert.equal((await ask('/account', null, other)).status, 200);
  const changed = await ask('/account/password', { current: fresh, password: PASSWORD }, mine);
  assert.equal(changed.status, 303);
  for (const old of [mine, other]) assert.equal((await ask('/account', null, old)).status, 303);
  const now = loginCookie(changed);
  const another = loginCookie(await ask('/login', { email, password: PASSWORD }));
  await ask('/account/others', { x: '1' }, now);
  assert.deepEqual([(await ask('/account', null, now)).status, (await ask('/account', null, another)).status], [200, 303]);
  const back = later(31 * 24 * 60);
  try { assert.equal((await ask('/account', null, now)).status, 303, 'a login ends after 30 days'); } finally { back(); }
});

test("an organiser's links are no use to anyone else", async () => {
  const me = member(), other = member();
  const path = (await me.post('/new/trivia', { ...details, ...formTimes, title: 'Locked quiz' })).headers.get('location');
  await me.post(`${path}/open`, { open: '1' });
  const venue = (await me.post('/new-venue', { name: 'My hall', capacity: '20' })).headers.get('location').split('?')[0];
  const event = store.eventByManageToken(path.slice(3));
  assert.match(await (await me.get(path)).text(), /Only you can open this page/);

  const pages = ['', '/tickets', '/schedule', '/checklist', '/access', '/sales', '/preview', '/edit', '/venue'].map((x) => path + x).concat(venue);
  for (const page of pages) {
    assert.equal((await me.get(page)).status, 200, page);
    assert.equal((await other.get(page)).status, 404, page);
    const reply = await get(page, outsider);
    assert.deepEqual([reply.status, reply.headers.get('location')], [303, `/login?next=${page}`]);
    assert.doesNotMatch(await reply.text(), /Locked quiz|My hall/);
    assert.equal((await fetch(base + page, { method: 'HEAD', redirect: 'manual' })).status, 303);
  }
  const before = JSON.stringify([store.eventById?.(event.id), store.eventByManageToken(event.manage_token), store.venueOf(event), store.placeByToken(venue.slice(3))]);
  for (const page of [`${path}/open`, `${path}/held`, `${path}/edit`, `${path}/venue`, `${path}/task`, venue, `${venue}/remove`]) {
    assert.equal((await other.post(page, { open: '0', add: 'x', name: 'Taken', capacity: '1' })).status, 404, page);
    assert.equal((await post(page, { open: '0', add: 'x' }, outsider)).headers.get('location'), '/login', page);
  }
  assert.equal(JSON.stringify([store.eventById?.(event.id), store.eventByManageToken(event.manage_token), store.venueOf(event), store.placeByToken(venue.slice(3))]), before, 'nothing changed');

  // The organiser's own internal token is not a way in either.
  const { token } = ownerOf(me);
  for (const page of [`/me/${token}`]) assert.equal((await get(page, outsider)).status, 404);
  for (const action of ['open', 'renew', 'leave']) assert.equal((await other.post(`/me/${token}/${action}`)).status, 404);
  assert.doesNotMatch(await (await get('/', { cookie: `me=${token}` })).text(), /Locked quiz/);
  assert.equal((await get(path, { cookie: `me=${token}` })).status, 303);

  // Guests and the door carry on as before.
  assert.equal((await get(`/e/${event.slug}`, outsider)).status, 200);
  assert.equal((await get(`/d/${event.door_token}/list`, outsider)).status, 200);
});

test('events from before accounts move in only when asked, and then lock', async () => {
  const owner = store.newOrganiser();
  const event = store.createEvent('trivia', { tickets: [ticket('', '', at('19:00', '22:00'))], ...details, title: 'Early quiz' }, owner);
  const path = `/m/${event.manage_token}`;
  const visitor = member();
  visitor.cookies.me = owner.token;
  assert.match(await visitor.home(), /This browser has 1 event that isn(?:'|&#39;)t in an account/);
  assert.equal(store.eventsOf(ownerOf(visitor)).length, 0, 'logging in on a shared computer takes nothing');
  assert.equal((await get(path, outsider)).status, 200);
  await visitor.post('/account/claim');
  assert.match(await visitor.home(), /Early quiz/);
  assert.equal(visitor.cookies.me, undefined);
  assert.equal((await get(path, outsider)).status, 303);
  assert.equal((await get(`/me/${owner.token}`, outsider)).status, 404);
});

test('guests keep tickets in their account, and can still book without one', async () => {
  const event = make({ title: 'Ticket keeper' });
  const guest = member(), other = member();
  assert.match(await (await guest.get('/tickets')).text(), /No tickets yet/);
  const mine = (await guest.post(`/e/${event.slug}/book`, { name: 'Member', size: '1', key: 'kept' })).headers.get('location');
  assert.match(await (await guest.get('/tickets')).text(), /Ticket keeper/);
  assert.match(await (await guest.get(mine)).text(), /saved in/);
  assert.doesNotMatch(await (await other.get('/tickets')).text(), /Ticket keeper/);

  const loose = (await post(`/e/${event.slug}/book`, { name: 'Walk', size: '1', key: 'loose' }, outsider)).headers.get('location');
  assert.match(await (await get(loose, outsider)).text(), new RegExp(`/login\\?as=guest&(?:amp;)?next=${loose}`));
  assert.match(await (await other.get(loose)).text(), /Keep it in my tickets/);
  await other.post(`${loose}/keep`);
  assert.match(await (await other.get('/tickets')).text(), /Ticket keeper/);
  assert.equal((await other.get('/')).headers.get('location'), '/tickets', 'someone with only tickets starts there');
  assert.equal((await post(`${loose}/keep`, {}, outsider)).status, 303);
});

test('a stolen database has no emails, passwords, codes or logins in it', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'front-left-'));
  const kept = openStore(join(folder, 'accounts.db'), () => clock, { key });
  const app = createApp(kept, { secure: true });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); kept.close(); });
  const reply = await fetch(`http://127.0.0.1:${app.address().port}/signup`, { method: 'POST', body: new URLSearchParams({ name: 'Zed', email: 'zed.hidden@example.com', password: PASSWORD }) });
  const [line] = reply.headers.getSetCookie();
  assert.match(line, /^__Host-login=[\w-]+; Path=\/; .*HttpOnly; SameSite=Lax; Secure$/);
  const secrets = ['zed.hidden', PASSWORD, line.match(/=([\w-]+)/)[1], codeIn(await reply.text())];
  secrets.push(secrets[3].replaceAll('-', ''));
  for (const name of readdirSync(folder)) {
    const raw = readFileSync(join(folder, name)).toString('latin1');
    secrets.forEach((secret, i) => assert.ok(!raw.includes(secret), `secret ${i} is in ${name}`));
  }
});

// ---- Tickets in accounts, and Google Wallet ----
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const wallet = createWallet({ issuer: '3388000000012345678', email: 'wallet@example.iam.gserviceaccount.com', key: google.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const passIn = (link) => {
  const [head, body, signature] = link.match(/^https:\/\/pay\.google\.com\/gp\/v\/save\/([\w.-]+)$/)[1].split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(google.publicKey, signature, 'base64url'), 'signed with the right key');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  return { claims, about: claims.payload.eventTicketClasses[0], pass: claims.payload.eventTicketObjects[0] };
};

test('a paid ticket goes into the account that bought it, and opens for nobody else', async (t) => {
  const { paidStore, sell } = shop(t);
  const app = createApp(paidStore, { secure: true, wallet, now: () => clock });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const people = ['ana', 'ben'].map((name) => paidStore.createAccount({ name, email: `${name}@example.com`, password: 'x', recovery: name }));
  const [ana, ben] = people.map((a) => `__Host-login=${paidStore.startSession(a.id)}`);
  const ask = (path, cookie, body) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie }, redirect: 'manual' });
  const event = sell();
  const order = (await ask(`/e/${event.slug}/book`, ana, { ...buyer, size: '2' })).headers.get('location');
  for (const action of ['', '/cancel']) assert.equal((await ask(order + action, ben, action ? { x: '1' } : undefined)).status, 404);
  assert.equal(paidStore.orderByToken(order.slice(3)).status, 'pending');

  // The payment lands while the buyer's phone is off, and the ticket is still in their account.
  const booking = paidStore.completeOrder(order.slice(3), { cents: 2500 });
  const path = `/t/${booking.token}`;
  assert.match(await (await ask('/tickets', ana)).text(), new RegExp(path));
  assert.equal((await ask(path, ana)).status, 200);
  assert.equal((await ask(order, ana)).headers.get('location'), path);
  for (const [cookie, status] of [[ben, 404], ['', 303]]) {
    for (const page of [path, `${path}/wallet`]) assert.equal((await ask(page, cookie)).status, status, page);
    assert.equal((await ask(`${path}/keep`, cookie, { x: '1' })).status, status, 'nobody can add it to their own account');
    assert.equal((await ask(`${path}/handback`, cookie, { count: '1', from: '2' })).status, status);
  }
  assert.doesNotMatch(await (await ask('/tickets', ben)).text(), new RegExp(path));

  const reply = await ask(`${path}/wallet`, ana);
  assert.equal(reply.status, 303);
  const { pass } = passIn(reply.headers.get('location'));
  assert.match(pass.linksModuleData.uris[0].uri, new RegExp(`^https://.*${path}$`));
});

test('a Google Wallet pass has the right details and gives away nothing else', () => {
  const event = make({ title: 'Quiz night', place: 'Bowls club', questions: [{ text: 'Allergies?' }], after_info: 'Door code 4471' });
  const booked = store.book(event.slug, { name: 'Ana', size: 2, answers: { [event.questions[0].id]: 'Peanuts' } });
  const booking = store.bookingByToken(booked.token);
  const link = wallet.link(booking, '');
  const { claims, about, pass } = passIn(link);
  assert.deepEqual([claims.iss, claims.aud, claims.typ], ['wallet@example.iam.gserviceaccount.com', 'google', 'savetowallet']);
  assert.deepEqual([about.eventName.defaultValue.value, about.venue.name.defaultValue.value, about.dateTime], ['Quiz night', 'Bowls club', { start: '2027-02-20T19:00:00', end: '2027-02-20T22:00:00' }]);
  assert.deepEqual([pass.ticketHolderName, pass.textModulesData[0].body, pass.classId], ['Ana', '2 people', about.id]);
  for (const id of [about.id, pass.id]) assert.match(id, /^3388000000012345678\.[\w.-]+$/);
  for (const secret of [booking.token, event.slug, event.manage_token, event.door_token, 'Peanuts', '4471']) assert.ok(!JSON.stringify(claims).includes(secret), secret);

  // Different events and guests never share a pass, and changed details make a new one.
  assert.equal(passIn(wallet.link(booking, '')).pass.id, pass.id);
  assert.notEqual(passIn(wallet.link(store.bookingByToken(store.book(event.slug, { name: 'Ana', size: 2 }).token), '')).pass.id, pass.id);
  store.updateEvent(event, { ...details, title: 'Quiz night', place: 'Town hall', tickets: ids(event) });
  assert.notEqual(passIn(wallet.link(store.bookingByToken(booked.token), '')).about.id, about.id);

  // Long names in any alphabet still fit in a link that works.
  const long = make({ title: '長'.repeat(80), place: '🎪'.repeat(60) });
  const wide = store.bookingByToken(store.book(long.slug, { name: '名'.repeat(80), size: 8 }).token);
  const made = wallet.link(wide, `https://front-left.example/t/${wide.token}`);
  passIn(made);
  assert.ok(made.length - 'https://pay.google.com/gp/v/save/'.length <= 1800, String(made.length));
  const late = make({ tickets: [ticket('', '', { ...at('19:00', ''), open: '1' })] });
  assert.equal(passIn(wallet.link(store.bookingByToken(store.book(late.slug, { name: 'A', size: 1 }).token), '')).about.dateTime.end, undefined, 'no made-up finish');
});

test('the Google Wallet link only shows when it is set up', async (t) => {
  const event = make({ title: 'Wallet night' });
  const path = `/t/${store.book(event.slug, { name: 'Ana', size: 1 }).token}`;
  assert.doesNotMatch(await (await get(path)).text(), /Google Wallet/);
  assert.equal((await get(`${path}/wallet`)).status, 404);
  const ask = await serve(t, { wallet });
  const page = await (await ask(path)).text();
  assert.match(page, /Add to Google Wallet/);
  assert.doesNotMatch(page, /pay\.google\.com/, 'Google gets nothing until it is pressed');
  const { pass } = passIn((await ask(`${path}/wallet`)).headers.get('location'));
  assert.equal(pass.linksModuleData, undefined, 'a link that anyone could use stays out of the pass');
  for (const bad of [{ issuer: '' }, { email: '' }, { key: 'nope' }]) assert.throws(() => createWallet({ issuer: '1', email: 'a', key: google.privateKey, ...bad }));
});

// ---- PayPal, against a pretend PayPal ----
const PAY_TO = 'money@example.com';
/** Answers like PayPal's API. trouble can lose answers or change them. */
function fakePayPal() {
  const orders = new Map();
  const fake = { orders, calls: [], trouble: {}, last: () => [...orders.values()].at(-1) };
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const no = (issue, status = 422) => reply(status, { name: 'UNPROCESSABLE_ENTITY', debug_id: 'abc', details: [{ issue }] });
  fake.fetch = async (url, { method, body, headers }) => {
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://api-m.sandbox.paypal.com', 'only ever the test system');
    fake.calls.push(`${method} ${pathname.split('/').at(-1)}`);
    if (fake.trouble.down) throw new TypeError('fetch failed');
    if (pathname === '/v1/oauth2/token') return headers.Authorization === `Basic ${btoa('test-id:test-secret')}` ? reply(200, { access_token: 'pass', expires_in: 32400 }) : reply(401, { error: 'invalid_client' });
    assert.equal(headers.Authorization, 'Bearer pass');
    const [, , , , id, action] = pathname.split('/');
    if (!id) {
      const order = { id: `PP${orders.size + 1}`, status: 'PAYER_ACTION_REQUIRED', sent: JSON.parse(body), captures: [] };
      orders.set(order.id, order);
      return reply(200, { id: order.id, links: [{ rel: 'payer-action', href: `${fake.trouble.site ?? 'https://www.sandbox.paypal.com'}/checkoutnow?token=${order.id}` }] });
    }
    const order = orders.get(id);
    const [unit] = order.sent.purchase_units;
    if (action) {
      if (fake.trouble.issue) return no(fake.trouble.issue);
      if (order.captures.length) return no('ORDER_ALREADY_CAPTURED');
      if (order.status !== 'APPROVED') return no('ORDER_NOT_APPROVED');
      order.captures.push({ status: fake.trouble.capture ?? 'COMPLETED', amount: { ...unit.amount, ...fake.trouble.amount } });
      order.status = 'COMPLETED';
      if (fake.trouble.lost) throw new TypeError('connection lost');
      return reply(201, {});
    }
    return reply(200, { id, status: order.status, purchase_units: [{ ...unit, ...fake.trouble.unit, payments: { captures: order.captures } }] });
  };
  return fake;
}
async function paypalShop(t, places = 10) {
  const shopStore = openStore(':memory:', () => clock, { key, payments: 'paypal' });
  const fake = fakePayPal(), logs = [];
  const payments = createPayments(shopStore, createPayPal({ id: 'test-id', secret: 'test-secret', fetch: fake.fetch }), { log: (text) => logs.push(text) });
  const app = createApp(shopStore, { payments, now: () => clock });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); shopStore.close(); });
  const ask = (path, cookie = '', body) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie }, redirect: 'manual' });
  const [host, ana, ben] = ['host', 'ana', 'ben'].map((name) => {
    const account = shopStore.createAccount({ name, email: `${name}@example.com`, password: 'x', recovery: name });
    return { ...account, cookie: `login=${shopStore.startSession(account.id)}` };
  });
  const event = shopStore.createEvent('blank', { ...details, title: 'Supper', capacity: String(places), tickets: [{ ...ticket('Seat', places, at('19:00', '22:00')), price: '12.50' }] }, host.organiser);
  shopStore.setPayPal(host.id, PAY_TO);
  shopStore.setOpen(shopStore.eventBySlug(event.slug), true);
  const order = async (who = ana, size = '2') => (await ask(`/e/${event.slug}/book`, who.cookie, { ...buyer, size })).headers.get('location');
  /** Goes to PayPal and says yes there, but doesn't come back yet. */
  const approve = async (path, who = ana) => {
    const reply = await ask(`${path}/pay`, who.cookie, { x: '1' });
    assert.equal(reply.status, 303);
    assert.match(reply.headers.get('location'), /^https:\/\/www\.sandbox\.paypal\.com\/checkoutnow\?token=PP\d+$/);
    fake.last().status = 'APPROVED';
  };
  const left = () => shopStore.eventBySlug(event.slug).left;
  return { shopStore, fake, logs, payments, ask, host, ana, ben, event, order, approve, left };
}

test('paying with PayPal sends the money to the organiser and the ticket to the account', async (t) => {
  const { shopStore, fake, ask, host, ana, ben, event, order, approve, left } = await paypalShop(t);
  const path = await order();
  const checkout = await ask(path, ana.cookie);
  assert.match(checkout.headers.get('content-security-policy'), /form-action 'self' https:\/\/\*\.paypal\.com;/);
  assert.match(await checkout.text(), /This is a test[\s\S]*Pay \$25 with PayPal/);
  assert.doesNotMatch((await ask('/account', ana.cookie)).headers.get('content-security-policy'), /paypal/);
  await approve(path);
  const { sent } = fake.last();
  const [unit] = sent.purchase_units;
  assert.deepEqual([unit.amount, unit.payee], [{ currency_code: 'AUD', value: '25.00' }, { email_address: PAY_TO }]);
  assert.match(unit.invoice_id, /^TEST-[0-9A-F]{10}$/);
  assert.equal(sent.payment_source.paypal.experience_context.return_url.endsWith(`${path}/done`), true);
  // PayPal gets no guest details, and the organiser's PayPal reports don't show the order's private link.
  for (const secret of [buyer.name, 'ana.secret', '400555111', 'ana@example.com']) assert.ok(!JSON.stringify(sent).includes(secret), secret);
  assert.ok(!JSON.stringify({ ...unit }).includes(path.slice(3)));

  assert.equal((await ask(`${path}/done`, ben.cookie)).status, 404, 'nobody else can finish it');
  assert.equal(left(), 8);
  const done = (await ask(`${path}/done?token=PP999&PayerID=made-up`, ana.cookie)).headers.get('location');
  assert.match(done, /^\/t\//);
  assert.match(await (await ask(done, ana.cookie)).text(), new RegExp(`\\$25 paid, as a test[\\s\\S]*${unit.invoice_id}`));
  assert.match(await (await ask('/tickets', ana.cookie)).text(), new RegExp(done));
  assert.equal((await ask(done, ben.cookie)).status, 404);

  // Going back, reloading or pressing pay again never charges twice or makes a second ticket.
  const takes = fake.calls.filter((c) => c.endsWith('capture')).length;
  for (const [again, body] of [['/done'], [''], ['/pay', { x: '1' }], ['/cancel', { x: '1' }]]) await ask(path + again, ana.cookie, body);
  assert.equal(fake.calls.filter((c) => c.endsWith('capture')).length, takes);
  assert.equal(shopStore.guests(event.id).length, 1);
  assert.equal(left(), 8);
  assert.match(await (await ask(`/m/${event.manage_token}/sales`, host.cookie)).text(), /\$25[\s\S]*tests with no real money[\s\S]*Receipt TEST-/);
});

test('nobody gets a ticket without PayPal saying the right money arrived', async (t) => {
  const { shopStore, fake, ask, ana, event, order, approve } = await paypalShop(t);
  const none = () => assert.equal(shopStore.guests(event.id).length, 0);
  const path = await order();
  // Skipping PayPal altogether, then going there but not paying.
  await ask(`${path}/done`, ana.cookie); none();
  await ask(`${path}/pay`, ana.cookie, { x: '1' });
  const reply = await ask(`${path}/done?token=PP1&PayerID=x`, ana.cookie);
  assert.equal(reply.status, 422);
  assert.match(await reply.text(), /haven&#39;t paid yet/); none();
  // The bank says no, then they try again.
  fake.trouble = { issue: 'INSTRUMENT_DECLINED' };
  await approve(path);
  assert.match(await (await ask(`${path}/done`, ana.cookie)).text(), /couldn&#39;t take that payment[\s\S]*with PayPal/); none();
  // The wrong amount, the wrong currency, or a payment for something else.
  for (const trouble of [{ amount: { value: '0.01' } }, { amount: { currency_code: 'JPY' } }, { unit: { custom_id: 'another order' } }]) {
    fake.trouble = trouble;
    const other = await order();
    await approve(other);
    assert.equal((await ask(`${other}/done`, ana.cookie)).status, 500); none();
  }
  // Only PayPal's test site is ever opened.
  fake.trouble = { site: 'https://www.sandbox.paypal.com.example.net' };
  assert.equal((await ask(`${path}/pay`, ana.cookie, { x: '1' })).status, 422);
  fake.trouble = {};
  await approve(path);
  assert.match((await ask(`${path}/done`, ana.cookie)).headers.get('location'), /^\/t\//);
});

test('a payment is found again when the answer is lost, even if the guest never comes back', async (t) => {
  const { shopStore, fake, logs, payments, ask, ana, event, order, approve, left } = await paypalShop(t);
  const path = await order();
  await approve(path);
  fake.trouble = { lost: true };
  const text = await (await ask(`${path}/done`, ana.cookie)).text();
  assert.match(text, /reach PayPal[\s\S]*pay again/);
  assert.equal(shopStore.guests(event.id).length, 0);
  // While we don't know, it can't be cancelled or tidied away.
  fake.trouble = { down: true };
  assert.equal((await ask(`${path}/cancel`, ana.cookie, { x: '1' })).status, 422);
  const back = later(3 * 24 * 60);
  shopStore.forgetOld();
  await payments.sweep();
  back();
  fake.trouble = {};
  await payments.sweep();
  assert.equal(shopStore.ticketsFor(ana.person).length, 1);
  assert.equal(left(), 8);
  assert.deepEqual(shopStore.unsettled(), []);
  for (const line of logs) assert.doesNotMatch(line, /ana|test-secret|\/o\//i);
  assert.equal(fake.last().captures.length, 1);
});

test('nobody is charged once their places have gone', async (t) => {
  const { shopStore, fake, payments, ask, host, ana, ben, event, order, approve, left } = await paypalShop(t, 2);
  const slow = await order();
  await approve(slow);
  const back = later(31);
  assert.match(await (await ask(`${slow}/done`, ana.cookie)).text(), /ran out of time/);
  assert.equal(fake.last().captures.length, 0, 'no money was taken');
  assert.equal(left(), 2);
  // Cancelled in one tab, then approved in another.
  const dropped = await order();
  await approve(dropped);
  await ask(`${dropped}/cancel`, ana.cookie, { x: '1' });
  await ask(`${dropped}/done`, ana.cookie);
  assert.equal(fake.last().captures.length, 0);

  // Charged, but the answer came after someone else took the places. The organiser is told to send it back.
  const late = await order();
  await approve(late);
  fake.trouble = { lost: true };
  await ask(`${late}/done`, ana.cookie);
  fake.trouble = {};
  const more = later(31);
  const taken = await order(ben);
  await approve(taken, ben);
  assert.match((await ask(`${taken}/done`, ben.cookie)).headers.get('location'), /^\/t\//);
  await payments.sweep();
  assert.match(await (await ask(late, ana.cookie)).text(), /You are owed \$25/);
  assert.equal(shopStore.guests(event.id).length, 1, 'never oversold');
  assert.match(await (await ask(`/m/${event.manage_token}/sales`, host.cookie)).text(), /Payments to check[\s\S]*Ana, \$25[\s\S]*Send it back/);
  more(); back();
});

test('a payment PayPal is holding keeps its places until PayPal decides', async (t) => {
  const { shopStore, fake, payments, ask, host, ana, event, order, approve, left } = await paypalShop(t);
  const start = async () => { fake.trouble = { capture: 'PENDING' }; const path = await order(); await approve(path); assert.match(await (await ask(`${path}/done`, ana.cookie)).text(), /PayPal is checking your payment/); return path; };
  const path = await start();
  assert.equal((await ask(`${path}/cancel`, ana.cookie, { x: '1' })).status, 422, 'still being checked, so not cancelled');
  await ask(`${path}/pay`, ana.cookie, { x: '1' });
  assert.equal(fake.orders.size, 1, "they can't pay twice");
  assert.match(await (await ask(`/m/${event.manage_token}/sales`, host.cookie)).text(), /PayPal is holding this payment/);
  const back = later(2 * 24 * 60);
  shopStore.forgetOld();
  assert.equal(left(), 8);
  fake.last().captures[0].status = 'COMPLETED';
  await payments.sweep();
  assert.equal(shopStore.ticketsFor(ana.person).length, 1);

  const refused = await start();
  fake.last().captures[0].status = 'DECLINED';
  await payments.sweep();
  assert.equal(shopStore.orderByToken(refused.slice(3)).status, 'pending', 'they can try again');
  const soon = later(31);
  assert.equal(left(), 8, 'and the places go back if they do not');
  soon(); back();
});

test('two tabs coming back at once charge once and make one ticket', async (t) => {
  const { shopStore, fake, payments, ask, ana, event, order, approve } = await paypalShop(t);
  const path = await order();
  await approve(path);
  await Promise.all([ask(`${path}/done`, ana.cookie), ask(`${path}/done`, ana.cookie), payments.sweep(), ask(`${path}/cancel`, ana.cookie, { x: '1' })]);
  assert.equal(fake.calls.filter((c) => c.endsWith('capture')).length, 1);
  assert.equal(shopStore.guests(event.id).length, 1);
});

test('only the organiser, with their password, can say where the money goes', async (t) => {
  const shopStore = openStore(':memory:', () => clock, { key, payments: 'paypal' });
  const payments = createPayments(shopStore, createPayPal({ id: 'test-id', secret: 'test-secret', fetch: fakePayPal().fetch }));
  const app = createApp(shopStore, { payments, now: () => clock });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); shopStore.close(); });
  const ask = (path, cookie, body) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie: cookie ?? '' }, redirect: 'manual' });
  const cookie = loginCookie(await ask('/signup', '', { name: 'Rae', email: 'rae@example.com', password: PASSWORD }));
  const account = shopStore.accountByEmail('rae@example.com');
  const event = shopStore.createEvent('blank', { ...details, tickets: [{ ...ticket('Seat', 10, at('19:00', '22:00')), price: '5' }] }, account.organiser);
  const fresh = () => shopStore.eventBySlug(event.slug);
  assert.throws(() => shopStore.setOpen(fresh(), true), problem(/Add your PayPal email/));
  for (const [who, form] of [['', { paypal: PAY_TO, current: PASSWORD }], [cookie, { paypal: PAY_TO, current: 'wrong' }], [cookie, { paypal: PAY_TO }], [cookie, { paypal: 'nope', current: PASSWORD }]]) {
    await ask('/account/paypal', who, form);
    assert.equal(shopStore.paypalFor(account.organiser.id), '');
  }
  assert.equal((await ask('/account/paypal', cookie, { paypal: PAY_TO, current: PASSWORD })).headers.get('location'), '/account?saved=paypal');
  assert.match(await (await ask('/account?saved=paypal', cookie)).text(), /PayPal saved/);
  assert.equal(shopStore.paypalFor(account.organiser.id), PAY_TO);
  shopStore.setOpen(fresh(), true);
  const guest = shopStore.createAccount({ name: 'Ana', email: 'ana@example.com', password: 'x', recovery: 'y' });
  const guestCookie = `login=${shopStore.startSession(guest.id)}`;
  const page = await (await ask(`/e/${event.slug}`, guestCookie)).text();
  assert.match(page, /This is a test/);
  assert.ok(!page.includes(PAY_TO), "guests don't see the organiser's PayPal email here");
  // Taking it away stops sales without breaking the page.
  await ask('/account/paypal', cookie, { paypal: '', current: PASSWORD });
  assert.throws(() => shopStore.book(event.slug, buyer, guest.person), problem(/can't take payments right now/));
  assert.equal((await post('/account/paypal', { paypal: PAY_TO, current: PASSWORD })).status, 404, 'not there when PayPal is off');
});

test('a demo guest can buy with one press, but only while payments are pretend', async (t) => {
  const { ask, host, event, approve } = await paypalShop(t);
  const where = (await ask(`/e/${event.slug}/book`, '', { name: 'x', size: '1' })).headers.get('location');
  const page = await (await ask(where)).text();
  assert.match(page, new RegExp(`action="/demo-guest\\?[^"]*next=/e/${event.slug}"[\\s\\S]*Be a demo guest`));
  for (const path of ['/', '/signup']) assert.match(await (await ask(path)).text(), /Be a demo guest/);
  const enter = async (next) => { const reply = await ask(`/demo-guest?next=${next}`, '', { x: '1' }); return [loginCookie(reply), reply.headers.get('location')]; };
  const [one, to] = await enter(`/e/${event.slug}`);
  assert.equal(to, `/e/${event.slug}`);
  assert.match(await (await ask(to, one)).text(), /value="Demo guest"[\s\S]*value="0400 000 000"/);
  const path = (await ask(`${to}/book`, one, { ...buyer })).headers.get('location');
  await approve(path, { cookie: one });
  const ticketPath = (await ask(`${path}/done`, one)).headers.get('location');
  assert.equal((await ask(ticketPath, one)).status, 200);
  // Each one is separate, and none of them can reach the organiser's pages or lead to another site.
  const [two, elsewhere] = await enter('//evil.example');
  assert.equal(elsewhere, '/tickets');
  assert.notEqual(one, two);
  assert.equal((await ask(ticketPath, two)).status, 404);
  assert.equal((await ask(`/m/${event.manage_token}`, two)).status, 404);
  assert.deepEqual((await ask('/demo-guest', host.cookie, { x: '1' })).headers.getSetCookie(), [], 'someone logged in stays who they are');
  // Off everywhere else.
  assert.equal((await post('/demo-guest', { x: '1' }, { cookie: '' })).status, 404);
  assert.doesNotMatch(await (await get('/login', { cookie: '' })).text(), /demo guest/i);
});

// ---- Timetables ----
const festival = () => make({ title: 'Weekender', tickets: [ticket('Pass', '', ...['19', '20', '21'].map((d) => at(`2027-02-${d}T16:00`, '23:00')))] });
const FRI = '2027-02-19', SAT = '2027-02-20', SUN = '2027-02-21';
const inside = (event, id) => store.timetablesOf(event).find((t) => t.id === id);
const starts = (event, id) => inside(event, id).entries.map((e) => e.start);

test('each area and job can have its own timetable', () => {
  const event = festival();
  const bands = store.addTimetable(event, { name: ' Bands ', area: 'Main stage' });
  const cleaning = store.addTimetable(event, { name: 'Cleaning', area: 'Main stage', ticks: '1' });
  store.addTimetable(event, { name: 'Bands', area: 'River tent' });
  assert.deepEqual(store.timetablesOf(event).map((t) => [t.name, t.area, t.ticks]), [['Bands', 'Main stage', false], ['Cleaning', 'Main stage', true], ['Bands', 'River tent', false]]);
  assert.throws(() => store.addTimetable(event, { name: 'bands', area: 'main stage' }), problem(/already a timetable/));
  assert.throws(() => store.addTimetable(event, { name: ' ' }), problem(/name/));
  store.changeTimetable(event, bands, { name: 'Bands', area: 'Main stage', ticks: '1' });
  assert.equal(inside(event, bands).ticks, true);
  store.addEntries(event, cleaning, { title: 'Sweep', start: '10:00', days: [FRI] });
  store.removeTimetable(event, cleaning);
  assert.equal(inside(event, cleaning), undefined);
  const full = festival();
  for (let i = 0; i < MAX_TIMETABLES; i++) store.addTimetable(full, { name: `T${i}` });
  assert.throws(() => store.addTimetable(full, { name: 'More' }), problem(/already/));
});

test('days cover the event, setting up, packing down and anything else in use', () => {
  const event = festival();
  const names = () => daysOf(event, store.timetablesOf(event)).map((d) => `${d.date.slice(5)} ${d.what}`.trim());
  assert.deepEqual(names(), ['02-18 Before', '02-19', '02-20', '02-21', '02-22 After']);
  const id = store.addTimetable(event, { name: 'Site' });
  assert.equal(store.addEntries(event, id, { title: 'Fences', start: '09:00', other: '2027-02-10' }).day, '2027-02-10');
  assert.equal(names()[0], '02-10 Before');
  // A weekly class doesn't get a tab for every day in between, but a short gap does.
  const weekly = make({ tickets: [ticket('', '', ...['02-20', '03-20'].map((d) => at(`2027-${d}T19:00`, '21:00')))] });
  assert.equal(daysOf(weekly, []).length, 4);
  const gap = make({ tickets: [ticket('', '', at(`${FRI}T19:00`, '21:00'), at(`${SUN}T19:00`, '21:00'))] });
  assert.equal(daysOf(gap, [])[2].what, 'Between');
});

test('after midnight belongs to the night before', () => {
  const event = festival();
  const id = store.addTimetable(event, { name: 'Bands' });
  store.addEntries(event, id, { title: 'DJ', start: '00:30', end: '02:00', days: [FRI] });
  store.addEntries(event, id, { title: 'Closer', start: '22:45', end: '00:15', days: [FRI] });
  store.addEntries(event, id, { title: 'Early', start: '05:00', days: [FRI] });
  const { entries } = inside(event, id);
  assert.deepEqual(entries.map((e) => [e.title, e.start, e.end, e.day]), [['Early', `${FRI}T05:00`, '', FRI], ['Closer', `${FRI}T22:45`, `${SAT}T00:15`, FRI], ['DJ', `${SAT}T00:30`, `${SAT}T02:00`, FRI]]);
  // Opening an entry and saving it unchanged leaves it where it was.
  const dj = entries[2];
  store.changeEntry(event, dj.id, { title: 'DJ', start: '00:30', end: '02:00', day: dj.day });
  assert.equal(inside(event, id).entries[2].start, dj.start);
});

test('repeating through the day and on several days', () => {
  const event = festival();
  const id = store.addTimetable(event, { name: 'Cleaning', ticks: '1' });
  assert.deepEqual(store.addEntries(event, id, { title: 'Toilets', start: '20:00', end: '20:30', every: '120', until: '00:00', days: [SAT, FRI, SAT] }), { day: FRI, count: 6 });
  assert.deepEqual(starts(event, id), [`${FRI}T20:00`, `${FRI}T22:00`, `${SAT}T00:00`, `${SAT}T20:00`, `${SAT}T22:00`, `${SUN}T00:00`]);
  assert.ok(inside(event, id).entries.every((e) => e.alike === 6 && e.end.endsWith(':30')));
  store.addEntries(event, id, { title: 'Bins', start: '09:00', days: [SUN] });
  const [first] = inside(event, id).entries;
  store.removeEntry(event, first.id);
  assert.equal(inside(event, id).entries.length, 6);
  store.removeEntry(event, inside(event, id).entries[0].id, true);
  assert.deepEqual(inside(event, id).entries.map((e) => e.title), ['Bins']);
  for (const [bad, message] of [[{ title: '' }, /happening/], [{ start: '' }, /start time/], [{ start: '25:00' }, /start time/], [{ end: 'x' }, /finish time/], [{ end: '09:00' }, /same time/], [{ days: [] }, /day/], [{ days: ['2027-02-31'] }, /date/], [{ days: ['x'] }, /date/], [{ every: '7', until: '12:00' }, /repeats/], [{ every: '60' }, /last one/], [{ every: '30', until: '12:00', end: '10:00' }, /still be going/]]) {
    assert.throws(() => store.addEntries(event, id, { title: 'A', start: '09:00', days: [FRI], ...bad }), problem(message), JSON.stringify(bad));
  }
  assert.equal(inside(event, id).entries.length, 1, 'a mistake adds nothing');
  assert.throws(() => { for (let i = 0; i < 30; i++) store.addEntries(event, id, { title: 'A', start: '05:00', every: '15', until: '04:45', days: [FRI] }); }, problem(new RegExp(String(MAX_ENTRIES))));
});

test('ticking off, running late and overlaps', () => {
  const event = festival();
  const checks = store.addTimetable(event, { name: 'Checks', ticks: '1' });
  const bands = store.addTimetable(event, { name: 'Bands' });
  for (const id of [checks, bands]) for (const [title, start, end] of [['Long', '10:00', '13:00'], ['Second', '11:00', '11:30'], ['Third', '12:00', '14:00'], ['Next', '14:00', '15:00']]) store.addEntries(event, id, { title, start, end, days: [FRI] });
  assert.deepEqual(inside(event, bands).entries.map((e) => e.clash ?? ''), ['', 'Long', 'Long', ''], 'finishing as the next starts is fine');
  assert.ok(inside(event, checks).entries.every((e) => !e.clash), 'two jobs can happen at once');
  const was = clock;
  clock = new Date(2027, 1, 19, 13, 30);
  try {
    store.tickEntry(event, inside(event, checks).entries[0].id, true);
    assert.deepEqual(inside(event, checks).entries.map((e) => e.late), [false, true, false, false]);
    assert.ok(inside(event, bands).entries.every((e) => !e.late));
  } finally { clock = was; }
  const copy = inside(event, store.copyTimetable(event, checks));
  assert.deepEqual([copy.name, copy.ticks, copy.entries.length, copy.entries.some((e) => e.done)], ['Checks copy', true, 4, false]);
  assert.equal(inside(event, store.copyTimetable(event, checks)).name, 'Checks copy 2');
});

test('removing a repeat from a copy leaves the original alone', () => {
  const event = festival();
  const id = store.addTimetable(event, { name: 'Cleaning' });
  store.addEntries(event, id, { title: 'Sweep', start: '10:00', days: [FRI, SAT] });
  const copy = store.copyTimetable(event, id);
  assert.equal(inside(event, copy).entries[0].alike, 2);
  store.removeEntry(event, inside(event, copy).entries[0].id, true);
  assert.deepEqual([inside(event, copy).entries.length, inside(event, id).entries.length], [0, 2]);
});

test('timetable pages work, and stay with their own event and owner', async () => {
  const base = async () => (await post('/new/trivia', { ...details, ...formTimes })).headers.get('location').split('?')[0];
  const [mine, other] = [await base(), await base()];
  const save = (body, path = mine) => post(`${path}/schedule`, body);
  assert.match(await (await get(`${mine}/schedule`)).text(), /Add your first timetable[\s\S]*Stage times/);
  const made = (await save({ do: 'new', name: '<b>Cleaning</b>', area: 'Toilets', ticks: '1' })).headers.get('location');
  const t = new URL(made, 'http://x').searchParams.get('t');
  const added = (await save({ do: 'add', t, title: 'Mop', start: '20:00', [`on_${SAT}`]: '1', [`on_${SUN}`]: '1' })).headers.get('location');
  assert.match(added, new RegExp(`t=${t}&day=${SAT}`));
  const page = await (await get(added)).text();
  assert.match(page, /&lt;b&gt;Cleaning&lt;\/b&gt;[\s\S]*role="checkbox"[\s\S]*Mop[\s\S]*Remove all 2 like this/);
  assert.doesNotMatch(page, /<b>Cleaning/);
  const entry = page.match(/name="entry" value="(\d+)"/)[1];
  await save({ do: 'tick', t, day: SAT, entry, done: '1' });
  assert.match(await (await get(`${mine}/schedule?day=${SAT}`)).text(), /Toilets[\s\S]*1 of 1 done/);
  assert.match(await (await get(`${mine}/schedule?day=${SAT}&by=time`)).text(), /Mop/);
  assert.match(await (await get(mine)).text(), /1 timetable</);
  // What was typed is still there after a mistake.
  const wrong = await save({ do: 'add', t, title: 'Polish', note: 'With care', start: '' });
  assert.equal(wrong.status, 422);
  assert.match(await wrong.text(), /start time[\s\S]*value="Polish"[\s\S]*value="With care"/);
  // Another event's page can't touch these, and nor can another account.
  for (const body of [{ do: 'tick', entry, done: '0' }, { do: 'drop', entry }, { do: 'edit', entry, title: 'x', start: '10:00', date: SAT }, { do: 'add', t, title: 'x', start: '10:00', other: SAT }, { do: 'change', t, name: 'x' }, { do: 'copy', t }, { do: 'remove', t }]) assert.equal((await save(body, other)).status, 422, body.do);
  assert.match(await (await get(added)).text(), /aria-checked="true"[\s\S]*Mop/);
  assert.equal((await get(`${mine}/schedule`, { cookie: '' })).status, 303);
  assert.equal((await post(`${mine}/schedule`, { do: 'remove', t }, { cookie: '' })).status, 303);
  // Odd addresses just show the usual page.
  for (const query of ['day=nope', 't=999999', 'error=Hacked&event=x&typed=y', 'by=%00']) {
    const reply = await get(`${mine}/schedule?${query}`);
    assert.equal(reply.status, 200, query);
    assert.doesNotMatch(await reply.text(), /Hacked/);
  }
  assert.equal((await save({ do: 'nonsense' })).status, 404);
});

// ---- Crew links ----
/** An event with a cleaning timetable, reached the way its organiser would. */
async function crewed(ticks = '1') {
  const mine = (await post('/new/trivia', { ...details, ...formTimes, title: 'Harvest <i>Night</i>' })).headers.get('location').split('?')[0];
  const event = store.eventByManageToken(mine.split('/')[2]);
  const t = store.addTimetable(event, { name: 'Cleaning', area: 'Toilets', ticks });
  store.addEntries(event, t, { title: 'Mop <b>floors</b>', note: 'Block A', start: '20:00', end: '20:30', days: [SAT] });
  const save = (body) => post(`${mine}/schedule`, { t, day: SAT, ...body });
  const page = async () => (await get(`${mine}/schedule?t=${t}&day=${SAT}`)).text();
  const crewLink = async () => (await page()).match(/value="http[^"]*(\/c\/[\w.-]+)"/)?.[1];
  return { mine, event, t, save, page, crewLink, entry: inside(event, t).entries[0].id };
}
const anyone = { cookie: '' };

test('crew can tick off one timetable from a private link, without an account', async () => {
  const { t, event, save, page, crewLink, entry } = await crewed();
  assert.equal(await crewLink(), undefined, 'it starts off');
  assert.equal((await save({ do: 'crew-make' })).status, 303);
  const link = await crewLink();
  assert.match(link, /^\/c\/[\w-]{24}$/);
  await save({ do: 'crew-make' });
  assert.equal(await crewLink(), link, 'a second press, or an old tab, keeps the link already given out');

  const shown = await get(`${link}?day=${SAT}`, anyone);
  assert.equal(shown.status, 200);
  assert.match(shown.headers.get('content-security-policy'), /script-src 'self';/);
  const text = await shown.text();
  assert.match(text, /Harvest &lt;i&gt;Night&lt;\/i&gt;[\s\S]*Cleaning[\s\S]*Toilets[\s\S]*aria-label="Days"[\s\S]*8:00 pm to 8:30 pm[\s\S]*aria-checked="false"[\s\S]*Mop &lt;b&gt;floors&lt;\/b&gt;[\s\S]*Block A/);
  assert.doesNotMatch(text, /<script(?! type="module" src=)|<style| style=| on\w+=/);
  assert.doesNotMatch(text, /name="title"|name="note"|value="(edit|drop|add|remove|copy|change)"/, 'nothing to change it with');

  const ticked = await post(`${link}/tick`, { entry, done: '1', day: SAT }, anyone);
  assert.equal(ticked.status, 303);
  assert.equal(ticked.headers.get('location'), `${link}?day=${SAT}`);
  assert.equal(inside(event, t).entries[0].done, true);
  assert.match(await page(), /aria-checked="true"/, 'the organiser sees it');
  await post(`${link}/tick`, { entry, done: '0', day: SAT }, anyone);
  assert.equal(inside(event, t).entries[0].done, false);

  const before = clock;
  clock = new Date(2027, 1, 20, 21, 0);
  try { assert.match(await (await get(link, anyone)).text(), /Not done yet/); } finally { clock = before; }
  // Odd days just show the usual page.
  for (const day of ['nope', '%00', '2027-13-45']) assert.equal((await get(`${link}?day=${day}`, anyone)).status, 200, day);
});

test('a crew link only reaches its own timetable', async () => {
  const mine = await crewed(), other = await crewed();
  await mine.save({ do: 'crew-make' });
  const link = await mine.crewLink();
  const beside = store.addTimetable(mine.event, { name: 'Safety', area: '', ticks: '1' });
  store.addEntries(mine.event, beside, { title: 'Exits', start: '18:00', days: [SAT] });
  const next = inside(mine.event, beside).entries[0].id;
  for (const entry of [next, other.entry, '999999', '', 'x']) {
    const reply = await post(`${link}/tick`, { entry, done: '1', day: SAT }, anyone);
    assert.equal(reply.status, 422, String(entry));
    assert.match(await reply.text(), /That entry has gone/);
  }
  assert.equal(inside(mine.event, beside).entries[0].done, false);
  assert.equal(inside(other.event, other.t).entries[0].done, false);
  // Nothing else can be done from it.
  for (const path of ['', '/schedule', '/edit', '/open']) assert.equal((await post(link + path, { do: 'drop', entry: mine.entry, t: mine.t }, anyone)).status, 404, path);
  const token = link.split('/')[2];
  for (const area of ['m', 'd', 'e', 't', 'p']) assert.equal((await get(`/${area}/${token}`, anyone)).status, 404, area);
  assert.equal((await post(`${link}/tick`, { entry: mine.entry, done: '1' }, { ...anyone, origin: 'https://evil.example' })).status, 403);
  // Another event can't make, replace or turn off this link.
  for (const what of ['crew-make', 'crew-new', 'crew-off']) assert.equal((await post(`${other.mine}/schedule`, { do: what, t: mine.t })).status, 422, what);
  assert.equal(await mine.crewLink(), link);
});

test('replaced, turned off and deleted crew links stop at once', async () => {
  const { event, t, entry, save, crewLink } = await crewed();
  await save({ do: 'crew-make' });
  const first = await crewLink();
  await save({ do: 'crew-new' });
  const second = await crewLink();
  assert.notEqual(first, second);
  const unknown = await (await get('/c/made-up', anyone)).text();
  const gone = async (link) => {
    const reply = await get(link, anyone);
    assert.equal(reply.status, 404);
    assert.equal(await reply.text(), unknown, 'every link that fails looks the same');
    assert.equal((await post(`${link}/tick`, { entry, done: '1' }, anyone)).status, 404);
  };
  await gone(first);
  assert.equal((await get(second, anyone)).status, 200);
  const copy = store.copyTimetable(event, t);
  assert.equal(store.crewToken(event, copy), '', 'a copy starts without a link');
  await save({ do: 'crew-off' });
  assert.equal(await crewLink(), undefined);
  await gone(second);
  await gone('/c/');
  await save({ do: 'crew-new' });
  assert.equal(await crewLink(), undefined, 'an old tab cannot turn it back on');
  await save({ do: 'crew-make' });
  const third = await crewLink();
  await save({ do: 'remove' });
  await gone(third);
  assert.equal(inside(event, t), undefined);
});

test('a crew page gives away nothing private', async () => {
  const { mine, event, save, crewLink } = await crewed();
  await post(`${mine}/venue`, { c0_job: 'Caretaker', c0_person: 'Vera Venue', c0_reach: '0400 111 222', notes: 'Alarm 9911' });
  assert.match(await (await get(`${mine}/venue`)).text(), /Vera Venue/);
  store.setOpen(event, true);
  const guest = store.book(event.slug, { name: 'Greta Guest', size: 3 });
  const secret = store.addTimetable(event, { name: 'Money run', area: 'Back office', ticks: '1' });
  store.addEntries(event, secret, { title: 'Empty the till', start: '09:00', other: '2027-03-09' });
  await save({ do: 'crew-make' });
  const link = await crewLink();
  for (const headers of [anyone, {}]) {
    const text = await (await get(link, headers)).text();
    for (const hidden of ['Greta', 'Vera', 'Caretaker', '0400 111', 'Alarm', 'Money run', 'Back office', 'Empty the till', '2027-03-09', 'booked', 'Bowls club', event.slug, event.manage_token, event.door_token, guest.token]) assert.ok(!text.includes(hidden), hidden);
    assert.doesNotMatch(text, /href="\/(m|e|d|t|me|account)\b/);
  }
});

test('a crew link to a timetable without ticks is only for reading', async () => {
  const { event, t, entry, save, crewLink } = await crewed('');
  await save({ do: 'crew-make' });
  const link = await crewLink();
  const text = await (await get(link, anyone)).text();
  assert.match(text, /Mop/);
  assert.doesNotMatch(text, /<form|role="checkbox"|Not done yet/);
  const reply = await post(`${link}/tick`, { entry, done: '1', day: SAT }, anyone);
  assert.equal(reply.status, 422);
  assert.match(await reply.text(), /only for reading/);
  store.changeTimetable(event, t, { name: 'Cleaning', area: 'Toilets', ticks: '1' });
  assert.equal(inside(event, t).entries[0].done, false);
});

test('timetables made before crew links still open, with their links off', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'crew-')), 'app.db');
  const options = { key: newKey() };
  const old = openStore(file, () => clock, options);
  const event = old.createEvent('trivia', { ...details, tickets: [ticket('', '', at('19:00', '22:00'))] });
  const t = old.addTimetable(event, { name: 'Cleaning', ticks: '1' });
  old.close();
  const db = new DatabaseSync(file);
  db.exec('DROP INDEX timetables_by_crew; ALTER TABLE timetables DROP COLUMN crew_token');
  db.close();
  const again = openStore(file, () => clock, options);
  assert.equal(again.timetablesOf(event)[0].name, 'Cleaning');
  assert.equal(again.crewToken(event, t), '');
  again.makeCrewLink(event, t);
  assert.equal(again.crewView(again.crewToken(event, t)).timetable.id, t);
  again.close();
});

// ---- Moving timetables with their event ----
/** Every time of an event, as the edit form sends it, after change has had a go at each one. */
const shifted = (event, change) => ({ ...details, title: event.title, capacity: '10', tickets: ids(event).map((t) => ({ ...t, times: t.times.map((x, i) => ({ ...x, ...change(x, i) })) })) });
const plusDays = (time, days) => new Date(Date.parse(`${time}:00Z`) + days * 864e5).toISOString().slice(0, 16);
const move = (event, days) => store.updateEvent(event, shifted(event, (x) => ({ start: plusDays(x.start, days) })));
const span = (event, id) => inside(event, id).entries.map((e) => [e.start, e.end, e.done]);
/** One night with two timetables: a tick list that starts the day before, and bands that run late. */
function planned(date = '2027-02-20') {
  const event = make({ title: 'Barn dance', tickets: [ticket('', '', at(`${date}T19:00`, '23:00'))] });
  const jobs = store.addTimetable(event, { name: 'Jobs', ticks: '1' }), bands = store.addTimetable(event, { name: 'Bands' });
  const [before, after] = [-1, 1].map((n) => plusDays(`${date}T12:00`, n).slice(0, 10));
  store.addEntries(event, jobs, { title: 'Set up', start: '09:00', end: '11:00', days: [before] });
  store.addEntries(event, jobs, { title: 'Pack down', start: '10:00', days: [after] });
  store.addEntries(event, bands, { title: 'Late set', start: '23:30', end: '02:30', days: [date] });
  store.addEntries(event, bands, { title: 'Last song', start: '02:30', days: [date] });
  return { event, jobs, bands };
}

test('timetables move with their event when the organiser says so', () => {
  // Later over a month end, earlier over one, and over nights when clocks change in Australia and the United States.
  for (const [date, days, night] of [['2027-02-20', 14, '2027-03-07'], ['2027-03-06', -14, '2027-02-21'], ['2027-03-27', 7, '2027-04-04'], ['2027-03-06', 7, '2027-03-14']]) {
    const { event, jobs, bands } = planned(date);
    const other = planned(date);
    const old = [span(event, jobs), span(event, bands)];
    store.tickEntry(event, inside(event, jobs).entries[0].id, true);
    const saved = move(event, days);
    const offer = store.moveOffer(saved);
    assert.deepEqual([offer.days, offer.entries], [days, 4]);
    assert.equal(inside(event, jobs).entries[0].start, old[0][0][0], 'nothing moves before they say so');
    assert.equal(store.answerMove(saved, offer.key, true), 'moved');
    const want = old.map((list) => list.map(([start, end]) => [plusDays(start, days), end && plusDays(end, days), false]));
    assert.deepEqual([span(event, jobs), span(event, bands)], want, 'every entry moves, with its ticks cleared');
    assert.equal(inside(event, bands).entries[1].start, `${night}T02:30`);
    // The same answer again, or the other one, changes nothing.
    assert.equal(store.answerMove(saved, offer.key, true), 'moved');
    assert.equal(store.answerMove(saved, offer.key, false), 'moved');
    assert.deepEqual([span(event, jobs), span(event, bands)], want);
    assert.equal(store.moveOffer(saved), null);
    assert.deepEqual(span(other.event, other.jobs).map((e) => e[0]), old[0].map((e) => e[0]), 'other events stay put');
  }
});

test('entries keep their own times when the event changes its hours as it moves', () => {
  const { event, jobs } = planned();
  const old = span(event, jobs);
  const saved = store.updateEvent(event, shifted(event, (x) => ({ start: plusDays(x.start, 7).replace('T19', 'T18') })));
  assert.equal(store.answerMove(saved, store.moveOffer(saved).key, true), 'moved');
  assert.deepEqual(span(event, jobs), old.map(([start, end]) => [plusDays(start, 7), end && plusDays(end, 7), false]));
});

test('saying no leaves timetables where they are', () => {
  const { event, jobs } = planned();
  store.tickEntry(event, inside(event, jobs).entries[0].id, true);
  const old = span(event, jobs);
  const { key } = store.moveOffer(move(event, 7));
  assert.equal(store.answerMove(event, key, false), 'left');
  assert.equal(store.answerMove(event, key, true), 'left');
  assert.deepEqual(span(event, jobs), old);
  assert.equal(store.moveOffer(event), null);
});

test('a move is only offered when every date moved by the same number of days', () => {
  const withJob = () => { const event = festival(); store.addEntries(event, store.addTimetable(event, { name: 'Jobs' }), { title: 'Sweep', start: '10:00', days: [FRI] }); return event; };
  const offered = (change) => { const event = withJob(); return store.moveOffer(store.updateEvent(event, shifted(event, change)))?.days; };
  assert.equal(offered((x) => ({ start: plusDays(x.start, 7) })), 7);
  assert.equal(offered((x, i) => ({ start: plusDays(x.start, 7 + i) })), undefined, 'uneven');
  assert.equal(offered((x, i) => (i ? {} : { start: plusDays(x.start, -1) })), undefined, 'only one moved');
  assert.equal(offered((x) => ({ start: x.start.replace('T16', 'T15') })), undefined, 'only the hours');
  assert.equal(offered(() => ({ end: '22:00' })), undefined, 'only the finish');
  assert.equal(offered((x) => ({ start: plusDays(x.start, 7).replace('T16', 'T15') })), 7, 'days and an earlier start');
  assert.equal(offered((x) => ({ start: plusDays(x.start, -7).replace('T16', 'T18'), end: '23:30' })), -7, 'days and later hours');
  assert.equal(offered((x, i) => ({ start: plusDays(x.start, 7).replace('T16', i ? 'T10' : 'T17') })), 7, 'days, and different hours each day');
  assert.equal(offered((x, i) => ({ start: plusDays(x.start, 7 + i).replace('T16', 'T15') })), undefined, 'uneven days and hours');
  // A start pushed past midnight is still the same night.
  assert.equal(offered((x) => ({ start: plusDays(x.start, 1).replace('T16', 'T00'), end: '02:00' })), undefined, 'only the hours, past midnight');
  assert.equal(offered((x) => ({ start: plusDays(x.start, -6).replace('T16', 'T00'), end: '02:00' })), -7, 'a week earlier, past midnight');
  assert.equal(offered(() => ({})), undefined, 'nothing');
  const change = (edit) => { const event = withJob(); const input = shifted(event, () => ({})); edit(input.tickets[0].times); return store.moveOffer(store.updateEvent(event, input)); };
  assert.equal(change((times) => times.pop()), null, 'a date removed');
  assert.equal(change((times) => times.push(at('2027-02-22T16:00', '23:00'))), null, 'a date added');
  // Without entries there is nothing to move.
  const bare = festival();
  assert.equal(store.moveOffer(move(bare, 7)), null);
  store.addTimetable(bare, { name: 'Empty' });
  assert.equal(store.moveOffer(move(store.eventByManageToken(bare.manage_token), 7)), null);
});

test('an unanswered move keeps up with later changes', () => {
  const { event, jobs } = planned();
  const again = () => store.eventByManageToken(event.manage_token);
  const first = store.moveOffer(move(event, 7));
  store.updateEvent(again(), shifted(again(), () => ({})));
  assert.deepEqual(store.moveOffer(event), first, 'saving again without a change keeps the question');
  move(again(), 3);
  const second = store.moveOffer(event);
  assert.equal(second.days, 10, 'both moves together');
  const old = span(event, jobs);
  assert.equal(store.answerMove(event, first.key, true), '', 'an old page moves nothing');
  assert.deepEqual(span(event, jobs), old);
  move(again(), -10);
  assert.equal(store.moveOffer(event), null, 'back where it began');
  // Once entries are put on the new days by hand, moving them all would be wrong.
  move(again(), 7);
  const { id, title } = inside(event, jobs).entries[0];
  store.changeEntry(event, id, { title: `${title} early`, day: FRI, start: '09:00', end: '11:00' });
  assert.equal(store.moveOffer(event).days, 7, 'a new name is not a new time');
  store.changeEntry(event, id, { title, day: '2027-02-26', start: '09:00', end: '11:00' });
  assert.equal(store.moveOffer(event), null);
  move(again(), 1);
  store.addEntries(event, jobs, { title: 'Extra', start: '12:00', days: ['2027-02-28'] });
  assert.equal(store.moveOffer(event), null);
});

test('the dashboard asks about moving timetables, once and only its organiser', async () => {
  const { mine, event, t } = await crewed();
  const id = event.tickets[0].id, time = event.tickets[0].times[0].id;
  const edit = (start, more) => post(`${mine}/edit`, { ...details, t0_id: id, t0_s0_id: time, t0_s0_start: start, t0_s0_end: '22:00', ...more });
  const follow = async (reply) => { assert.equal(reply.status, 303); return (await get(reply.headers.get('location'))).text(); };
  assert.doesNotMatch(await follow(await edit('2027-02-20T19:00')), /Your event moved/);
  // The number of days comes from the server, whatever the form says.
  const asked = await follow(await edit('2027-02-27T19:00', { days: '99' }));
  assert.match(asked, /Your event moved 7 days later\. Move your timetable entry too\?[\s\S]*unticked[\s\S]*Move them[\s\S]*Leave them/);
  const key = asked.match(/name="key" value="([^"]+)"/)[1];
  const answer = (body, path = mine, headers) => post(`${path}/move`, { key, answer: 'move', days: '99', ...body }, headers);
  // Someone else's account, no account, and another event of the same organiser.
  const stranger = await signUp('move-stranger@example.com');
  assert.equal((await answer({}, mine, { cookie: stranger })).status, 404);
  assert.equal((await answer({}, mine, { cookie: '' })).headers.get('location'), '/login');
  const other = await crewed();
  assert.match(await follow(await answer({}, other.mine)), /out of date/);
  assert.equal((await answer({ answer: 'maybe' })).status, 404);
  assert.deepEqual([starts(event, t), starts(other.event, other.t)], [['2027-02-20T20:00'], ['2027-02-20T20:00']]);
  // Sent twice at once.
  const replies = await Promise.all([answer(), answer()]);
  for (const reply of replies) assert.match(await follow(reply), /Your timetables moved too/);
  assert.deepEqual(starts(event, t), ['2027-02-27T20:00']);
  assert.doesNotMatch(await (await get(mine)).text(), /Your event moved/);
  const next = await follow(await edit('2027-02-26T19:00'));
  assert.match(next, /Your event moved 1 day earlier/);
  assert.match(await follow(await answer({ key: next.match(/name="key" value="([^"]+)"/)[1], answer: 'leave' })), /stayed where they are/);
  assert.deepEqual(starts(event, t), ['2027-02-27T20:00']);
});

test('entries left outside the event get a note instead of an offer', async () => {
  const { mine, event, t } = await crewed();
  const [{ id, times: [time] }] = event.tickets;
  const edit = async (...times) => {
    const fields = Object.fromEntries(times.flatMap(([start, end, tid], i) => [[`t0_s${i}_start`, start], [`t0_s${i}_end`, end], [`t0_s${i}_id`, tid ?? '']]));
    const reply = await post(`${mine}/edit`, { ...details, t0_id: id, ...fields });
    assert.equal(reply.status, 303);
    return (await get(reply.headers.get('location'))).text();
  };
  const note = /1 timetable entry is outside your event&#39;s days|1 timetable entry is outside your event's days/;
  assert.doesNotMatch(await edit(['2027-02-20T18:00', '22:00', time.id]), note, 'only the hours changed');
  assert.doesNotMatch(await edit(['2027-02-21T19:00', '23:00', time.id]), note, 'the day before still counts');
  const page = await edit(['2027-02-25T18:00', '22:00']);
  assert.match(page, note);
  assert.match(page, new RegExp(`href="${mine}/schedule"[^>]*>Calendar`));
  assert.doesNotMatch(page, /Your event moved/);
  assert.doesNotMatch(await (await get(mine)).text(), note, 'only right after the change');
  assert.deepEqual(starts(event, t), ['2027-02-20T20:00']);
});

// ---- Passing a ticket to a friend ----
const linkIn = (page) => page.match(/value="https?:\/\/[^/"]+(\/t\/[^"]+\/friend)"/)?.[1];
const keyIn = (page) => page.match(/name="key" value="([^"]+)"/)[1];
const passOn = (from, path, body = {}) => from.post(`${path}/pass`, body);
/** Two accounts and a paid ticket that the first one bought. */
async function paidPass(t) {
  const { paidStore, sell } = shop(t);
  const app = createApp(paidStore, { secure: true, wallet, now: () => clock });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const [ana, ben, cat] = ['Ana', 'Ben', 'Cat'].map((name) => {
    const account = paidStore.createAccount({ name, email: `${name.toLowerCase()}.login@example.com`, password: 'x', recovery: name });
    return { cookie: `__Host-login=${paidStore.startSession(account.id)}`, person: account.person ?? { id: account.person_id } };
  });
  const ask = (path, who, body) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie: who?.cookie ?? '' }, redirect: 'manual' });
  const read = async (...args) => (await ask(...args)).text();
  const event = sell({ questions: [{ text: 'Allergies?', required: '1' }] });
  const q = event.questions[0].id;
  const form = { ...buyer, key: 'ana-key', [`answer_${q}`]: 'Peanuts' };
  const order = (await ask(`/e/${event.slug}/book`, ana, form)).headers.get('location');
  const booking = paidStore.completeOrder(order.slice(3), { cents: 2500, receipt: 'TEST-ABC123' });
  const path = `/t/${booking.token}`;
  const makeLink = async (who = ana, at = path) => { assert.equal((await ask(`${at}/pass`, who, { x: '1' })).status, 303); return linkIn(await read(at, who)); };
  const accept = (link, who, more = {}) => ask(link, who, { name: 'Ben', [`answer_${q}`]: 'Oysters', key: 'ben-key', ...more });
  return { paidStore, ask, read, ana, ben, cat, event, order, form, booking, path, makeLink, accept, q };
}

test('a free ticket can be passed to a friend, without an account', async () => {
  const event = make({ title: 'Pass night', after_info: 'Door code 4471', questions: [{ text: 'Allergies?', required: '1', door: '1' }], tickets: [ticket('Balcony', 10, at('19:00', '22:00'))] });
  const q = event.questions[0].id;
  const guest = member(), family = member(), friend = device();
  const form = { name: 'Ana', size: '2', [`answer_${q}`]: 'Peanuts', key: 'pass-free' };
  const path = (await guest.post(`/e/${event.slug}/book`, form)).headers.get('location');
  await family.post(`${path}/keep`);
  const before = store.eventBySlug(event.slug);
  assert.match(await (await guest.get(path)).text(), /Pass to a friend/);
  await passOn(guest, path);
  const link = linkIn(await (await guest.get(path)).text());

  const page = await (await friend.get(link)).text();
  for (const shown of ['Pass night', 'Balcony', '2 people', 'Ana', 'Allergies?', '20 Feb']) assert.ok(page.includes(shown), shown);
  for (const secret of ['Peanuts', '4471', path, event.manage_token, event.door_token]) assert.ok(!page.includes(secret), secret);
  assert.equal((await guest.get(path)).status, 200, 'still theirs until it is accepted');

  assert.equal((await friend.post(link, { name: '', [`answer_${q}`]: 'x' })).status, 422);
  const missed = await friend.post(link, { name: '<b>Ben</b>' });
  assert.equal(missed.status, 422);
  assert.match(await missed.text(), /Please answer[\s\S]*value="&lt;b&gt;Ben&lt;\/b&gt;"/);
  const accepting = { name: 'Ben', [`answer_${q}`]: 'Oysters', key: keyIn(page) };
  const reply = await friend.post(link, accepting);
  assert.equal(reply.status, 303);
  const theirs = reply.headers.get('location');
  assert.notEqual(theirs, path);
  const ticketPage = await (await friend.get(theirs)).text();
  assert.match(ticketPage, /You're in, Ben|You&#39;re in, Ben/);
  assert.match(ticketPage, /Oysters/);
  assert.doesNotMatch(ticketPage, /Peanuts/);

  // Pressing the button twice leads to the same ticket. Anyone else finds the link used.
  assert.equal((await friend.post(link, accepting)).headers.get('location'), theirs);
  const second = await device().post(link, { ...accepting, key: 'someone else' });
  assert.equal(second.status, 410);
  assert.ok(!(await second.text()).includes(theirs));
  assert.equal((await device().get(link)).status, 410);

  const old = await guest.get(path);
  assert.equal(old.status, 410);
  const gone = await old.text();
  assert.match(gone, /You passed this ticket on/);
  for (const secret of ['Oysters', 'Ben', theirs, '4471']) assert.ok(!gone.includes(secret), secret);
  for (const action of ['handback', 'keep', 'pass', 'unpass']) await guest.post(`${path}/${action}`, { count: '2', from: '2' });
  assert.equal((await guest.get(`${path}/wallet`)).status, 404);
  for (const who of [guest, family]) {
    const list = await (await who.get('/tickets')).text();
    assert.match(list, /Passed on/);
    assert.ok(!list.includes(theirs) && list.includes(path));
  }
  // Sending the first booking form again must not lead to the friend's ticket.
  assert.equal((await guest.post(`/e/${event.slug}/book`, form)).headers.get('location'), path);
  assert.doesNotMatch(await (await guest.get('/tickets')).text(), new RegExp(theirs));

  const after = store.eventBySlug(event.slug);
  assert.deepEqual([after.booked, after.left], [before.booked, before.left]);
  assert.deepEqual(store.guests(event.id).map((g) => [g.name, g.size]), [['Ben', 2]]);
  assert.deepEqual(store.doorList(event).guests.map((g) => [g.name, g.size, g.answer]), [['Ben', 2, 'Oysters']]);
});

test('a free ticket goes into the account of a friend who has one, and can be passed again', async () => {
  const event = make({ title: 'Pass along' });
  const [one, two, three] = [member(), member(), member()];
  const first = (await one.post(`/e/${event.slug}/book`, { name: 'One', size: '1' })).headers.get('location');
  await passOn(one, first);
  const link = linkIn(await (await one.get(first)).text());
  const second = (await two.post(link, { name: 'Two', key: 'two' })).headers.get('location');
  assert.ok((await (await two.get('/tickets')).text()).includes(second));
  assert.equal((await two.get(link)).headers.get('location'), second, 'the link leads its new owner to the ticket');
  await passOn(two, second);
  const third = (await three.post(linkIn(await (await two.get(second)).text()), { name: 'Three', key: 'three' })).headers.get('location');
  for (const [who, path] of [[one, first], [two, second]]) assert.equal((await who.get(path)).status, 410);
  assert.equal((await two.post(link, { name: 'Two', key: 'two' })).headers.get('location'), second, 'an old form never leads to the newest ticket');
  assert.equal((await three.get(third)).status, 200);
  assert.deepEqual(store.guests(event.id).map((g) => g.name), ['Three']);
});

test('a link can be cancelled or replaced until it is accepted', async () => {
  const event = make({ title: 'Pass undone' });
  const guest = member(), friend = device();
  const path = (await guest.post(`/e/${event.slug}/book`, { name: 'Ana', size: '1' })).headers.get('location');
  const fresh = async () => { await passOn(guest, path); return linkIn(await (await guest.get(path)).text()); };
  const one = await fresh(), two = await fresh();
  assert.notEqual(one, two);
  for (const reply of [await friend.get(one), await friend.post(one, { name: 'Ben' })]) assert.equal(reply.status, 404);
  assert.equal((await friend.get(two)).status, 200);
  await guest.post(`${path}/unpass`);
  assert.equal(linkIn(await (await guest.get(path)).text()), undefined);
  const reply = await friend.post(two, { name: 'Ben' });
  assert.equal(reply.status, 404);
  assert.match(await reply.text(), /cancelled or replaced/);
  assert.equal((await guest.get(path)).status, 200);
  assert.deepEqual(store.guests(event.id).map((g) => g.name), ['Ana']);
});

test('two friends accepting at once get one ticket between them', async () => {
  const event = make({ title: 'Pass race' });
  const booking = store.book(event.slug, { name: 'Ana', size: 3 });
  const link = `/t/${store.makePass(booking.token)}/friend`;
  const replies = await Promise.all(['Ben', 'Cat', 'Dee'].map((name) => device().post(link, { name, key: name })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [303, 410, 410]);
  assert.equal(store.guests(event.id).length, 1);
  assert.equal(store.eventBySlug(event.slug).booked, 3);
});

test('a used, finished, cancelled or empty ticket cannot be passed on', async () => {
  const refuse = async (event, booking, change, pattern) => {
    const link = store.makePass(booking.token);
    change();
    assert.throws(() => store.makePass(booking.token), problem(pattern));
    assert.throws(() => store.acceptPass(link, { name: 'Ben', key: 'k' }), problem(pattern));
    assert.equal((await device().get(`/t/${link}/friend`)).status, 410);
    assert.equal((await device().post(`/t/${link}/friend`, { name: 'Ben' })).status, 410);
    assert.equal(store.bookingByToken(booking.token).name, 'Ana', 'nothing changed');
  };
  const inside = make();
  await refuse(inside, store.book(inside.slug, { name: 'Ana', size: 2 }), () => arrive(inside, 1), /inside/);
  const empty = make();
  const back = store.book(empty.slug, { name: 'Ana', size: 1 });
  await refuse(empty, back, () => store.handBack(back.token, 1, 1), /handed back/);
  const held = make({ holds: [{ what: 'Crew', places: '2' }] });
  const crew = store.addHeld(held, { hold: store.heldPlaces(held)[0].id, name: 'Ana', size: '1' });
  await refuse(held, crew, () => store.removeHeld(held, store.guests(held.id)[0].id), /cancelled/);
  const over = make();
  const was = clock;
  try { await refuse(over, store.book(over.slug, { name: 'Ana', size: 1 }), () => { clock = new Date(2027, 1, 20, 22, 30); }, /finished/); } finally { clock = was; }
  // Paused bookings, or an event that has started, don't stop anyone passing a ticket on.
  const paused = make();
  const booking = store.book(paused.slug, { name: 'Ana', size: 1 });
  store.setOpen(paused, false);
  try { clock = new Date(2027, 1, 20, 20, 0); assert.ok(store.acceptPass(store.makePass(booking.token), { name: 'Ben' }).token); } finally { clock = was; }
});

test('a paid ticket moves to the account of the friend who accepts it', async (t) => {
  const { paidStore, ask, read, ana, ben, cat, event, order, form, booking, path, makeLink, accept, q } = await paidPass(t);
  const oldPass = passIn((await ask(`${path}/wallet`, ana)).headers.get('location')).pass;
  for (const who of [ben, null]) assert.notEqual((await ask(`${path}/pass`, who, { x: '1' })).status, 200);
  assert.equal(paidStore.passOf(booking), null, 'nobody else can make a link');
  const link = await makeLink();
  const before = paidStore.eventBySlug(event.slug);

  // Without an account they can look, but have to log in to accept.
  const look = await read(link);
  assert.ok(look.includes(`next=${link}`));
  assert.match(look, /refund goes to whoever paid/);
  assert.doesNotMatch(look, /name="name"/);
  assert.equal((await accept(link, null)).headers.get('location'), `/login?as=guest&next=${link}`);
  assert.throws(() => paidStore.acceptPass(link.split('/')[2], { name: 'Ben', answers: { [q]: 'x' } }), problem(/Log in/));
  for (const page of [look, await read(link, ben)]) for (const secret of ['Peanuts', 'example.com', '111', 'ABC123', booking.token]) assert.ok(!page.includes(secret), secret);

  const theirs = (await accept(link, ben)).headers.get('location');
  const mine = await read(theirs, ben);
  assert.match(mine, /refund goes to whoever paid/);
  for (const secret of ['Peanuts', 'example.com', '•••', booking.token]) assert.ok(!mine.includes(secret), secret);
  assert.ok((await read('/tickets', ben)).includes(theirs));
  assert.equal((await ask(link, cat)).status, 410);

  // The first guest and everyone else are locked out, by every way in.
  assert.equal((await ask(theirs, ana)).status, 404);
  assert.equal((await ask(theirs)).status, 303);
  const gone = await ask(path, ana);
  assert.equal(gone.status, 410);
  const goneText = await gone.text();
  assert.match(goneText, /TEST-ABC123/);
  assert.ok(!goneText.includes('Oysters') && !goneText.includes(theirs));
  assert.equal((await ask(path, cat)).status, 404);
  assert.equal((await ask(path)).status, 303);
  assert.equal((await ask(order, ana)).headers.get('location'), path, 'the order leads to the old address');
  assert.equal((await ask(`/e/${event.slug}/book`, ana, form)).headers.get('location'), path, 'so does the form sent again');
  assert.equal((await ask(theirs, ana)).status, 404);
  assert.ok(!(await read('/tickets', ana)).includes(theirs));

  // An old Google Wallet pass only holds the old address, and the friend gets a pass of their own.
  assert.ok(oldPass.linksModuleData.uris[0].uri.endsWith(path));
  const newPass = passIn((await ask(`${theirs}/wallet`, ben)).headers.get('location')).pass;
  assert.notEqual(newPass.id, oldPass.id);
  assert.equal(newPass.ticketHolderName, 'Ben');

  // The money can still be found, and nothing went back on sale.
  const after = paidStore.eventBySlug(event.slug);
  assert.deepEqual([after.booked, after.left], [before.booked, before.left]);
  assert.equal(paidStore.orderByToken(order.slice(3)).booking_token, theirs.slice(3));
  assert.equal(paidStore.completeOrder(order.slice(3), { cents: 2500 }).token, theirs.slice(3), 'PayPal saying so twice makes no second ticket');
  const [row, ...others] = paidStore.guests(event.id);
  assert.equal(others.length, 0);
  assert.deepEqual([row.name, row.size, row.cents, row.receipt, row.paid_by, row.email], ['Ben', 2, 2500, 'TEST-ABC123', 'Ana', 'a•••@example.com']);
  assert.deepEqual(row.answers.map((a) => a.answer), ['Oysters']);

  // Passed back, it opens for the first guest again.
  const back = await makeLink(ben, theirs);
  const again = (await accept(back, ana, { name: 'Ana', key: 'back' })).headers.get('location');
  assert.equal((await ask(again, ana)).status, 200);
  for (const way of [path, order]) assert.equal((await ask(way, ana)).headers.get('location'), again);
  assert.equal((await ask(theirs, ben)).status, 410);
  assert.doesNotMatch(await read(theirs, ben), /ABC123/, 'only whoever paid sees the receipt there');
});

test('the sales page says who paid for a ticket that was passed on', async () => {
  const event = make({ title: 'Paid by' });
  const { sales } = await import('../src/views.js');
  const row = { id: 1, name: 'Ben', size: 2, cents: 2500, receipt: 'TEST-ABC123', email: 'a•••@example.com', paid_by: 'Ana', answers: [], ticket_id: event.tickets[0].id };
  assert.match(String(sales({ event, guests: [row] })), /\$25 paid by Ana, a•••@example\.com[\s\S]*Receipt TEST-ABC123/);
  assert.match(String(sales({ event, guests: [{ ...row, paid_by: null }] })), /\$25 paid, a•••@example\.com/);
});

test('a ticket can be passed on in the demo', async (t) => {
  const app = createApp(openDemo(), { demo: () => openDemo() });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const ask = (path, side, body) => fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), redirect: 'manual', headers: { cookie: side ? `side=${side}` : '' } });
  const path = (await (await ask('/tickets', 'guest')).text()).match(/href="(\/t\/[^"]+)"/)[1];
  assert.equal((await ask(`${path}/pass`, 'guest', { x: '1' })).status, 303);
  const link = linkIn(await (await ask(path, 'guest')).text());
  const page = await (await ask(link)).text();
  const answers = Object.fromEntries([...page.matchAll(/name="(answer_\d+)"/g)].map(([, name]) => [name, 'x']));
  const theirs = (await ask(link, '', { name: 'Sam', key: 'demo', ...answers })).headers.get('location');
  assert.match(await (await ask(theirs)).text(), /in, Sam/);
  assert.equal((await ask(path, 'guest')).status, 410);
});
