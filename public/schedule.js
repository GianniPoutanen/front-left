// Dates, overlaps and room limits. The server and the browser both use this file,
// so what the organiser sees on the slider is what bookings are held to.
// Times are wall-clock text (YYYY-MM-DDTHH:MM) or minutes, never tied to a time zone.

export const minutes = (wall) => Date.parse(`${wall}:00Z`) / 60000;
export const wall = (mins) => new Date(mins * 60000).toISOString().slice(0, 16);

const dayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const day = (time) => dayFormat.format(new Date(`${time}:00Z`)).replace(',', '');
export function clock(time) {
  const [h, m] = time.slice(11).split(':');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}
export const when = (time) => `${day(time)}, ${clock(time)}`;
export const hours = (span) => (span.open ? `from ${clock(span.start)}` : `${clock(span.start)} to ${clock(span.end)}`);
export const spanText = (span) => (span.open ? when(span.start) : `${when(span.start)} to ${clock(span.end)}`);

/** A finish at or before the start time means after midnight, so it is the next day. */
export function finish(start, endClock) {
  const sameDay = `${start.slice(0, 11)}${endClock}`;
  return sameDay > start ? sameDay : wall(minutes(sameDay) + 1440);
}

/** With no end time, people might stay all night, so their places are held until 6 the next morning. */
export function openFinish(start) {
  const sixToday = `${start.slice(0, 10)}T06:00`;
  return minutes(sixToday) - minutes(start) >= 240 ? sixToday : wall(minutes(sixToday) + 1440);
}

/** One line for a whole event. */
export function summary(spans) {
  const sorted = [...spans].sort((a, b) => (a.start < b.start ? -1 : 1));
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first.start.slice(0, 10) !== last.start.slice(0, 10)) return `${day(first.start)} to ${day(last.start)}`;
  if (sorted.length > 1 && sorted.some((s) => s.open)) return `${day(first.start)}, from ${clock(first.start)}`;
  return spanText({ open: first.open, start: first.start, end: sorted.reduce((end, s) => (s.end > end ? s.end : end), first.end) });
}

/** Loads are { start, end, n }. Gives each stretch of time during which nothing changes. */
export function stretches(loads) {
  const edges = [...new Set(loads.flatMap((l) => [l.start, l.end]))].sort();
  return edges.slice(1).map((end, i) => {
    const inside = loads.filter((l) => l.start <= edges[i] && l.end > edges[i]);
    return { start: edges[i], end, inside, total: inside.reduce((sum, l) => sum + l.n, 0) };
  });
}

/** The most people there at once, at any moment within a span. Leaving at 7 and arriving at 7 don't overlap. */
export const peak = (loads, span = { start: '0', end: '9' }) =>
  stretches(loads).reduce((most, s) => (s.start < span.end && s.end > span.start ? Math.max(most, s.total) : most), 0);

/** Places kept off sale, in one area or in the whole room. Holds are { what, area, places }. */
export const heldBack = (holds, area) => holds.reduce((sum, h) => sum + (area === undefined || h.area === area ? h.places : 0), 0);
export const holdsText = (holds) => holds.map((h) => `${h.what} ${h.places}${h.area ? ` (${h.area})` : ''}`).join(', ');

/** Each area has its own limit, shared by the tickets in it. With no areas, the whole room is one. Held places come off first. */
export const pools = (areas, room, tickets, holds = []) => (areas.length
  ? areas.map((a) => ({ name: a.name, held: heldBack(holds, a.name), room: a.capacity - heldBack(holds, a.name), tickets: tickets.filter((t) => t.area === a.name) }))
  : [{ name: '', held: heldBack(holds), room: room - heldBack(holds), tickets }]);
export const areasText = (areas) => areas.map((a) => `${a.name} ${a.capacity}`).join(', ');

/** Things worth telling the organiser, in time order. */
export function warnings(room, loads) {
  const found = [];
  for (const s of stretches(loads)) {
    if (s.total <= room) continue;
    const last = found.at(-1);
    if (last && last.end === s.start) { last.end = s.end; last.total = Math.max(last.total, s.total); } else found.push({ kind: 'over', start: s.start, end: s.end, total: s.total });
  }
  for (const over of found) if (loads.some((l) => l.open && l.end === over.end)) over.open = true;
  for (const time of new Set(loads.map((l) => l.end))) {
    const sum = (list) => list.reduce((n, l) => n + l.n, 0);
    const leaving = sum(loads.filter((l) => l.end === time && !l.open));
    const arriving = sum(loads.filter((l) => l.start === time));
    const staying = sum(loads.filter((l) => l.start < time && l.end > time));
    if (arriving && staying + arriving <= room && leaving + staying + arriving > room) found.push({ kind: 'swap', start: time, leaving, arriving });
  }
  return found.sort((a, b) => (a.start < b.start ? -1 : 1));
}

const length = (mins) => {
  const h = Math.floor(mins / 60), m = mins % 60;
  return [h && `${h} hour${h === 1 ? '' : 's'}`, m && `${m} minutes`].filter(Boolean).join(' ') || 'no time';
};

/** Checks each day against when you can get in and must be out (clock times, the same every day). */
export function accessNotes(spans, getIn, outBy) {
  const notes = [];
  const days = [...new Set(spans.map((s) => s.start.slice(0, 10)))].sort();
  for (const date of days) {
    const its = spans.filter((s) => s.start.startsWith(date));
    const first = its.map((s) => s.start).sort()[0];
    const name = day(first);
    if (getIn) {
      const early = minutes(first) - minutes(`${date}T${getIn}`);
      notes.push(early < 0
        ? { bad: true, text: `${name}: it starts at ${clock(first)}, but you can't get in until ${clock(`${date}T${getIn}`)}.` }
        : { bad: early === 0, text: `${name}: ${length(early)} to set up before the ${clock(first)} start.` });
    }
    if (outBy) {
      // An out time earlier than the start means after midnight, unless that would be most of a day later.
      let out = finish(first, outBy);
      if (minutes(out) - minutes(first) > 960) out = `${date}T${outBy}`;
      const last = its.filter((s) => !s.open).map((s) => s.end).sort().at(-1);
      if (out <= first) notes.push({ bad: true, text: `${name}: you need to be out by ${clock(out)}, before it starts at ${clock(first)}.` });
      else if (its.some((s) => s.open)) notes.push({ bad: true, text: `${name}: there's no end time, but you need to be out by ${clock(out)}. Tell guests when it finishes.` });
      else if (last > out) notes.push({ bad: true, text: `${name}: it finishes at ${clock(last)}, but you need to be out by ${clock(out)}.` });
      else notes.push({ bad: last === out, text: `${name}: ${length(minutes(out) - minutes(last))} to pack down after the ${clock(last)} finish.` });
    }
  }
  return notes;
}
