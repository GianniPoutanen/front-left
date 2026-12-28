// Everything that reads or changes data. No HTTP or HTML in here.
import { createHash, randomBytes } from 'node:crypto';
import { maskEmail, maskPhone } from './seal.js';
import { placeLabels, templateById } from './templates.js';
import { createTimetables } from './timetables.js';
import { finish, heldBack, openFinish, peak, pools, spanText, stretches, when } from '../public/schedule.js';

export const MAX_PARTY = 8;
export const MAX_CAPACITY = 5000;
export const MAX_TICKETS = 20;
export const MAX_TIMES = 60;
export const MAX_QUESTIONS = 5;
export const MAX_TASKS = 40;
export const MAX_ROWS = 20;
export const MAX_PRICE = 1000; // dollars
export const PAY_MINUTES = 30; // how long places wait for a payment
export const SESSION_DAYS = 30; // how long someone stays logged in
export const FORGET_DAYS = 30; // contact details go this long after the event

/** A problem the person can fix. The message is shown to them. */
export class Problem extends Error {
  /** page says which page of the event form it is about. */
  constructor(message, page = 'tickets') { super(message); this.page = page; }
}

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isEmail = (text) => text.length <= 254 && /^[^\s@<>"',;:]+@[^\s@<>"',;:.]+(\.[^\s@<>"',;:.]+)+$/.test(text);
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
 * seal locks contact details (see seal.js). Without one, only a part of them is ever stored.
 * payments says whether paid tickets can be sold here: true for anyone, or 'paypal' for organisers who added their PayPal account.
 */
export function createStore(db, now = () => new Date(), { suffix = '', seal = null, payments = false } = {}) {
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
  // Areas are a list of { name, capacity }. An empty list means one room, with only the room limit.
  for (const table of ['events', 'places']) if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = 'areas'`).get()) db.exec(`ALTER TABLE ${table} ADD COLUMN areas TEXT NOT NULL DEFAULT '[]'`);
  for (const table of ['events', 'places']) for (const list of ['holds', 'access']) if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${list}'`).get()) db.exec(`ALTER TABLE ${table} ADD COLUMN ${list} TEXT NOT NULL DEFAULT '[]'`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('tickets') WHERE name = 'info'").get()) db.exec("ALTER TABLE tickets ADD COLUMN info TEXT NOT NULL DEFAULT ''");
  // A question with no ticket is for everyone. Otherwise only people with that ticket are asked.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('questions') WHERE name = 'ticket_id'").get()) db.exec('ALTER TABLE questions ADD COLUMN ticket_id INTEGER');
  // hold_id says which held places a booking uses. Without one, it came out of what is on sale.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('bookings') WHERE name = 'hold_id'").get()) db.exec('ALTER TABLE bookings ADD COLUMN hold_id TEXT; ALTER TABLE bookings ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('tickets') WHERE name = 'cents'").get()) db.exec('ALTER TABLE tickets ADD COLUMN cents INTEGER NOT NULL DEFAULT 0');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('bookings') WHERE name = 'cents'").get()) db.exec("ALTER TABLE bookings ADD COLUMN cents INTEGER NOT NULL DEFAULT 0; ALTER TABLE bookings ADD COLUMN email TEXT NOT NULL DEFAULT ''; ALTER TABLE bookings ADD COLUMN phone TEXT NOT NULL DEFAULT '';");
  // One account is for both sides: putting on events, and keeping tickets.
  // Passwords, recovery codes and sessions are only kept as hashes, and the email is locked.
  db.exec(`CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY,
      email_mark TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      password TEXT NOT NULL,
      recovery TEXT NOT NULL,
      organiser_id INTEGER NOT NULL UNIQUE REFERENCES organisers(id),
      person_id INTEGER NOT NULL UNIQUE REFERENCES people(id),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      mark TEXT PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_by_account ON sessions(account_id);`);
  // An order is someone on their way to paying. It only becomes a booking once the money has arrived.
  // status is pending, paid, cancelled, or refund when money came too late for a place.
  db.exec(`CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      ticket_id INTEGER NOT NULL REFERENCES tickets(id),
      token TEXT NOT NULL UNIQUE,
      form_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      size INTEGER NOT NULL CHECK (size > 0),
      cents INTEGER NOT NULL CHECK (cents > 0),
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      answers TEXT NOT NULL,
      status TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      booking_token TEXT
    );
    CREATE INDEX IF NOT EXISTS orders_by_ticket ON orders(ticket_id);`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('orders') WHERE name = 'person_id'").get()) db.exec('ALTER TABLE orders ADD COLUMN person_id INTEGER REFERENCES people(id)');
  // pay_state is 'sent' while we don't know PayPal's answer, and 'waiting' while PayPal is still deciding.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('orders') WHERE name = 'paypal_id'").get()) db.exec("ALTER TABLE orders ADD COLUMN paypal_id TEXT NOT NULL DEFAULT ''; ALTER TABLE orders ADD COLUMN pay_state TEXT NOT NULL DEFAULT ''");
  if (!db.prepare("SELECT 1 FROM pragma_table_info('bookings') WHERE name = 'receipt'").get()) db.exec("ALTER TABLE bookings ADD COLUMN receipt TEXT NOT NULL DEFAULT ''");
  if (!db.prepare("SELECT 1 FROM pragma_table_info('accounts') WHERE name = 'paypal'").get()) db.exec("ALTER TABLE accounts ADD COLUMN paypal TEXT NOT NULL DEFAULT ''");
  // A link that hands a ticket to a friend. Until someone accepts, only the first four are filled in, and a booking has at most one.
  // old_token is the address the ticket had before. The first guest's name stays, so the organiser can find who paid.
  db.exec(`CREATE TABLE IF NOT EXISTS passes (
      id INTEGER PRIMARY KEY,
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      from_name TEXT,
      old_token TEXT UNIQUE,
      new_token TEXT,
      form_key TEXT
    );
    CREATE INDEX IF NOT EXISTS passes_by_booking ON passes(booking_id);
    -- Whose accounts the ticket left, so they can see where it went.
    CREATE TABLE IF NOT EXISTS passed_tickets (
      person_id INTEGER NOT NULL REFERENCES people(id),
      pass_id INTEGER NOT NULL REFERENCES passes(id),
      PRIMARY KEY (person_id, pass_id)
    );`);
  // There used to be one contact, in person and reach. Those now follow the first one in the list.
  for (const table of ['venues', 'places']) {
    if (db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = 'contacts'`).get()) continue;
    transaction(() => db.exec(`ALTER TABLE ${table} ADD COLUMN contacts TEXT NOT NULL DEFAULT '[]';
      UPDATE ${table} SET contacts = json_array(json_object('job', '', 'person', person, 'reach', reach)) WHERE person <> '' OR reach <> '';`));
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('tickets') WHERE name = 'area'").get()) db.exec("ALTER TABLE tickets ADD COLUMN area TEXT NOT NULL DEFAULT ''");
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

  const questionsOf = (eventId, ticketId = null) => db.prepare('SELECT id, text, required, door FROM questions WHERE event_id = ? AND ticket_id IS ? AND removed = 0 ORDER BY position, id').all(eventId, ticketId);
  // Answers to a removed question are kept, so nothing a guest wrote disappears.
  const answersOf = (bookingId) => db.prepare('SELECT q.text, q.door, q.removed, a.answer FROM answers a JOIN questions q ON q.id = a.question_id WHERE a.booking_id = ? ORDER BY q.removed, q.position, q.id').all(bookingId);

  const bookedPlaces = (eventId) =>
    db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM bookings WHERE event_id = ?').get(eventId).n;

  const heldBookings = (eventId) => db.prepare('SELECT b.id, b.token, b.hold_id, b.ticket_id, b.name, b.size, EXISTS (SELECT 1 FROM arrivals a WHERE a.booking_id = b.id AND a.arrived > 0) AS inside FROM bookings b WHERE b.event_id = ? AND b.hold_id IS NOT NULL AND b.size > 0 ORDER BY b.name COLLATE NOCASE, b.id').all(eventId);

  function ticketsOf(eventId) {
    const tickets = db.prepare('SELECT id, name, places, area, info, cents FROM tickets WHERE event_id = ? AND removed = 0 ORDER BY position, id').all(eventId);
    // Walk-ins to one day of a longer ticket only take a place on that day.
    // n is places taken from what is on sale, with the ones someone is paying for right now. held is people in held places, who are counted apart.
    const times = db.prepare(`SELECT t.id, t.starts_at AS start, t.ends_at AS end, t.no_end AS open,
        (SELECT COALESCE(SUM(b.size), 0) FROM bookings b WHERE b.ticket_id = t.ticket_id AND b.hold_id IS NULL AND (b.only_time_id IS NULL OR b.only_time_id = t.id))
          + (SELECT COALESCE(SUM(o.size), 0) FROM orders o WHERE o.ticket_id = t.ticket_id AND o.status = 'pending' AND o.expires_at > ?) AS n,
        (SELECT COALESCE(SUM(b.size), 0) FROM bookings b WHERE b.ticket_id = t.ticket_id AND b.hold_id IS NOT NULL) AS held
      FROM ticket_times t WHERE t.ticket_id = ? AND t.removed = 0 ORDER BY t.starts_at, t.id`);
    return tickets.map((ticket) => ({ ...ticket, times: times.all(now().getTime(), ticket.id) }));
  }

  function withPlaces(event) {
    if (!event) return null;
    const clockNow = wallClock(now());
    const found = ticketsOf(event.id);
    const loads = found.flatMap((t) => t.times);
    const [areas, holds, access] = [event.areas, event.holds, event.access].map((list) => (typeof list === 'string' ? JSON.parse(list) : list));
    for (const h of holds) h.id ||= `${h.what}|${h.area}`;
    const shared = pools(areas, event.capacity, found, holds);
    const tickets = found.map((ticket) => {
      const pool = shared.find((p) => p.tickets.includes(ticket));
      const inside = pool.tickets.flatMap((t) => t.times);
      // Room for one more means room at every moment the ticket covers.
      const times = ticket.times.map((time) => ({ ...time, ended: time.end <= clockNow, left: Math.max(0, Math.min(ticket.places - time.n, pool.room - peak(inside, time))) }));
      const started = times[0].start <= clockNow;
      return { ...ticket, questions: questionsOf(event.id, ticket.id), times, started, booked: Math.max(...times.map((t) => t.n)), left: Math.min(...times.map((t) => t.left)), canBook: Boolean(event.is_open) && !started };
    });
    return { ...event, areas, holds, access, draft: !event.was_opened, tickets, loads, questions: questionsOf(event.id), booked: bookedPlaces(event.id), heldBooked: heldBookings(event.id).reduce((sum, b) => sum + b.size, 0),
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

  /** Whether an account owns it. If so, knowing the link is not enough any more. */
  const isLocked = (organiserId) => Boolean(organiserId && db.prepare('SELECT 1 FROM accounts WHERE organiser_id = ?').get(organiserId));

  function readEmail(value) {
    const email = clean(value, 255).toLowerCase();
    if (!isEmail(email)) throw new Problem('Check your email address.');
    return email;
  }

  const accountBy = (column, value) => {
    const row = db.prepare(`SELECT * FROM accounts WHERE ${column} = ?`).get(value);
    return row ? { ...row, email: seal.open(row.email, `account ${row.email_mark}`), organiser: db.prepare('SELECT id, token FROM organisers WHERE id = ?').get(row.organiser_id), person: db.prepare('SELECT id, name FROM people WHERE id = ?').get(row.person_id) } : null;
  };
  /** The email comes from readEmail. The password and recovery code come already hashed: see login.js. */
  const accountByEmail = (email) => (seal ? accountBy('email_mark', seal.mark(email)) : null);

  function createAccount({ name: typed, email, password, recovery }) {
    if (!seal) throw new Error('Accounts need the key for contact details.');
    const name = clean(typed, 80);
    if (!name) throw new Problem('Add your name.');
    return transaction(() => {
      const mark = seal.mark(email);
      if (accountBy('email_mark', mark)) throw new Problem('There is already an account with that email. Log in instead.');
      const organiser = newOrganiser();
      const person = newPerson(name);
      db.prepare('INSERT INTO accounts (email_mark, email, name, password, recovery, organiser_id, person_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(mark, seal.lock(email, `account ${mark}`), name, password, recovery, organiser.id, person.id, now().toISOString());
      return accountBy('email_mark', mark);
    });
  }

  const sessionMark = (value) => createHash('sha256').update(String(value ?? '')).digest('base64url');
  function startSession(accountId) {
    const value = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (mark, account_id, expires_at) VALUES (?, ?, ?)').run(sessionMark(value), accountId, now().getTime() + SESSION_DAYS * 86_400_000);
    return value;
  }
  function accountBySession(value) {
    const session = value && db.prepare('SELECT account_id FROM sessions WHERE mark = ? AND expires_at > ?').get(sessionMark(value), now().getTime());
    return session ? accountBy('id', session.account_id) : null;
  }
  const endSession = (value) => { db.prepare('DELETE FROM sessions WHERE mark = ?').run(sessionMark(value)); };
  const endOtherSessions = (accountId, value) => { db.prepare('DELETE FROM sessions WHERE account_id = ? AND mark <> ?').run(accountId, sessionMark(value)); };

  /** Logs out everywhere. used is the hash of a recovery code being spent, and nothing changes if it is no longer the right one. */
  const changePassword = (id, { password, recovery, used }) => transaction(() => {
    if (used && !db.prepare('SELECT 1 FROM accounts WHERE id = ? AND recovery = ?').get(id, used)) return false;
    db.prepare('UPDATE accounts SET password = ? WHERE id = ?').run(password, id);
    if (recovery) setRecovery(id, recovery);
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(id);
    return true;
  });
  /** Where an organiser's ticket money goes. Empty when they haven't said. */
  function paypalFor(organiserId) {
    const row = organiserId && db.prepare('SELECT id, paypal FROM accounts WHERE organiser_id = ?').get(organiserId);
    return row?.paypal && seal ? seal.open(row.paypal, `paypal ${row.id}`) : '';
  }
  const setPayPal = (id, email) => { db.prepare('UPDATE accounts SET paypal = ? WHERE id = ?').run(email && seal.lock(email, `paypal ${id}`), id); };
  const setRecovery = (id, recovery) => { db.prepare('UPDATE accounts SET recovery = ? WHERE id = ?').run(recovery, id); };

  function readDetails(input) {
    const details = {
      title: clean(input.title, 80),
      place: clean(input.place, 120),
      about: longText(input.about),
      after_info: longText(input.after_info),
      contact: clean(input.contact, 100),
      areas: input.areas?.length > 1 ? readAreas(input.areas) : [],
    };
    details.capacity = details.areas.length ? total(details.areas) : wholeNumber(input.capacity);
    if (!details.title) throw new Problem('Give your event a name.');
    if (!details.place) throw new Problem('Say where it is.');
    checkRoom(details.capacity);
    details.questions = readQuestions(input.questions ?? [], 'guests');
    details.holds = readHolds(input.holds ?? [], details.areas, details.capacity);
    details.tickets = readTickets(input.tickets ?? [], details.capacity - heldBack(details.holds), details.title, details.areas);
    return details;
  }

  const total = (areas) => areas.reduce((sum, a) => sum + a.capacity, 0);

  /** A place's limit is always its areas added up, so there is no second number to keep in step. */
  function readAreas(input) {
    const areas = input.map((a) => ({ name: clean(a.name, 60), capacity: wholeNumber(a.capacity) }));
    if (areas.length > MAX_TICKETS) throw new Problem(`Keep it to ${MAX_TICKETS} areas.`);
    if (areas.length > 1 && areas.some((a) => !a.name)) throw new Problem('Give each area a name.');
    if (new Set(areas.map((a) => a.name.toLowerCase())).size < areas.length) throw new Problem('Two areas have the same name.');
    for (const a of areas) if (!(a.capacity >= 1 && a.capacity <= MAX_CAPACITY)) throw new Problem(a.name ? `Say how many people fit in ${a.name}, from 1 to ${MAX_CAPACITY}.` : `The room limit needs to be between 1 and ${MAX_CAPACITY}.`);
    checkRoom(total(areas));
    return areas;
  }

  /** page is where the organiser has to go to fix a mistake. */
  function readQuestions(input, page) {
    const questions = input.map((q) => ({ id: wholeNumber(q.id), text: clean(q.text, 100), required: q.required ? 1 : 0, door: q.door ? 1 : 0 }));
    if (questions.some((q) => !q.text)) throw new Problem('Write your question, or remove it.', page);
    if (questions.length > MAX_QUESTIONS) throw new Problem(`Keep it to ${MAX_QUESTIONS} questions, so booking stays quick.`, page);
    return questions;
  }

  /** Each held place comes off what can be booked, so at least one has to be left. */
  function readHolds(input, areas, room) {
    const named = areas.length > 1 ? areas : [];
    const holds = input.map((h) => ({ what: clean(h.what, 60), area: named.find((a) => a.name === clean(h.area, 60))?.name ?? '', places: wholeNumber(h.places) }));
    if (holds.length > MAX_ROWS) throw new Problem(`Keep it to ${MAX_ROWS} kinds of held place.`);
    for (const h of holds) {
      if (!h.what) throw new Problem('Say who the held places are for.');
      if (!(h.places >= 1 && h.places <= MAX_CAPACITY)) throw new Problem(`Say how many places to hold for ${h.what}.`);
      if (named.length && !h.area) throw new Problem(`Pick an area for ${h.what}.`);
    }
    for (const a of named.length ? named : [{ name: '', capacity: room }]) {
      if (heldBack(holds, a.name) >= a.capacity) throw new Problem(`You're holding back every place${a.name ? ` in ${a.name}` : ''}. Leave at least one to book.`);
    }
    return holds;
  }

  /** Held places keep their id through a rename, so the people in them stay put. */
  function nameHolds(holds, input, known = []) {
    const left = [...known];
    const take = (test) => { const i = left.findIndex(test); return i < 0 ? undefined : left.splice(i, 1)[0].id; };
    const ids = holds.map((h, i) => take((old) => old.id === input[i].id));
    // Picking the same venue again sends its holds afresh, so then the name says which is which.
    return holds.map((h, i) => ({ id: ids[i] ?? take((old) => old.what.toLowerCase() === h.what.toLowerCase() && old.area === h.area) ?? randomBytes(6).toString('hex'), ...h }));
  }

  /** Each kind of held place, with the people in it and the tickets it can be used for. */
  function heldPlaces(event) {
    const clockNow = wallClock(now());
    const people = heldBookings(event.id);
    return event.holds.map((hold) => {
      const its = people.filter((p) => p.hold_id === hold.id);
      const loads = its.flatMap((p) => (event.tickets.find((t) => t.id === p.ticket_id)?.times ?? []).map((t) => ({ start: t.start, end: t.end, n: p.size })));
      const tickets = event.tickets.filter((t) => t.area === hold.area).map((t) => ({ id: t.id, over: t.times.every((time) => time.end <= clockNow), left: hold.places - Math.max(...t.times.map((time) => peak(loads, time))) }));
      return { ...hold, people: its, tickets, used: peak(loads) };
    });
  }

  /** Refuses a change that would leave someone in a held place that isn't there any more. */
  function checkHeld(eventId, before) {
    const event = eventById(eventId);
    const now = heldPlaces(event);
    for (const p of heldBookings(eventId)) {
      const hold = now.find((h) => h.id === p.hold_id);
      const what = hold?.what ?? before.find((h) => h.id === p.hold_id)?.what ?? 'a held place';
      if (!hold || !hold.tickets.some((t) => t.id === p.ticket_id)) throw new Problem(`${p.name} is booked into ${what}. Remove them on Tickets & Passes first.`);
      if (hold.used > hold.places) throw new Problem(`${hold.used} people are booked into ${what}, so you can't hold fewer than that.`);
    }
  }

  /** The organiser puts a person in a held place. It works while bookings are closed, and takes nothing off sale. */
  function addHeld(event, input) {
    const key = clean(input.key, 60) || token();
    return transaction(() => {
      const repeat = db.prepare('SELECT token FROM bookings WHERE form_key = ? AND event_id = ?').get(key, event.id);
      if (repeat) return bookingByToken(repeat.token);
      const hold = heldPlaces(eventById(event.id)).find((h) => h.id === String(input.hold ?? ''));
      if (!hold) throw new Problem('Those held places have changed. Check them and try again.');
      const name = clean(input.name, 80);
      const size = wholeNumber(input.size);
      if (!name) throw new Problem(`Say who is going in ${hold.what}.`);
      const ticket = hold.tickets.length === 1 ? hold.tickets[0] : hold.tickets.find((t) => t.id === wholeNumber(input.ticket));
      if (!ticket) throw new Problem(hold.tickets.length ? 'Pick which ticket they get.' : `Add a ticket for ${hold.area} first.`);
      if (ticket.over) throw new Problem('That one has finished.');
      if (!(size >= 1)) throw new Problem('Say how many places they need.');
      if (size > ticket.left) throw new Problem(ticket.left < 1 ? `${hold.what} is full.` : `Only ${ticket.left} ${ticket.left === 1 ? 'place is' : 'places are'} left in ${hold.what}.`);
      return insertBooking(event.id, { ticketId: ticket.id, name, size, key, holdId: hold.id });
    });
  }

  const removeHeld = (event, id) => transaction(() => {
    const person = heldBookings(event.id).find((b) => b.id === wholeNumber(id));
    if (!person) return;
    if (person.inside) throw new Problem(`${person.name} is already inside, so they stay on the list.`);
    db.prepare('UPDATE bookings SET size = 0, cancelled = 1 WHERE id = ?').run(person.id);
  });

  /** Who to call, under whatever jobs the organiser names. Empty ones are dropped. */
  function readContacts(input) {
    const contacts = (input.contacts?.length ? input.contacts : [{ person: input.person, reach: input.reach }])
      .map((c) => ({ job: clean(c.job, 60), person: clean(c.person, 80), reach: clean(c.reach, 100) })).filter((c) => c.job || c.person || c.reach);
    if (contacts.length > MAX_ROWS) throw new Problem(`Keep it to ${MAX_ROWS} contacts.`);
    const bare = contacts.find((c) => !c.person && !c.reach);
    if (bare) throw new Problem(`Add a name, phone number or email for ${bare.job}.`);
    return contacts;
  }

  /** One thing on each line, without repeats. */
  const readLines = (value, most) => [...new Set((Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/)).map((t) => clean(t, 100)).filter(Boolean))].slice(0, most);

  /** Dollars as typed, kept as whole cents. Empty means free. */
  function readPrice(value) {
    const text = String(value ?? '').trim().replace(/^\$\s*/, '');
    if (!text) return 0;
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) throw new Problem('Write the price as dollars, such as 12 or 12.50.');
    const cents = Math.round(Number(text) * 100);
    if (cents > 0 && cents < 100) throw new Problem('A paid ticket costs at least $1. Leave the price empty if it is free.');
    if (cents > MAX_PRICE * 100) throw new Problem(`A ticket can cost up to $${MAX_PRICE}.`);
    return cents;
  }

  const isTime = (text) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}:00Z`)) && new Date(`${text}:00Z`).toISOString().slice(0, 16) === text;

  function readTickets(input, room, title, areas) {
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
      const places = input.length === 1 && !areas.length ? room : wholeNumber(raw.places);
      const area = areas.find((a) => a.name === clean(raw.area, 60))?.name ?? '';
      if (areas.length && !area) throw new Problem('Pick an area for each ticket.');
      if (!(places >= 1 && places <= MAX_CAPACITY)) throw new Problem('Say how many places each ticket has.');
      const looks = `${name.toLowerCase()}|${area}|${times.map((t) => t.start + t.end)}`;
      if (seen.has(looks)) throw new Problem('Two tickets look the same. Give one a different name or time.');
      seen.add(looks);
      return { id: wholeNumber(raw.id), name, places, area, cents: readPrice(raw.price), info: longText(raw.info).slice(0, 500), questions: readQuestions(raw.questions ?? []), times };
    });
  }

  const describe = (ticket) => ticket.name || spanText(ticket.times[0]);

  function saveTickets(eventId, wanted) {
    const old = ticketsOf(eventId);
    const kept = new Set();
    wanted.forEach((ticket, position) => {
      const before = old.find((t) => t.id === ticket.id && !kept.has(t.id));
      let id = before?.id;
      if (before) db.prepare('UPDATE tickets SET name = ?, places = ?, area = ?, info = ?, cents = ?, position = ? WHERE id = ?').run(ticket.name, ticket.places, ticket.area, ticket.info, ticket.cents, position, id);
      else id = Number(db.prepare('INSERT INTO tickets (event_id, name, places, area, info, cents, position) VALUES (?, ?, ?, ?, ?, ?, ?)').run(eventId, ticket.name, ticket.places, ticket.area, ticket.info, ticket.cents, position).lastInsertRowid);
      kept.add(id);
      saveQuestions(eventId, ticket.questions, id);
      const keptTimes = new Set();
      for (const time of ticket.times) {
        const same = before?.times.find((t) => t.id === time.id && !keptTimes.has(t.id));
        if (same) { db.prepare('UPDATE ticket_times SET starts_at = ?, ends_at = ?, no_end = ? WHERE id = ?').run(time.start, time.end, time.open, same.id); keptTimes.add(same.id); }
        else db.prepare('INSERT INTO ticket_times (ticket_id, starts_at, ends_at, no_end) VALUES (?, ?, ?, ?)').run(id, time.start, time.end, time.open);
      }
      for (const time of before?.times ?? []) {
        if (keptTimes.has(time.id)) continue;
        if (time.n + time.held > 0) throw new Problem(`People have booked ${spanText(time)}, so it can't be removed.`);
        db.prepare('UPDATE ticket_times SET removed = 1 WHERE id = ?').run(time.id);
      }
    });
    for (const ticket of old) {
      if (kept.has(ticket.id)) continue;
      if (ticket.times.some((t) => t.n + t.held > 0)) throw new Problem(`People have booked ${describe(ticket)}, so it can't be removed.`);
      db.prepare('UPDATE tickets SET removed = 1 WHERE id = ?').run(ticket.id);
    }
  }

  function saveQuestions(eventId, wanted, ticketId = null) {
    const old = new Set(questionsOf(eventId, ticketId).map((q) => q.id));
    db.prepare('UPDATE questions SET removed = 1 WHERE event_id = ? AND ticket_id IS ?').run(eventId, ticketId);
    wanted.forEach((q, position) => {
      if (old.delete(q.id)) db.prepare('UPDATE questions SET text = ?, required = ?, door = ?, position = ?, removed = 0 WHERE id = ?').run(q.text, q.required, q.door, position, q.id);
      else db.prepare('INSERT INTO questions (event_id, ticket_id, text, required, door, position) VALUES (?, ?, ?, ?, ?, ?)').run(eventId, ticketId, q.text, q.required, q.door, position);
    });
  }

  /** Refuses a change that would leave people with a booking they can't use. */
  function checkStillFits(eventId, room, areas = [], holds = []) {
    const tickets = ticketsOf(eventId);
    for (const ticket of tickets) {
      const most = Math.max(...ticket.times.map((t) => t.n));
      if (most > ticket.places) throw new Problem(`${most} places are already booked${tickets.length > 1 ? ` for ${describe(ticket)}` : ''}, so you can't go below that.`);
    }
    for (const pool of pools(areas, room, tickets, holds)) {
      const tight = stretches(pool.tickets.flatMap((t) => t.times)).find((s) => s.total > pool.room);
      if (tight) throw new Problem(`${tight.total} people are already booked to be ${pool.name ? `in ${pool.name}` : 'there'} at ${when(tight.start)}, and that wouldn't fit.`);
    }
  }

  function createEvent(template, input, organiser = null) {
    const d = readDetails(input);
    if (d.tickets.some((t) => t.times[0].start <= wallClock(now()))) throw new Problem('That date has already gone. Pick a later one.');
    const words = d.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';
    const event = { slug: `${words}-${randomBytes(4).toString('hex')}${suffix}`, manage_token: token(), door_token: token() };
    return transaction(() => {
      const { lastInsertRowid } = db.prepare(`INSERT INTO events (slug, manage_token, door_token, template, title, place, about, after_info, contact, capacity, areas, holds, organiser_id, created_at, is_open, was_opened)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`)
        .run(event.slug, event.manage_token, event.door_token, template, d.title, d.place, d.about, d.after_info, d.contact, d.capacity, JSON.stringify(d.areas), JSON.stringify(nameHolds(d.holds, input.holds ?? [])), organiser?.id ?? null, now().toISOString());
      saveTickets(Number(lastInsertRowid), d.tickets);
      saveQuestions(Number(lastInsertRowid), d.questions);
      const place = placeByToken(input.saved);
      const tasks = [...(input.tasks ?? []), ...(place?.tasks ?? [])];
      tasks.filter((t, i) => tasks.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i).slice(0, MAX_TASKS)
        .forEach((text) => db.prepare('INSERT INTO tasks (event_id, text) VALUES (?, ?)').run(lastInsertRowid, text));
      if (place) {
        putVenue(lastInsertRowid, place);
        db.prepare('UPDATE venues SET place_id = ? WHERE event_id = ?').run(place.id, lastInsertRowid);
        putAccess(lastInsertRowid, place.access);
      }
      return eventBySlug(event.slug);
    });
  }

  function updateEvent(event, input) {
    const holds = input.holds ?? event.holds;
    const d = readDetails({ areas: event.areas, ...input, holds });
    if (event.is_open) checkPayments(event, d.tickets);
    return transaction(() => {
      const before = eventById(event.id);
      db.prepare('UPDATE events SET title = ?, place = ?, about = ?, after_info = ?, contact = ?, capacity = ?, areas = ?, holds = ? WHERE id = ?')
        .run(d.title, d.place, d.about, d.after_info, d.contact, d.capacity, JSON.stringify(d.areas), JSON.stringify(nameHolds(d.holds, holds, event.holds)), event.id);
      saveTickets(event.id, d.tickets);
      saveQuestions(event.id, d.questions);
      checkStillFits(event.id, d.capacity, d.areas, d.holds);
      checkHeld(event.id, event.holds);
      const after = eventById(event.id);
      timetables.noteMove(before, after);
      return after;
    });
  }

  const venueOf = (event) => {
    const row = db.prepare('SELECT person, reach, contacts, notes, get_in, out_by, place_id FROM venues WHERE event_id = ?').get(event.id) ?? { person: '', reach: '', contacts: '[]', notes: '', get_in: '', out_by: '', place_id: null };
    return { ...row, contacts: JSON.parse(row.contacts), tasks: tasksOf(event) };
  };
  const tasksOf = (event) => db.prepare('SELECT id, text, done FROM tasks WHERE event_id = ? ORDER BY id').all(event.id);
  /** Writes the private details, and leaves the link to a saved venue alone. */
  const putVenue = (eventId, v) => db.prepare(`INSERT INTO venues (event_id, contacts, person, reach, notes, get_in, out_by) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET contacts = excluded.contacts, person = excluded.person, reach = excluded.reach, notes = excluded.notes, get_in = excluded.get_in, out_by = excluded.out_by`)
    .run(eventId, JSON.stringify(v.contacts), v.contacts[0]?.person ?? '', v.contacts[0]?.reach ?? '', v.notes, v.get_in, v.out_by);
  const putAccess = (eventId, access) => db.prepare('UPDATE events SET access = ? WHERE id = ?').run(JSON.stringify(access), eventId);

  function clockTime(value) {
    const text = String(value ?? '').trim();
    if (text && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Problem('Check the times you can get in and need to be out.');
    return text;
  }

  function placeByToken(value) {
    const place = db.prepare('SELECT * FROM places WHERE token = ?').get(String(value ?? ''));
    if (!place) return null;
    const areas = JSON.parse(place.areas);
    return { ...place, tasks: JSON.parse(place.tasks), contacts: JSON.parse(place.contacts), access: JSON.parse(place.access), holds: JSON.parse(place.holds), areas: areas.length ? areas : [{ name: '', capacity: place.capacity }] };
  }

  const placeColumns = ['name', 'capacity', 'person', 'reach', 'notes', 'get_in', 'out_by', 'about', 'after_info', 'tasks', 'areas', 'contacts', 'access', 'holds'];
  const placeValues = (p) => placeColumns.map((c) => (typeof p[c] === 'object' ? JSON.stringify(p[c]) : p[c]));

  const insertPlace = (value, organiser, values) => db.prepare(`INSERT INTO places (token, organiser_id, ${placeColumns.join(', ')}) VALUES (?, ?${', ?'.repeat(placeColumns.length)})`).run(value, organiser.id, ...values).lastInsertRowid;

  /** An event's contacts, then any the saved venue has besides. The same job or person counts as the same contact. */
  function joinContacts(ours, saved) {
    const left = [...saved];
    const like = (a, b) => a.toLowerCase() === b.toLowerCase();
    const take = (test) => { const i = left.findIndex(test); return i < 0 ? undefined : left.splice(i, 1)[0]; };
    const exact = ours.map((c) => take((o) => like(o.job, c.job) && like(o.person, c.person)));
    const joined = ours.map((c, i) => {
      const old = exact[i] ?? take((o) => c.job && like(o.job, c.job)) ?? take((o) => c.person && like(o.person, c.person) && (!o.job || !c.job));
      return { job: c.job || old?.job || '', person: c.person, reach: c.reach || (old && like(old.person, c.person) ? old.reach : '') };
    });
    return [...joined, ...left].slice(0, MAX_ROWS);
  }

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
      // Areas are only changed in the venue editor, so an older event can't undo that.
      const areas = old?.areas.length > 1 ? old.areas : event.areas.length ? event.areas : [{ name: old?.areas[0].name ?? '', capacity: event.capacity }];
      // The same goes for held places, unless they no longer fit in the room.
      const theirs = old?.holds.length && (old.areas.length > 1 || (!event.areas.length && heldBack(old.holds) < event.capacity));
      const holds = theirs || (old && old.areas.length > 1) ? old.holds : event.holds;
      const plainHolds = holds.map(({ what, area, places }) => ({ what, area, places }));
      const contacts = joinContacts(venue.contacts, old?.contacts ?? []);
      const access = readLines([...(old?.access ?? []), ...event.access], MAX_ROWS);
      const values = placeValues({ name: old?.name ?? event.place, areas, capacity: total(areas), holds: plainHolds, contacts, access, person: contacts[0]?.person ?? '', reach: contacts[0]?.reach ?? '', notes: keep('notes'), get_in: keep('get_in'), out_by: keep('out_by'), about: lines('about'), after_info: lines('after_info'), tasks: tasks.slice(0, MAX_TASKS) });
      let { id, token: saved } = old ?? {};
      if (old) db.prepare(`UPDATE places SET ${placeColumns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...values, id);
      else {
        saved = token();
        id = insertPlace(saved, organiser, values);
      }
      db.prepare('UPDATE venues SET place_id = ? WHERE event_id = ?').run(id, event.id);
      return placeByToken(saved);
    });
  }

  /** Checks what was typed in the venue editor. Two venues with one name would be impossible to tell apart when picking. */
  function readPlace(input, organiserId, ownId = 0) {
    const next = {
      name: clean(input.name, 120), contacts: readContacts(input), access: readLines(input.access, MAX_ROWS), notes: longText(input.notes),
      get_in: clockTime(input.get_in), out_by: clockTime(input.out_by), about: longText(input.about), after_info: longText(input.after_info),
      tasks: readLines(input.tasks, MAX_TASKS),
    };
    next.person = next.contacts[0]?.person ?? '';
    next.reach = next.contacts[0]?.reach ?? '';
    if (!next.name) throw new Problem('Give the venue a name.');
    next.areas = readAreas(input.areas?.length ? input.areas : [{ capacity: input.capacity }]);
    next.capacity = total(next.areas);
    next.holds = readHolds(input.holds ?? [], next.areas, next.capacity);
    const twin = organiserId && db.prepare('SELECT 1 FROM places WHERE organiser_id = ? AND id <> ? AND name = ? COLLATE NOCASE').get(organiserId, ownId, next.name);
    if (twin) throw new Problem(`You already have a saved venue called ${next.name}. Give this one another name.`);
    return next;
  }

  function updatePlace(place, input) {
    const next = readPlace(input, place.organiser_id, place.id);
    db.prepare(`UPDATE places SET ${placeColumns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...placeValues(next), place.id);
  }

  /** Someone's first venue can come before their first event, so this makes them an organiser if they aren't one yet. */
  const createPlace = (organiser, input) => transaction(() => {
    const next = readPlace(input, organiser?.id);
    const owner = organiser ?? newOrganiser();
    const value = token();
    insertPlace(value, owner, placeValues(next));
    return { owner, place: placeByToken(value) };
  });

  /** Points an existing event at another saved place, or at none. Call only when the choice changed. */
  const switchPlace = (event, place) => transaction(() => {
    if (!place) {
      db.prepare('UPDATE venues SET place_id = NULL WHERE event_id = ?').run(event.id);
      // Guests must not be told about a ramp or a lift that the new place may not have.
      if (eventById(event.id).place !== event.place) putAccess(event.id, []);
      return;
    }
    const old = venueOf(event);
    // Moving somewhere else must not leave the last venue's contact or times behind.
    const same = place.name.toLowerCase() === event.place.toLowerCase();
    const pick = (c) => place[c] || (same ? old[c] : '');
    putVenue(event.id, { contacts: place.contacts.length || !same ? place.contacts : old.contacts, notes: pick('notes'), get_in: pick('get_in'), out_by: pick('out_by') });
    db.prepare('UPDATE venues SET place_id = ? WHERE event_id = ?').run(place.id, event.id);
    putAccess(event.id, place.access.length || !same ? place.access : event.access);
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
      const room = event.areas.length ? event.capacity : wholeNumber(input.capacity);
      if (!name) throw new Problem('Say where it is.');
      checkRoom(room);
      readHolds(event.holds, event.areas, room);
      db.prepare('UPDATE events SET place = ?, capacity = ? WHERE id = ?').run(name, room, event.id);
      // With a single ticket, the room limit is also how many places it has.
      if (event.tickets.length === 1 && !event.areas.length) db.prepare('UPDATE tickets SET places = ? WHERE id = ?').run(room - heldBack(event.holds), event.tickets[0].id);
      checkStillFits(event.id, room, event.areas, event.holds);
      // Somewhere new must not overwrite what was saved about the last venue.
      if (name.toLowerCase() !== event.place.toLowerCase()) db.prepare('UPDATE venues SET place_id = NULL WHERE event_id = ?').run(event.id);
    }
    putVenue(event.id, { contacts: readContacts(input), notes: longText(input.notes), get_in: clockTime(input.get_in), out_by: clockTime(input.out_by) });
    if (input.access !== undefined) putAccess(event.id, readLines(input.access, MAX_ROWS));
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

  function checkPayments(event, tickets) {
    if (!tickets.some((t) => t.cents > 0)) return;
    if (payments === 'paypal' && !paypalFor(event.organiser_id)) throw new Problem('Add your PayPal email under Account before paid tickets go on sale.');
    if (!payments) throw new Problem("Paid tickets can't go on sale here yet, because payments aren't connected. You can keep this as a draft, or make the tickets free.");
  }

  function setOpen(event, open) {
    if (open) checkPayments(event, event.tickets);
    if (open && event.tickets.every((t) => t.started)) throw new Problem('The date has already gone. Change it before you open bookings.');
    // Once opened, an event can be paused but never goes back to being a draft.
    if (open) db.prepare('UPDATE events SET is_open = 1, was_opened = 1 WHERE id = ?').run(event.id);
    else db.prepare('UPDATE events SET is_open = 0 WHERE id = ?').run(event.id);
  }

  function insertBooking(eventId, { ticketId, onlyTimeId = null, holdId = null, name, answers = [], size, walkIn = 0, key }) {
    const id = token();
    db.prepare(`INSERT INTO bookings (event_id, ticket_id, only_time_id, hold_id, token, form_key, name, size, is_walk_in, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventId, ticketId, onlyTimeId, holdId, id, key, name, size, walkIn, now().toISOString());
    for (const a of answers) db.prepare('INSERT INTO answers SELECT id, ?, ? FROM bookings WHERE token = ?').run(a.id, a.answer, id);
    return bookingByToken(id);
  }

  const placesLeft = (n) => (n <= 0 ? 'Sorry, it just filled up.' : n === 1 ? 'Only 1 place is left.' : `Only ${n} places are left.`);

  function takeAnswers(questions, given) {
    const answers = questions.map((q) => ({ id: q.id, text: q.text, required: q.required, answer: clean(given?.[q.id], 200) }));
    const missed = answers.find((q) => q.required && !q.answer);
    if (missed) throw new Problem(`Please answer "${missed.text}".`);
    return answers.filter((q) => q.answer);
  }

  /** person is whose account a paid ticket goes into. */
  function book(slug, input, person = null) {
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
      if (repeat) {
        const booking = bookingByToken(repeat.token);
        const address = buyerAddress(booking.token, person);
        return address === booking.token ? booking : { token: address, passedOn: true };
      }
      const waiting = db.prepare('SELECT token FROM orders WHERE form_key = ? AND event_id = ?').get(key, event.id);
      if (waiting) return orderByToken(waiting.token);
      if (!event.canBook) throw new Problem('Bookings are closed.');
      const ticket = event.tickets.length === 1 ? event.tickets[0] : event.tickets.find((t) => t.id === wholeNumber(input.ticket));
      if (!ticket) throw new Problem('Pick which one you want.');
      if (!ticket.canBook) throw new Problem('Bookings are closed for that one.');
      if (size > ticket.left) throw new Problem(placesLeft(ticket.left));
      const given = takeAnswers([...event.questions, ...ticket.questions], input.answers);
      if (!ticket.cents) return insertBooking(event.id, { ticketId: ticket.id, name, answers: given, size, key });

      // Paid places wait here until the money arrives. Nothing on this path makes a booking by itself.
      if (!payments || (payments === 'paypal' && !paypalFor(event.organiser_id))) throw new Problem("This event can't take payments right now. Ask the organiser.");
      const { email, phone } = readContact(input);
      const id = token();
      db.prepare(`INSERT INTO orders (event_id, ticket_id, token, form_key, name, size, cents, email, phone, answers, status, expires_at, person_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
        .run(event.id, ticket.id, id, key, name, size, ticket.cents * size, hide(email, maskEmail, `${id} email`), hide(phone, maskPhone, `${id} phone`),
          JSON.stringify(given.map((a) => ({ id: a.id, answer: a.answer }))), now().getTime() + PAY_MINUTES * 60_000, person?.id ?? null);
      return orderByToken(id);
    });
  }

  /** Where the ticket goes. The messages never repeat what was typed. */
  function readContact(input) {
    const email = clean(input.email, 255);
    if (!isEmail(email)) throw new Problem('Check your email address, so your ticket can reach you.');
    const phone = clean(input.phone, 40).replace(/[\s().-]/g, '');
    if (!/^\+?\d{8,15}$/.test(phone)) throw new Problem('Check your phone number, so your ticket can reach you.');
    return { email, phone };
  }

  const hide = (text, mask, about) => (seal ? seal.lock(text, about) : mask(text));
  /** What people see of a stored detail. The whole of it never leaves the store. */
  function shown(stored, mask, about) {
    if (!stored || !seal) return stored;
    try { return mask(seal.open(stored, about)); } catch { return "can't be read"; }
  }

  /** Locked details only open for the address they were locked for, so they are locked again when that changes. */
  function relock(stored, part, from, to) {
    if (!seal || !stored) return stored;
    // Someone with a ticket keeps it, even if their details can't be read any more.
    try { return seal.lock(seal.open(stored, `${from} ${part}`), `${to} ${part}`); } catch { return ''; }
  }

  function orderByToken(value) {
    const order = db.prepare('SELECT * FROM orders WHERE token = ?').get(String(value ?? ''));
    if (!order) return null;
    const event = eventById(order.event_id);
    return { isOrder: true, person_id: order.person_id, id: order.id, token: order.token, name: order.name, size: order.size, cents: order.cents, waiting: order.pay_state === 'waiting', expires_at: order.expires_at, booking_token: order.booking_token,
      email: shown(order.email, maskEmail, `${order.token} email`), phone: shown(order.phone, maskPhone, `${order.token} phone`),
      status: order.status === 'pending' && order.expires_at <= now().getTime() ? 'expired' : order.status, event, ticket: event.tickets.find((t) => t.id === order.ticket_id) };
  }

  /**
   * Turns an order into a booking. Call this only when the money is known to have arrived.
   * Safe to call twice. Money that comes too late gets a place if there still is one, and never oversells.
   */
  const completeOrder = (value, { cents, receipt = '' }) => transaction(() => {
    const row = db.prepare('SELECT * FROM orders WHERE token = ?').get(String(value ?? ''));
    if (!row) return null;
    if (row.status === 'paid') return bookingByToken(row.booking_token);
    if (row.status === 'refund') return null;
    if (cents !== row.cents) throw new Error('A payment was for a different amount than its order.');
    const order = orderByToken(value);
    if (order.status !== 'pending' && !(order.ticket?.left >= row.size)) {
      db.prepare("UPDATE orders SET status = 'refund', pay_state = '' WHERE id = ?").run(row.id);
      return null;
    }
    const booking = insertBooking(row.event_id, { ticketId: row.ticket_id, name: row.name, answers: JSON.parse(row.answers), size: row.size, key: row.form_key });
    const move = (part) => relock(row[part], part, row.token, booking.token);
    db.prepare('UPDATE bookings SET cents = ?, receipt = ?, email = ?, phone = ? WHERE id = ?').run(row.cents, receipt, move('email'), move('phone'), booking.id);
    // This happens with the payment, so it works even if they never come back to the page.
    if (row.person_id) keepTicket({ id: row.person_id }, booking);
    // The booking has it all now, so keep no second copy.
    db.prepare("UPDATE orders SET status = 'paid', pay_state = '', booking_token = ?, name = '', email = '', phone = '', answers = '[]' WHERE id = ?").run(booking.token, row.id);
    return bookingByToken(booking.token);
  });

  const paymentOf = (value) => db.prepare('SELECT status, cents, paypal_id, pay_state FROM orders WHERE token = ?').get(String(value ?? '')) ?? null;
  /** While PayPal is deciding, the places stay held for up to 30 days. */
  function setPayment(value, state, id) {
    const was = paymentOf(value)?.pay_state;
    db.prepare('UPDATE orders SET pay_state = ?, paypal_id = COALESCE(?, paypal_id) WHERE token = ?').run(state, id ?? null, value);
    if ((was === 'waiting') === (state === 'waiting')) return;
    // When PayPal says no in the end, they get the usual time to pay another way.
    db.prepare('UPDATE orders SET expires_at = ? WHERE token = ?').run(now().getTime() + (state === 'waiting' ? 30 * 86_400_000 : PAY_MINUTES * 60_000), value);
  }
  const unsettled = () => db.prepare("SELECT token FROM orders WHERE pay_state <> '' AND status NOT IN ('paid', 'refund')").all().map((o) => o.token);
  /** Payments the organiser needs to know about that didn't become a ticket. */
  const looseMoney = (event) => db.prepare("SELECT token FROM orders WHERE event_id = ? AND (status = 'refund' OR pay_state = 'waiting') ORDER BY id").all(event.id).map((o) => orderByToken(o.token));
  const cancelOrder = (value) => { db.prepare("UPDATE orders SET status = 'cancelled' WHERE token = ? AND status = 'pending'").run(String(value ?? '')); };

  /** Deletes contact details once they are no longer needed, and orders nobody paid for. */
  const forgetOld = () => transaction(() => {
    const past = (days) => new Date(now().getTime() - days * 86_400_000);
    db.prepare(`UPDATE bookings SET email = '', phone = '' WHERE (email <> '' OR phone <> '')
      AND NOT EXISTS (SELECT 1 FROM ticket_times t WHERE t.ticket_id = bookings.ticket_id AND t.removed = 0 AND t.ends_at > ?)`).run(wallClock(past(FORGET_DAYS)));
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now().getTime());
    db.prepare("DELETE FROM orders WHERE status IN ('pending', 'cancelled') AND pay_state = '' AND expires_at < ?").run(past(1).getTime());
  });

  function bookingByToken(value) {
    const booking = db.prepare('SELECT * FROM bookings WHERE token = ?').get(value);
    if (!booking) return null;
    const event = eventById(booking.event_id);
    const { arrived } = db.prepare('SELECT COALESCE(SUM(arrived), 0) AS arrived FROM arrivals WHERE booking_id = ?').get(booking.id);
    return { ...booking, email: shown(booking.email, maskEmail, `${value} email`), phone: shown(booking.phone, maskPhone, `${value} phone`), arrived, answers: answersOf(booking.id), passed: Boolean(firstAddress(booking.id)), event, ticket: event.tickets.find((t) => t.id === booking.ticket_id) };
  }

  const firstPerson = () => db.prepare('SELECT * FROM people ORDER BY id LIMIT 1').get() ?? null;
  function newPerson(name) {
    return { id: Number(db.prepare('INSERT INTO people (name) VALUES (?)').run(name).lastInsertRowid), name };
  }
  const keepTicket = (person, booking) => { db.prepare('INSERT OR IGNORE INTO kept_tickets (person_id, booking_id) VALUES (?, ?)').run(person.id, booking.id); };
  const hasTicket = (person, booking) => Boolean(person && db.prepare('SELECT 1 FROM kept_tickets WHERE person_id = ? AND booking_id = ?').get(person.id, booking.id));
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
      if (booking.cents > 0) throw new Problem("A paid ticket can't be handed back here, because we can't send your money back. Ask the organiser.");
      if (booking.arrived > 0) throw new Problem('Some of you are already inside, so this ticket stays as it is.');
      // `from` is the size the person saw, so sending the form twice can't hand back twice.
      if (wholeNumber(from) !== booking.size) throw new Problem('Your booking has already changed. Check it below.');
      if (!(n >= 1 && n <= booking.size)) throw new Problem('Pick how many places to hand back.');
      db.prepare('UPDATE bookings SET size = size - ? WHERE id = ?').run(n, booking.id);
      return bookingByToken(value);
    });
  }

  /** Where a ticket was before anyone passed it on. */
  const firstAddress = (bookingId) => db.prepare('SELECT old_token FROM passes WHERE booking_id = ? AND old_token IS NOT NULL ORDER BY id LIMIT 1').get(bookingId)?.old_token;
  /** Where whoever booked a ticket is sent. Once it was passed on that is its first address, never the friend's. */
  function buyerAddress(value, person) {
    const booking = bookingByToken(value);
    return hasTicket(person, booking) ? value : firstAddress(booking.id) ?? value;
  }

  /** Why a ticket can't be passed on, or nothing if it can. */
  function whyNotPass(booking) {
    if (booking.cancelled) return 'This ticket was cancelled.';
    if (booking.size < 1) return 'These places were handed back.';
    if (booking.arrived > 0) return "Someone on this ticket is already inside, so it can't be passed on.";
    if (booking.event.finished || booking.ticket?.times.every((t) => t.ended)) return "This has finished, so the ticket can't be passed on.";
    return '';
  }
  const openPass = (bookingId) => db.prepare('SELECT token FROM passes WHERE booking_id = ? AND old_token IS NULL').get(bookingId) ?? null;
  /** The link that is waiting to be accepted, if there is one. */
  const passOf = (booking) => openPass(booking.id)?.token ?? null;
  const dropPass = (bookingId) => db.prepare('DELETE FROM passes WHERE booking_id = ? AND old_token IS NULL').run(bookingId);

  /** Makes a one-time link for a friend. Any earlier one stops working. */
  const makePass = (value) => transaction(() => {
    const booking = bookingByToken(value);
    if (!booking) return null;
    const problem = whyNotPass(booking);
    if (problem) throw new Problem(problem);
    const pass = token();
    dropPass(booking.id);
    db.prepare('INSERT INTO passes (booking_id, token, created_at) VALUES (?, ?, ?)').run(booking.id, pass, now().toISOString());
    return pass;
  });
  const cancelPass = (value) => transaction(() => {
    const booking = bookingByToken(value);
    if (booking) dropPass(booking.id);
    return booking;
  });

  const passRow = (value) => db.prepare('SELECT p.*, b.token AS address FROM passes p JOIN bookings b ON b.id = p.booking_id WHERE p.token = ?').get(String(value ?? ''));
  /** What a friend may see before accepting. Nothing else about the ticket or its guest is in here. */
  function passByToken(value, person = null) {
    const row = passRow(value);
    if (!row) return null;
    if (row.old_token) return { used: true, address: hasTicket(person, { id: row.booking_id }) ? row.address : '' };
    const booking = bookingByToken(row.address);
    const { event, ticket } = booking;
    const times = ticket?.times ?? event.loads;
    return { token: row.token, problem: whyNotPass(booking), from: booking.name, size: booking.size, paid: booking.cents > 0,
      event: { title: event.title, template: event.template, place: event.place }, name: ticket?.name && ticket.name !== event.title ? ticket.name : '',
      times: times.map(({ start, end, open }) => ({ start, end, open })), questions: [...event.questions, ...(ticket?.questions ?? [])] };
  }

  /** Gives the ticket to a friend at a new address. It is the same booking, so no place is freed or taken. */
  const acceptPass = (value, input, person = null) => transaction(() => {
    const row = passRow(value);
    if (!row) return null;
    const key = clean(input.key, 60);
    if (row.old_token) {
      // The same form sent twice leads to the same place. The form's key is only on the friend's own page.
      if (key && key === row.form_key) return { token: row.new_token };
      throw new Problem('This link has already been used.');
    }
    const booking = bookingByToken(row.address);
    const problem = whyNotPass(booking);
    if (problem) throw new Problem(problem);
    if (booking.cents > 0 && !person) throw new Problem('Log in first, because this ticket is kept in an account.');
    const name = clean(input.name, 80);
    if (!name) throw new Problem('Tell us your name, so the door can find you.');
    const answers = takeAnswers([...booking.event.questions, ...(booking.ticket?.questions ?? [])], input.answers);
    const next = token();
    // The contact details stay those of whoever paid, for refunds. They are never shown on the ticket.
    const locked = db.prepare('SELECT email, phone FROM bookings WHERE id = ?').get(booking.id);
    db.prepare('UPDATE bookings SET token = ?, name = ?, email = ?, phone = ? WHERE id = ?').run(next, name, relock(locked.email, 'email', booking.token, next), relock(locked.phone, 'phone', booking.token, next), booking.id);
    db.prepare('UPDATE orders SET booking_token = ? WHERE booking_token = ?').run(next, booking.token);
    db.prepare('DELETE FROM answers WHERE booking_id = ?').run(booking.id);
    for (const a of answers) db.prepare('INSERT INTO answers (booking_id, question_id, answer) VALUES (?, ?, ?)').run(booking.id, a.id, a.answer);
    db.prepare('UPDATE passes SET from_name = ?, old_token = ?, new_token = ?, form_key = ? WHERE id = ?').run(booking.name, booking.token, next, key, row.id);
    db.prepare('INSERT INTO passed_tickets (person_id, pass_id) SELECT person_id, ? FROM kept_tickets WHERE booking_id = ? AND person_id IS NOT ?').run(row.id, booking.id, person?.id ?? null);
    db.prepare('DELETE FROM kept_tickets WHERE booking_id = ?').run(booking.id);
    if (person) keepTicket(person, booking);
    return { token: next };
  });

  /** What is left at a ticket's old address. Only whoever paid gets the payment details. */
  function passedOn(value, person = null) {
    const row = db.prepare('SELECT p.id, p.booking_id, p.old_token, b.token AS address, b.event_id, b.cents, b.receipt FROM passes p JOIN bookings b ON b.id = p.booking_id WHERE p.old_token = ?').get(String(value ?? ''));
    if (!row) return null;
    const payer = row.cents > 0 && firstAddress(row.booking_id) === row.old_token;
    return { token: row.old_token, paid: row.cents > 0, cents: payer ? row.cents : 0, receipt: payer ? row.receipt : '', event: eventById(row.event_id),
      // Someone who got the ticket back is sent to where it is now.
      address: hasTicket(person, { id: row.booking_id }) ? row.address : '',
      byThem: Boolean(person && db.prepare('SELECT 1 FROM passed_tickets WHERE person_id = ? AND pass_id = ?').get(person.id, row.id)) };
  }
  /** Tickets that left this person's account and didn't come back. */
  const passedFrom = (person) => db.prepare('SELECT p.old_token FROM passed_tickets k JOIN passes p ON p.id = k.pass_id WHERE k.person_id = ? ORDER BY p.id DESC').all(person.id)
    .map((p) => passedOn(p.old_token, person)).filter((p) => !p.address);

  const guests = (eventId) =>
    db.prepare(`SELECT id, token, ticket_id, hold_id, name, size, is_walk_in, cents, receipt, email,
        (SELECT p.from_name FROM passes p WHERE p.booking_id = bookings.id AND p.old_token IS NOT NULL AND bookings.cents > 0 ORDER BY p.id LIMIT 1) AS paid_by FROM bookings
      WHERE event_id = ? AND size > 0 ORDER BY name COLLATE NOCASE, id`).all(eventId).map(({ token: id, ...g }) => ({ ...g, email: shown(g.email, maskEmail, `${id} email`), answers: answersOf(g.id) }));

  /** Everything the door needs: one row for each booking at each time it covers. */
  function doorList(event) {
    const fresh = eventById(event.id);
    const rows = db.prepare(`SELECT b.id, t.id AS time, b.hold_id, b.name, b.size, b.is_walk_in, COALESCE(a.arrived, 0) AS arrived
      FROM bookings b JOIN ticket_times t ON t.ticket_id = b.ticket_id AND t.removed = 0 AND (b.only_time_id IS NULL OR b.only_time_id = t.id)
      LEFT JOIN arrivals a ON a.booking_id = b.id AND a.time_id = t.id
      WHERE b.event_id = ? AND b.size > 0 ORDER BY b.name COLLATE NOCASE, b.id`).all(event.id)
      // The door only gets the answers the organiser chose to share with it.
      .map(({ hold_id: hold, ...g }) => ({ ...g, answer: [fresh.holds.find((h) => h.id === hold)?.what, ...answersOf(g.id).filter((a) => a.door && !a.removed).map((a) => a.answer)].filter(Boolean).join(', ') }));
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

  const timetables = createTimetables({ db, transaction, now, wallClock, clean, wholeNumber, token, eventById, Problem });

  return { ...timetables, createEvent, updateEvent, setOpen, preview, eventBySlug, eventByManageToken, eventByDoorToken, book, bookingByToken, handBack, buyerAddress, whyNotPass, passOf, makePass, cancelPass, passByToken, acceptPass, passedOn, passedFrom, firstPerson, newPerson, keepTicket, hasTicket, ticketsFor, whatsOn, guests, doorList, organiserByToken, firstOrganiser, newOrganiser, eventsOf, placesOf, adopt, joinOrganisers, renewOrganiser, venueOf, saveVenue, placeByToken, savePlace, createPlace, updatePlace, switchPlace, removePlace, addTask, setTask, removeTask, setArrived, addWalkIn, isLocked, readEmail, accountByEmail, createAccount, startSession, accountBySession, endSession, endOtherSessions, changePassword, setRecovery, orderByToken, completeOrder, cancelOrder, paymentOf, setPayment, unsettled, looseMoney, paypalFor, setPayPal, forgetOld, heldPlaces, addHeld, removeHeld, newKey: token, close: () => db.close() };
}
