// Timetables for running an event: one for each stage, job or area, over as many days as it takes.
// Organisers name them, so there are no fixed types.
import { clock, day, finish, minutes, wall } from '../public/schedule.js';

export const MAX_TIMETABLES = 40;
export const MAX_ENTRIES = 2000; // for one event
/** Minutes between repeats. */
export const REPEATS = [15, 30, 60, 120, 180, 240, 360];
/** A night out runs past midnight, so anything before 5 am belongs to the day before. */
const LATE_NIGHT = 300;
export const dayOf = (time) => wall(minutes(time) - LATE_NIGHT).slice(0, 10);
export const dayName = (date) => day(`${date}T12:00`);
const nextDate = (date, days = 1) => wall(minutes(`${date}T12:00`) + days * 1440).slice(0, 10);
const onDay = (date, time) => `${minutes(`2000-01-01T${time}`) - minutes('2000-01-01T00:00') < LATE_NIGHT ? nextDate(date) : date}T${time}`;
const isDate = (text) => /^20\d\d-\d\d-\d\d$/.test(text ?? '') && !Number.isNaN(minutes(`${text}T12:00`)) && wall(minutes(`${text}T12:00`)).startsWith(text);
const isClock = (text) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text ?? '');

/** The days to show: the event, a day each side for setting up and packing down, and any other day in use. */
export function daysOf(event, timetables) {
  const on = new Set(event.loads.map((l) => dayOf(l.start)));
  const [first, last] = [[...on].sort()[0], [...on].sort().at(-1)];
  const all = new Set([nextDate(first, -1), ...on, nextDate(last), ...timetables.flatMap((t) => t.entries.map((e) => e.day))]);
  // Quiet days in the middle of a festival still need cleaning. Weekly classes don't need every day between.
  if (minutes(`${last}T12:00`) - minutes(`${first}T12:00`) <= 14 * 1440) for (let d = first; d < last; d = nextDate(d)) all.add(d);
  return [...all].sort().map((date) => ({ date, name: dayName(date), what: on.has(date) ? '' : date < first ? 'Before' : date > last ? 'After' : 'Between' }));
}

/** Entries that aren't on a day of the event, or the day before or after one. */
export function strays(event, timetables) {
  const near = new Set([...daysOf(event, []).map((d) => d.date), ...event.loads.flatMap((l) => [-1, 1].map((n) => nextDate(dayOf(l.start), n)))]);
  return timetables.flatMap((t) => t.entries).filter((e) => !near.has(e.day));
}

/** How many days a time moved by. Around midnight the date and the night can differ, so it takes the one nearest to how far the time really moved. */
function daysBetween(was, is) {
  const [dates, nights] = [(t) => t.slice(0, 10), dayOf].map((day) => (Date.parse(day(is)) - Date.parse(day(was))) / 864e5);
  const real = (minutes(is) - minutes(was)) / 1440;
  return Math.abs(nights - real) < Math.abs(dates - real) ? nights : dates;
}

/** How many days every time moved by, whatever happened to the hours. 0 if no date changed, and null if they didn't all move alike. */
function daysMoved(before, after) {
  const old = new Map(before.map((t) => [t.id, t]));
  const kept = after.filter((t) => old.has(t.id)).map((t) => ({ was: old.get(t.id), is: t }));
  if (!kept.length) return null;
  const by = kept.map(({ was, is }) => daysBetween(was.start, is.start));
  return by.every((n) => n === by[0]) ? by[0] : null;
}

export function createTimetables({ db, transaction, now, wallClock, clean, wholeNumber, token, eventById, Problem }) {
  db.exec(`CREATE TABLE IF NOT EXISTS timetables (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      name TEXT NOT NULL,
      area TEXT NOT NULL,
      ticks INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS timetables_by_event ON timetables(event_id);
    -- Entries made together by a repeat share a series, so they can be removed together.
    CREATE TABLE IF NOT EXISTS timetable_entries (
      id INTEGER PRIMARY KEY,
      timetable_id INTEGER NOT NULL REFERENCES timetables(id),
      series INTEGER,
      title TEXT NOT NULL,
      note TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS entries_by_timetable ON timetable_entries(timetable_id);`);
  // Empty means the crew link is off.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('timetables') WHERE name = 'crew_token'").get()) db.exec("ALTER TABLE timetables ADD COLUMN crew_token TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS timetables_by_crew ON timetables(crew_token) WHERE crew_token <> ''");
  // The last time an event moved, and whether its timetables should follow. An empty answer means we are still asking.
  db.exec(`CREATE TABLE IF NOT EXISTS timetable_moves (
      event_id INTEGER PRIMARY KEY REFERENCES events(id),
      key TEXT NOT NULL,
      days INTEGER NOT NULL,
      answer TEXT NOT NULL DEFAULT ''
    );`);

  function timetablesOf(event) {
    const time = wallClock(now());
    const rows = Map.groupBy(db.prepare(`SELECT e.* FROM timetable_entries e JOIN timetables t ON t.id = e.timetable_id
      WHERE t.event_id = ? ORDER BY e.starts_at, e.id`).all(event.id), (e) => e.timetable_id);
    return db.prepare('SELECT id, name, area, ticks FROM timetables WHERE event_id = ? ORDER BY id').all(event.id).map((t) => {
      const ticks = Boolean(t.ticks);
      let busy = null;
      const series = new Map();
      const entries = (rows.get(t.id) ?? []).map((e) => {
        const entry = { id: e.id, series: e.series, title: e.title, note: e.note, start: e.starts_at, end: e.ends_at, day: dayOf(e.starts_at), done: Boolean(e.done), late: ticks && !e.done && (e.ends_at || e.starts_at) < time };
        if (e.series) series.set(e.series, (series.get(e.series) ?? 0) + 1);
        // Two cleaners can work at once, but two bands can't share a stage.
        if (!ticks && busy && entry.start < busy.end) entry.clash = busy.title;
        if (entry.end && (!busy || entry.end > busy.end)) busy = entry;
        return entry;
      });
      for (const e of entries) e.alike = e.series ? series.get(e.series) : 1;
      return { ...t, ticks, entries };
    });
  }

  const need = (event, id) => {
    const found = db.prepare('SELECT * FROM timetables WHERE id = ? AND event_id = ?').get(wholeNumber(id) || 0, event.id);
    if (!found) throw new Problem('That timetable has gone. Someone may have removed it.');
    return found;
  };
  const needEntry = (event, id) => {
    const found = db.prepare('SELECT e.* FROM timetable_entries e JOIN timetables t ON t.id = e.timetable_id WHERE e.id = ? AND t.event_id = ?').get(wholeNumber(id) || 0, event.id);
    if (!found) throw new Problem('That entry has gone. Someone may have removed it.');
    return found;
  };
  function readTimetable(event, input, self = 0) {
    const name = clean(input.name, 60);
    const area = clean(input.area, 60);
    if (!name) throw new Problem('Give the timetable a name.');
    if (db.prepare('SELECT name, area, id FROM timetables WHERE event_id = ?').all(event.id).some((t) => t.id !== self && t.name.toLowerCase() === name.toLowerCase() && t.area.toLowerCase() === area.toLowerCase())) throw new Problem(`There is already a timetable called ${name}${area ? ` for ${area}` : ''}.`);
    return [name, area, input.ticks ? 1 : 0];
  }
  function room(event, more) {
    if (countEntries(event) + more > MAX_ENTRIES) throw new Problem(`That would be more than ${MAX_ENTRIES} entries for this event. Remove some first.`);
  }
  function insertTimetable(event, values) {
    if (db.prepare('SELECT COUNT(*) AS n FROM timetables WHERE event_id = ?').get(event.id).n >= MAX_TIMETABLES) throw new Problem(`That's ${MAX_TIMETABLES} timetables already. Remove one first.`);
    return Number(db.prepare('INSERT INTO timetables (event_id, name, area, ticks) VALUES (?, ?, ?, ?)').run(event.id, ...values).lastInsertRowid);
  }
  const insertEntry = (timetable, series, e) => Number(db.prepare('INSERT INTO timetable_entries (timetable_id, series, title, note, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)').run(timetable, series, e.title, e.note, e.start, e.end).lastInsertRowid);

  function readEntry(input) {
    const title = clean(input.title, 100);
    if (!title) throw new Problem('Say what is happening.');
    if (!isClock(input.start)) throw new Problem('Add a start time.');
    if (input.end && !isClock(input.end)) throw new Problem('Check the finish time.');
    if (input.end === input.start) throw new Problem('It starts and finishes at the same time. Leave the finish empty if there isn\'t one.');
    return { title, note: clean(input.note, 200) };
  }
  const span = (date, input) => { const start = onDay(date, input.start); return { start, end: input.end ? finish(start, input.end) : '' }; };

  const countEntries = (event) => db.prepare('SELECT COUNT(*) AS n FROM timetable_entries e JOIN timetables t ON t.id = e.timetable_id WHERE t.event_id = ?').get(event.id).n;
  /** Runs inside the change to the event. A move nobody has answered yet is added to, so the timetables can still catch up. */
  function noteMove(before, after) {
    const days = daysMoved(before.loads, after.loads);
    if (days === 0) return;
    const total = days === null ? 0 : days + (moveOffer(before)?.days ?? 0);
    db.prepare('DELETE FROM timetable_moves WHERE event_id = ?').run(after.id);
    if (total && countEntries(after)) db.prepare('INSERT INTO timetable_moves (event_id, key, days) VALUES (?, ?, ?)').run(after.id, token(), total);
  }
  /** The question still to be answered, if there is one. */
  function moveOffer(event) {
    const found = db.prepare("SELECT key, days FROM timetable_moves WHERE event_id = ? AND answer = ''").get(event.id);
    const entries = found ? countEntries(event) : 0;
    return entries ? { ...found, entries } : null;
  }
  /** Says what was done: moved, left, or nothing if the question is out of date. Sending it again changes nothing. */
  const answerMove = (event, key, yes) => transaction(() => {
    const found = db.prepare('SELECT days, answer FROM timetable_moves WHERE event_id = ? AND key = ?').get(event.id, String(key ?? ''));
    if (!found || found.answer) return found?.answer ?? '';
    if (yes) {
      const rows = db.prepare('SELECT e.id, e.starts_at, e.ends_at FROM timetable_entries e JOIN timetables t ON t.id = e.timetable_id WHERE t.event_id = ?').all(event.id);
      const later = (time) => time && wall(minutes(time) + found.days * 1440);
      const put = db.prepare('UPDATE timetable_entries SET starts_at = ?, ends_at = ?, done = 0 WHERE id = ?');
      for (const row of rows) put.run(later(row.starts_at), later(row.ends_at), row.id);
    }
    const answer = yes ? 'moved' : 'left';
    db.prepare('UPDATE timetable_moves SET answer = ? WHERE event_id = ?').run(answer, event.id);
    return answer;
  });
  /** Once entries are being put on the new days by hand, moving all of them would be wrong. */
  const stopAsking = (event) => { db.prepare("DELETE FROM timetable_moves WHERE event_id = ? AND answer = ''").run(event.id); };

  const addTimetable = (event, input) => transaction(() => insertTimetable(event, readTimetable(event, input)));
  const changeTimetable = (event, id, input) => transaction(() => {
    const old = need(event, id);
    db.prepare('UPDATE timetables SET name = ?, area = ?, ticks = ? WHERE id = ?').run(...readTimetable(event, input, old.id), old.id);
  });
  /** Everything in it comes too, with nothing ticked off. */
  const copyTimetable = (event, id) => transaction(() => {
    const old = need(event, id);
    const names = new Set(timetablesOf(event).filter((t) => t.area === old.area).map((t) => t.name.toLowerCase()));
    let name = `${old.name.slice(0, 50)} copy`;
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${old.name.slice(0, 50)} copy ${i}`;
    const rows = db.prepare('SELECT series, title, note, starts_at AS start, ends_at AS "end" FROM timetable_entries WHERE timetable_id = ? ORDER BY id').all(old.id);
    room(event, rows.length);
    const made = insertTimetable(event, [name, old.area, old.ticks]);
    const series = new Map();
    for (const row of rows) {
      const entry = insertEntry(made, null, row);
      if (!row.series) continue;
      if (!series.has(row.series)) series.set(row.series, entry);
      db.prepare('UPDATE timetable_entries SET series = ? WHERE id = ?').run(series.get(row.series), entry);
    }
    return made;
  });
  const removeTimetable = (event, id) => transaction(() => {
    const old = need(event, id);
    db.prepare('DELETE FROM timetable_entries WHERE timetable_id = ?').run(old.id);
    db.prepare('DELETE FROM timetables WHERE id = ?').run(old.id);
  });

  /** Adds one entry, or many: on every day picked, and again and again until a time. Gives back the first day. */
  const addEntries = (event, id, input) => transaction(() => {
    const timetable = need(event, id);
    const entry = readEntry(input);
    const dates = [...new Set([...(input.days ?? []), input.other].filter(Boolean))].sort();
    if (!dates.length) throw new Problem('Pick at least one day.');
    if (!dates.every(isDate)) throw new Problem('Check the date.');
    const every = input.every ? Number(input.every) : 0;
    if (every && !REPEATS.includes(every)) throw new Problem('Pick how often it repeats.');
    if (every && !isClock(input.until)) throw new Problem('Say when the last one can start.');
    const made = dates.flatMap((date) => {
      const first = span(date, input);
      if (!every) return [first];
      const length = first.end ? minutes(first.end) - minutes(first.start) : 0;
      if (length > every) throw new Problem('Each one would still be going when the next one starts. Make them shorter, or further apart.');
      const last = input.until === input.start ? first.start : finish(first.start, input.until);
      const list = [];
      for (let at = minutes(first.start); at <= minutes(last); at += every) list.push({ start: wall(at), end: length ? wall(at + length) : '' });
      return list;
    });
    room(event, made.length);
    let series = null;
    for (const times of made) {
      const added = insertEntry(timetable.id, series, { ...entry, ...times });
      if (made.length > 1 && !series) { series = added; db.prepare('UPDATE timetable_entries SET series = ? WHERE id = ?').run(series, added); }
    }
    stopAsking(event);
    return { day: dates[0], count: made.length };
  });
  const changeEntry = (event, id, input) => transaction(() => {
    const old = needEntry(event, id);
    const entry = readEntry(input);
    if (!isDate(input.day)) throw new Problem('Check the date.');
    const times = span(input.day, input);
    db.prepare('UPDATE timetable_entries SET title = ?, note = ?, starts_at = ?, ends_at = ? WHERE id = ?').run(entry.title, entry.note, times.start, times.end, old.id);
    if (times.start !== old.starts_at || times.end !== old.ends_at) stopAsking(event);
    return input.day;
  });
  const tickEntry = (event, id, done) => { db.prepare('UPDATE timetable_entries SET done = ? WHERE id = ?').run(done ? 1 : 0, needEntry(event, id).id); };
  const removeEntry = (event, id, alike) => {
    const old = needEntry(event, id);
    if (alike && old.series) db.prepare('DELETE FROM timetable_entries WHERE timetable_id = ? AND series = ?').run(old.timetable_id, old.series);
    else db.prepare('DELETE FROM timetable_entries WHERE id = ?').run(old.id);
  };

  // The crew link is kept out of timetablesOf, so no other page can show it by accident.
  const crewToken = (event, id) => need(event, id).crew_token;
  const setCrew = (id, value) => { db.prepare('UPDATE timetables SET crew_token = ? WHERE id = ?').run(value, id); };
  /** Keeps a link that is already on, so an old tab can't cut off crew who have it. */
  const makeCrewLink = (event, id) => { const old = need(event, id); if (!old.crew_token) setCrew(old.id, token()); };
  /** The old link stops working at once. One that was turned off stays off. */
  const renewCrewLink = (event, id) => { const old = need(event, id); if (old.crew_token) setCrew(old.id, token()); };
  const endCrewLink = (event, id) => setCrew(need(event, id).id, '');
  /** What a crew link opens: one timetable, and only the parts of its event that crew may see. */
  function crewView(value) {
    const found = value && db.prepare('SELECT id, event_id FROM timetables WHERE crew_token = ?').get(String(value));
    if (!found) return null;
    const event = eventById(found.event_id);
    const timetable = timetablesOf(event).find((t) => t.id === found.id);
    return { title: event.title, template: event.template, timetable, days: daysOf(event, [timetable]) };
  }
  function crewTick({ timetable }, id, done) {
    if (!timetable.ticks) throw new Problem('This timetable is only for reading, so there is nothing to tick off.');
    const entry = timetable.entries.find((e) => String(e.id) === String(id));
    if (!entry) throw new Problem('That entry has gone. Someone may have removed it.');
    db.prepare('UPDATE timetable_entries SET done = ? WHERE id = ? AND timetable_id = ?').run(done ? 1 : 0, entry.id, timetable.id);
  }

  return { crewToken, makeCrewLink, renewCrewLink, endCrewLink, crewView, crewTick, noteMove, moveOffer, answerMove, timetablesOf, addTimetable, changeTimetable, copyTimetable, removeTimetable, addEntries, changeEntry, tickEntry, removeEntry };
}

export const entryTime = (e) => (e.end ? `${clock(e.start)} to ${clock(e.end)}` : clock(e.start));
