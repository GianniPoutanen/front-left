// Everything that reads or changes data. No HTTP or HTML in here.
import { randomBytes } from 'node:crypto';
import { placeLabels, templateById } from './templates.js';
import { finish, openFinish, peak, spanText, stretches, when } from '../public/schedule.js';

export const MAX_PARTY = 8;
export const MAX_CAPACITY = 5000;
export const MAX_TICKETS = 20;
export const MAX_TIMES = 60;
export const MAX_QUESTIONS = 5;
export const MAX_TASKS = 40;

/** A problem the person can fix. The message is shown to them. */
export class Problem extends Error {
  /** page says which page of the event form it is about. */
  constructor(message, page = 'tickets') { super(message); this.page = page; }
}

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longText = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1000);
const wholeNumber = (value) => (/^\d{1,6}$/.test(String(value ?? '').trim()) ? Number(value) : NaN);

/** Local wall-clock time as YYYY-MM-DDTHH:MM, the format events are stored in. */
export function wallClock(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

/**
 * db has exec, prepare, transaction and close: see local.js for Node and worker.js for Cloudflare.
 * suffix goes on the end of every link, so the online demo can tell whose copy a link belongs to.
 */
export function createStore(db, now = () => new Date(), { suffix = '' } = {}) {
  const { transaction } = db;
  const token = () => randomBytes(18).toString('base64url') + suffix;
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      manage_token TEXT NOT NULL UNIQUE,
      door_token TEXT NOT NULL UNIQUE,
      template TEXT NOT NULL,
      title TEXT NOT NULL,
      place TEXT NOT NULL,
      about TEXT NOT NULL,
      after_info TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      is_open INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      ticket_id INTEGER REFERENCES tickets(id),
      only_time_id INTEGER REFERENCES ticket_times(id),
      token TEXT NOT NULL UNIQUE,
      form_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      size INTEGER NOT NULL CHECK (size >= 0),
      is_walk_in INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bookings_by_event ON bookings(event_id);
    -- A ticket covers one or more times. Guests who hold it come to all of them.
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      name TEXT NOT NULL,
      places INTEGER NOT NULL CHECK (places > 0),
      position INTEGER NOT NULL,
      removed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS tickets_by_event ON tickets(event_id);
    CREATE TABLE IF NOT EXISTS ticket_times (
      id INTEGER PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id),
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
      no_end INTEGER NOT NULL DEFAULT 0,
      removed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS times_by_ticket ON ticket_times(ticket_id);
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      text TEXT NOT NULL,
      required INTEGER NOT NULL,
      door INTEGER NOT NULL,
      position INTEGER NOT NULL,
      removed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS questions_by_event ON questions(event_id);
    -- The organiser's own planning. Guests and the door never see it.
    CREATE TABLE IF NOT EXISTS venues (
      event_id INTEGER PRIMARY KEY REFERENCES events(id),
      person TEXT NOT NULL,
      reach TEXT NOT NULL,
      notes TEXT NOT NULL,
      get_in TEXT NOT NULL,
      out_by TEXT NOT NULL,
      place_id INTEGER
    );
    -- Whoever holds the token can open every event and place that belongs to it.
    CREATE TABLE IF NOT EXISTS organisers (
      id INTEGER PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    -- A saved place fills in new events. Events keep their own copy, so changing one never changes the other.
    CREATE TABLE IF NOT EXISTS places (
      id INTEGER PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      person TEXT NOT NULL,
      reach TEXT NOT NULL,
      notes TEXT NOT NULL,
      get_in TEXT NOT NULL,
      out_by TEXT NOT NULL,
      about TEXT NOT NULL,
      after_info TEXT NOT NULL,
      tasks TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS tasks_by_event ON tasks(event_id);
    -- Guests who log in. Only the demo has these for now.
    CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kept_tickets (
      person_id INTEGER NOT NULL REFERENCES people(id),
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      PRIMARY KEY (person_id, booking_id)
    );
    CREATE TABLE IF NOT EXISTS answers (
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      question_id INTEGER NOT NULL REFERENCES questions(id),
      answer TEXT NOT NULL,
      PRIMARY KEY (booking_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS arrivals (
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      time_id INTEGER NOT NULL REFERENCES ticket_times(id),
      arrived INTEGER NOT NULL CHECK (arrived >= 0),
      PRIMARY KEY (booking_id, time_id)
    );
  `);

  // Taking the write lock first means two people can't both get the last place.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'after_info'").get()) db.exec("ALTER TABLE events ADD COLUMN after_info TEXT NOT NULL DEFAULT ''; ALTER TABLE events ADD COLUMN contact TEXT NOT NULL DEFAULT '';");
  // Events made before drafts existed were open from the start, so they count as opened.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'was_opened'").get()) db.exec('ALTER TABLE events ADD COLUMN was_opened INTEGER NOT NULL DEFAULT 1');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('venues') WHERE name = 'place_id'").get()) db.exec('ALTER TABLE venues ADD COLUMN place_id INTEGER');
  for (const table of ['events', 'places']) {
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = 'organiser_id'`).get()) db.exec(`ALTER TABLE ${table} ADD COLUMN organiser_id INTEGER`);
    db.exec(`CREATE INDEX IF NOT EXISTS ${table}_by_organiser ON ${table}(organiser_id)`);
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('ticket_times') WHERE name = 'no_end'").get()) db.exec('ALTER TABLE ticket_times ADD COLUMN no_end INTEGER NOT NULL DEFAULT 0');

  // Events made before tickets had their own times become one ticket of three hours.
  if (db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'starts_at'").get()) {
    transaction(() => {
      db.exec('ALTER TABLE bookings ADD COLUMN ticket_id INTEGER REFERENCES tickets(id); ALTER TABLE bookings ADD COLUMN only_time_id INTEGER REFERENCES ticket_times(id);');
      for (const old of db.prepare('SELECT id, starts_at, capacity FROM events').all()) {
        const ticketId = db.prepare("INSERT INTO tickets (event_id, name, places, position) VALUES (?, '', ?, 0)").run(old.id, old.capacity).lastInsertRowid;
        const timeId = db.prepare("INSERT INTO ticket_times (ticket_id, starts_at, ends_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M', ?, '+3 hours'))").run(ticketId, old.starts_at, old.starts_at).lastInsertRowid;
        db.prepare('INSERT INTO arrivals SELECT id, ?, arrived FROM bookings WHERE event_id = ? AND arrived > 0').run(timeId, old.id);
        db.prepare('UPDATE bookings SET ticket_id = ? WHERE event_id = ?').run(ticketId, old.id);
      }
      db.exec('ALTER TABLE bookings DROP COLUMN arrived; ALTER TABLE events DROP COLUMN starts_at;');
    });
  }

  // Events used to have one question, which the door could always see.
  if (db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'question'").get()) {
    transaction(() => {
      for (const old of db.prepare("SELECT id, question FROM events e WHERE question <> '' OR EXISTS (SELECT 1 FROM bookings WHERE event_id = e.id AND answer <> '')").all()) {
        const { lastInsertRowid } = db.prepare('INSERT INTO questions (event_id, text, required, door, position, removed) VALUES (?, ?, 0, 1, 0, ?)').run(old.id, old.question || 'Earlier question', old.question ? 0 : 1);
        db.prepare("INSERT INTO answers SELECT id, ?, answer FROM bookings WHERE event_id = ? AND answer <> ''").run(lastInsertRowid, old.id);
      }
      db.exec('ALTER TABLE events DROP COLUMN question; ALTER TABLE bookings DROP COLUMN answer;');
    });
  }

  const questionsOf = (eventId) => db.prepare('SELECT id, text, required, door FROM questions WHERE event_id = ? AND removed = 0 ORDER BY position, id').all(eventId);
  // Answers to a removed question are kept, so nothing a guest wrote disappears.
  const answersOf = (bookingId) => db.prepare('SELECT q.text, q.door, q.removed, a.answer FROM answers a JOIN questions q ON q.id = a.question_id WHERE a.booking_id = ? ORDER BY q.removed, q.position, q.id').all(bookingId);

  const bookedPlaces = (eventId) =>
    db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM bookings WHERE event_id = ?').get(eventId).n;

  function ticketsOf(eventId) {
    const tickets = db.prepare('SELECT id, name, places FROM tickets WHERE event_id = ? AND removed = 0 ORDER BY position, id').all(eventId);
    // Walk-ins to one day of a longer ticket only take a place on that day.
    const times = db.prepare(`SELECT t.id, t.starts_at AS start, t.ends_at AS end, t.no_end AS open,
        (SELECT COALESCE(SUM(b.size), 0) FROM bookings b WHERE b.ticket_id = t.ticket_id AND (b.only_time_id IS NULL OR b.only_time_id = t.id)) AS n
      FROM ticket_times t WHERE t.ticket_id = ? AND t.removed = 0 ORDER BY t.starts_at, t.id`);
    return tickets.map((ticket) => ({ ...ticket, times: times.all(ticket.id) }));
  }

  function withPlaces(event) {
    if (!event) return null;
    const clockNow = wallClock(now());
    const found = ticketsOf(event.id);
    const loads = found.flatMap((t) => t.times);
    const tickets = found.map((ticket) => {
      // Room for one more means room at every moment the ticket covers.
      const times = ticket.times.map((time) => ({ ...time, ended: time.end <= clockNow, left: Math.max(0, Math.min(ticket.places - time.n, event.capacity - peak(loads, time))) }));
      const started = times[0].start <= clockNow;
      return { ...ticket, times, started, booked: Math.max(...times.map((t) => t.n)), left: Math.min(...times.map((t) => t.left)), canBook: Boolean(event.is_open) && !started };
    });
    return { ...event, draft: !event.was_opened, tickets, loads, questions: questionsOf(event.id), booked: bookedPlaces(event.id),
      left: Math.max(0, ...tickets.filter((t) => t.canBook).map((t) => t.left)),
      finished: loads.every((t) => t.end <= clockNow), canBook: tickets.some((t) => t.canBook) };
  }

  /** A draft as guests will find it once bookings open. */
  const preview = (event) => withPlaces({ ...event, is_open: 1 });

  const findBy = (column) => (value) => withPlaces(db.prepare(`SELECT * FROM events WHERE ${column} = ?`).get(value));
  const eventBySlug = findBy('slug');
  const eventByManageToken = findBy('manage_token');
  const eventByDoorToken = findBy('door_token');
  const eventById = findBy('id');

  const organiserByToken = (value) => db.prepare('SELECT id, token FROM organisers WHERE token = ?').get(String(value ?? '')) ?? null;
  const firstOrganiser = () => db.prepare('SELECT id, token FROM organisers ORDER BY id LIMIT 1').get() ?? null;
  function newOrganiser() {
    const value = token();
    db.prepare('INSERT INTO organisers (token, created_at) VALUES (?, ?)').run(value, now().toISOString());
    return organiserByToken(value);
  }
  const eventsOf = (organiser) => (organiser ? db.prepare('SELECT * FROM events WHERE organiser_id = ? ORDER BY id DESC').all(organiser.id).map(withPlaces) : []);
  const placesOf = (organiser) => (organiser ? db.prepare('SELECT token FROM places WHERE organiser_id = ? ORDER BY name COLLATE NOCASE').all(organiser.id).map((p) => placeByToken(p.token)) : []);

  /** Events and places used to be remembered only by the browser. Takes in the ones nobody owns yet. */
  function adopt(organiser, eventTokens, placeTokens) {
    return transaction(() => {
      const free = (table, column, tokens) => tokens.map((t) => db.prepare(`SELECT id FROM ${table} WHERE ${column} = ? AND organiser_id IS NULL`).get(t)?.id).filter(Boolean);
      const events = free('events', 'manage_token', eventTokens);
      const places = free('places', 'token', placeTokens);
      if (events.length + places.length === 0) return organiser;
      const owner = organiser ?? newOrganiser();
      for (const id of events) db.prepare('UPDATE events SET organiser_id = ? WHERE id = ?').run(owner.id, id);
      for (const id of places) db.prepare('UPDATE places SET organiser_id = ? WHERE id = ?').run(owner.id, id);
      return owner;
    });
  }

  /** Moves everything from one list into another, when two devices are joined. */
  const joinOrganisers = (from, into) => transaction(() => {
    for (const table of ['events', 'places']) db.prepare(`UPDATE ${table} SET organiser_id = ? WHERE organiser_id = ?`).run(into.id, from.id);
    db.prepare('DELETE FROM organisers WHERE id = ?').run(from.id);
  });

  /** The old link stops working at once, on every device that used it. */
  function renewOrganiser(organiser) {
    const value = token();
    db.prepare('UPDATE organisers SET token = ? WHERE id = ?').run(value, organiser.id);
    return organiserByToken(value);
  }

  function readDetails(input) {
    const details = {
      title: clean(input.title, 80),
      place: clean(input.place, 120),
      about: longText(input.about),
      after_info: longText(input.after_info),
      contact: clean(input.contact, 100),
      capacity: wholeNumber(input.capacity),
    };
    if (!details.title) throw new Problem('Give your event a name.');
    if (!details.place) throw new Problem('Say where it is.');
    checkRoom(details.capacity);
    details.questions = (input.questions ?? []).map((q) => ({ id: wholeNumber(q.id), text: clean(q.text, 100), required: q.required ? 1 : 0, door: q.door ? 1 : 0 }));
    if (details.questions.some((q) => !q.text)) throw new Problem('Write your question, or remove it.', 'guests');
    if (details.questions.length > MAX_QUESTIONS) throw new Problem(`Keep it to ${MAX_QUESTIONS} questions, so booking stays quick.`, 'guests');
    details.tickets = readTickets(input.tickets ?? [], details.capacity, details.title);
    return details;
  }

  const isTime = (text) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}:00Z`)) && new Date(`${text}:00Z`).toISOString().slice(0, 16) === text;

  function readTickets(input, room, title) {
    if (input.length === 0) throw new Problem('Pick a date and time.');
    if (input.length > MAX_TICKETS || input.flatMap((t) => t.times).length > MAX_TIMES) throw new Problem(`That is more than ${MAX_TICKETS} tickets or ${MAX_TIMES} dates. Split it into two events.`);
    const seen = new Set();
    return input.map((raw, i) => {
      // The first ticket is named after the event unless it is given its own name.
      const name = clean(raw.name, 80) || (i === 0 ? title : '');
      const times = raw.times.map((t) => {
        const start = String(t.start ?? '');
        const end = String(t.end ?? '');
        if (!isTime(start)) throw new Problem('Pick a date and time.');
        if (t.open) return { id: wholeNumber(t.id), start, end: openFinish(start), open: 1 };
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) throw new Problem('Pick a finish time.');
        if (end === start.slice(11)) throw new Problem('The finish time needs to be different from the start.');
        return { id: wholeNumber(t.id), start, end: finish(start, end), open: 0 };
      }).sort((a, b) => (a.start < b.start ? -1 : 1));
      if (times.length === 0) throw new Problem('Pick a date and time.');
      times.forEach((t, i) => { if (i > 0 && times[i - 1].end > t.start) throw new Problem(`Two dates on the same ticket overlap at ${when(t.start)}.`); });
      // With a single ticket, the room limit is the only number to think about.
      const places = input.length === 1 ? room : wholeNumber(raw.places);
      if (!(places >= 1 && places <= MAX_CAPACITY)) throw new Problem('Say how many places each ticket has.');
      const looks = `${name.toLowerCase()}|${times.map((t) => t.start + t.end)}`;
      if (seen.has(looks)) throw new Problem('Two tickets look the same. Give one a different name or time.');
      seen.add(looks);
      return { id: wholeNumber(raw.id), name, places, times };
    });
  }

  const describe = (ticket) => ticket.name || spanText(ticket.times[0]);

  function saveTickets(eventId, wanted) {
    const old = ticketsOf(eventId);
    const kept = new Set();
    wanted.forEach((ticket, position) => {
      const before = old.find((t) => t.id === ticket.id && !kept.has(t.id));
      let id = before?.id;
      if (before) db.prepare('UPDATE tickets SET name = ?, places = ?, position = ? WHERE id = ?').run(ticket.name, ticket.places, position, id);
      else id = Number(db.prepare('INSERT INTO tickets (event_id, name, places, position) VALUES (?, ?, ?, ?)').run(eventId, ticket.name, ticket.places, position).lastInsertRowid);
      kept.add(id);
      const keptTimes = new Set();
      for (const time of ticket.times) {
        const same = before?.times.find((t) => t.id === time.id && !keptTimes.has(t.id));
        if (same) { db.prepare('UPDATE ticket_times SET starts_at = ?, ends_at = ?, no_end = ? WHERE id = ?').run(time.start, time.end, time.open, same.id); keptTimes.add(same.id); }
        else db.prepare('INSERT INTO ticket_times (ticket_id, starts_at, ends_at, no_end) VALUES (?, ?, ?, ?)').run(id, time.start, time.end, time.open);
      }
      for (const time of before?.times ?? []) {
        if (keptTimes.has(time.id)) continue;
        if (time.n > 0) throw new Problem(`People have booked ${spanText(time)}, so it can't be removed.`);
        db.prepare('UPDATE ticket_times SET removed = 1 WHERE id = ?').run(time.id);
      }
    });
    for (const ticket of old) {
      if (kept.has(ticket.id)) continue;
      if (ticket.times.some((t) => t.n > 0)) throw new Problem(`People have booked ${describe(ticket)}, so it can't be removed.`);
      db.prepare('UPDATE tickets SET removed = 1 WHERE id = ?').run(ticket.id);
    }
  }

  function saveQuestions(eventId, wanted) {
    const old = new Set(questionsOf(eventId).map((q) => q.id));
    db.prepare('UPDATE questions SET removed = 1 WHERE event_id = ?').run(eventId);
    wanted.forEach((q, position) => {
      if (old.delete(q.id)) db.prepare('UPDATE questions SET text = ?, required = ?, door = ?, position = ?, removed = 0 WHERE id = ?').run(q.text, q.required, q.door, position, q.id);
      else db.prepare('INSERT INTO questions (event_id, text, required, door, position) VALUES (?, ?, ?, ?, ?)').run(eventId, q.text, q.required, q.door, position);
    });
  }

  /** Refuses a change that would leave people with a booking they can't use. */
  function checkStillFits(eventId, room) {
    const tickets = ticketsOf(eventId);
    for (const ticket of tickets) {
      const most = Math.max(...ticket.times.map((t) => t.n));
      if (most > ticket.places) throw new Problem(`${most} places are already booked${tickets.length > 1 ? ` for ${describe(ticket)}` : ''}, so you can't go below that.`);
    }
    const tight = stretches(tickets.flatMap((t) => t.times)).find((s) => s.total > room);
    if (tight) throw new Problem(`${tight.total} people are already booked to be there at ${when(tight.start)}, and that wouldn't fit.`);
  }

  function createEvent(template, input, organiser = null) {
    const d = readDetails(input);
    if (d.tickets.some((t) => t.times[0].start <= wallClock(now()))) throw new Problem('That date has already gone. Pick a later one.');
    const words = d.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';
    const event = { slug: `${words}-${randomBytes(4).toString('hex')}${suffix}`, manage_token: token(), door_token: token() };
    return transaction(() => {
      const { lastInsertRowid } = db.prepare(`INSERT INTO events (slug, manage_token, door_token, template, title, place, about, after_info, contact, capacity, organiser_id, created_at, is_open, was_opened)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`)
        .run(event.slug, event.manage_token, event.door_token, template, d.title, d.place, d.about, d.after_info, d.contact, d.capacity, organiser?.id ?? null, now().toISOString());
      saveTickets(Number(lastInsertRowid), d.tickets);
      saveQuestions(Number(lastInsertRowid), d.questions);
      const place = placeByToken(input.saved);
      const tasks = [...(input.tasks ?? []), ...(place?.tasks ?? [])];
      tasks.filter((t, i) => tasks.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i).slice(0, MAX_TASKS)
        .forEach((text) => db.prepare('INSERT INTO tasks (event_id, text) VALUES (?, ?)').run(lastInsertRowid, text));
      if (place) db.prepare('INSERT INTO venues (event_id, person, reach, notes, get_in, out_by, place_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(lastInsertRowid, place.person, place.reach, place.notes, place.get_in, place.out_by, place.id);
      return eventBySlug(event.slug);
    });
  }

  function updateEvent(event, input) {
    const d = readDetails(input);
    return transaction(() => {
      db.prepare('UPDATE events SET title = ?, place = ?, about = ?, after_info = ?, contact = ?, capacity = ? WHERE id = ?')
        .run(d.title, d.place, d.about, d.after_info, d.contact, d.capacity, event.id);
      saveTickets(event.id, d.tickets);
      saveQuestions(event.id, d.questions);
      checkStillFits(event.id, d.capacity);
      return eventById(event.id);
    });
  }

  const venueOf = (event) => ({
    ...(db.prepare('SELECT person, reach, notes, get_in, out_by, place_id FROM venues WHERE event_id = ?').get(event.id) ?? { person: '', reach: '', notes: '', get_in: '', out_by: '', place_id: null }),
    tasks: db.prepare('SELECT id, text, done FROM tasks WHERE event_id = ? ORDER BY id').all(event.id),
  });

  function clockTime(value) {
    const text = String(value ?? '').trim();
    if (text && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Problem('Check the times you can get in and need to be out.');
    return text;
  }

  function placeByToken(value) {
    const place = db.prepare('SELECT * FROM places WHERE token = ?').get(String(value ?? ''));
    return place ? { ...place, tasks: JSON.parse(place.tasks) } : null;
  }

  const placeColumns = ['name', 'capacity', 'person', 'reach', 'notes', 'get_in', 'out_by', 'about', 'after_info', 'tasks'];
  const placeValues = (p) => placeColumns.map((c) => (c === 'tasks' ? JSON.stringify(p.tasks) : p[c]));

  /** Remembers an event's place. Only looks at this organiser's own places, so nobody changes someone else's. */
  function savePlace(event, organiser) {
    return transaction(() => {
      const venue = venueOf(event);
      const places = placesOf(organiser);
      const old = places.find((p) => p.id === venue.place_id) ?? places.find((p) => p.name.toLowerCase() === event.place.toLowerCase());
      // Blanks never wipe out something saved earlier. That is done on the place's own page.
      const keep = (field) => venue[field] || old?.[field] || '';
      const lines = (field) => placeLabels[field].map((label) => {
        const find = (text) => (text ?? '').split('\n').find((line) => line.startsWith(`${label}:`) && line.slice(label.length + 1).trim());
        return find(event[field]) ?? find(old?.[field]);
      }).filter(Boolean).join('\n');
      const usual = new Set((templateById(event.template)?.tasks ?? []).map((t) => t.toLowerCase()));
      const tasks = [...(old?.tasks ?? [])];
      for (const { text } of venue.tasks) if (!usual.has(text.toLowerCase()) && !tasks.some((t) => t.toLowerCase() === text.toLowerCase())) tasks.push(text);
      const values = placeValues({ name: old?.name ?? event.place, capacity: event.capacity, person: keep('person'), reach: keep('reach'), notes: keep('notes'), get_in: keep('get_in'), out_by: keep('out_by'), about: lines('about'), after_info: lines('after_info'), tasks: tasks.slice(0, MAX_TASKS) });
      let { id, token: saved } = old ?? {};
      if (old) db.prepare(`UPDATE places SET ${placeColumns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...values, id);
      else {
        saved = token();
        id = db.prepare(`INSERT INTO places (token, organiser_id, ${placeColumns.join(', ')}) VALUES (?, ?${', ?'.repeat(placeColumns.length)})`).run(saved, organiser.id, ...values).lastInsertRowid;
      }
      db.prepare('UPDATE venues SET place_id = ? WHERE event_id = ?').run(id, event.id);
      return placeByToken(saved);
    });
  }

  function updatePlace(place, input) {
    const next = {
      name: clean(input.name, 120), capacity: wholeNumber(input.capacity), person: clean(input.person, 80), reach: clean(input.reach, 100), notes: longText(input.notes),
      get_in: clockTime(input.get_in), out_by: clockTime(input.out_by), about: longText(input.about), after_info: longText(input.after_info),
      tasks: [...new Set(String(input.tasks ?? '').split(/\r?\n/).map((t) => clean(t, 100)).filter(Boolean))].slice(0, MAX_TASKS),
    };
    if (!next.name) throw new Problem('Give the venue a name.');
    checkRoom(next.capacity);
    db.prepare(`UPDATE places SET ${placeColumns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...placeValues(next), place.id);
  }

  /** Points an existing event at another saved place, or at none. Call only when the choice changed. */
  const switchPlace = (event, place) => transaction(() => {
    if (!place) return void db.prepare('UPDATE venues SET place_id = NULL WHERE event_id = ?').run(event.id);
    const old = venueOf(event);
    // Moving somewhere else must not leave the last venue's contact or times behind.
    const same = place.name.toLowerCase() === event.place.toLowerCase();
    const values = ['person', 'reach', 'notes', 'get_in', 'out_by'].map((c) => place[c] || (same ? old[c] : ''));
    db.prepare(`INSERT INTO venues (event_id, person, reach, notes, get_in, out_by, place_id) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET person = excluded.person, reach = excluded.reach, notes = excluded.notes, get_in = excluded.get_in, out_by = excluded.out_by, place_id = excluded.place_id`)
      .run(event.id, ...values, place.id);
    const have = new Set(old.tasks.map((t) => t.text.toLowerCase()));
    place.tasks.filter((t) => !have.has(t.toLowerCase())).slice(0, Math.max(0, MAX_TASKS - have.size))
      .forEach((text) => db.prepare('INSERT INTO tasks (event_id, text) VALUES (?, ?)').run(event.id, text));
  });

  const removePlace = (place) => transaction(() => {
    db.prepare('UPDATE venues SET place_id = NULL WHERE place_id = ?').run(place.id);
    db.prepare('DELETE FROM places WHERE id = ?').run(place.id);
  });

  function checkRoom(room) {
    if (!(room >= 1 && room <= MAX_CAPACITY)) throw new Problem(`The room limit needs to be between 1 and ${MAX_CAPACITY}.`);
  }

  /** The private details, and also the location and room limit when they are sent. */
  const saveVenue = (event, input) => transaction(() => {
    if (input.place !== undefined) {
      const name = clean(input.place, 120);
      const room = wholeNumber(input.capacity);
      if (!name) throw new Problem('Say where it is.');
      checkRoom(room);
      db.prepare('UPDATE events SET place = ?, capacity = ? WHERE id = ?').run(name, room, event.id);
      // With a single ticket, the room limit is also how many places it has.
      if (event.tickets.length === 1) db.prepare('UPDATE tickets SET places = ? WHERE id = ?').run(room, event.tickets[0].id);
      checkStillFits(event.id, room);
      // Somewhere new must not overwrite what was saved about the last venue.
      if (name.toLowerCase() !== event.place.toLowerCase()) db.prepare('UPDATE venues SET place_id = NULL WHERE event_id = ?').run(event.id);
    }
    db.prepare(`INSERT INTO venues (event_id, person, reach, notes, get_in, out_by) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET person = excluded.person, reach = excluded.reach, notes = excluded.notes, get_in = excluded.get_in, out_by = excluded.out_by`)
      .run(event.id, clean(input.person, 80), clean(input.reach, 100), longText(input.notes), clockTime(input.get_in), clockTime(input.out_by));
    return eventById(event.id);
  });

  function addTask(event, value) {
    const text = clean(value, 100);
    if (!text) throw new Problem('Write what needs sorting out.');
    transaction(() => {
      const { tasks } = venueOf(event);
      if (tasks.some((t) => t.text.toLowerCase() === text.toLowerCase())) return;
      if (tasks.length >= MAX_TASKS) throw new Problem(`That's ${MAX_TASKS} things already. Remove one first.`);
      db.prepare('INSERT INTO tasks (event_id, text) VALUES (?, ?)').run(event.id, text);
    });
  }
  const setTask = (event, id, done) => db.prepare('UPDATE tasks SET done = ? WHERE id = ? AND event_id = ?').run(done ? 1 : 0, wholeNumber(id) || 0, event.id);
  const removeTask = (event, id) => db.prepare('DELETE FROM tasks WHERE id = ? AND event_id = ?').run(wholeNumber(id) || 0, event.id);

  function setOpen(event, open) {
    if (open && event.tickets.every((t) => t.started)) throw new Problem('The date has already gone. Change it before you open bookings.');
    // Once opened, an event can be paused but never goes back to being a draft.
    if (open) db.prepare('UPDATE events SET is_open = 1, was_opened = 1 WHERE id = ?').run(event.id);
    else db.prepare('UPDATE events SET is_open = 0 WHERE id = ?').run(event.id);
  }

  function insertBooking(eventId, { ticketId, onlyTimeId = null, name, answers = [], size, walkIn = 0, key }) {
    const id = token();
    db.prepare(`INSERT INTO bookings (event_id, ticket_id, only_time_id, token, form_key, name, size, is_walk_in, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventId, ticketId, onlyTimeId, id, key, name, size, walkIn, now().toISOString());
    for (const a of answers) db.prepare('INSERT INTO answers SELECT id, ?, ? FROM bookings WHERE token = ?').run(a.id, a.answer, id);
    return bookingByToken(id);
  }

  const placesLeft = (n) => (n <= 0 ? 'Sorry, it just filled up.' : n === 1 ? 'Only 1 place is left.' : `Only ${n} places are left.`);

  function book(slug, input) {
    const name = clean(input.name, 80);
    const size = wholeNumber(input.size);
    const key = clean(input.key, 60) || token();
    if (!name) throw new Problem('Tell us your name, so the door can find you.');
    if (!(size >= 1 && size <= MAX_PARTY)) throw new Problem(`You can book 1 to ${MAX_PARTY} places at a time.`);
    return transaction(() => {
      const event = eventBySlug(slug);
      if (!event) return null;
      // The same form sent twice gives back the same ticket.
      const repeat = db.prepare('SELECT token FROM bookings WHERE form_key = ? AND event_id = ?').get(key, event.id);
      if (repeat) return bookingByToken(repeat.token);
      if (!event.canBook) throw new Problem('Bookings are closed.');
      const ticket = event.tickets.length === 1 ? event.tickets[0] : event.tickets.find((t) => t.id === wholeNumber(input.ticket));
      if (!ticket) throw new Problem('Pick which one you want.');
      if (!ticket.canBook) throw new Problem('Bookings are closed for that one.');
      if (size > ticket.left) throw new Problem(placesLeft(ticket.left));
      const answers = event.questions.map((q) => ({ ...q, answer: clean(input.answers?.[q.id], 200) }));
      const missed = answers.find((q) => q.required && !q.answer);
      if (missed) throw new Problem(`Please answer "${missed.text}".`);
      return insertBooking(event.id, { ticketId: ticket.id, name, answers: answers.filter((q) => q.answer), size, key });
    });
  }

  function bookingByToken(value) {
    const booking = db.prepare('SELECT * FROM bookings WHERE token = ?').get(value);
    if (!booking) return null;
    const event = eventById(booking.event_id);
    const { arrived } = db.prepare('SELECT COALESCE(SUM(arrived), 0) AS arrived FROM arrivals WHERE booking_id = ?').get(booking.id);
    return { ...booking, arrived, answers: answersOf(booking.id), event, ticket: event.tickets.find((t) => t.id === booking.ticket_id) };
  }

  const firstPerson = () => db.prepare('SELECT * FROM people ORDER BY id LIMIT 1').get() ?? null;
  function newPerson(name) {
    db.prepare('INSERT INTO people (name) VALUES (?)').run(name);
    return firstPerson();
  }
  const keepTicket = (person, booking) => { db.prepare('INSERT OR IGNORE INTO kept_tickets (person_id, booking_id) VALUES (?, ?)').run(person.id, booking.id); };
  const starts = (event) => event.loads.map((l) => l.start).sort()[0];
  const bySoonest = (a, b) => (starts(a) < starts(b) ? -1 : 1);
  /** Tickets this person booked, soonest first. Ones handed back are left out. */
  const ticketsFor = (person) => db.prepare('SELECT b.token FROM kept_tickets k JOIN bookings b ON b.id = k.booking_id WHERE k.person_id = ? AND b.size > 0').all(person.id)
    .map((b) => bookingByToken(b.token)).sort((a, b) => bySoonest(a.event, b.event));
  /** Everything that can be booked now, soonest first. */
  const whatsOn = () => db.prepare('SELECT * FROM events WHERE is_open = 1').all().map(withPlaces).filter((e) => e.canBook).sort(bySoonest);

  function handBack(value, count, from) {
    const n = wholeNumber(count);
    return transaction(() => {
      const booking = bookingByToken(value);
      if (!booking) return null;
      if (booking.arrived > 0) throw new Problem('Some of you are already inside, so this ticket stays as it is.');
      // `from` is the size the person saw, so sending the form twice can't hand back twice.
      if (wholeNumber(from) !== booking.size) throw new Problem('Your booking has already changed. Check it below.');
      if (!(n >= 1 && n <= booking.size)) throw new Problem('Pick how many places to hand back.');
      db.prepare('UPDATE bookings SET size = size - ? WHERE id = ?').run(n, booking.id);
      return bookingByToken(value);
    });
  }

  const guests = (eventId) =>
    db.prepare(`SELECT id, ticket_id, name, size, is_walk_in FROM bookings
      WHERE event_id = ? AND size > 0 ORDER BY name COLLATE NOCASE, id`).all(eventId).map((g) => ({ ...g, answers: answersOf(g.id) }));

  /** Everything the door needs: one row for each booking at each time it covers. */
  function doorList(event) {
    const fresh = eventById(event.id);
    const rows = db.prepare(`SELECT b.id, t.id AS time, b.name, b.size, b.is_walk_in, COALESCE(a.arrived, 0) AS arrived
      FROM bookings b JOIN ticket_times t ON t.ticket_id = b.ticket_id AND t.removed = 0 AND (b.only_time_id IS NULL OR b.only_time_id = t.id)
      LEFT JOIN arrivals a ON a.booking_id = b.id AND a.time_id = t.id
      WHERE b.event_id = ? AND b.size > 0 ORDER BY b.name COLLATE NOCASE, b.id`).all(event.id)
      // The door only gets the answers the organiser chose to share with it.
      .map((g) => ({ ...g, answer: answersOf(g.id).filter((a) => a.door && !a.removed).map((a) => a.answer).join(', ') }));
    const sessions = new Map();
    for (const ticket of fresh.tickets) for (const time of ticket.times) {
      const key = `${time.start}/${time.end}/${time.open}`;
      if (!sessions.has(key)) sessions.set(key, { key, start: time.start, end: time.end, ended: time.ended, label: spanText(time), tickets: [] });
      sessions.get(key).tickets.push({ time: time.id, name: ticket.name, left: time.ended ? 0 : time.left });
    }
    const list = [...sessions.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
    // Open on whatever is on now, or next.
    return { guests: rows, sessions: list, current: (list.find((s) => !s.ended) ?? list.at(-1)).key };
  }

  /** Sets how many have arrived, rather than adding one, so a repeated tap is harmless. */
  function setArrived(event, bookingId, timeId, count) {
    const n = wholeNumber(count);
    return transaction(() => {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ? AND event_id = ? AND size > 0').get(wholeNumber(bookingId) || 0, event.id);
      const time = booking && db.prepare('SELECT id FROM ticket_times WHERE id = ? AND ticket_id = ? AND removed = 0').get(wholeNumber(timeId) || 0, booking.ticket_id);
      if (!time || !(n >= 0 && n <= booking.size) || (booking.only_time_id && booking.only_time_id !== time.id)) throw new Problem('That booking has changed. Check the list and try again.');
      db.prepare('INSERT INTO arrivals VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET arrived = excluded.arrived').run(booking.id, time.id, n);
      // Undoing a walk-in removes them, which frees the place again.
      if (booking.is_walk_in && n === 0) db.prepare('UPDATE bookings SET size = 0 WHERE id = ?').run(booking.id);
    });
  }

  function addWalkIn(event, input) {
    const key = clean(input.key, 60) || token();
    return transaction(() => {
      if (db.prepare('SELECT 1 FROM bookings WHERE form_key = ?').get(key)) return;
      const fresh = eventById(event.id);
      const wanted = fresh.loads.length === 1 ? fresh.loads[0].id : wholeNumber(input.time);
      const ticket = fresh.tickets.find((t) => t.times.some((time) => time.id === wanted));
      const time = ticket?.times.find((t) => t.id === wanted);
      if (!time) throw new Problem('Pick which one they are here for.');
      if (time.ended) throw new Problem('That one has finished.');
      if (time.left < 1) throw new Problem('Full, no walk-ins.');
      const booking = insertBooking(event.id, { ticketId: ticket.id, onlyTimeId: time.id, name: clean(input.name, 80) || 'Walk-in', size: 1, walkIn: 1, key });
      db.prepare('INSERT INTO arrivals VALUES (?, ?, 1)').run(booking.id, time.id);
    });
  }

  return { createEvent, updateEvent, setOpen, preview, eventBySlug, eventByManageToken, eventByDoorToken, book, bookingByToken, handBack, firstPerson, newPerson, keepTicket, ticketsFor, whatsOn, guests, doorList, organiserByToken, firstOrganiser, newOrganiser, eventsOf, placesOf, adopt, joinOrganisers, renewOrganiser, venueOf, saveVenue, placeByToken, savePlace, updatePlace, switchPlace, removePlace, addTask, setTask, removeTask, setArrived, addWalkIn, newKey: token, close: () => db.close() };
}
