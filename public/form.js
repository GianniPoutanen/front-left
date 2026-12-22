// Adding dates and tickets, and showing whether they fit while the organiser types.
import './app.js';
import './guests.js';
import './places.js';
import { areasText, finish, heldBack, minutes, openFinish, wall } from './schedule.js';
import { roomView } from './room.js';
import { areaOptions, rowList } from './rows.js';

const list = document.getElementById('tickets');
const title = document.getElementById('title');
const capacity = document.getElementById('capacity');
const which = document.getElementById('which');
const room = document.getElementById('room');
const view = roomView(room);
const cards = () => [...list.querySelectorAll('[data-ticket]')];
const timesOf = (card) => [...card.querySelectorAll('[data-time]')];
const done = document.getElementById('done');
const asksOf = (card) => [...card.querySelectorAll('[data-ticket-question]')];
const ask1 = (box, name) => box.querySelector(`[data-ask="${name}"]`);
const MOST = 5; // questions on one ticket
const field = (box, name) => box.querySelector(`[data-field="${name}"]`);

const areasField = document.getElementById('areas');
let areas = JSON.parse(areasField.value);
const holdsField = document.getElementById('holds');
let holds = JSON.parse(holdsField.value); // what is held now: { what, area, places }
let made = null; // the tickets we made from a venue's areas, and what they replaced

let copied = null; // { card, places, times } from Copy
let before = null; // the tickets as they were, for Undo

function refresh() {
  const all = cards();
  list.classList.toggle('single', all.length === 1 && !areas.length);
  list.classList.toggle('no-areas', !areas.length);
  all.forEach((card, i) => {
    card.querySelector('legend').textContent = `Ticket ${i + 1}`;
    field(card, 'ticket-id').name = `t${i}_id`;
    field(card, 'name').name = `t${i}_name`;
    field(card, 'places').name = `t${i}_places`;
    field(card, 'places').required = all.length > 1 || areas.length > 0;
    field(card, 'area').name = `t${i}_area`;
    field(card, 'area').required = areas.length > 0;
    card.querySelector('[data-paste=other]').hidden = !copied || card === copied.card;
    card.querySelector('[data-paste=source]').hidden = card !== copied?.card;
    card.querySelector('[data-tool=paste-questions]').hidden = !copied?.questions.length;
    field(card, 'info').name = `t${i}_info`;
    field(card, 'price').name = `t${i}_price`;
    card.querySelector('[data-tool=info]').hidden = !card.querySelector('[data-info]').hidden;
    const asks = asksOf(card);
    asks.forEach((box, k) => { for (const part of ['id', 'text', 'required', 'door']) ask1(box, part).name = `t${i}_q${k}_${part}`; });
    card.querySelector('[data-tool=question]').hidden = asks.length >= MOST;
    const times = timesOf(card);
    card.classList.toggle('one-time', times.length === 1);
    times.forEach((time, j) => { 
      for (const part of ['id', 'start', 'end', 'open']) field(time, part).name = `t${i}_s${j}_${part}`;
      const open = field(time, 'open').checked;
      time.classList.toggle('open', open);
      field(time, 'end').disabled = open;
      field(time, 'end').required = !open;
    });
  });

  const tickets = all.map((card) => ({
    name: field(card, 'name').value.trim(),
    places: Math.floor(Number(field(card, 'places').value)) || 0,
    area: field(card, 'area').value,
    times: timesOf(card).map((t) => ({ start: field(t, 'start').value.slice(0, 16), end: field(t, 'end').value, open: field(t, 'open').checked }))
      .filter((t) => t.start && (t.open || t.end)).map((t) => ({ start: t.start, open: t.open, end: t.open ? openFinish(t.start) : finish(t.start, t.end) })),
  }));
  const ready = (tickets.length > 1 || areas.length > 0) && Number(capacity.value) > 0 && tickets.some((t) => t.times.length);
  room.hidden = !ready;
  if (ready) view.update({ room: Math.floor(Number(capacity.value)), areas, holds, tickets });
}

function copyTime(time, days) {
  const copy = time.cloneNode(true);
  field(copy, 'id').value = '';
  field(copy, 'end').value = field(time, 'end').value;
  const start = field(time, 'start').value;
  field(copy, 'start').value = start && wall(minutes(start) + days * 1440);
  return copy;
}

const addTime = (card) => { const last = timesOf(card).at(-1); const copy = copyTime(last, 1); last.after(copy); return copy; };

/** extras also copies the description and questions, for a ticket that is meant to be the same. */
function addTicket(days, from = cards().at(-1), name = '', extras = false) {
  if (cards().length === 1 && !areas.length) field(from, 'places').value = Number(capacity.value) - heldBack(holds);
  const copy = from.cloneNode(true);
  field(copy, 'ticket-id').value = '';
  field(copy, 'name').value = name;
  copy.toggleAttribute('data-follows', from.hasAttribute('data-follows') && name === title.value.trim() && name !== '');
  field(copy, 'places').value = field(from, 'places').value;
  field(copy, 'area').value = field(from, 'area').value;
  field(copy, 'info').value = extras ? field(from, 'info').value : '';
  if (!extras) copy.querySelector('[data-info]').hidden = true;
  for (const box of asksOf(copy)) if (extras) ask1(box, 'id').value = ''; else box.remove();
  timesOf(copy).forEach((time, i) => time.replaceWith(copyTime(timesOf(from)[i], days)));
  from.after(copy);
  return copy;
}

/** "Balcony" becomes "Balcony 2", then "Balcony 3". */
function nextName(name) {
  if (!name) return '';
  const base = name.replace(/ \d+$/, '').slice(0, 76);
  const used = new Set(cards().map((c) => field(c, 'name').value.trim().toLowerCase()));
  let n = 2;
  while (used.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

const label = (card) => field(card, 'name').value.trim() || `ticket ${cards().indexOf(card) + 1}`;
function say(text, snapshot = null) {
  before = snapshot;
  document.getElementById('done-text').textContent = text;
  document.getElementById('undo').hidden = !snapshot;
  done.hidden = !text;
}
const snapshot = () => cards().map((card) => {
  const copy = card.cloneNode(true);
  const values = [...card.querySelectorAll('input, select, textarea')];
  copy.querySelectorAll('input, select, textarea').forEach((input, i) => { input.value = values[i].value; });
  return { card, copy };
});

function pasteTimes(card) {
  const times = timesOf(card);
  copied.times.forEach((time, i) => {
    if (!times[i]) { times[i] = copyTime(times[i - 1], 0); times[i - 1].after(times[i]); }
    // Each row keeps its own id, so people who have booked stay booked.
    field(times[i], 'start').value = time.start;
    field(times[i], 'end').value = time.end;
    field(times[i], 'open').checked = time.open;
  });
  times.slice(copied.times.length).forEach((time) => time.remove());
}

const tools = {
  duplicate(card) {
    const name = nextName(field(card, 'name').value.trim());
    const copy = addTicket(0, card, name, true);
    say(`Duplicated ${label(card)}. Change its name or time.`);
    refresh();
    const first = name ? field(copy, 'name') : field(timesOf(copy)[0], 'start');
    first.focus();
    if (name) first.select();
  },
  copy(card) {
    copied = { card, questions: asksOf(card).map((box) => box.cloneNode(true)), places: field(card, 'places').value, times: timesOf(card).map((t) => ({ start: field(t, 'start').value, end: field(t, 'end').value, open: field(t, 'open').checked })) };
    say(`Copied ${label(card)}. Now paste onto another ticket.`);
    refresh();
  },
  'paste-places'(card) {
    say(`Pasted places onto ${label(card)}.`, snapshot());
    field(card, 'places').value = copied.places;
    refresh();
  },
  'paste-times'(card) {
    say(`Pasted times onto ${label(card)}.`, snapshot());
    pasteTimes(card);
    refresh();
  },
  info(card) {
    card.querySelector('[data-info]').hidden = false;
    refresh();
    field(card, 'info').focus();
  },
  'drop-info'(card) {
    say('Description removed.', snapshot());
    field(card, 'info').value = '';
    card.querySelector('[data-info]').hidden = true;
    refresh();
  },
  question(card) {
    const box = document.getElementById('ticket-question-row').content.firstElementChild.cloneNode(true);
    card.querySelector('[data-asks]').append(box);
    refresh();
    ask1(box, 'text').focus();
  },
  'drop-question'(card, button) {
    say('Question removed.', snapshot());
    button.closest('[data-ticket-question]').remove();
    refresh();
  },
  'paste-questions'(card) {
    const has = new Set(asksOf(card).map((box) => ask1(box, 'text').value.trim().toLowerCase()));
    const fresh = copied.questions.filter((box) => !has.has(ask1(box, 'text').value.trim().toLowerCase())).slice(0, MOST - has.size);
    say(fresh.length ? `Pasted questions onto ${label(card)}.` : `${label(card)} already has those questions.`, fresh.length ? snapshot() : null);
    for (const box of fresh) {
      const copy = box.cloneNode(true);
      ask1(copy, 'id').value = '';
      card.querySelector('[data-asks]').append(copy);
    }
    refresh();
  },
  'places-to-all'() {
    say(`Every ticket now has ${copied.places} places.`, snapshot());
    for (const card of cards()) field(card, 'places').value = copied.places;
    refresh();
  },
};

document.getElementById('undo').addEventListener('click', () => {
  closeQuestion();
  if (copied) copied.card = before.find((b) => b.card === copied.card)?.copy;
  list.replaceChildren(...before.map((b) => b.copy));
  say('Undone.');
  refresh();
  document.getElementById('add-ticket').focus({ preventScroll: true });
});

// The question opens inside the ticket it is about, and moves back out before tickets are copied.
function closeQuestion() { which.hidden = true; list.after(which); }
function ask(card) {
  card.querySelector('[data-add]').parentElement.after(which);
  which.hidden = false;
  which.querySelector('button').focus();
}
function answer(card, choice) {
  const added = choice === 'all' ? addTime(card) : timesOf(addTicket(1, card, field(card, 'name').value, true))[0];
  refresh();
  field(added, 'start').focus();
}
document.getElementById('duplicate').addEventListener('click', () => { closeQuestion(); tools.duplicate(cards().at(-1)); });
document.getElementById('add-ticket').addEventListener('click', () => { closeQuestion(); say(''); const card = addTicket(0); refresh(); field(card, 'name').focus(); });

list.addEventListener('click', (e) => {
  const { add, remove, tool } = e.target.dataset;
  const card = e.target.closest('[data-ticket]');
  const choice = e.target.dataset.which;
  if (!add && !remove && !tool && !choice) return;
  closeQuestion();
  if (tool) { tools[tool](card, e.target); return; }
  if (add) { say(''); ask(card); return; }
  if (choice) { answer(card, choice); return; }
  if (!remove) return;
  say(remove === 'time' ? 'Date removed.' : `Removed ${label(card)}.`, snapshot());
  if (remove === 'time') e.target.closest('[data-time]').remove(); else card.remove();
  refresh();
  document.getElementById('undo').focus();
});
// Undo would throw away newer typing, so it goes once they type again.
list.addEventListener('input', (e) => {
  if (e.target.dataset.field === 'name') e.target.closest('[data-ticket]').toggleAttribute('data-follows', e.target.value === title.value);
  if (e.target.dataset.field === 'open' && !e.target.checked) {
    // Turning the finish time back on needs something sensible in it.
    const time = e.target.closest('[data-time]');
    const start = field(time, 'start').value;
    if (!field(time, 'end').value && start) field(time, 'end').value = wall(minutes(start) + 180).slice(11);
  }
  say('');
  refresh();
});
// Tickets named after the event keep up with it, until someone gives them their own name.
for (const card of cards()) card.toggleAttribute('data-follows', field(card, 'name').value === title.value);
title.addEventListener('input', () => {
  for (const card of list.querySelectorAll('[data-follows]')) field(card, 'name').value = title.value;
  refresh();
});
capacity.addEventListener('input', refresh);

// ---- Areas, from a saved venue ----
const typed = () => JSON.stringify(cards().map((card) => [...card.querySelectorAll('input, select, textarea')].map((i) => (i.type === 'checkbox' ? i.checked : i.value))));

function showAreas() {
  document.getElementById('room-limit').hidden = areas.length > 0;
  const text = document.getElementById('area-list');
  text.hidden = !areas.length;
  text.textContent = areas.length ? `${areasText(areas)}. Fits ${areas.reduce((sum, a) => sum + a.capacity, 0)} in total.` : '';
}
function setAreas() {
  closeQuestion();
  // Tickets made from the last venue's areas go, unless someone has changed them since.
  if (made && typed() === made.typed) list.replaceChildren(...made.from.map((b) => b.copy));
  made = null;
  areas = JSON.parse(areasField.value);
  moveHolds();
  for (const card of cards()) {
    const pick = field(card, 'area');
    // Remembered, so going to another venue and back doesn't move a ticket.
    if (pick.value) card.dataset.area = pick.value;
    const was = card.dataset.area;
    const name = field(card, 'name').value.trim().toLowerCase();
    areaOptions(pick, areas, (areas.find((a) => a.name === was) ?? areas.find((a) => a.name.toLowerCase() === name))?.name);
  }
  // A new event with one ticket gets one for each area. Anything more was set up on purpose, so it stays.
  const fresh = areas.length > 0 && cards().length === 1 && !document.getElementById('event-form').hasAttribute('data-editing');
  if (fresh) {
    const from = snapshot();
    areas.slice(1).forEach(() => addTicket(0));
    cards().forEach((card, i) => {
      card.removeAttribute('data-follows');
      field(card, 'name').value = areas[i].name;
      field(card, 'places').value = areas[i].capacity - heldBack(holds, areas[i].name);
      field(card, 'area').value = areas[i].name;
    });
    refresh();
    made = { from, typed: typed() };
    say('Made a ticket for each area. Remove any you are not using.');
  } else say('');
  showAreas();
  refresh();
}
areasField.addEventListener('input', setAreas);
showAreas();

// ---- Held back places ----
const areaPick = (row) => row.querySelector('[data-part="area"]');
const holdRows = rowList(document.getElementById('hold-list'), { changed: readHolds, made: (row, h) => areaOptions(areaPick(row), areas, h.area) });
const typedHolds = () => holdRows.values().map((h) => ({ what: h.what, area: h.area, places: Math.floor(Number(h.places)) || 0, id: h.id }));

function keepHolds() { holds = typedHolds(); holdsField.value = JSON.stringify(holds); }
/** The areas have changed, so each held place needs one of the new ones. */
function moveHolds() {
  document.getElementById('holding').classList.toggle('no-areas', !areas.length);
  for (const row of holdRows.rows()) areaOptions(areaPick(row), areas, areaPick(row).value);
  keepHolds();
}
/** A ticket that had every place that was left keeps having every place that is left. */
function readHolds() {
  const next = typedHolds();
  const untouched = made && typed() === made.typed;
  for (const card of cards()) {
    const area = areas.length ? field(card, 'area').value : '';
    const size = areas.length ? areas.find((a) => a.name === area)?.capacity : Number(capacity.value);
    const places = field(card, 'places');
    if (size && Number(places.value) === size - heldBack(holds, area)) places.value = size - heldBack(next, area);
  }
  if (untouched) made.typed = typed();
  keepHolds();
  refresh();
}
holdsField.addEventListener('input', () => holdRows.set(JSON.parse(holdsField.value)));
refresh();
