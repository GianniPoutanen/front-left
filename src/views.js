import { html } from './html.js';
import { templates, templateById } from './templates.js';
import { MAX_PARTY, MAX_CAPACITY } from './store.js';

const dateFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export function when(startsAt) {
  const date = new Date(`${startsAt}:00Z`);
  const hour = date.getUTCHours();
  const clock = `${hour % 12 || 12}:${String(date.getUTCMinutes()).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
  return `${dateFormat.format(date).replace(',', '')}, ${clock}`;
}
const people = (n) => (n === 1 ? '1 person' : `${n} people`);
const places = (n) => (n === 1 ? '1 place' : `${n} places`);
const lookOf = (event) => templateById(event.template) ?? templateById('blank');

const art = (t, size = '') => html`<svg class="art ${size}" viewBox="0 0 120 120" aria-hidden="true"><path d="${t.art[0]}" fill="#2b1022"/><path d="${t.art[1]}" fill="#fff"/><path d="${t.art[2]}" fill="#d63a24"/></svg>`;
const problem = (message) => message && html`<p class="problem" role="alert">${message}</p>`;

function page(title, body, { tone = '', script = 'app' } = {}) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;600;700&family=Gabarito:wght@700;800&display=swap">
<link rel="stylesheet" href="/style.css">
<script src="/${script}.js" defer></script>
</head>
<body class="${tone}">${body}</body>
</html>`;
}

export const home = (mine) => page('What are you putting on?', html`<main class="stack">
<h1>What are you putting on?</h1>
<p class="soft">Pick the closest one. We fill in the rest and you change what you like.</p>
<div class="tiles">${templates.map((t) => html`<a class="tile ${t.id}" href="/new/${t.id}">${art(t)}<span><strong>${t.name}</strong><small>${t.hint}</small></span></a>`)}</div>
${mine.length > 0 && html`<section class="stack tight"><h2>Your events</h2>${mine.map((e) => html`<a class="row" href="/m/${e.manage_token}"><span><strong>${e.title}</strong><small>${when(e.starts_at)}</small></span><span>${e.booked} of ${e.capacity}</span></a>`)}</section>`}
</main>`);

export function eventForm({ template, values, action, submit, back, error, booked = 0 }) {
  return page(submit, html`<form method="post" action="${action}" class="screen" data-once>
<header class="band ${template.id}">
<div class="split"><a href="${back.href}">${back.label}</a>${art(template, 'small')}</div>
<h1 class="hidden">${submit}</h1>
${problem(error)}
<label for="title" class="hidden">Event name</label><input class="line big" id="title" name="title" value="${values.title}" placeholder="Name your event" maxlength="80" required>
<label for="starts_at">When</label><input class="line" id="starts_at" name="starts_at" type="datetime-local" value="${values.starts_at}" required>
<label for="place">Where</label><input class="line" id="place" name="place" value="${values.place}" placeholder="Bowls club hall, 12 Green Street" maxlength="120" required>
</header>
<div class="stack pad">
<div class="split"><label for="capacity"><strong>How many people fit?</strong></label><span class="stepper"><button type="button" data-step="-1" data-for="capacity" aria-label="Fewer places">−</button><input id="capacity" name="capacity" type="number" inputmode="numeric" min="${Math.max(1, booked)}" max="${MAX_CAPACITY}" value="${values.capacity}" required><button type="button" data-step="1" data-for="capacity" aria-label="More places">+</button></span></div>
<div class="stack tight"><label class="switch"><span><strong>Ask guests a question</strong></span><input type="checkbox" name="ask" value="1" ${values.ask ? html`checked` : ''} data-shows="question-box"></label>
<div id="question-box"><label for="question" class="hidden">Your question</label><input class="field" id="question" name="question" value="${values.question}" placeholder="Any dietary needs?" maxlength="80"></div></div>
<div class="stack tight"><label for="about"><strong>Anything guests should know</strong></label><textarea class="field" id="about" name="about" rows="4" maxlength="1000" placeholder="Parking, what to bring, access">${values.about}</textarea></div>
</div>
<footer class="foot"><button class="main">${submit}</button></footer>
</form>`);
}

export function manage({ event, guests, links, notice }) {
  const look = lookOf(event);
  const share = Math.round((event.booked / event.capacity) * 100);
  const head = event.started ? 'It has started' : !event.is_open ? 'Bookings are paused' : event.left === 0 ? 'You are full' : event.booked ? 'Going nicely' : 'Bookings are open';
  return page(event.title, html`<main class="screen">
<header class="band ${look.id}"><div class="split"><h1>${head}</h1>${art(look, 'small')}</div><strong>${event.title}</strong><span>${when(event.starts_at)}, ${event.place}</span></header>
<div class="stack pad">
${notice && html`<p class="note" role="status">${notice}</p>`}
<div class="stack tight"><div class="split"><strong class="huge">${event.booked}</strong><span class="soft">of ${places(event.capacity)} taken</span></div><progress max="100" value="${share}" aria-label="Places taken">${share}%</progress></div>
<section class="stack tight"><h2>Tell people</h2><p class="soft">Anyone with this link can book.</p>${copyBox('Link for guests', links.guest)}<a href="${links.guest}">See what guests see</a></section>
<section class="stack tight"><h2>On the night</h2><p class="soft">Send this to whoever is on the door. It only opens the guest list.</p>${copyBox('Link for the door', links.door)}<a class="button" href="${links.door}">Open the door list</a></section>
<section class="stack tight"><h2>Who is coming</h2>${guests.length === 0 ? html`<p class="soft">Your first booking will show up here.</p>` : html`<ul class="list">${guests.map((g) => html`<li class="row"><span><strong>${g.name}</strong>${g.answer && html`<small>${g.answer}</small>`}</span><span>${people(g.size)}</span></li>`)}</ul>`}</section>
<section class="note stack tight"><strong>Keep this page's link safe</strong><span>It is the only way back to your event, and anyone who has it can change things.</span>${copyBox('Your private link', links.manage)}</section>
</div>
<footer class="foot pair"><a class="button" href="/m/${event.manage_token}/edit">Edit event</a><form method="post" action="/m/${event.manage_token}/open"><input type="hidden" name="open" value="${event.is_open ? 0 : 1}"><button class="button">${event.is_open ? 'Pause bookings' : 'Open bookings'}</button></form></footer>
</main>`);
}
const copyBox = (label, link) => html`<div class="copy"><input readonly value="${link}" aria-label="${label}"><button type="button" data-copy>Copy</button></div>`;

export function eventPage({ event, values, error, key }) {
  const look = lookOf(event);
  const most = Math.min(MAX_PARTY, event.left);
  const closed = event.started ? 'This event has started, so online bookings are closed.' : !event.is_open ? 'Bookings are paused right now.' : event.left < 1 ? 'Sorry, this one is full.' : '';
  return page(event.title, html`<form method="post" action="/e/${event.slug}/book" class="screen" data-once>
<header class="band ${look.id}">${art(look, 'wide')}<h1 class="poster">${event.title}</h1><strong>${when(event.starts_at)}<br>${event.place}</strong></header>
<div class="stack pad">
${problem(error)}
${event.about && html`<p class="about">${event.about}</p>`}
${closed ? html`<p class="note"><strong>${closed}</strong></p>` : html`
<div class="split"><label for="size"><strong class="price">Free</strong> How many of you?</label><span class="stepper"><button type="button" data-step="-1" data-for="size" aria-label="One fewer">−</button><input id="size" name="size" type="number" inputmode="numeric" min="1" max="${most}" value="${Math.min(values.size, most)}" required><button type="button" data-step="1" data-for="size" aria-label="One more">+</button></span></div>
${event.left <= 10 && html`<p class="soft">${places(event.left)} left.</p>`}
<div class="stack tight"><label for="name"><strong>Your name</strong></label><input class="field" id="name" name="name" value="${values.name}" autocomplete="name" maxlength="80" required></div>
${event.question && html`<div class="stack tight"><label for="answer"><strong>${event.question}</strong></label><input class="field" id="answer" name="answer" value="${values.answer}" maxlength="120"></div>`}
<p class="soft">No account and no mailing list. The organiser sees your name${event.question ? ' and answer' : ''}.</p>
<input type="hidden" name="key" value="${key}">`}
</div>
${!closed && html`<footer class="foot"><button class="main">Book my place</button></footer>`}
</form>`);
}

export function ticket({ booking, error, link }) {
  const { event } = booking;
  const look = lookOf(event);
  if (booking.size === 0) return page('Handed back', html`<main class="stack"><h1>All sorted, ${booking.name}</h1><p>Your places at ${event.title} are free for someone else. Thanks for letting them know.</p>${event.canBook && event.left > 0 && html`<a class="button" href="/e/${event.slug}">Book again</a>`}</main>`, { tone: look.id });
  return page(`Your ticket, ${event.title}`, html`<main class="stack">
<h1>You're in, ${booking.name}</h1>
${problem(error)}
<section class="ticket"><strong class="huge">${people(booking.size)}</strong>${booking.answer && html`<span>${booking.answer}</span>`}<hr><h2>${event.title}</h2><span>${when(event.starts_at)}</span><span>${event.place}</span></section>
<p>At the door, just say your name.</p>
<div class="stack tight"><strong>Save this page to change your booking</strong><span>We don't send emails yet, so this link is your ticket.</span>${copyBox('Your ticket link', link)}</div>
${booking.arrived === 0 && html`<details class="note"><summary>Can't come?</summary><form method="post" action="/t/${booking.token}/handback" class="stack tight" data-once><input type="hidden" name="from" value="${booking.size}">
${booking.size > 1 ? html`<label for="count">How many places are you handing back?</label><select class="field" id="count" name="count">${Array.from({ length: booking.size }, (_, i) => booking.size - i).map((n) => html`<option value="${n}">${n === booking.size ? `All ${n}` : n}</option>`)}</select>` : html`<input type="hidden" name="count" value="1"><span>This frees your place for someone else.</span>`}
<button class="button">Hand back</button></form></details>`}
</main>`, { tone: look.id });
}

export const door = (event) => page(`Door, ${event.title}`, html`<main class="screen" id="door">
<header class="band dark"><div class="split"><h1>${event.title}</h1><span class="count"><strong id="inside">0</strong> of <span id="all">0</span> in</span></div>
<label for="find" class="hidden">Find a name or team</label><input class="field" id="find" type="search" placeholder="Find a name or team" autocomplete="off">
<p id="trouble" class="problem" role="alert" hidden></p></header>
<ul class="list guests" id="guests"></ul>
<p class="pad" id="nobody" hidden></p>
<footer class="foot"><button class="main" id="walkin" type="button">Add a walk-in</button></footer>
<noscript><p class="problem">The door list needs JavaScript turned on.</p></noscript>
</main>`, { script: 'door' });

export const message = (title, text) => page(title, html`<main class="stack"><h1>${title}</h1><p>${text}</p><a class="button" href="/">Go to the start</a></main>`);
