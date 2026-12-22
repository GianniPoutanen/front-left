import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { accessNotes, finish, openFinish, peak, spanText, summary, warnings } from '../public/schedule.js';
import { Problem } from '../src/store.js';
import { openDemo, openStore } from '../src/local.js';
import { createApp } from '../src/server.js';

let clock = new Date(2027, 0, 10, 12, 0);
const store = openStore(':memory:', () => clock);
const server = createApp(store);
let base;
before(async () => { await new Promise((done) => server.listen(0, '127.0.0.1', done)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); server.closeAllConnections(); store.close(); });

const details = { title: 'Trivia', place: 'Bowls club', about: '', capacity: '10' };
const formTimes = { t0_s0_start: '2027-02-20T19:00', t0_s0_end: '22:00' };
const at = (start, end) => ({ start: start.length > 5 ? start : `2027-02-20T${start}`, end });
const ticket = (name, places, ...times) => ({ name, places, times });
const draft = (more = {}) => store.createEvent('trivia', { tickets: [ticket('', '', at('19:00', '22:00'))], ...details, ...more });
const make = (more) => { const event = draft(more); store.setOpen(event, true); return store.eventBySlug(event.slug); };
const ids = (event) => event.tickets.map((t) => ({ ...t, times: t.times.map((x) => ({ id: x.id, start: x.start, end: x.end.slice(11), open: x.open })) }));
const get = (path, headers) => fetch(base + path, { headers, redirect: 'manual' });
const post = (path, body, headers) => fetch(base + path, { method: 'POST', body: new URLSearchParams(body), headers, redirect: 'manual' });
const arrive = (event, n, on = event, row = store.doorList(on).guests[0]) => store.setArrived(event, row.id, row.time, n);
const problem = (pattern) => (error) => error instanceof Problem && pattern.test(error.message);

test('the whole journey: create, share, book, check in', async () => {
  assert.match(await (await get('/')).text(), /Trivia night/);
  const form = await (await get('/new/trivia')).text();
  assert.match(form, /name="t0_s0_start"/);

  const created = await post('/new/trivia', { ...details, ...formTimes, q0_text: 'Team name', q0_door: '1', q1_text: 'Phone number', q1_required: '1' });
  assert.equal(created.status, 303);
  const managePath = created.headers.get('location');
  const cookie = created.headers.get('set-cookie').split(';')[0];
  await post(`${managePath}/open`, { open: '1' });
  const managePage = await (await get(managePath)).text();
  const guestPath = managePage.match(/value="http:\/\/[^/]+(\/e\/[^"]+)"/)[1];
  const doorPath = managePage.match(/value="http:\/\/[^/]+(\/d\/[^"]+)"/)[1];
  assert.match(await (await get('/', { cookie })).text(), /Your events/);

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
  assert.match(await (await get(managePath)).text(), /Quizzy Rascals/);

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
  assert.match(await (await get(manage)).text(), /how full each moment is/);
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
  assert.match(await (await get(`/m/${nights.manage_token}`)).text(), /Show, Sun 21 Feb/);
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
  assert.match(await (await get(manage)).text(), /out by 9:30 pm/);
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
  const first = keep(await post('/new/trivia', form, cookie())).headers.get('location');
  await post(`${first}/task`, { add: 'Turn off the alarm' });
  const contact = { person: 'Jo', reach: '0400 111 222', notes: 'Key safe', get_in: '17:00', out_by: '23:00' };
  await post(`${first}/venue`, contact);
  const mine = () => store.placesOf(store.organiserByToken(cookies.me));
  assert.equal(mine().length, 0, 'only saved when asked');
  keep(await post(`${first}/venue`, { ...contact, remember: '1' }, cookie()));

  const [place] = mine();
  assert.deepEqual([place.name, place.capacity, place.about, place.after_info, place.tasks], ['Green St Hall', 80, 'Parking: Out the back', 'Getting in: code 4471', ['Turn off the alarm']]);
  assert.match(await (await get('/', cookie())).text(), /Your saved venues/);
  assert.match(await (await get('/new/class', cookie())).text(), /Green St Hall/);
  assert.doesNotMatch(await (await get('/new/class')).text(), /Green St Hall|4471/, 'nobody else sees it');

  const second = keep(await post('/new/class', { ...form, place: 'Fitzroy', saved: place.token }, cookie())).headers.get('location');
  const event = store.eventByManageToken(second.slice(3));
  const venue = store.venueOf(event);
  assert.deepEqual([venue.person, venue.get_in], ['Jo', '17:00']);
  assert.ok(venue.tasks.some((t) => t.text === 'Turn off the alarm') && venue.tasks.some((t) => t.text === 'First aid kit'));

  // Saving again updates the same place, keeps its name, and blanks don't wipe it.
  keep(await post(`${second}/venue`, { ...contact, person: 'Kim', reach: '', remember: '1' }, cookie()));
  assert.equal(mine().length, 1);
  assert.deepEqual([store.placeByToken(place.token).name, store.placeByToken(place.token).person, store.placeByToken(place.token).reach], ['Green St Hall', 'Kim', '0400 111 222']);
  assert.equal(store.venueOf(store.eventByManageToken(first.slice(3))).person, 'Jo', 'the earlier event is untouched');

  // Someone else with the event's link can't change the organiser's saved place.
  const other = await post(`${second}/venue`, { ...contact, person: 'Helper', remember: '1' });
  assert.notEqual(other.headers.getSetCookie()[0].split(';')[0], `me=${cookies.me}`);
  assert.equal(store.placeByToken(place.token).person, 'Kim');

  const edit = { name: 'Hall', capacity: '70', tasks: 'One\nTwo\nOne' };
  assert.equal((await post(`/p/${place.token}`, { ...edit, capacity: '0' })).status, 422);
  assert.equal((await post(`/p/${place.token}`, edit)).status, 303);
  assert.deepEqual(store.placeByToken(place.token).tasks, ['One', 'Two']);
  await post(`/p/${place.token}/remove`, {});
  assert.equal((await get(`/p/${place.token}`)).status, 404);
  assert.equal(store.venueOf(event).person, 'Helper', 'events outlive the place');
});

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

test('one private link opens everything on another device', async () => {
  const laptop = device();
  assert.doesNotMatch(await laptop.home(), /Use another device/, 'nothing to share yet');
  await laptop.post('/new/trivia', { ...details, ...formTimes, title: 'Quiz' });
  await laptop.post('/new/trivia', { ...details, ...formTimes, title: 'Bingo' });
  const link = (await laptop.home()).match(/\/me\/[\w-]+/)[0];

  // Looking at the link, as a chat app's preview does, changes nothing.
  const phone = device();
  assert.match(await (await phone.get(link)).text(), /This link has 2 events/);
  assert.deepEqual(phone.cookies, {});
  await phone.post(`${link}/open`);
  assert.match(await phone.home(), /Quiz[^]*|Bingo[^]*/);
  await phone.post('/new/class', { ...details, ...formTimes, title: 'Pottery' });
  assert.match(await laptop.home(), /Pottery/, 'both devices share one list');

  // A device with its own events is told before they are joined.
  const tablet = device();
  await tablet.post('/new/free', { ...details, ...formTimes, title: 'Picnic' });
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
  const me = device();
  const hall = { ...details, ...formTimes, place: 'Hall', capacity: '80' };
  const create = async (form) => (await me.post('/new/trivia', form)).headers.get('location');
  const first = await create(hall);
  assert.match(await (await me.get('/new/trivia')).text(), /None yet/);
  await me.post(`${first}/task`, { add: 'Alarm' });
  await me.post(`${first}/venue`, { person: 'Jo', get_in: '17:00', remember: '1' });
  const [place] = store.placesOf(store.organiserByToken(me.cookies.me));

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
  await edit({ saved: '' }, device());
  await edit({ saved: 'made-up' }, device());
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
  assert.match(dash, /how full it could get/, 'one ticket still gets the timeline');
  assert.ok(!dash.includes(`/e/${event.slug}`), 'the guest link waits until it works');
  assert.doesNotMatch(await (await get(`/e/${event.slug}`)).text(), /Secret quiz|Bowls club/);
  const early = await post(`/e/${event.slug}/book`, { name: 'Sam', size: 1 });
  assert.equal(early.status, 422);
  assert.doesNotMatch(await early.text(), /Secret quiz/);

  const preview = await (await get(`${path}/preview`)).text();
  assert.match(preview, /How many of you/);
  assert.match(preview, /code 4471/);
  assert.doesNotMatch(preview, /<form|Book my place/, 'nothing can be booked from the preview');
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
  assert.equal((await post(`${path}/task`, { id: task.id, done: '1', from: 'dashboard' })).headers.get('location'), `${path}#venue`);
});

test('moving to a new location does not overwrite the saved venue', async () => {
  const me = device();
  const path = (await me.post('/new/trivia', { ...details, ...formTimes })).headers.get('location');
  const save = (more) => me.post(`${path}/venue`, { place: 'Bowls club', capacity: '10', person: 'Jo', remember: '1', ...more });
  await save({});
  await save({ place: 'Town hall', person: 'Kim' });
  assert.deepEqual(store.placesOf(store.organiserByToken(me.cookies.me)).map((p) => [p.name, p.person]), [['Bowls club', 'Jo'], ['Town hall', 'Kim']]);
});

test('the demo has something at every stage, whatever the time of day', () => {
  for (const time of [[2027, 0, 13, 0, 5], [2027, 0, 15, 12, 0], [2027, 5, 30, 23, 55]]) {
    const demo = openDemo(() => new Date(...time));
    const events = demo.eventsOf(demo.firstOrganiser());
    assert.equal(events.length, 6);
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
  const dashboard = (await read('/', 'organiser')).match(/href="(\/m\/[^"]+)"><span><strong>Trivia at/)[1];
  assert.match(await read(dashboard, 'organiser'), /Casey/);
  assert.equal((await ask(`${ticket}/handback`, 'guest', { count: '2', from: '2' })).status, 303);
  assert.doesNotMatch(await read('/tickets', 'guest'), /Trivia at the Bowlo/);
  for (const page of ['/', '/tickets', path, dashboard]) assert.match(await read(page, 'guest'), /class="demo"/);

  app.close(); app.closeAllConnections();
  assert.equal((await post('/login', { side: 'guest' })).status, 404, 'the real app has no pretend login');
  assert.equal((await get('/tickets')).status, 404);
});
