// The time slider: how many people could be in the room at each moment.
import { minutes, wall, day, clock, heldBack, hours as hoursOf, pools, when, stretches, warnings } from './schedule.js';

const COLOURS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const OTHER = '#8d7685';
export const colourOf = (ticket) => COLOURS[ticket] ?? OTHER;
const STEP = 5;
const EDGE = 14; // Half the slider's thumb, so the thumb and the chart line up.
const HEIGHT = 170;
const people = (n) => (n === 1 ? '1 person' : `${n.toLocaleString('en-AU')} people`);

function svg(tag, attributes, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function sentence(warning) {
  const { room, name, held } = warning;
  if (warning.kind === 'swap') return `${name ? `${name}: at` : 'At'} ${when(warning.start)}, up to ${people(warning.leaving)} leave just as ${warning.arriving} arrive. A 15 minute gap would ease the crush.`;
  return `${name ? `${name}, ` : ''}${when(warning.start)} ${warning.open ? 'onwards' : `to ${clock(warning.end)}`}: your tickets add up to ${warning.total}, but ${name ? 'it' : 'the room'} ${held ? `has ${room} left after the ${held} you hold back` : `fits ${room}`}. Bookings stop at ${room}. To sell every ticket, take off ${warning.total - room} places or move a time.`;
}

/** plan: { room, areas, holds, tickets: [{ name, area, places, times: [{ start, end, n }] }] }, where n is booked so far. */
export function roomView(root, { showBooked = false } = {}) {
  const at = (name) => root.querySelector(`[data-room="${name}"]`);
  const slider = at('slider');
  const chart = at('chart');
  let plan = null, loads = [], days = [], today = '', view = null, moved = false;

  const bookedAt = (time) => loads.reduce((sum, l) => sum + (l.start <= time && l.end > time ? l.booked : 0), 0);

  const split = () => pools(plan.areas ?? [], plan.fits, plan.tickets, plan.holds);
  const limitText = () => (plan.held ? `${plan.room} to book, ${plan.held} held back` : `Room fits ${plan.room}`);

  /** How many could really be there: each area stops at its own limit. */
  function limits(here) {
    const all = split().map((p) => ({ ...p, total: here.reduce((n, l) => n + (p.tickets.includes(plan.tickets[l.ticket]) ? l.n : 0), 0) }));
    return { most: all.reduce((n, p) => n + Math.min(p.total, p.room), 0), over: all.filter((p) => p.total > p.room) };
  }

  function busiest(list = loads) {
    return stretches(list).reduce((best, s) => (s.total > best.total ? s : best), { total: 0, start: list[0].start });
  }

  function update(next) {
    // From here on, plan.room is what can be booked. Held places are counted apart.
    const held = heldBack(next.holds ?? []);
    plan = { ...next, fits: next.room, held, room: next.room - held };
    loads = plan.tickets.flatMap((t, i) => t.times.map((time) => ({ start: time.start, end: time.end, open: time.open, n: t.places, booked: time.n ?? 0, ticket: i })));
    // Stay on the busiest moment until the organiser moves the slider themselves.
    const before = moved && wall(Number(slider.value));
    days = [...new Set(loads.map((l) => l.start.slice(0, 10)))].sort();
    if (!moved || !days.includes(today)) today = busiest().start.slice(0, 10);
    if (!days.includes(today)) today = days[0];
    pickDay(today, before);
    // With one session, every moment is the busiest.
    at('busiest').hidden = loads.length < 2;

    const notes = split()
      .flatMap((p) => warnings(p.room, loads.filter((l) => p.tickets.includes(plan.tickets[l.ticket]))).map((n) => ({ ...n, name: p.name, room: p.room, held: p.held })))
      .sort((a, b) => (a.start < b.start ? -1 : 1));
    at('notes').replaceChildren(...notes.slice(0, 4).map((n) => el('li', { textContent: sentence(n) })));
    if (notes.length > 4) at('notes').append(el('li', { textContent: `And ${notes.length - 4} more like this.` }));
    if (loads.some((l) => l.open)) at('notes').append(el('li', { className: 'fine', textContent: 'With no end time, we count people as staying all night. Add a finish time to free up places for later sessions.' }));
    if (notes.length === 0) at('notes').append(el('li', { className: 'fine', textContent: 'Everything fits, even if every ticket is booked.' }));
  }

  function pickDay(value, keep) {
    today = value;
    const its = loads.filter((l) => l.start.startsWith(value));
    view = { from: Math.min(...its.map((l) => minutes(l.start))), to: Math.max(...its.map((l) => (l.open ? minutes(l.start) + 240 : minutes(l.end)))) };
    slider.min = view.from; slider.max = view.to; slider.step = STEP;
    const stay = keep && minutes(keep) >= view.from && minutes(keep) <= view.to;
    slider.value = stay ? minutes(keep) : minutes(busiest(its.length ? loads.filter((l) => minutes(l.end) > view.from && minutes(l.start) < view.to) : loads).start);
    at('days').hidden = days.length < 2;
    at('days').replaceChildren(...days.map((d) => {
      const b = el('button', { type: 'button', textContent: day(`${d}T12:00`), onclick: () => { moved = true; pickDay(d); at('days').querySelector('[aria-pressed=true]').focus(); } });
      b.setAttribute('aria-pressed', d === value);
      return b;
    }));
    draw();
  }

  function draw() {
    const width = chart.clientWidth;
    if (!width || !view) return;
    const parts = stretches(loads).map((s) => ({ ...s, from: Math.max(minutes(s.start), view.from), to: Math.min(minutes(s.end), view.to) })).filter((s) => s.to > s.from);
    const top = Math.max(plan.room, ...parts.map((p) => p.total)) * 1.18;
    const x = (m) => Math.round(EDGE + ((m - view.from) / (view.to - view.from)) * (width - EDGE * 2));
    const y = (n) => Math.round(HEIGHT - (n / top) * HEIGHT);
    const picture = svg('svg', { width, height: HEIGHT + 24, 'aria-hidden': 'true' });

    const runs = [];
    for (const part of parts) {
      let sum = 0;
      const bar = (l, n, opacity) => {
        if (!n) return;
        const high = y(sum + n), low = y(sum) - (sum ? 2 : 0);
        picture.append(svg('rect', { x: x(part.from), y: high, width: x(part.to) - x(part.from), height: Math.max(1, low - high), fill: colourOf(l.ticket), 'fill-opacity': opacity }));
        // Where a block carries on at the same height, its name can use the whole length.
        const joined = runs.find((r) => r.ticket === l.ticket && r.to === x(part.from) && r.high === high && r.low === low);
        if (joined) joined.to = x(part.to); else runs.push({ ticket: l.ticket, from: x(part.from), to: x(part.to), high, low });
        sum += n;
      };
      // Booked places sit at the bottom in solid colour, so their height is how full the room is.
      if (showBooked) for (const l of part.inside) bar(l, l.booked, 1);
      for (const l of part.inside) bar(l, showBooked ? l.n - l.booked : l.n, showBooked ? 0.25 : 1);
      // What can't be sold is washed out at the top.
      const { most } = limits(part.inside);
      if (sum > most) picture.append(svg('rect', { x: x(part.from), y: y(sum), width: x(part.to) - x(part.from), height: y(most) - y(sum), fill: '#fff', 'fill-opacity': '.68' }));
    }
    picture.append(svg('path', { d: `M${EDGE} ${HEIGHT}H${width - EDGE}`, stroke: '#e6dce2' }));
    picture.append(svg('path', { d: `M${EDGE} ${y(plan.room)}H${width - EDGE}`, stroke: '#5f4655', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }));
    // A white edge keeps the words readable over the colours.
    picture.append(svg('text', { x: EDGE + 4, y: y(plan.room) - 6, class: 'limit' }, limitText()));

    // Each ticket's name goes once, on its longest block that is tall enough.
    for (const [ticket, { name }] of plan.tickets.entries()) {
      const run = runs.filter((r) => r.ticket === ticket && r.low - r.high >= 18).sort((a, b) => (b.to - b.from) - (a.to - a.from) || (b.low - b.high) - (a.low - a.high))[0];
      const fits = run ? Math.floor((run.to - run.from - 12) / 7.5) : 0;
      if (!name || fits < 4) continue;
      picture.append(svg('text', { x: (run.from + run.to) / 2, y: (run.low + run.high) / 2 + 5, class: 'limit', 'text-anchor': 'middle' }, name.length > fits ? `${name.slice(0, fits - 1).trim()}…` : name));
    }

    // Clean times along the bottom, as many as fit.
    const length = view.to - view.from;
    const every = [15, 30, 60, 120, 180, 240, 360, 720].find((e) => (length / e) * 88 <= width - EDGE * 2) ?? 720;
    for (let m = Math.ceil(view.from / every) * every; m <= view.to; m += every) {
      const label = clock(wall(m)).replace(':00', '');
      picture.append(svg('text', { x: x(m), y: HEIGHT + 18, class: 'tick', 'text-anchor': x(m) < 30 ? 'start' : x(m) > width - 30 ? 'end' : 'middle' }, label));
    }
    const needle = svg('path', { d: `M0 0V${HEIGHT}`, stroke: '#2b1022', 'stroke-width': 2 });
    picture.append(needle);
    chart.replaceChildren(picture);
    chart.move = () => needle.setAttribute('transform', `translate(${x(Number(slider.value))} 0)`);
    read();
  }

  function read() {
    const time = wall(Number(slider.value));
    const here = loads.filter((l) => l.start <= time && l.end > time);
    const total = here.reduce((n, l) => n + l.n, 0);
    const { most, over: full } = limits(here);
    const over = full.length > 0;
    at('time').textContent = when(time);
    at('most').textContent = !here.length ? 'Nobody booked in' : showBooked ? `${bookedAt(time)} of ${most} booked` : `Up to ${people(most)}`;
    at('detail').textContent = over ? full.map((p) => `${p.name ? `${p.name} tickets` : 'Tickets'} add up to ${p.total}. We stop at ${p.room}.`).join(' ') : !here.length || showBooked ? limitText() : total === plan.room ? (plan.held ? `That's everyone, with ${plan.held} held back` : 'That fills the room') : `Room for ${plan.room - total} more`;
    at('detail').className = over ? 'over' : 'soft';
    slider.setAttribute('aria-valuetext', `${when(time)}. ${at('most').textContent}. ${at('detail').textContent}`);
    // The dashboard lists its tickets itself.
    at('list')?.replaceChildren(...here.map((l) => {
      const dot = el('i', { className: 'dot' });
      dot.style.background = colourOf(l.ticket);
      const t = plan.tickets[l.ticket];
      const hours = hoursOf(l);
      return el('li', {}, dot, el('span', { textContent: !t.name ? hours : plan.tickets.some((o) => o !== t && o.name === t.name) ? `${t.name}, ${hours}` : t.name }), el('span', { textContent: String(l.n) }));
    }));
    chart.move?.();
  }

  slider.addEventListener('input', () => { moved = true; read(); });
  const follow = (e) => {
    if (e.type === 'pointermove' && e.pointerType !== 'mouse' && !e.buttons) return;
    const box = chart.getBoundingClientRect();
    moved = true;
    slider.value = view.from + ((e.clientX - box.left - EDGE) / (box.width - EDGE * 2)) * (view.to - view.from);
    read();
  };
  chart.addEventListener('pointerdown', follow);
  chart.addEventListener('pointermove', follow);
  at('busiest').addEventListener('click', () => {
    const time = busiest().start;
    // A night that runs past midnight belongs to the day it began.
    pickDay([...days].reverse().find((d) => d <= time.slice(0, 10)), time);
  });
  new ResizeObserver(draw).observe(chart);
  return { update };
}
