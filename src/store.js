// Everything that reads or changes data. No HTTP or HTML in here.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

export const MAX_PARTY = 8;
export const MAX_CAPACITY = 5000;

/** A problem the person can fix. The message is shown to them. */
export class Problem extends Error {}

const token = () => randomBytes(18).toString('base64url');
const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const wholeNumber = (value) => (/^\d{1,6}$/.test(String(value ?? '').trim()) ? Number(value) : NaN);

/** Local wall-clock time as YYYY-MM-DDTHH:MM, the format events are stored in. */
export function wallClock(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function openStore(path, now = () => new Date()) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      manage_token TEXT NOT NULL UNIQUE,
      door_token TEXT NOT NULL UNIQUE,
      template TEXT NOT NULL,
      title TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      place TEXT NOT NULL,
      about TEXT NOT NULL,
      question TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      is_open INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      token TEXT NOT NULL UNIQUE,
      form_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      answer TEXT NOT NULL,
      size INTEGER NOT NULL CHECK (size >= 0),
      arrived INTEGER NOT NULL DEFAULT 0 CHECK (arrived >= 0 AND arrived <= size),
      is_walk_in INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bookings_by_event ON bookings(event_id);
  `);

  // Taking the write lock first means two people can't both get the last place.
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const bookedPlaces = (eventId) =>
    db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM bookings WHERE event_id = ?').get(eventId).n;

  function withPlaces(event) {
    if (!event) return null;
    const booked = bookedPlaces(event.id);
    const started = event.starts_at <= wallClock(now());
    return { ...event, booked, left: event.capacity - booked, started, canBook: Boolean(event.is_open) && !started };
  }

  const findBy = (column) => (value) => withPlaces(db.prepare(`SELECT * FROM events WHERE ${column} = ?`).get(value));
  const eventBySlug = findBy('slug');
  const eventByManageToken = findBy('manage_token');
  const eventByDoorToken = findBy('door_token');
  const eventById = findBy('id');

  function readDetails(input) {
    const details = {
      title: clean(input.title, 80),
      starts_at: String(input.starts_at ?? '').slice(0, 16),
      place: clean(input.place, 120),
      about: String(input.about ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1000),
      question: input.ask ? clean(input.question, 80) : '',
      capacity: wholeNumber(input.capacity),
    };
    if (!details.title) throw new Problem('Give your event a name.');
    const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(details.starts_at) ? new Date(`${details.starts_at}:00Z`) : null;
    if (!time || Number.isNaN(time.getTime()) || time.toISOString().slice(0, 16) !== details.starts_at) throw new Problem('Pick a date and time.');
    if (!details.place) throw new Problem('Say where it is.');
    if (!(details.capacity >= 1 && details.capacity <= MAX_CAPACITY)) throw new Problem(`Places need to be between 1 and ${MAX_CAPACITY}.`);
    if (input.ask && !details.question) throw new Problem('Write your question, or turn it off.');
    return details;
  }

  function createEvent(template, input) {
    const d = readDetails(input);
    if (d.starts_at <= wallClock(now())) throw new Problem('That date has already gone. Pick a later one.');
    const words = d.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';
    const event = { slug: `${words}-${randomBytes(4).toString('hex')}`, manage_token: token(), door_token: token() };
    db.prepare(`INSERT INTO events (slug, manage_token, door_token, template, title, starts_at, place, about, question, capacity, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(event.slug, event.manage_token, event.door_token, template, d.title, d.starts_at, d.place, d.about, d.question, d.capacity, now().toISOString());
    return eventBySlug(event.slug);
  }

  function updateEvent(event, input) {
    const d = readDetails(input);
    return transaction(() => {
      const booked = bookedPlaces(event.id);
      if (d.capacity < booked) throw new Problem(`${booked} places are already booked, so you can't go below that.`);
      db.prepare('UPDATE events SET title = ?, starts_at = ?, place = ?, about = ?, question = ?, capacity = ? WHERE id = ?')
        .run(d.title, d.starts_at, d.place, d.about, d.question, d.capacity, event.id);
      return eventById(event.id);
    });
  }

  const setOpen = (event, open) => db.prepare('UPDATE events SET is_open = ? WHERE id = ?').run(open ? 1 : 0, event.id);

  function insertBooking(eventId, { name, answer, size, arrived = 0, walkIn = 0, key }) {
    const id = token();
    db.prepare(`INSERT INTO bookings (event_id, token, form_key, name, answer, size, arrived, is_walk_in, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventId, id, key, name, answer, size, arrived, walkIn, now().toISOString());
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
      if (size > event.left) throw new Problem(placesLeft(event.left));
      return insertBooking(event.id, { name, answer: event.question ? clean(input.answer, 120) : '', size, key });
    });
  }

  function bookingByToken(value) {
    const booking = db.prepare('SELECT * FROM bookings WHERE token = ?').get(value);
    return booking ? { ...booking, event: eventById(booking.event_id) } : null;
  }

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
    db.prepare(`SELECT id, name, answer, size, arrived, is_walk_in FROM bookings
      WHERE event_id = ? AND size > 0 ORDER BY name COLLATE NOCASE, id`).all(eventId);

  /** Sets how many have arrived, rather than adding one, so a repeated tap is harmless. */
  function setArrived(event, bookingId, count) {
    const n = wholeNumber(count);
    const id = wholeNumber(bookingId);
    // Undoing a walk-in removes them, which frees the place again.
    const removed = n === 0 && db.prepare('UPDATE bookings SET arrived = 0, size = 0 WHERE id = ? AND event_id = ? AND is_walk_in = 1').run(id, event.id).changes;
    const changed = removed || db.prepare('UPDATE bookings SET arrived = ? WHERE id = ? AND event_id = ? AND size > 0 AND ? <= size')
      .run(n, id, event.id, n).changes;
    if (!changed) throw new Problem('That booking has changed. Check the list and try again.');
  }

  function addWalkIn(event, input) {
    const key = clean(input.key, 60) || token();
    return transaction(() => {
      if (db.prepare('SELECT 1 FROM bookings WHERE form_key = ?').get(key)) return;
      const fresh = eventById(event.id);
      if (fresh.left < 1) throw new Problem('Full, no walk-ins.');
      insertBooking(event.id, { name: clean(input.name, 80) || 'Walk-in', answer: '', size: 1, arrived: 1, walkIn: 1, key });
    });
  }

  return { createEvent, updateEvent, setOpen, eventBySlug, eventByManageToken, eventByDoorToken, book, bookingByToken, handBack, guests, setArrived, addWalkIn, newKey: token, close: () => db.close() };
}
