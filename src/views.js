import { html } from './html.js';
import { templates, templateById, beforePrompts, afterPrompts, infoLabels, readyQuestions, commonTasks } from './templates.js';
import { MAX_PARTY, MAX_CAPACITY, MAX_QUESTIONS } from './store.js';

import { accessNotes, clock, peak, spanText, summary, warnings, when } from '../public/schedule.js';

const people = (n) => (n === 1 ? '1 person' : `${n} people`);
const places = (n) => (n === 1 ? '1 place' : `${n} places`);
const lookOf = (event) => templateById(event.template) ?? templateById('blank');

const art = (t, size = '') => html`<svg class="art ${size}" viewBox="0 0 120 120" aria-hidden="true"><path d="${t.art[0]}" fill="#2b1022"/><path d="${t.art[1]}" fill="#fff"/><path d="${t.art[2]}" fill="#d63a24"/></svg>`;
const brand = html`<p class="brand"><img src="/icon.svg" alt="" width="32" height="32">Front Left</p>`;
const problem = (message) => message && html`<p class="problem" role="alert">${message}</p>`;

function page(title, body, { tone = '', script = 'app' } = {}) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Front Left</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;600;700&family=Gabarito:wght@700;800&display=swap">
<link rel="stylesheet" href="/style.css">
<script type="module" src="/${script}.js"></script>
</head>
<body class="${tone}">${body}</body>
</html>`;
}

const eventRow = (e) => html`<a class="row" href="/m/${e.manage_token}"><span><strong>${e.title}</strong><small>${summary(e.loads)}</small></span><span>${e.draft ? html`<strong class="tag">Draft</strong>` : `${e.booked} booked`}</span></a>`;
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const holdings = ({ events, places: p }) => [events && count(events, 'event'), p && count(p, 'saved venue')].filter(Boolean).join(' and ') || 'nothing yet';

export function home({ events, places, link, renewed }) {
  const past = events.filter((e) => e.finished);
  const coming = events.filter((e) => !e.finished);
  return page('Your events', html`<main class="stack">
${brand}
<h1>What are you putting on?</h1>
<p class="soft">Pick the closest one. We fill in the rest and you change what you like.</p>
<div class="tiles">${templates.map((t) => html`<a class="tile ${t.id}" href="/new/${t.id}">${art(t)}<span><strong>${t.name}</strong><small>${t.hint}</small></span></a>`)}</div>
${coming.length > 0 && html`<section class="stack tight"><h2>Your events</h2>${coming.map(eventRow)}</section>`}
${past.length > 0 && html`<details class="fold"><summary><span class="fold-name"><h2>Past events</h2><small>${count(past.length, 'event')}</small></span></summary>${past.map(eventRow)}</details>`}
${places.length > 0 && html`<section class="stack tight"><h2>Your saved venues</h2>${places.map((p) => html`<a class="row" href="/p/${p.token}"><span><strong>${p.name}</strong><small>Fits ${p.capacity}</small></span><span>Edit</span></a>`)}</section>`}
${link && html`<details class="fold" id="devices" ${renewed && html`open`}><summary><span class="fold-name"><h2>Use another device</h2><small>And keep a backup</small></span></summary><div class="stack tight">
${renewed && html`<p class="note" role="status"><strong>Here is your new link.</strong> The old one has stopped working, so open this one on your other devices.</p>`}
<p>Open this link on your phone or another computer to see all your events and saved venues there.</p>
${copyBox('Your private link', link)}
<p class="soft">Save it somewhere safe. If this browser's data is cleared, it's how you get everything back. Anyone who has it can change all your events. If someone else gets it, make a new one and this one stops working.</p>
<form method="post" action="${new URL(link).pathname}/renew"><button class="button">Make a new link</button></form>
<details class="note"><summary>Remove from this browser</summary><form method="post" action="${new URL(link).pathname}/leave" class="stack tight"><span>For a shared computer. Copy your link first, or you won't be able to get back in.</span><button class="button">Remove from this browser</button></form></details>
</div></details>`}
</main>`);
}

export const openHere = ({ token, theirs, mine }) => page('Open your events here', html`<main class="stack">
<h1>Open your events here?</h1>
<p>This link has ${holdings(theirs)}.</p>
${mine.events + mine.places > 0 && html`<p class="warn"><strong>This browser already has ${holdings(mine)}.</strong> They will be added to the same list, so anyone with this link will be able to change them. Only go ahead if the link is yours.</p>`}
<form method="post" action="/me/${token}/open"><button class="main">${mine.events + mine.places > 0 ? 'Put them together' : 'Open them here'}</button></form>
<a class="button" href="/">Not now</a>
<p class="soft">Only do this on a device you trust.</p>
</main>`);

const timeRow = (time, i, j) => html`<div class="time" data-time><input type="hidden" data-field="id" name="t${i}_s${j}_id" value="${time.id}">
<label><span>Starts</span><input class="field" type="datetime-local" data-field="start" name="t${i}_s${j}_start" value="${time.start}" required></label>
<label class="ends"><span>Finishes</span><input class="field" type="time" data-field="end" name="t${i}_s${j}_end" value="${time.open ? '' : time.end?.slice(-5)}" ${time.open ? '' : html`required`}></label>
<button type="button" class="cross" data-remove="time" aria-label="Remove this date">×</button>
<label class="no-end"><input type="checkbox" data-field="open" name="t${i}_s${j}_open" value="1" ${time.open ? html`checked` : ''}><span>No end time</span></label></div>`;

const ticketCard = (ticket, i) => html`<fieldset class="card" data-ticket><legend class="hidden">Ticket</legend><input type="hidden" data-field="ticket-id" name="t${i}_id" value="${ticket.id}">
<div class="pair-fields"><label><span>Ticket name</span><input class="field" data-field="name" name="t${i}_name" value="${ticket.name}" maxlength="80" placeholder="Early session, Balcony"></label><label class="many"><span>Places</span><input class="field" data-field="places" name="t${i}_places" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${ticket.places}"></label></div>
${ticket.times.map((time, j) => timeRow(time, i, j))}
<p class="soft all-dates">Guests with this ticket come to all of these.</p>
<div class="right"><button type="button" class="button" data-add="time">Add a date or time</button></div>
<div class="links many"><button type="button" class="link" data-tool="duplicate">Duplicate</button><button type="button" class="link" data-tool="copy">Copy</button><button type="button" class="link" data-remove="ticket">Remove</button></div>
<div class="paste many" data-paste="other" hidden><button type="button" class="button" data-tool="paste-places">Paste places</button><button type="button" class="button" data-tool="paste-times">Paste times</button></div>
<div class="paste many" data-paste="source" hidden><button type="button" class="button" data-tool="places-to-all">Use these places on every ticket</button></div></fieldset>`;

const roomPanel = ({ heading, plan }) => html`<section class="stack tight room" id="room" ${plan && html`data-plan="${JSON.stringify(plan)}"`} hidden>
${heading && html`<h2>${heading}</h2>`}<p class="soft">Slide through the event to see how full ${plan?.live ? 'each moment is' : 'it could get'}.</p>
<div class="days" data-room="days" role="group" aria-label="Day" hidden></div>
<div class="readout"><span data-room="time"></span><strong data-room="most"></strong><span data-room="detail"></span></div>
<div><div class="chart" data-room="chart"></div><input type="range" data-room="slider" aria-label="Time"></div>
${plan?.live && html`<p class="soft">Solid colour is booked. Pale is still free.</p>`}
${!plan && html`<ul class="who" data-room="list"></ul>`}
<button type="button" class="button" data-room="busiest">Go to the busiest moment</button>
<ul class="notes" data-room="notes" aria-label="Things to know"></ul></section>`;

/** Rows get their names here, and again in the browser whenever one is added. */
const timeFields = (tickets) => html`<div id="tickets" class="stack tight">${tickets.map(ticketCard)}</div>`;

const questionRow = (q, i) => html`<fieldset class="card" data-question><legend class="hidden">Question</legend><input type="hidden" data-field="id" name="q${i}_id" value="${q.id}">
<label><span>Question</span><input class="field" data-field="text" name="q${i}_text" value="${q.text}" maxlength="100" placeholder="What would you like to know?" required></label>
<label class="tick"><input type="checkbox" data-field="required" name="q${i}_required" value="1" ${q.required ? html`checked` : ''}><span>They must answer</span></label>
<label class="tick"><input type="checkbox" data-field="door" name="q${i}_door" value="1" ${q.door ? html`checked` : ''}><span>Show the answer on the door list</span></label>
<div class="links"><button type="button" class="link" data-remove-question>Remove</button></div></fieldset>`;

const promptChips = (target, prompts) => html`<div class="chips" data-prompts="${target}" role="group" aria-label="Add a line about" hidden>${prompts.map((p) => html`<button type="button" data-prompt="${p}">${p}</button>`)}</div>`;
const section = (id, title, body, open = false) => html`<details class="fold" id="fold-${id}" ${open && html`open`}><summary><span class="fold-name"><h2>${title}</h2><small data-summary></small></span></summary><div class="stack tight">${body}</div></details>`;

/** Two pages in one form. Page 1 is only about tickets and room, page 2 is what guests read and answer. */
export function eventForm({ template, values, action, submit, back, error, start = 'tickets', editing = false, places = [] }) {
  const questions = values.questions ?? [];
  return page(editing ? 'Edit event' : 'New event', html`<form method="post" action="${action}" class="screen" id="event-form" data-once data-start="${start}" ${editing && html`data-editing`}>
<header class="band ${template.id}">
<div class="split"><a href="${back.href}" id="back">${back.label}</a><button type="button" class="link" id="to-tickets" hidden>Back to tickets</button>${art(template, 'small')}</div>
${editing ? html`<div class="days" id="pages" role="group" aria-label="Part of the event" hidden><button type="button" data-go="tickets">Tickets</button><button type="button" data-go="guests">For your guests</button></div>` : html`<p id="step" hidden></p>`}
<div data-page="tickets"><h1 class="hidden">${editing ? 'Edit event' : 'Set up tickets'}</h1></div>
${problem(error)}
<div data-page="tickets" class="stack tight"><label for="title" class="hidden">Event name</label><input class="line big" id="title" name="title" value="${values.title}" placeholder="Name your event" maxlength="80" required>
<label for="place">Where</label><div class="where"><input class="line" id="place" name="place" value="${values.place}" placeholder="Bowls club hall" maxlength="120" required>
<select id="saved" name="saved" aria-label="Pick a saved venue" data-editing="${editing ? 'yes' : ''}" data-places="${JSON.stringify(Object.fromEntries(places.map((p) => [p.token, { name: p.name, capacity: p.capacity, about: p.about, after_info: p.after_info }])))}" hidden><option value="">Saved venues</option>${places.length > 0 ? places.map((p) => html`<option value="${p.token}" ${p.token === values.saved && html`selected`}>${p.name}</option>`) : html`<option disabled>None yet. Save one from an event's Venue page.</option>`}</select></div>
<p id="places-note" role="status"></p></div>
<div data-page="guests"><h1 id="guests-title" tabindex="-1">For your guests</h1><p>All optional. You can change it any time.</p></div>
</header>
<div class="stack pad" data-page="tickets">
<section class="stack tight"><h2>When is it on?</h2>${timeFields(values.tickets)}
<div class="pair-buttons" id="more"><button type="button" class="button" id="add-ticket">Add a ticket type</button><button type="button" class="button" id="duplicate">Duplicate</button></div>
<div class="note stack tight" id="which" hidden><strong>Do guests come to all of them, or pick one?</strong><div class="pair-buttons"><button type="button" class="button" data-which="all">All of them</button><button type="button" class="button" data-which="one">They pick one</button></div></div></section>
<div class="split"><label for="capacity"><strong>How many people fit at once?</strong><small>Count your helpers too if the room limit does.</small></label><span class="stepper"><button type="button" data-step="-1" data-for="capacity" aria-label="Fewer places">−</button><input id="capacity" name="capacity" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${values.capacity}" required><button type="button" data-step="1" data-for="capacity" aria-label="More places">+</button></span></div>
${roomPanel({ heading: 'Will everyone fit?' })}
</div>
<div class="stack pad" data-page="guests" id="guests-page">
${section('before', 'Before they book', html`<label for="about">Anyone with the link can read this.</label>
${promptChips('about', beforePrompts)}
<textarea class="field" id="about" name="about" rows="6" maxlength="1000" placeholder="Doors open at 6:30. Come with a team or join one.">${values.about}</textarea>`)}
${section('ask', 'Questions', html`<p class="soft">Each question makes booking slower, so only ask what you'll use. One answer for each booking.</p>
<div id="questions" class="stack tight">${questions.map(questionRow)}</div>
<div class="chips" id="ready" role="group" aria-label="Add a question" hidden>${readyQuestions.map((q) => html`<button type="button" data-ready="${q.text}" ${q.door && html`data-door`}>${q.label}</button>`)}<button type="button" data-ready="">Write my own</button></div>
<p class="soft" id="enough" hidden>That's the most you can ask: ${MAX_QUESTIONS}.</p>`, start === 'guests')}
${section('after', 'After they book', html`<p class="soft">Only shown on the ticket. If the address is private, keep "Where" on the first page general, such as the suburb.</p>
<label for="contact"><strong>How can guests reach you?</strong></label><input class="field" id="contact" name="contact" value="${values.contact}" maxlength="100" placeholder="Phone number or email">
<label for="after_info"><strong>Details for people who are coming</strong></label>
${promptChips('after_info', afterPrompts)}
<textarea class="field" id="after_info" name="after_info" rows="5" maxlength="1000" placeholder="Use the side gate. The code is on the sign.">${values.after_info}</textarea>`)}
<template id="question-row">${questionRow({}, 0)}</template>
</div>
<footer class="foot stack tight"><div class="split done" id="done" hidden><span id="done-text" role="status"></span><button type="button" class="link" id="undo">Undo</button></div><button type="button" class="main" id="next" hidden>Next: for your guests</button><button class="main" id="save">${submit}</button></footer>
</form>`, { script: 'form' });
}

const answerLines = (answers) => answers.map((a) => html`<small>${answers.length > 1 ? `${a.text}: ` : ''}${a.answer}</small>`);

const withLinks = (text) => text.split(/(https?:\/\/[^\s<>"]+)/).map((bit, i) => (i % 2 ? html`<a href="${bit}" rel="noreferrer">${bit}</a>` : bit));
function contactLink(contact) {
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return html`<a href="mailto:${encodeURIComponent(contact).replace('%40', '@')}">${contact}</a>`;
  if (/^\+?[\d\s()-]{6,20}$/.test(contact)) return html`<a href="tel:${contact.replace(/[^\d+]/g, '')}">${contact}</a>`;
  return contact;
}

/** Lines started from a prompt get a bold label. Ones left unfinished are not shown to guests. */
function aboutText(about) {
  const lines = about.split('\n').map((line) => {
    const label = infoLabels.find((p) => line.startsWith(`${p}:`));
    if (!label) return html`${withLinks(line)}\n`;
    const rest = line.slice(label.length + 1).trim();
    return rest ? html`<strong>${label}:</strong> ${withLinks(rest)}\n` : '';
  });
  return lines.some((l) => String(l).trim()) ? html`<p class="about">${lines}</p>` : '';
}

const panel = (id, title, edit, body, size = '') => html`<section class="panel stack tight ${size}" id="${id}"><div class="split"><h2>${title}</h2>${edit && html`<a class="edit" href="${edit}" aria-label="Edit ${title.toLowerCase()}">Edit</a>`}</div>${body}</section>`;
const fact = (label, value) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`;

/** The organiser's dashboard. Each panel shows how one part stands, and leads to where it is changed. */
export function manage({ event, guests, venue: place, links, notice, error }) {
  const base = `/m/${event.manage_token}`;
  const look = lookOf(event);
  const { draft } = event;
  const many = event.tickets.length > 1;
  const sorted = place.tasks.filter((t) => t.done).length;
  const next = place.tasks.filter((t) => !t.done).slice(0, 3);
  const clash = accessNotes(event.loads, place.get_in, place.out_by).find((n) => n.bad);
  const plan = { live: !draft, room: event.capacity, tickets: event.tickets.map((t) => ({ name: t.name || event.title, places: t.places, times: t.times.map(({ start, end, open, n }) => ({ start, end, open, n })) })) };
  const head = event.finished ? 'It has finished' : draft ? 'Check it, then open' : !event.is_open ? 'Bookings are paused' : !event.canBook ? 'It has started' : event.left === 0 ? 'You are full' : event.booked ? 'Going nicely' : 'Bookings are open';
  const about = String(aboutText(event.about)) !== '';
  const over = draft && many && warnings(event.capacity, event.tickets.flatMap((t) => t.times.map((time) => ({ ...time, n: t.places })))).find((w) => w.kind === 'over');
  const toCheck = [
    over && ['Tickets could overfill the room', `Up to ${people(over.total)} at ${when(over.start)}. Bookings stop at ${event.capacity}.`, '#room'],
    clash && ['Venue times clash', clash.text, `${base}/venue`],
    !about && ['Nothing for guests to read yet', 'Such as when doors open, parking or access.', `${base}/edit#guests`],
    !event.contact && ['Guests can\'t reach you', 'Add a phone number or email. It only shows on tickets.', `${base}/edit#guests`],
  ].filter(Boolean);
  return page(event.title, html`<main class="screen dash">
<header class="band ${look.id}"><div class="split"><a href="/">All events</a>${art(look, 'small')}</div><span class="stack tight">${draft && html`<strong class="tag">Draft</strong>`}<h1>${event.title}</h1></span><strong>${head}</strong><span>${summary(event.loads)}, ${event.place}</span></header>
<div class="pad panels">
${problem(error)}${notice && html`<p class="note wide" role="status">${notice}</p>`}
${draft ? html`<section class="panel stack tight wide" id="check"><h2>Before you open</h2><p class="soft">Nobody can see or book this yet.</p>
${toCheck.length > 0 ? html`<ul class="list">${toCheck.map(([title, text, href]) => html`<li><a class="row" href="${href}"><span><strong>${title}</strong><small>${text}</small></span><span aria-hidden="true">›</span></a></li>`)}</ul><p class="soft">These are suggestions. You can open without them.</p>` : html`<p>Everything looks ready.</p>`}
<a class="button" href="${base}/preview">See what guests will see</a></section>`
    : html`${panel('bookings', 'Bookings', '', html`<div class="split"><strong class="huge">${event.booked}</strong><span class="soft">${many ? 'places booked' : `of ${places(event.tickets[0].places)} taken`}</span></div>${!many && html`<progress max="${event.tickets[0].places}" value="${event.booked}" aria-label="Places taken"></progress>`}
${!event.finished && html`<form method="post" action="${base}/open"><input type="hidden" name="open" value="${event.is_open ? 0 : 1}"><button class="button">${event.is_open ? 'Pause bookings' : 'Open bookings again'}</button></form>`}`)}
${panel('share', 'Share', '', html`<strong>For guests</strong><span class="soft">Anyone with this link can book.</span>${copyBox('Link for guests', links.guest)}<a href="${links.guest}">See what guests see</a>
<strong>For the door</strong><span class="soft">It only opens the guest list.</span>${copyBox('Link for the door', links.door)}<a href="${links.door}">Open the door list</a>`)}`}
${panel('tickets', 'Tickets and times', `${base}/edit`, html`<div class="sides"><ul class="list">${event.tickets.map((t, i) => html`<li class="row"><i class="dot" data-dot="${i}"></i><span><strong>${t.name || event.title}</strong><small>${summary(t.times)}</small></span><span>${draft ? places(t.places) : `${t.booked} of ${t.places}`}</span></li>`)}</ul>
${roomPanel({ plan })}</div>`, 'wide')}
${panel('venue', 'Venue', `${base}/venue`, html`<dl class="facts">${fact('Where', event.place)}${fact('Fits', people(event.capacity))}${(place.get_in || place.out_by) && fact('Access', [place.get_in && `from ${clock(`2000-01-01T${place.get_in}`)}`, place.out_by && `out by ${clock(`2000-01-01T${place.out_by}`)}`].filter(Boolean).join(', '))}${(place.person || place.reach) && fact('Contact', html`${place.person} ${contactLink(place.reach)}`)}</dl>
${clash && html`<p class="warn">${clash.text}</p>`}
${place.tasks.length > 0 && html`<strong>To sort out: ${sorted} of ${place.tasks.length} done</strong>`}${next.length > 0 && html`<ul class="list">${next.map((t) => html`<li><form method="post" action="${base}/task" class="task"><input type="hidden" name="id" value="${t.id}"><input type="hidden" name="from" value="dashboard"><button class="check" name="done" value="1" role="checkbox" aria-checked="false"><i aria-hidden="true"></i><span>${t.text}</span></button></form></li>`)}</ul>`}
${place.tasks.length - sorted > next.length && html`<a href="${base}/venue#tasks">See all ${place.tasks.length}</a>`}`)}
${panel('info', 'For your guests', `${base}/edit#guests`, html`<dl class="facts">${fact('Before they book', about ? aboutText(event.about) : 'Nothing added')}${fact('Questions', event.questions.length ? event.questions.map((q) => html`<span class="line-item">${q.text}</span>`) : 'None')}${fact('On their ticket', [event.contact && 'your contact', event.after_info && 'private details'].filter(Boolean).join(' and ') || 'Nothing added')}</dl>`)}
${!draft && html`<section class="panel stack tight wide" id="guests"><h2>Who is coming</h2>${guests.length === 0 ? html`<p class="soft">Your first booking will show up here.</p>` : html`<ul class="list">${guests.map((g) => html`<li class="row"><span><strong>${g.name}</strong>${answerLines(g.answers)}${many && html`<small>${ticketName(event, g.ticket_id)}</small>`}</span><span>${people(g.size)}</span></li>`)}</ul>`}</section>`}
<section class="note stack tight wide"><strong>Keep this page's link safe</strong><span>Anyone who has it can change this event. To open all your events on another device, use the link on the <a href="/#devices">start page</a>.</span>${copyBox('Your private link', links.manage)}</section>
</div>
${draft && html`<footer class="foot"><form method="post" action="${base}/open" data-once><input type="hidden" name="open" value="1"><button class="main">Open bookings</button></form></footer>`}
</main>`, { script: 'manage' });
}

/** The way in to the demo. Nothing real is checked, so there is no password to type. */
export const login = ({ online, ended, busy } = {}) => page('Log in', html`<main class="stack">
${brand}
${ended && html`<p class="warn"><strong>That demo has ended.</strong> Demos are wiped after 7 days. Log in to start a new one.</p>`}${busy && problem('Too many demos were started from here. Wait a minute and try again.')}
<h1>Who are you today?</h1>
<p class="soft">This is a pretend login, so there's no password. You can swap sides whenever you like.</p>
<div class="logins">
${[['guest', 'free', 'Guest', 'Find something to go to, book your places and keep your tickets together.'], ['organiser', 'trivia', 'Organiser', 'Put on an event, see who is coming and let people in at the door.']].map(([side, look, name, what]) => html`<form method="post" action="/login" class="login ${look}" data-once><input type="hidden" name="side" value="${side}"><div class="split"><h2>${name}</h2>${art(templateById(look))}</div><p>${what}</p><button class="main">Log in as ${side === 'guest' ? 'a guest' : 'an organiser'}</button></form>`)}
</div>
<p class="soft">Both sides share the same events, so what you book as a guest shows up for the organiser.</p>
${online && html`<p class="soft">You get your own copy of the demo. It's free events only for now, and nothing is emailed.</p>`}
</main>`, { tone: 'wide' });

const SIDES = { guest: [['/', "What's on"], ['/tickets', 'Your tickets']], organiser: [['/', 'Your events']] };
/** The bar across the top of the demo once someone has picked a side. */
export const sideNav = (side, path) => html`<nav class="side" aria-label="${side === 'guest' ? 'Guest' : 'Organiser'}"><a class="brand" href="/"><img src="/icon.svg" alt="Front Left" width="32" height="32"><span>${side === 'guest' ? 'Guest' : 'Organiser'}</span></a>${SIDES[side].map(([to, name]) => html`<a href="${to}" ${to === path ? html`aria-current="page"` : ''}>${name}</a>`)}<form method="post" action="/logout"><button>Log out</button></form></nav>`;

const show = (event, href, extra) => html`<a class="show ${lookOf(event).id}" href="${href}">${art(lookOf(event))}<span><strong>${event.title}</strong><small>${summary(event.loads)}</small><small>${event.place}</small><b>${extra}</b></span></a>`;

export const whatsOn = ({ person, events }) => page("What's on", html`<main class="stack">
<h1>What's on, ${person.name}?</h1>
${events.length > 0 ? html`<div class="stack tight">${events.map((e) => show(e, `/e/${e.slug}`, e.left < 1 ? 'Full' : e.left <= 10 ? `${places(e.left)} left` : 'Free'))}</div>` : html`<p class="note">Nothing is open for bookings right now.</p>`}
</main>`);

export function yourTickets({ tickets }) {
  const past = tickets.filter((b) => b.event.finished);
  const coming = tickets.filter((b) => !b.event.finished);
  const row = (b) => show(b.event, `/t/${b.token}`, people(b.size));
  return page('Your tickets', html`<main class="stack">
<h1>Your tickets</h1>
${coming.length > 0 ? html`<div class="stack tight">${coming.map(row)}</div>` : html`<p class="note">No tickets yet. <a href="/">See what's on</a></p>`}
${past.length > 0 && html`<section class="stack tight"><h2>Where you've been</h2>${past.map(row)}</section>`}
</main>`);
}

export const notYet = () => page('Not open yet', html`<main class="stack"><h1>Bookings aren't open yet</h1><p>The organiser is still getting this one ready. Try the link again later.</p>${brand}</main>`);

function ticketName(event, id) {
  const t = event.tickets.find((ticket) => ticket.id === id);
  if (!t) return '';
  // Two nights can share a name, so then the date tells them apart.
  const shared = event.tickets.some((other) => other !== t && other.name === t.name);
  const time = t.times.length > 1 ? `All of ${summary(t.times)}` : spanText(t.times[0]);
  return !t.name ? time : shared ? `${t.name}, ${time}` : t.name;
}
const copyBox = (label, link) => html`<div class="copy"><input readonly value="${link}" aria-label="${label}"><button type="button" data-copy>Copy</button></div>`;

/** preview is the dashboard to go back to. It shows the same page, but nothing can be booked from it. */
export function eventPage({ event, values, error, key, preview, person }) {
  const look = lookOf(event);
  const most = Math.max(1, Math.min(MAX_PARTY, event.left));
  const many = event.tickets.length > 1;
  const [only] = event.tickets;
  const canPick = (t) => t.canBook && t.left > 0;
  const closed = event.finished ? 'This event has finished.' : !event.is_open ? 'Bookings are paused right now.' : !event.canBook ? 'This event has started, so online bookings are closed.' : event.left < 1 ? 'Sorry, this one is full.' : '';
  return page(event.title, html`${preview ? html`<main class="screen"><p class="preview"><strong>Preview.</strong> This is what guests ${event.draft ? 'will' : ''} see. <a href="${preview}">Back to dashboard</a></p>` : html`<form method="post" action="/e/${event.slug}/book" class="screen" data-once>`}
<header class="band ${look.id}">${art(look, 'wide')}<h1 class="poster">${event.title}</h1><strong>${summary(event.loads)}<br>${event.place}</strong></header>
<div class="stack pad">
${problem(error)}
${aboutText(event.about)}
${!many && only.times.length > 1 && html`<section class="stack tight"><h2>You come to all of these</h2><ul class="list">${only.times.map((t) => html`<li>${spanText(t)}</li>`)}</ul></section>`}
${!closed && (event.after_info || event.contact) && html`<p class="soft">More details will be on your ticket.</p>`}
${closed ? html`<p class="note"><strong>${closed}</strong></p>` : html`
${many && html`<fieldset class="choices"><legend><h2>Pick one</h2></legend>${event.tickets.map((t) => html`<label class="choice"><input type="radio" name="ticket" value="${t.id}" data-left="${Math.min(MAX_PARTY, t.left)}" required ${canPick(t) ? '' : html`disabled`} ${String(t.id) === String(values.ticket) && canPick(t) ? html`checked` : ''}><span>${t.name && html`<strong>${t.name}</strong>`}${t.times.map((time) => (t.name ? html`<small>${spanText(time)}</small>` : html`<strong>${spanText(time)}</strong>`))}</span><small>${!t.canBook ? 'Closed' : t.left < 1 ? 'Full' : t.left <= 10 ? `${t.left} left` : ''}</small></label>`)}</fieldset>`}
${!many && only.name && only.name !== event.title && html`<strong>${only.name}</strong>`}
<div class="split"><label for="size"><strong class="price">Free</strong> How many of you?</label><span class="stepper"><button type="button" data-step="-1" data-for="size" aria-label="One fewer">−</button><input id="size" name="size" type="number" inputmode="numeric" min="1" max="${most}" value="${Math.min(values.size, most)}" required><button type="button" data-step="1" data-for="size" aria-label="One more">+</button></span></div>
${!many && event.left <= 10 && html`<p class="soft">${places(event.left)} left.</p>`}
<div class="stack tight"><label for="name"><strong>Your name</strong></label><input class="field" id="name" name="name" value="${values.name}" autocomplete="name" maxlength="80" required></div>
${event.questions.map((q) => html`<div class="stack tight"><label for="answer_${q.id}"><strong>${q.text}</strong>${!q.required && html` <span class="soft">(optional)</span>`}</label><input class="field" id="answer_${q.id}" name="answer_${q.id}" value="${values.answers[q.id]}" maxlength="200" ${q.required ? html`required` : ''}></div>`)}
<p class="soft">${person ? '' : 'No account and no mailing list. '}Only the organiser and their helpers see your name${event.questions.length > 0 ? ' and answers' : ''}.</p>
<input type="hidden" name="key" value="${key}">`}
${preview && html`<section class="note stack tight"><h2>After they book</h2>${event.after_info || event.contact ? html`<span class="soft">This only shows on their ticket.</span>${aboutText(event.after_info)}${event.contact && html`<p>Questions? Contact the organiser: <strong>${contactLink(event.contact)}</strong></p>`}` : html`<span>Nothing extra shows on their ticket yet.</span>`}</section>`}
</div>
<div class="pad">${brand}</div>
${preview ? html`<footer class="foot"><a class="button" href="${preview}">Back to dashboard</a></footer></main>` : html`${!closed && html`<footer class="foot"><button class="main">Book my place</button></footer>`}</form>`}`);
}

export function ticket({ booking, error, link, kept }) {
  const { event } = booking;
  const look = lookOf(event);
  if (booking.size === 0) return page('Handed back', html`<main class="stack"><h1>All sorted, ${booking.name}</h1><p>Your places at ${event.title} are free for someone else. Thanks for letting them know.</p>${event.canBook && event.left > 0 && html`<a class="button" href="/e/${event.slug}">Book again</a>`}</main>`, { tone: look.id });
  return page(`Your ticket, ${event.title}`, html`<main class="stack">
<h1>You're in, ${booking.name}</h1>
${problem(error)}
<section class="ticket"><strong class="huge">${people(booking.size)}</strong>${booking.answers.map((a) => html`<span>${booking.answers.length > 1 ? `${a.text}: ` : ''}${a.answer}</span>`)}<hr><h2>${event.title}</h2>${booking.ticket?.name && booking.ticket.name !== event.title && html`<strong>${booking.ticket.name}</strong>`}${(booking.ticket?.times ?? []).map((t) => html`<span>${spanText(t)}</span>`)}<span>${event.place}</span></section>
<p>At the door, just say your name.</p>
${(event.after_info || event.contact) && html`<section class="note stack tight"><h2>For people who are coming</h2>${aboutText(event.after_info)}${event.contact && html`<p>Questions? Contact the organiser: <strong>${contactLink(event.contact)}</strong></p>`}</section>`}
${aboutText(event.about)}
<div class="stack tight">${kept ? html`<strong>This is saved in <a href="/tickets">your tickets</a></strong><span>To show it on another phone, use this link.</span>` : html`<strong>Save this page to change your booking</strong><span>We don't send emails yet, so this link is your ticket.</span>`}${copyBox('Your ticket link', link)}</div>
${booking.arrived === 0 && html`<details class="note"><summary>Can't come?</summary><form method="post" action="/t/${booking.token}/handback" class="stack tight" data-once><input type="hidden" name="from" value="${booking.size}">
${booking.size > 1 ? html`<label for="count">How many places are you handing back?</label><select class="field" id="count" name="count">${Array.from({ length: booking.size }, (_, i) => booking.size - i).map((n) => html`<option value="${n}">${n === booking.size ? `All ${n}` : n}</option>`)}</select>` : html`<input type="hidden" name="count" value="1"><span>This frees your place for someone else.</span>`}
<button class="button">Hand back</button></form></details>`}
${brand}
</main>`, { tone: look.id });
}

/** What the venue or a caterer needs to know. Never includes names. */
function numbersFor(event, now) {
  const sessions = new Map();
  for (const l of event.loads) sessions.set(spanText(l), (sessions.get(spanText(l)) ?? 0) + l.n);
  const lines = [...sessions].map(([time, n]) => `${time}: ${people(n)} booked`);
  if (sessions.size > 1) lines.push(`Most at once: ${people(peak(event.loads))}`);
  return `${event.title}, ${event.place}\n${lines.join('\n')}\nRoom limit: ${event.capacity}\nAs of ${when(now)}`;
}

export function venue({ event, venue: v, guests, now, places: mine, saved, tell, error }) {
  const known = mine.find((p) => p.id === v.place_id) ?? mine.find((p) => p.name.toLowerCase() === event.place.toLowerCase());
  const look = lookOf(event);
  const base = `/m/${event.manage_token}`;
  const have = new Set(v.tasks.map((t) => t.text.toLowerCase()));
  const ideas = [...new Set([...look.tasks, ...commonTasks])].filter((t) => !have.has(t.toLowerCase()));
  const asked = event.questions.map((q) => ({ text: q.text, answers: guests.flatMap((g) => g.answers.filter((a) => a.text === q.text).map((a) => a.answer)) })).filter((q) => q.answers.length > 0);
  const done = v.tasks.filter((t) => t.done).length;
  return page(`Venue, ${event.title}`, html`<main class="screen">
<header class="band ${look.id}"><div class="split"><a href="${base}">Back to dashboard</a>${art(look, 'small')}</div><h1>Venue</h1><span>${event.title}. Guests only see where it is.</span></header>
<div class="stack pad">
${problem(error)}${saved && html`<p class="note" role="status">${saved === 'place' ? 'Saved. Next time, pick it from Saved venues, next to where the event is.' : 'Saved.'}</p>`}${tell && html`<p class="warn">${tell}</p>`}
<section class="stack tight" id="tasks"><div class="split"><h2>To sort out</h2>${v.tasks.length > 0 && html`<span class="soft" role="status">${done} of ${v.tasks.length} sorted</span>`}</div>
<p class="problem" id="task-trouble" role="alert" hidden></p>
<ul class="list">${v.tasks.map((t) => html`<li><form method="post" action="${base}/task" class="task" data-task><input type="hidden" name="id" value="${t.id}"><button class="check" name="done" value="${t.done ? 0 : 1}" role="checkbox" aria-checked="${t.done ? 'true' : 'false'}" data-key="done-${t.id}"><i aria-hidden="true"></i><span>${t.text}</span></button><button class="cross" name="remove" value="1" aria-label="Remove ${t.text}">×</button></form></li>`)}</ul>
<form method="post" action="${base}/task" class="add" data-task><label for="add" class="hidden">Something else to sort out</label><input class="field" id="add" name="add" maxlength="100" placeholder="Something else" required data-key="add"><button class="button">Add</button></form>
${ideas.length > 0 && html`<form method="post" action="${base}/task" class="chips" data-task aria-label="Ideas">${ideas.map((t) => html`<button name="add" value="${t}">${t}</button>`)}</form>`}</section>
<form method="post" action="${base}/venue" id="venue-form" class="stack" data-once data-spans="${JSON.stringify(event.loads.map(({ start, end, open }) => ({ start, end, open })))}">
<section class="stack tight"><h2>Where it is</h2>
<label for="place"><strong>Location</strong></label><input class="field" id="place" name="place" value="${v.place ?? event.place}" maxlength="120" required>
<div class="split"><label for="capacity"><strong>How many people fit at once?</strong></label><span class="stepper"><button type="button" data-step="-1" data-for="capacity" aria-label="Fewer places">−</button><input id="capacity" name="capacity" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${v.capacity ?? event.capacity}" required><button type="button" data-step="1" data-for="capacity" aria-label="More places">+</button></span></div>
${mine.length > 0 && html`<a href="${base}/edit">Switch to a saved venue</a>`}</section>
<section class="stack tight"><h2>Your times</h2><p class="soft">${new Set(event.loads.map((l) => l.start.slice(0, 10))).size > 1 ? 'We use the same times for every day.' : 'We check these against your event.'}</p>
<div class="pair-times"><label><span>Get in from</span><input class="field" type="time" id="get_in" name="get_in" value="${v.get_in}"></label><label><span>Out by</span><input class="field" type="time" id="out_by" name="out_by" value="${v.out_by}"></label></div>
<ul class="notes" id="access" aria-live="polite">${accessNotes(event.loads, v.get_in, v.out_by).map((n) => html`<li class="${n.bad ? '' : 'fine'}">${n.text}</li>`)}</ul></section>
<section class="stack tight"><h2>Who to call</h2>
<label for="person"><strong>Name</strong></label><input class="field" id="person" name="person" value="${v.person}" maxlength="80" placeholder="Hall manager">
<label for="reach"><strong>Phone or email</strong></label><input class="field" id="reach" name="reach" value="${v.reach}" maxlength="100">${v.reach && !error && html`<span>${contactLink(v.reach)}</span>`}
<label for="notes"><strong>Notes</strong></label><textarea class="field" id="notes" name="notes" rows="3" maxlength="1000" placeholder="Where the keys are, how the alarm works">${v.notes}</textarea></section>
<div class="note"><label class="tick"><input type="checkbox" name="remember" value="1" checked><span><strong>Save this venue for next time</strong></span></label><p class="soft">Keeps the room limit, times, contact, things you added to the list, and your parking, access and address details. ${known && html`<a href="/p/${known.token}">See what's saved</a>`}</p></div></form>
<section class="stack tight" id="numbers" data-questions="${JSON.stringify(asked)}"><h2>Numbers to pass on</h2><p class="soft">For the venue or caterer. Names are never included.</p>
${asked.map((q, i) => html`<label class="tick"><input type="checkbox" data-include="${i}"><span>Add answers to "${q.text}"</span></label>`)}
<textarea class="field" id="numbers-text" rows="6" readonly aria-label="Numbers to pass on">${numbersFor(event, now)}</textarea><button type="button" class="button" data-copy>Copy</button></section>
</div>
<footer class="foot"><button class="main" form="venue-form">Save venue</button></footer>
</main>`, { script: 'venue' });
}

export function place({ place: p, saved, error }) {
  const text = (name, label, value, more = '') => html`<div class="stack tight"><label for="${name}"><strong>${label}</strong></label><input class="field" id="${name}" name="${name}" value="${value}" ${more}></div>`;
  const area = (name, label, value, hint) => html`<div class="stack tight"><label for="${name}"><strong>${label}</strong>${hint && html`<small>${hint}</small>`}</label><textarea class="field" id="${name}" name="${name}" rows="3" maxlength="1000">${value}</textarea></div>`;
  return page(`${p.name}, saved venue`, html`<main class="screen"><form method="post" action="/p/${p.token}" class="stack pad" id="place-form" data-once>
<a href="/">Back to the start</a><h1>Saved venue</h1><p class="soft">Used to fill in new events. Events you've already made don't change.</p>
${problem(error)}${saved && html`<p class="note" role="status">Saved.</p>`}
${text('name', 'Name', p.name, html`maxlength="120" required`)}
${text('capacity', 'How many people fit at once', p.capacity, html`type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" required`)}
<div class="pair-times"><label><span>Get in from</span><input class="field" type="time" name="get_in" value="${p.get_in}"></label><label><span>Out by</span><input class="field" type="time" name="out_by" value="${p.out_by}"></label></div>
${text('person', 'Who to call', p.person, html`maxlength="80"`)}
${text('reach', 'Phone or email', p.reach, html`maxlength="100"`)}
${area('notes', 'Private notes', p.notes)}
${area('about', 'For guests, before they book', p.about, 'Such as Parking and Access')}
${area('after_info', 'For guests, on their ticket', p.after_info, 'Such as Full address and Getting in')}
${area('tasks', 'Always sort out here', p.tasks.join('\n'), 'One on each line')}
</form><div class="pad"><details class="note"><summary>Remove this venue</summary><form method="post" action="/p/${p.token}/remove" class="stack tight"><span>This can't be undone. Your events stay as they are.</span><button class="button">Remove it</button></form></details></div>
<footer class="foot"><button class="main" form="place-form">Save venue</button></footer></main>`);
}

export const door = (event) => page(`Door, ${event.title}`, html`<main class="screen" id="door">
<header class="band dark"><div class="split"><h1>${event.title}</h1><span class="count"><strong id="inside">0</strong> of <span id="all">0</span> in</span></div>
<div class="days" id="sessions" role="group" aria-label="Date and time" hidden></div>
<label for="find" class="hidden">Find a name or team</label><input class="field" id="find" type="search" placeholder="Find a name or team" autocomplete="off">
<p id="trouble" class="problem" role="alert" hidden></p></header>
<ul class="list guests" id="guests"></ul>
<p class="pad" id="nobody" hidden></p>
<footer class="foot stack tight" id="walkins"></footer>
<noscript><p class="problem">The door list needs JavaScript turned on.</p></noscript>
</main>`, { script: 'door' });

export const message = (title, text) => page(title, html`<main class="stack"><h1>${title}</h1><p>${text}</p><a class="button" href="/">Go to the start</a></main>`);
