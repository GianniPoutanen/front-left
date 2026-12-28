import { html } from './html.js';
import { templates, templateById, beforePrompts, afterPrompts, infoLabels, readyQuestions, commonTasks, accessIdeas, placeLabels } from './templates.js';
import { FORGET_DAYS, MAX_PARTY, MAX_CAPACITY, MAX_QUESTIONS, PAY_MINUTES } from './store.js';

import { MAX_TIMETABLES, REPEATS, dayName, dayOf, daysOf, entryTime, strays } from './timetables.js';
import { accessNotes, areasText, clock, holdsText, peak, pools, spanText, summary, warnings, when } from '../public/schedule.js';

const people = (n) => (n === 1 ? '1 person' : `${n} people`);
const places = (n) => (n === 1 ? '1 place' : `${n} places`);
const dollars = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const price = (t) => (t.cents ? dollars(t.cents) : 'Free');
/** The cheapest way in. */
const priceFrom = (event) => { const all = [...new Set(event.tickets.map((t) => t.cents))].sort((a, b) => a - b); return all.length > 1 ? (all[0] ? `From ${dollars(all[0])}` : `Free or ${dollars(all[1])}`) : price(event.tickets[0]); };
const lookOf = (event) => templateById(event.template) ?? templateById('blank');

const art = (t, size = '') => html`<svg class="art ${size}" viewBox="0 0 120 120" aria-hidden="true"><path d="${t.art[0]}" fill="#2b1022"/><path d="${t.art[1]}" fill="#fff"/><path d="${t.art[2]}" fill="#d63a24"/></svg>`;
const brand = html`<p class="brand"><img src="/icon-app.png" alt="" width="32" height="32">Front Left</p>`;
const problem = (message) => message && html`<p class="problem" role="alert">${message}</p>`;

function page(title, body, { tone = '', script = 'app' } = {}) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Front Left</title>
<link rel="icon" href="/icon-app.png" type="image/png">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;600;700&family=Gabarito:wght@700;800&display=swap">
<link rel="stylesheet" href="/style.css">
<script type="module" src="/${script}.js"></script>
</head>
<body class="${tone}">${body}</body>
</html>`;
}

const firstStart = (e) => e.loads.map((l) => l.start).sort()[0];
const soonest = (a, b) => (firstStart(a) < firstStart(b) ? -1 : 1);
/** An event as a coloured card. extra is the line in bold. */
const show = (event, href, extra) => html`<a class="show ${lookOf(event).id}" href="${href}">${art(lookOf(event))}<span><strong>${event.title}</strong><small>${summary(event.loads)}</small><small>${event.place}</small><b>${extra}</b></span></a>`;
/** Where an event is up to, for its organiser. */
function progress(e) {
  if (e.draft) return html`<span class="tag">Draft</span> Not open yet`;
  const booked = `${e.booked} booked`;
  if (e.finished) return booked;
  if (!e.is_open) return `${booked}, bookings paused`;
  if (!e.canBook) return `Under way, ${booked}`;
  return e.left < 1 ? `${booked}, full` : e.left <= 10 ? `${booked}, ${places(e.left)} left` : booked;
}
const eventCard = (e) => show(e, `/m/${e.manage_token}`, progress(e));
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const holdings = ({ events, places: p }) => [events && count(events, 'event'), p && count(p, 'saved venue')].filter(Boolean).join(' and ') || 'nothing yet';

const savedVenues = (places) => html`<section class="stack tight" id="venues"><h2>Your saved venues</h2>
${places.length > 0 ? places.map((p) => html`<a class="row" href="/p/${p.token}"><span><strong>${p.name}</strong><small>Fits ${p.capacity}${p.areas.length > 1 && html`: ${areasText(p.areas)}`}</small></span><span>Edit</span></a>`) : html`<p class="soft">Save a place you use often, then pick it for any event.</p>`}
<a class="button" href="/new-venue">Add a venue</a></section>`;

export function home({ events, places, link, renewed, account, loose }) {
  const past = events.filter((e) => e.finished).sort((a, b) => soonest(b, a));
  const coming = events.filter((e) => !e.finished).sort(soonest);
  return page('Your events', html`<main class="stack">
${brand}
<div class="split title"><h1>Your events</h1><a class="button" href="/new">New event</a></div>
${loose && html`<form method="post" action="/account/claim" class="note stack tight" data-once><strong>This browser has ${[loose.events && count(loose.events, 'event'), loose.places && count(loose.places, 'saved venue')].filter(Boolean).join(' and ')} that ${loose.events + loose.places === 1 ? "isn't" : "aren't"} in an account</strong><span>Add ${loose.events + loose.places === 1 ? 'it' : 'them'} to yours, and only you can open ${loose.events + loose.places === 1 ? 'it' : 'them'}. Old private links stop working for everyone else.</span><button class="button">Add to my account</button></form>`}
${!account && link && html`<div class="note stack tight"><strong>Protect these with an account</strong><span>Right now, anyone with a private link can open them. With an account, only you can.</span><a class="button" href="/signup">Create an account</a><a href="/login">I have one already</a></div>`}
${coming.length > 0 ? html`<section class="stack tight" aria-label="Upcoming">${coming.map(eventCard)}</section>` : html`<p class="note">Nothing coming up. <a href="/new">Put on ${past.length > 0 ? 'another' : 'your first'} event</a></p>`}
${past.length > 0 && html`<details class="fold"><summary><span class="fold-name"><h2>Past events</h2><small>${count(past.length, 'event')}</small></span></summary><div class="stack tight">${past.map(eventCard)}</div></details>`}
${places.length > 0 && savedVenues(places)}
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

/** Starting an event. The examples are the same form with more of it filled in. */
export function newEvent({ places }) {
  const scratch = templateById('blank');
  const way = (t) => html`<a class="show ${t.id}" href="/new/${t.id}">${art(t)}<span><strong>${t.name}</strong><small>${t.hint}</small></span></a>`;
  return page('New event', html`<main class="stack">
<p class="back"><a href="/">Your events</a></p>
<h1>New event</h1>
${way(scratch)}
<section class="stack tight"><h2>Or start from an example</h2>
<p class="soft">These come with the details filled in. Change anything you like.</p>
${templates.filter((t) => t !== scratch).map(way)}</section>
${savedVenues(places)}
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

/** A question for one kind of ticket. The ones for everybody are on the second page. */
const ticketQuestion = (q, i, k) => html`<fieldset class="stack tight ticket-question" data-ticket-question><legend class="hidden">Question for this ticket</legend><input type="hidden" data-ask="id" name="t${i}_q${k}_id" value="${q.id}">
<div class="split"><label class="grow"><span>Question for this ticket</span><input class="field" data-ask="text" name="t${i}_q${k}_text" value="${q.text}" maxlength="100" placeholder="What would you like to know?" required></label><button type="button" class="cross" data-tool="drop-question" aria-label="Remove this question">×</button></div>
<label class="tick"><input type="checkbox" data-ask="required" name="t${i}_q${k}_required" value="1" ${q.required ? html`checked` : ''}><span>They must answer</span></label>
<label class="tick"><input type="checkbox" data-ask="door" name="t${i}_q${k}_door" value="1" ${q.door ? html`checked` : ''}><span>Show the answer on the door list</span></label></fieldset>`;

const ticketCard = (ticket, i, areas = []) => html`<fieldset class="card" data-ticket><legend class="hidden">Ticket</legend><input type="hidden" data-field="ticket-id" name="t${i}_id" value="${ticket.id}">
<div class="pair-fields"><label><span>Ticket name</span><input class="field" data-field="name" name="t${i}_name" value="${ticket.name}" maxlength="80" placeholder="Early session, Balcony"></label><label class="many"><span>Places</span><input class="field" data-field="places" name="t${i}_places" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${ticket.places}"></label></div>
<label><span>Price each, in dollars</span><input class="field price-each" data-field="price" name="t${i}_price" inputmode="decimal" value="${ticket.price ?? (ticket.cents ? (ticket.cents / 100).toFixed(ticket.cents % 100 ? 2 : 0) : '')}" maxlength="9" placeholder="Free"></label>
<label class="area"><span>Area</span><select class="field" data-field="area" name="t${i}_area"><option value="">Pick an area</option>${areas.map((a) => html`<option value="${a.name}" ${a.name === ticket.area && html`selected`}>${a.name} (fits ${a.capacity})</option>`)}</select></label>
${ticket.times.map((time, j) => timeRow(time, i, j))}
<p class="soft all-dates">Guests with this ticket come to all of these.</p>
<div class="right"><button type="button" class="button" data-add="time">Add a date or time</button></div>
<div class="ticket-info" data-info ${!ticket.info && html`hidden`}><label class="grow"><span>Description</span><textarea class="field" data-field="info" name="t${i}_info" rows="2" maxlength="500" placeholder="Seated, up one flight of stairs">${ticket.info}</textarea></label><button type="button" class="cross" data-tool="drop-info" aria-label="Remove the description">×</button></div>
<div class="stack tight" data-asks>${(ticket.questions ?? []).map((q, k) => ticketQuestion(q, i, k))}</div>
<div class="chips many" role="group" aria-label="Add to this ticket"><button type="button" data-tool="info">Add a description</button><button type="button" data-tool="question">Add a question</button></div>
<div class="links many"><button type="button" class="link" data-tool="duplicate">Duplicate</button><button type="button" class="link" data-tool="copy">Copy</button><button type="button" class="link" data-remove="ticket">Remove</button></div>
<div class="paste many" data-paste="other" hidden><button type="button" class="button" data-tool="paste-places">Paste places</button><button type="button" class="button" data-tool="paste-times">Paste times</button><button type="button" class="button" data-tool="paste-questions">Paste questions</button></div>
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
const timeFields = (tickets, areas) => html`<div id="tickets" class="stack tight ${areas.length ? '' : 'no-areas'}">${tickets.map((t, i) => ticketCard(t, i, areas))}</div>`;

const questionRow = (q, i) => html`<fieldset class="card" data-question><legend class="hidden">Question</legend><input type="hidden" data-field="id" name="q${i}_id" value="${q.id}">
<label><span>Question</span><input class="field" data-field="text" name="q${i}_text" value="${q.text}" maxlength="100" placeholder="What would you like to know?" required></label>
<label class="tick"><input type="checkbox" data-field="required" name="q${i}_required" value="1" ${q.required ? html`checked` : ''}><span>They must answer</span></label>
<label class="tick"><input type="checkbox" data-field="door" name="q${i}_door" value="1" ${q.door ? html`checked` : ''}><span>Show the answer on the door list</span></label>
<div class="links"><button type="button" class="link" data-remove-question>Remove</button></div></fieldset>`;

const wholeLines = (target, lines) => html`<div class="chips" data-prompts="${target}" role="group" aria-label="Ideas" hidden>${lines.map((t) => html`<button type="button" data-line="${t}">${t}</button>`)}</div>`;
/** Any list that is added to one piece at a time. public/rows.js makes the buttons work. */
const rowList = (id, prefix, items, row, add) => html`<div id="${id}" data-rows="${prefix}" class="stack tight">${items.map(row)}</div><template id="${id}-row">${row({}, 0)}</template><button type="button" class="button" data-add-row="${id}" hidden>${add}</button>`;
const contactRow = (c, i) => html`<div class="card" data-contact><div class="split"><label class="grow"><span>What for</span><input class="field" data-part="job" name="c${i}_job" value="${c.job}" maxlength="60" placeholder="Bookings, sound, emergencies"></label><button type="button" class="cross" data-remove-row aria-label="Remove this contact">×</button></div>
<label><span>Name</span><input class="field" data-part="person" name="c${i}_person" value="${c.person}" maxlength="80"></label><label><span>Phone or email</span><input class="field" data-part="reach" name="c${i}_reach" value="${c.reach}" maxlength="100"></label></div>`;
const holdRow = (areas, prefix) => (h, i) => html`<div class="hold-row"><label><span>Held for</span><input class="field" data-part="what" ${prefix && html`name="${prefix}${i}_what"`} value="${h.what}" maxlength="60" placeholder="Crew, wheelchair spaces" required></label><label><span>Places</span><input class="field" data-part="places" ${prefix && html`name="${prefix}${i}_places"`} type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${h.places}" required></label><button type="button" class="cross" data-remove-row aria-label="Stop holding these">×</button>
<label class="area"><span>Area</span><select class="field" data-part="area" ${prefix && html`name="${prefix}${i}_area"`}><option value="">Pick an area</option>${areas.map((a) => html`<option value="${a.name}" ${a.name === h.area && html`selected`}>${a.name}</option>`)}</select></label>${!prefix && html`<input type="hidden" data-part="id" value="${h.id}">`}</div>`;
const holdRows = (holds, areas, prefix = '') => html`<div id="holding" class="stack tight ${areas.length ? '' : 'no-areas'}">${rowList('hold-list', prefix, holds, holdRow(areas, prefix), 'Hold places back')}</div>`;

const promptChips = (target, prompts) => html`<div class="chips" data-prompts="${target}" role="group" aria-label="Add a line about" hidden>${prompts.map((p) => html`<button type="button" data-prompt="${p}">${p}</button>`)}</div>`;
const section = (id, title, body, open = false) => html`<details class="fold" id="fold-${id}" ${open && html`open`}><summary><span class="fold-name"><h2>${title}</h2><small data-summary></small></span></summary><div class="stack tight">${body}</div></details>`;

/** Two pages in one form. Page 1 is only about tickets and room, page 2 is what guests read and answer. */
export function eventForm({ template, values, action, submit, back, error, start = 'tickets', editing = false, places = [] }) {
  const questions = values.questions ?? [];
  const areas = values.areas?.length > 1 ? values.areas : [];
  return page(editing ? 'Edit event' : 'New event', html`<form method="post" action="${action}" class="screen" id="event-form" data-once data-start="${start}" ${editing && html`data-editing`}>
<header class="band ${template.id}">
<div class="split"><a href="${back.href}" id="back">${back.label}</a><button type="button" class="link" id="to-tickets" hidden>Back to tickets</button>${art(template, 'small')}</div>
${editing ? html`<div class="days" id="pages" role="group" aria-label="Part of the event" hidden><button type="button" data-go="tickets">Tickets</button><button type="button" data-go="guests">For your guests</button></div>` : html`<p id="step" hidden></p>`}
<div data-page="tickets"><h1 class="hidden">${editing ? 'Edit event' : 'Set up tickets'}</h1></div>
${problem(error)}
<div data-page="tickets" class="stack tight"><label for="title" class="hidden">Event name</label><input class="line big" id="title" name="title" value="${values.title}" placeholder="Name your event" maxlength="80" required>
<label for="place">Where</label><div class="where"><input class="line" id="place" name="place" value="${values.place}" placeholder="Bowls club hall" maxlength="120" required>
<select id="saved" name="saved" aria-label="Pick a saved venue" data-editing="${editing ? 'yes' : ''}" data-places="${JSON.stringify(Object.fromEntries(places.map((p) => [p.token, { name: p.name, capacity: p.capacity, areas: JSON.stringify(p.areas.length > 1 ? p.areas : []), holds: JSON.stringify(p.holds), about: p.about, after_info: p.after_info }])))}" hidden><option value="">Saved venues</option>${places.length > 0 ? places.map((p) => html`<option value="${p.token}" ${p.token === values.saved && html`selected`}>${p.name}</option>`) : html`<option disabled>None yet. Add one from the New event page.</option>`}</select></div>
<p id="places-note" role="status"></p></div>
<div data-page="guests"><h1 id="guests-title" tabindex="-1">For your guests</h1><p>All optional. You can change it any time.</p></div>
</header>
<div class="stack pad" data-page="tickets">
<section class="stack tight"><h2>When is it on?</h2>${timeFields(values.tickets, areas)}
<div class="pair-buttons" id="more"><button type="button" class="button" id="add-ticket">Add a ticket type</button><button type="button" class="button" id="duplicate">Duplicate</button></div>
<div class="note stack tight" id="which" hidden><strong>Do guests come to all of them, or pick one?</strong><div class="pair-buttons"><button type="button" class="button" data-which="all">All of them</button><button type="button" class="button" data-which="one">They pick one</button></div></div></section>
<input type="hidden" id="areas" name="areas" value="${JSON.stringify(areas)}"><p class="note" id="area-list" ${!areas.length && html`hidden`}>${areasText(areas)}</p>
<div class="split" id="room-limit" ${areas.length > 0 && html`hidden`}><label for="capacity"><strong>How many people fit at once?</strong><small>Count your helpers too if the room limit does.</small></label><span class="stepper"><button type="button" data-step="-1" data-for="capacity" aria-label="Fewer places">−</button><input id="capacity" name="capacity" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${values.capacity}" required><button type="button" data-step="1" data-for="capacity" aria-label="More places">+</button></span></div>
<section class="stack tight"><h2>Keep some off sale?</h2><p class="soft">For crew, wheelchair spaces or anyone else. Remove one to put its places back on sale.</p>
<input type="hidden" id="holds" name="holds" value="${JSON.stringify(values.holds ?? [])}">${holdRows(values.holds ?? [], areas)}</section>
${roomPanel({ heading: 'Will everyone fit?' })}
</div>
<div class="stack pad" data-page="guests" id="guests-page">
${section('before', 'Before they book', html`<label for="about">Anyone with the link can read this.</label>
${promptChips('about', beforePrompts)}
<textarea class="field" id="about" name="about" rows="6" maxlength="1000" placeholder="Doors open at 6:30. Come with a team or join one.">${values.about}</textarea>`)}
${section('ask', 'Questions', html`<p class="soft">Each question makes booking slower, so only ask what you'll use. One answer for each booking. Everyone gets these. To ask people with one kind of ticket, add the question to that ticket.</p>
<div id="questions" class="stack tight">${questions.map(questionRow)}</div>
<div class="chips" id="ready" role="group" aria-label="Add a question" hidden>${readyQuestions.map((q) => html`<button type="button" data-ready="${q.text}" ${q.door && html`data-door`}>${q.label}</button>`)}<button type="button" data-ready="">Write my own</button></div>
<p class="soft" id="enough" hidden>That's the most you can ask: ${MAX_QUESTIONS}.</p>`, start === 'guests')}
${section('after', 'After they book', html`<p class="soft">Only shown on the ticket. If the address is private, keep "Where" on the first page general, such as the suburb.</p>
<label for="contact"><strong>How can guests reach you?</strong></label><input class="field" id="contact" name="contact" value="${values.contact}" maxlength="100" placeholder="Phone number or email">
<label for="after_info"><strong>Details for people who are coming</strong></label>
${promptChips('after_info', afterPrompts)}
<textarea class="field" id="after_info" name="after_info" rows="5" maxlength="1000" placeholder="Use the side gate. The code is on the sign.">${values.after_info}</textarea>`)}
<template id="ticket-question-row">${ticketQuestion({}, 0, 0)}</template>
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

/** An access list the organiser wrote. Nothing listed means nothing is claimed. */
const accessInfo = (event) => event.access.length > 0 && html`<section class="stack tight"><h2>Access</h2><ul class="list">${event.access.map((a) => html`<li>${a}</li>`)}</ul></section>`;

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

/** The parts of running an event, each with its own page. To add one, move it out of LATER and give it a page. */
const SECTIONS = {
  tickets: 'Tickets & Passes', schedule: 'Calendar & Schedule', venue: 'Venue & Floor Plan', checklist: 'Checklist & Planning',
  access: 'Wristbands & Access', sales: 'Sales & Analytics',
};
const GROUPS = [['Set it up', ['tickets', 'schedule', 'venue', 'checklist']], ['Run it', ['access', 'sales']]];
// In the order we plan to build them.
const LATER = { timeline: 'Timeline & Runsheet', crew: 'Crew & Staff', budget: 'Budget & Costs', comms: 'Team Comms', stage: 'Stage & Production' };
const icon = (id, size) => html`<img src="/icon-${id}.webp" alt="" width="${size}" height="${size}">`;

const sectionHead = (event, id, hint) => html`<header class="band ${lookOf(event).id}"><a href="/m/${event.manage_token}">Back to dashboard</a><div class="section-title">${icon(id, 56)}<span><h1>${SECTIONS[id]}</h1><span>${event.title}</span></span></div>${hint && html`<span>${hint}</span>`}</header>`;
const sectionPage = (event, id, body, script) => page(`${SECTIONS[id]}, ${event.title}`, html`<main class="screen dash">${sectionHead(event, id)}<div class="stack pad">${body}</div></main>`, { script });
const clashIn = (event, place) => accessNotes(event.loads, place.get_in, place.out_by).find((n) => n.bad);
/** The first moment the tickets add up to more than fits, in the room or in one of its areas. */
const overfill = (event) => (event.tickets.length > 1 || event.areas.length > 0) && pools(event.areas, event.capacity, event.tickets, event.holds)
  .flatMap((p) => warnings(p.room, p.tickets.flatMap((t) => t.times.map((time) => ({ ...time, n: t.places })))).map((w) => ({ ...w, name: p.name, room: p.room }))).find((w) => w.kind === 'over');

/** Asks before moving anything, after the event itself has moved. */
function movePanel(base, { key, days, entries }) {
  const answer = (value, body) => html`<form method="post" action="${base}/move" data-once><input type="hidden" name="key" value="${key}"><input type="hidden" name="answer" value="${value}">${body}</form>`;
  return html`<section class="note stack tight wide" id="move"><h2>Your event moved ${count(Math.abs(days), 'day')} ${days > 0 ? 'later' : 'earlier'}. Move your ${entries === 1 ? 'timetable entry' : `${entries} timetable entries`} too?</h2>
<p>Entries keep their own times of day. Jobs that are ticked off will be unticked, because the work has to be done again.</p>
<div class="answers">${answer('move', html`<button class="main">Move them</button>`)}${answer('leave', html`<button class="button">Leave them</button>`)}</div></section>`;
}

export function manage({ event, arrived, venue: place, timetables, move, check, links, notice, error, locked }) {
  const outside = check && !move ? strays(event, timetables).length : 0;
  const late = timetables.flatMap((t) => t.entries).filter((e) => e.late).length;
  const base = `/m/${event.manage_token}`;
  const look = lookOf(event);
  const { draft } = event;
  const many = event.tickets.length > 1;
  const clash = clashIn(event, place);
  const over = draft && overfill(event);
  const head = event.finished ? 'It has finished' : draft ? 'Check it, then open' : !event.is_open ? 'Bookings are paused' : !event.canBook ? 'It has started' : event.left === 0 ? 'You are full' : event.booked ? 'Going nicely' : 'Bookings are open';
  const about = String(aboutText(event.about)) !== '';
  const toCheck = [
    over && [`Tickets could overfill ${over.name || 'the room'}`, `Up to ${people(over.total)} at ${when(over.start)}. Bookings stop at ${over.room}.`, `${base}/tickets`],
    clash && ['Venue times clash', clash.text, `${base}/venue`],
    !about && ['Nothing for guests to read yet', 'Such as when doors open, parking or access.', `${base}/edit#guests`],
    !event.contact && ['Guests can\'t reach you', 'Add a phone number or email. It only shows on tickets.', `${base}/edit#guests`],
  ].filter(Boolean);
  const sorted = place.tasks.filter((t) => t.done).length;
  const status = {
    tickets: many ? `${event.tickets.length} types` : places(event.tickets[0].places),
    schedule: clash ? 'Times clash' : late ? `${late} running late` : timetables.length ? count(timetables.length, 'timetable') : summary(event.loads),
    venue: `${event.place}, fits ${event.capacity}`,
    checklist: place.tasks.length ? `${sorted} of ${place.tasks.length} done` : 'Nothing on it yet',
    access: draft ? 'Ready once you open' : arrived ? `${arrived} let in` : 'Nobody in yet',
    sales: event.booked ? `${event.booked} booked` : 'No bookings yet',
  };
  return page(event.title, html`<main class="screen dash">
<header class="band ${look.id}"><div class="split"><a href="/">All events</a>${art(look, 'small')}</div><span class="stack tight">${draft && html`<strong class="tag">Draft</strong>`}<h1>${event.title}</h1></span><strong>${head}</strong><span>${summary(event.loads)}, ${event.place}</span></header>
<div class="pad panels">
${problem(error)}${notice && html`<p class="note wide" role="status">${notice}</p>`}
${move && movePanel(base, move)}${outside > 0 && html`<div class="warn stack tight wide"><span>${outside === 1 ? '1 timetable entry is' : `${outside} timetable entries are`} outside your event's days.</span><div class="answers"><a class="button" href="${base}/schedule">Calendar &amp; Schedule</a></div></div>`}
${draft ? html`<section class="panel stack tight" id="check"><h2>Before you open</h2><p class="soft">Nobody can see or book this yet.</p>
${toCheck.length > 0 ? html`<ul class="list">${toCheck.map(([title, text, href]) => html`<li><a class="row" href="${href}"><span><strong>${title}</strong><small>${text}</small></span><span aria-hidden="true">›</span></a></li>`)}</ul><p class="soft">These are suggestions. You can open without them.</p>` : html`<p>Everything looks ready.</p>`}</section>`
    : panel('bookings', 'Bookings', '', html`<div class="split"><strong class="huge">${many ? event.booked : event.booked - event.heldBooked}</strong><span class="soft">${many ? 'places booked' : `of ${places(event.tickets[0].places)} taken${event.heldBooked ? `, plus ${event.heldBooked} held` : ''}`}</span></div>${!many && html`<progress max="${event.tickets[0].places}" value="${event.booked - event.heldBooked}" aria-label="Places taken"></progress>`}
${!event.finished && html`<form method="post" action="${base}/open"><input type="hidden" name="open" value="${event.is_open ? 0 : 1}"><button class="button">${event.is_open ? 'Pause bookings' : 'Open bookings again'}</button></form>`}`)}
${panel('info', 'Your event page', `${base}/edit#guests`, html`${draft ? html`<span class="soft">What guests read, what you ask them, and what goes on their ticket.</span><a class="button" href="${base}/preview">See what guests will see</a>` : html`<span class="soft">Anyone with this link can book.</span>${copyBox('Link for guests', links.guest)}<a href="${links.guest}">See what guests see</a>`}`)}
${GROUPS.map(([name, ids]) => html`<section class="stack tight wide"><h2>${name}</h2><div class="sections">${ids.map((id) => html`<a class="section" href="${base}/${id}">${icon(id, 64)}<span><strong>${SECTIONS[id]}</strong><small>${status[id]}</small></span></a>`)}</div></section>`)}
<section class="stack tight wide"><h2>Coming later</h2><ul class="later">${Object.entries(LATER).map(([id, name]) => html`<li>${icon(id, 36)}${name}</li>`)}</ul></section>
<section class="note stack tight wide">${locked ? html`<strong>Only you can open this page</strong><span>You need to be logged in as you, even with the link.</span>` : html`<strong>Keep this page's link safe</strong><span>Anyone who has it can change this event. To open all your events on another device, use the link on the <a href="/#devices">start page</a>.</span>${copyBox('Your private link', links.manage)}`}</section>
</div>
${draft && html`<footer class="foot"><form method="post" action="${base}/open" data-once><input type="hidden" name="open" value="1"><button class="main">Open bookings</button></form></footer>`}
</main>`);
}

/** Held places, who is in them, and a form for putting someone in. */
function heldPanel({ event, held, added, link, key, values = {}, error }) {
  const base = `/m/${event.manage_token}`;
  const many = event.tickets.length > 1;
  const fresh = held.flatMap((h) => h.people).find((p) => p.id === added);
  return panel('held', 'Held places', `${base}/edit`, html`<p class="soft">Put someone in a held place without taking anything off sale. They get a ticket link, and the door list shows what the place is held for.</p>
${problem(error)}${fresh && html`<div class="note stack tight" role="status"><strong>${fresh.name} is in</strong><span>Send them their ticket link.</span>${copyBox(`Ticket link for ${fresh.name}`, link(fresh))}</div>`}
${held.map((h) => {
    const open = h.tickets.filter((t) => !t.over && t.left > 0);
    const typed = values.hold === h.id ? values : {};
    return html`<div class="stack tight held"><div class="split"><strong>${h.what}${h.area && html` <small class="soft">in ${h.area}</small>`}</strong><span>${h.used} of ${h.places} used</span></div>
${h.people.map((p) => html`<details class="note"><summary>${p.name}, ${places(p.size)}</summary><div class="stack tight">${many && html`<span>${ticketName(event, p.ticket_id)}</span>`}${copyBox(`Ticket link for ${p.name}`, link(p))}${p.inside ? html`<span class="soft">Already inside.</span>` : html`<form method="post" action="${base}/held" data-once><input type="hidden" name="remove" value="${p.id}"><button class="button">Remove ${p.name}</button></form>`}</div></details>`)}
${open.length > 0 ? html`<details class="add" ${typed.hold && html`open`}><summary class="button">Add someone</summary><form method="post" action="${base}/held" class="stack tight" data-once><input type="hidden" name="hold" value="${h.id}"><input type="hidden" name="key" value="${key}-${h.id.slice(0, 12)}">
<div class="pair-fields"><label><span>Name</span><input class="field" name="name" value="${typed.name}" maxlength="80" required></label><label><span>Places</span><input class="field" name="size" type="number" inputmode="numeric" min="1" max="${Math.max(...open.map((t) => t.left))}" value="${typed.size ?? 1}" required></label></div>
${h.tickets.length > 1 && html`<label><span>Ticket</span><select class="field" name="ticket" required>${open.map((t) => html`<option value="${t.id}" ${String(t.id) === typed.ticket && html`selected`}>${ticketName(event, t.id)}</option>`)}</select></label>`}
<button class="button">Add them</button></form></details>` : html`<span class="soft">${!h.tickets.length ? `To use these, add a ticket for ${h.area}.` : h.tickets.every((t) => t.over) ? 'This has finished.' : 'All used.'}</span>`}</div>`;
  })}`);
}

export function tickets({ event, held, ...more }) {
  const { draft } = event;
  const plan = { live: !draft, room: event.capacity, areas: event.areas, holds: event.holds, tickets: event.tickets.map((t) => ({ name: t.name || event.title, area: t.area, places: t.places, times: t.times.map(({ start, end, open, n }) => ({ start, end, open, n })) })) };
  return sectionPage(event, 'tickets', html`${panel('tickets', 'Tickets and times', `/m/${event.manage_token}/edit`, html`<div class="sides"><ul class="list">${event.tickets.map((t, i) => html`<li class="row"><i class="dot" data-dot="${i}"></i><span><strong>${t.name || event.title}</strong>${t.area && t.area !== t.name && html`<small>In ${t.area}</small>`}<small>${summary(t.times)}</small><small>${price(t)}</small>${t.info && html`<small>${t.info}</small>`}${t.questions.length > 0 && html`<small>${count(t.questions.length, 'question')} of its own</small>`}</span><span>${draft ? places(t.places) : `${t.booked} of ${t.places}`}</span></li>`)}${event.holds.map((h) => html`<li class="row"><i class="dot held"></i><span><strong>${h.what}</strong><small>Held back${h.area && ` in ${h.area}`}</small></span><span>${places(h.places)}</span></li>`)}</ul>
${roomPanel({ plan })}</div>`)}${held.length > 0 && heldPanel({ event, held, ...more })}`, 'manage');
}

/** Ideas only. Organisers can call a timetable anything. The second part says if things get ticked off. */
const TIMETABLE_IDEAS = [['Stage times', false], ['Cleaning', true], ['Safety checks', true], ['Set up', true], ['Pack down', true], ['Food and drinks', false]];
const everyText = (mins) => (mins < 60 ? `Every ${mins} minutes` : mins === 60 ? 'Every hour' : `Every ${mins / 60} hours`);

/** The day asked for, or today, or the first day of the event. */
const pickDay = (days, wanted, now) => days.find((d) => d.date === wanted)?.date ?? days.find((d) => d.date === now)?.date ?? days.find((d) => !d.what).date;
const dayTabs = (days, day, now, to) => html`<nav class="days" aria-label="Days">${days.map((d) => html`<a href="${to(d.date)}" ${d.date === day && html`aria-current="page"`}>${d.name}${(d.date === now || d.what) && html`<small>${d.date === now ? 'Today' : d.what}</small>`}</a>`)}</nav>`;
const tickButton = (e, body) => html`<button class="check" name="done" value="${e.done ? 0 : 1}" role="checkbox" aria-checked="${e.done ? 'true' : 'false'}" data-key="done-${e.id}"><i aria-hidden="true"></i><span>${body}</span></button>`;
/** public/checklist.js swaps this for a fresh one after each tick. */
const live = (body) => html`<div id="tasks" class="stack"><p class="problem" id="task-trouble" role="alert" hidden></p>${body}</div>`;

/** Every timetable for one day, or one timetable on its own when t is given. */
export function schedule({ event, venue: place, timetables, today, t, day: wanted, by, crewLink, typed = {}, error }) {
  const base = `/m/${event.manage_token}`;
  const one = timetables.find((x) => String(x.id) === String(t));
  const days = daysOf(event, timetables);
  const now = dayOf(today);
  const day = pickDay(days, wanted, now);
  const inOrder = !one && by === 'time';
  const to = (more) => `${base}/schedule?${new URLSearchParams(Object.entries({ t: one?.id, day, by: inOrder ? 'time' : '', ...more }).filter(([, v]) => v))}`;
  const hidden = (what, more = {}) => Object.entries({ do: what, t: one?.id, day, by: inOrder ? 'time' : '', ...more }).filter(([, v]) => v).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`);
  const areas = [...new Set([...event.areas.map((a) => a.name), ...timetables.map((x) => x.area)])].filter(Boolean);
  const tabs = dayTabs(days, day, now, (date) => to({ day: date }));

  const extras = (e, x, named) => html`${named && html`<small>${[x.area, x.name].filter(Boolean).join(', ')}</small>`}${e.note && html`<small>${e.note}</small>`}${e.clash && html`<small class="over">Overlaps with ${e.clash}</small>`}${e.late && html`<small class="over">Not done yet</small>`}`;
  const what = (e, x, named) => (x.ticks
    ? html`<form method="post" action="${base}/schedule" class="task grow" data-task>${hidden('tick', { entry: e.id })}${tickButton(e, html`${e.title}${extras(e, x, named)}`)}</form>`
    : html`<span class="grow"><strong>${e.title}</strong>${extras(e, x, named)}</span>`);
  const entryFields = (v, id) => html`<label><span>What</span><input class="field" name="title" value="${v.title}" maxlength="100" required></label>
<div class="halves"><label><span>Starts</span><input class="field" type="time" name="start" value="${v.start}" required></label><label><span>Finishes (optional)</span><input class="field" type="time" name="end" value="${v.end}"></label></div>
<label><span>Who, where or anything else (optional)</span><input class="field" name="note" value="${v.note}" maxlength="200" id="note-${id}"></label>`;
  const editor = (e) => {
    const again = typed.do === 'edit' && typed.entry === String(e.id);
    const v = again ? typed : { ...e, date: e.day, start: e.start.slice(11), end: e.end.slice(11) };
    return html`<details class="change" ${again && html`open`}><summary aria-label="Change ${e.title}">Change</summary><form method="post" action="${base}/schedule" class="card" data-once>${hidden('edit', { entry: e.id })}
${entryFields(v, e.id)}<label><span>Day</span><input class="field" type="date" name="date" value="${v.date}" required></label><button class="button">Save</button></form>
<form method="post" action="${base}/schedule" class="links">${hidden('', { entry: e.id })}<button class="link" name="do" value="drop">Remove</button>${e.alike > 1 && html`<button class="link" name="do" value="drop-alike">Remove all ${e.alike} like this</button>`}</form></details>`;
  };
  const entries = (list, edit) => html`<ul class="list">${list.map(([e, x]) => html`<li class="entry"><strong class="at">${entryTime(e)}</strong>${what(e, x, inOrder)}${edit && editor(e)}</li>`)}</ul>`;
  const settings = (v) => html`<label><span>Name</span><input class="field" name="name" value="${v.name}" maxlength="60" placeholder="Stage times" required></label>
<label><span>Area (optional)</span><input class="field" name="area" value="${v.area}" maxlength="60" list="areas" placeholder="Main stage"></label>
<label class="no-end"><input type="checkbox" name="ticks" value="1" ${v.ticks && html`checked`}><span>Tick things off as they're done</span></label>
<datalist id="areas">${areas.map((a) => html`<option value="${a}">`)}</datalist>`;

  if (one) {
    const its = one.entries.filter((e) => e.day === day);
    const again = typed.do === 'add' ? typed : null;
    const picked = (date) => (again ? again[`on_${date}`] : date === day);
    const renaming = typed.do === 'change';
    return sectionPage(event, 'schedule', html`<a href="${to({ t: '' })}">All timetables</a>
<div><h2>${one.name}</h2><span class="soft">${one.area || 'Whole event'}</span></div>
${problem(error)}${tabs}
${live(its.length ? html`<section class="panel">${entries(its.map((e) => [e, one]), true)}</section>` : html`<p class="note">Nothing on ${dayName(day)} yet.</p>`)}
<details class="fold" ${(again || !one.entries.length) && html`open`}><summary><h2>Add to it</h2></summary><form method="post" action="${base}/schedule" class="stack tight labelled" data-once>${hidden('add')}
${entryFields(again ?? {}, 'new')}
<fieldset class="stack tight"><legend>On which days</legend><div class="chips">${days.map((d) => html`<label class="pick"><input type="checkbox" name="on_${d.date}" value="1" ${picked(d.date) && html`checked`}><span>${d.name}</span></label>`)}</div>
<label><span>Another day (optional)</span><input class="field" type="date" name="other" value="${again?.other}"></label></fieldset>
<div class="halves"><label><span>Repeat</span><select class="field" name="every"><option value="">Just once</option>${REPEATS.map((n) => html`<option value="${n}" ${again?.every === String(n) && html`selected`}>${everyText(n)}</option>`)}</select></label><label><span>Repeat until</span><input class="field" type="time" name="until" value="${again?.until}"></label></div>
<p class="soft">Anything before 5 am counts as late that night, so it stays with the day before.</p>
<button class="main">Add it</button></form></details>
<details class="fold" id="crew"><summary><span class="fold-name"><h2>Crew link</h2><small>${crewLink ? 'On' : 'Off'}</small></span></summary><div class="stack tight">${crewLink ? html`<p>Anyone with this link can see ${one.name}, with its notes${one.ticks && ', and tick things off'}. They can't change it or see anything else.</p>
${copyBox('Link for crew', crewLink)}
<p class="soft">If someone shouldn't have it any more, make a new link or turn it off. The old one stops working at once.</p>
<div class="pair-buttons"><form method="post" action="${base}/schedule" data-once>${hidden('crew-new')}<button class="button">Make a new link</button></form><form method="post" action="${base}/schedule" data-once>${hidden('crew-off')}<button class="button">Turn it off</button></form></div>`
    : html`<p>Let crew, such as cleaners, see this timetable on their phones${one.ticks && ' and tick things off'}. They don't need an account.</p><form method="post" action="${base}/schedule" data-once>${hidden('crew-make')}<button class="button">Make a link</button></form>`}</div></details>
<details class="fold" ${renaming && html`open`}><summary><h2>Change this timetable</h2></summary><form method="post" action="${base}/schedule" class="stack tight labelled" data-once>${hidden('change')}${settings(renaming ? typed : one)}<button class="button">Save</button></form>
<form method="post" action="${base}/schedule" class="stack tight" data-once>${hidden('copy')}<p>Need the same thing for another area? Copy it, then change the name.</p><button class="button">Make a copy</button></form>
<details class="add"><summary class="button">Delete it</summary><form method="post" action="${base}/schedule" class="stack tight" data-once>${hidden('remove')}<p>This deletes ${one.name} and ${one.entries.length === 1 ? 'the 1 entry' : `all ${one.entries.length} entries`} in it. You can't undo it.</p><button class="button">Delete for good</button></form></details></details>`, 'checklist');
  }

  const loads = event.loads.filter((l) => dayOf(l.start) === day);
  const at = (time) => clock(`2000-01-01T${time}`);
  const line = (time, name) => html`<li class="entry"><strong class="at">${time}</strong><span class="grow"><strong>${name}</strong></span></li>`;
  const sold = event.tickets.flatMap((x) => x.times.map((time) => ({ ...time, name: x.name || event.title }))).filter((x) => dayOf(x.start) === day).sort((a, b) => (a.start < b.start ? -1 : 1));
  const notes = loads.length ? accessNotes(loads, place.get_in, place.out_by) : [];
  const all = timetables.flatMap((x) => x.entries.filter((e) => e.day === day).map((e) => [e, x])).sort(([a], [b]) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const groups = [...Map.groupBy(timetables, (x) => x.area)].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0));
  const making = typed.do === 'new';
  const box = (x) => {
    const its = x.entries.filter((e) => e.day === day);
    const done = its.filter((e) => e.done).length;
    return html`<section class="panel stack tight"><div class="split"><h3>${x.name}</h3><a class="edit" href="${to({ t: x.id, by: '' })}" aria-label="Open ${x.name}${x.area && `, ${x.area}`}">Open</a></div>${its.length ? html`${x.ticks && html`<small>${done} of ${its.length} done</small>`}${entries(its.map((e) => [e, x]))}` : html`<span class="soft">Nothing this day.</span>`}</section>`;
  };
  return sectionPage(event, 'schedule', html`${problem(error)}${tabs}
${sold.length > 0 && html`<section class="panel stack tight"><div class="split"><h2>Tickets</h2><a class="edit" href="${base}/edit" aria-label="Change dates and times">Change</a></div><ul class="list">${place.get_in && line(`from ${at(place.get_in)}`, 'Get in')}${sold.map((x) => line(x.open ? `${clock(x.start)}, no end time` : `${clock(x.start)} to ${clock(x.end)}`, x.name))}${place.out_by && line(`by ${at(place.out_by)}`, 'Out')}</ul>
${notes.length > 0 && html`<ul class="notes">${notes.map((n) => html`<li class="${n.bad ? '' : 'fine'}">${n.text}</li>`)}</ul>`}<a href="${base}/venue">${place.get_in || place.out_by ? 'Change' : 'Add'} venue get in and out times</a></section>`}
${timetables.length > 0 ? html`${timetables.length > 1 && html`<nav class="days" aria-label="How to show them"><a href="${to({ by: '' })}" ${!inOrder && html`aria-current="page"`}>By area</a><a href="${to({ by: 'time' })}" ${inOrder && html`aria-current="page"`}>All in time order</a></nav>`}
${live(inOrder ? (all.length ? html`<section class="panel">${entries(all)}</section>` : html`<p class="note">Nothing on ${dayName(day)} yet.</p>`)
    : groups.map(([area, its]) => html`<section class="stack tight"><h2>${area || 'Whole event'}</h2><div class="boxes">${its.map(box)}</div></section>`))}`
    : html`<section class="note stack tight"><h2>Add your first timetable</h2><p>Make one for each stage, area or job. For example, the main stage could have one for the bands, one for cleaning and one for safety checks.</p></section>`}
${timetables.length < MAX_TIMETABLES && html`<details class="fold" ${(making || !timetables.length) && html`open`}><summary><h2>New timetable</h2></summary><form method="post" action="${base}/schedule" class="stack tight labelled" data-once>${hidden('new')}${settings(making ? typed : {})}<button class="main">Add timetable</button></form>
<div class="stack tight"><strong>Or start with one of these</strong><div class="chips">${TIMETABLE_IDEAS.filter(([name]) => !timetables.some((x) => !x.area && x.name === name)).map(([name, ticks]) => html`<form method="post" action="${base}/schedule">${hidden('new', { name, ticks: ticks ? 1 : '' })}<button>${name}</button></form>`)}</div></div></details>`}
<p class="soft">Guests can't see these. Crew can only see one if you make a link for it.</p>`, 'checklist');
}

/** One timetable for crew. It is only given what they may see, never the whole event. */
export function crew({ title, template, timetable: x, days, path, today, day: wanted, error }) {
  const now = dayOf(today);
  const day = pickDay(days, wanted, now);
  const its = x.entries.filter((e) => e.day === day);
  const extras = (e) => html`${e.note && html`<small>${e.note}</small>`}${e.late && html`<small class="over">Not done yet</small>`}`;
  const what = (e) => (x.ticks
    ? html`<form method="post" action="${path}/tick" class="task grow" data-task><input type="hidden" name="entry" value="${e.id}"><input type="hidden" name="day" value="${day}">${tickButton(e, html`${e.title}${extras(e)}`)}</form>`
    : html`<span class="grow"><strong>${e.title}</strong>${extras(e)}</span>`);
  return page(`${x.name}, ${title}`, html`<main class="screen"><header class="band ${lookOf({ template }).id}"><span>${title}</span><h1>${x.name}</h1><span>${x.area || 'Whole event'}</span></header>
<div class="stack pad">${problem(error)}${dayTabs(days, day, now, (date) => `${path}?day=${date}`)}
${live(its.length ? html`<section class="panel"><ul class="list">${its.map((e) => html`<li class="entry"><strong class="at">${entryTime(e)}</strong>${what(e)}</li>`)}</ul></section>` : html`<p class="note">Nothing on ${dayName(day)}.</p>`)}</div></main>`, { script: 'checklist' });
}

export function checklist({ event, venue: v }) {
  const base = `/m/${event.manage_token}`;
  const have = new Set(v.tasks.map((t) => t.text.toLowerCase()));
  const ideas = [...new Set([...lookOf(event).tasks, ...commonTasks])].filter((t) => !have.has(t.toLowerCase()));
  const done = v.tasks.filter((t) => t.done).length;
  return sectionPage(event, 'checklist', html`<section class="stack tight" id="tasks"><div class="split"><h2>To sort out</h2>${v.tasks.length > 0 && html`<span class="soft" role="status">${done} of ${v.tasks.length} sorted</span>`}</div>
<p class="problem" id="task-trouble" role="alert" hidden></p>
<ul class="list">${v.tasks.map((t) => html`<li><form method="post" action="${base}/task" class="task" data-task><input type="hidden" name="id" value="${t.id}"><button class="check" name="done" value="${t.done ? 0 : 1}" role="checkbox" aria-checked="${t.done ? 'true' : 'false'}" data-key="done-${t.id}"><i aria-hidden="true"></i><span>${t.text}</span></button><button class="cross" name="remove" value="1" aria-label="Remove ${t.text}">×</button></form></li>`)}</ul>
<form method="post" action="${base}/task" class="add" data-task><label for="add" class="hidden">Something else to sort out</label><input class="field" id="add" name="add" maxlength="100" placeholder="Something else" required data-key="add"><button class="button">Add</button></form>
${ideas.length > 0 && html`<form method="post" action="${base}/task" class="chips" data-task aria-label="Ideas">${ideas.map((t) => html`<button name="add" value="${t}">${t}</button>`)}</form>`}</section>`, 'checklist');
}

export const access = ({ event, arrived, links }) => sectionPage(event, 'access', event.draft
  ? html`<p class="note">Your door list appears here once you open bookings.</p>`
  : html`<div class="split"><strong class="huge">${arrived}</strong><span class="soft">let in so far</span></div>
<a class="button" href="${links.door}">Open the door list</a>
<section class="panel stack tight"><h2>Share it with your helpers</h2><span class="soft">They can find names and let people in. It only opens the guest list, and several phones can use it at once.</span>${copyBox('Link for the door', links.door)}</section>`);

const isTest = (booking) => Boolean(booking.receipt?.startsWith('TEST-'));

export function sales({ event, guests, loose = [] }) {
  const many = event.tickets.length > 1;
  const taken = guests.reduce((sum, g) => sum + g.cents, 0);
  return sectionPage(event, 'sales', event.draft ? html`<p class="note">Bookings show up here once you open them.</p>` : html`<div class="split"><strong class="huge">${event.booked}</strong><span class="soft">places booked${event.heldBooked > 0 && `, ${event.heldBooked} of them held`}</span></div>
${event.tickets.some((t) => t.cents > 0) && html`<div class="split"><strong class="huge money">${dollars(taken)}</strong><span class="soft">in ticket sales${guests.some(isTest) ? ', including tests with no real money' : ''}</span></div>`}
${loose.length > 0 && html`<section class="note stack tight"><h2>Payments to check</h2><ul class="list">${loose.map((o) => html`<li><strong>${o.name}, ${dollars(o.cents)}</strong><br>${o.waiting ? "PayPal is holding this payment. Log in to PayPal to see why. Their places are held until it's sorted." : 'This arrived after the places had gone, so they have no ticket. Send it back in PayPal.'}</li>`)}</ul></section>`}
<section class="panel stack tight"><h2>By ticket</h2>${event.tickets.map((t) => html`<div class="stack tight"><div class="split"><strong>${t.name || event.title}</strong><span>${t.booked} of ${t.places}</span></div><progress max="${t.places}" value="${t.booked}" aria-label="${t.name || event.title} places taken"></progress></div>`)}</section>
<section class="panel stack tight" id="guests"><h2>Who is coming</h2>${guests.length === 0 ? html`<p class="soft">Your first booking will show up here.</p>` : html`<ul class="list">${guests.map((g) => html`<li class="row"><span><strong>${g.name}</strong>${answerLines(g.answers)}${g.hold_id && html`<small>${event.holds.find((h) => h.id === g.hold_id)?.what}</small>`}${many && html`<small>${ticketName(event, g.ticket_id)}</small>`}${g.cents > 0 && html`<small>${dollars(g.cents)} paid${g.paid_by && ` by ${g.paid_by}`}${g.email && `, ${g.email}`}</small>${g.receipt && html`<small>Receipt ${g.receipt}</small>`}`}</span><span>${people(g.size)}</span></li>`)}</ul>`}${guests.some((g) => g.email) && html`<p class="soft">We hide most of each email, so nobody can take your guests' details from this page.</p>`}</section>`);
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
${online && html`<p class="soft">You get your own copy of the demo. Payments are pretend, and nothing is emailed.</p>`}
</main>`, { tone: 'wide' });

const SIDES = { guest: [['/', "What's on"], ['/tickets', 'Your tickets']], organiser: [['/', 'Your events']] };
/** The bar across the top of the demo once someone has picked a side. */
export const sideNav = (side, path) => html`<nav class="side" aria-label="${side === 'guest' ? 'Guest' : 'Organiser'}"><a class="brand" href="/"><img src="/icon-app.png" alt="Front Left" width="32" height="32"><span>${side === 'guest' ? 'Guest' : 'Organiser'}</span></a>${SIDES[side].map(([to, name]) => html`<a href="${to}" ${to === path ? html`aria-current="page"` : ''}>${name}</a>`)}<form method="post" action="/logout"><button>Log out</button></form></nav>`;

export const accountNav = (organises, path) => html`<nav class="side" aria-label="Your account"><a class="brand" href="/"><img src="/icon-app.png" alt="Front Left" width="32" height="32"></a>${[...(organises ? [['/?as=organiser', 'Your events'], ['/tickets', 'Your tickets']] : [['/tickets', 'Your tickets'], ['/?as=organiser', 'Your events']]), ['/account', 'Account']].map(([to, name]) => html`<a href="${to}" ${to.split('?')[0] === path ? html`aria-current="page"` : ''}>${name}</a>`)}</nav>`;

const typed = (id, label, type, complete, value, hint, max = 254) => html`<div class="stack tight"><label for="${id}"><strong>${label}</strong></label><input class="field" id="${id}" name="${id}" type="${type}" autocomplete="${complete}" value="${value}" maxlength="${max}" required>${hint && html`<span class="soft">${hint}</span>`}${type === 'password' && html`<label class="no-end" data-peek hidden><input type="checkbox"><span>Show password</span></label>`}</div>`;
const NEW_PASSWORD = 'At least 10 characters. A few words together work well.';
const openWarning = (open) => open && html`<p class="note"><strong>This connection isn't private.</strong> Others on this network could see what you type. Don't use a password you use anywhere else.</p>`;
const carry = ({ next, as }) => { const q = [as === 'guest' && 'as=guest', next && `next=${next}`].filter(Boolean).join('&'); return q && `?${q}`; };

const demoGuest = (next = '') => html`<form method="post" action="/demo-guest${carry({ next })}" class="note stack tight" data-once><h2>Just trying it out?</h2><p>Skip the account and buy with pretend money. Once you log out, you can't get back in as this guest.</p><button class="button">Be a demo guest</button></form>`;
export const welcome = ({ test } = {}) => page('Welcome', html`<main class="stack">
${brand}
<h1>Small events, made simple</h1>
<div class="stack tight">${[['organiser', 'trivia', 'Organiser', 'Put on an event, see who is coming and let people in.'], ['guest', 'free', 'Guest', 'Keep all your tickets together.']].map(([as, id, name, text]) => html`<a class="show ${id}" href="/login?as=${as}">${art(templateById(id))}<span><strong>${name}</strong><small>${text}</small></span></a>`)}</div>
<p class="soft">One account does both. You don't need one to book: just open the link to the event.</p>
${test && demoGuest()}
</main>`);

export const logIn = ({ next, as, open, error, email, test }) => page('Log in', html`<main class="stack">
${brand}
<h1>Log in</h1>
${problem(error)}${openWarning(open)}
<form method="post" action="/login${carry({ next, as })}" class="stack" data-once>
${typed('email', 'Email', 'email', 'username', email)}
${typed('password', 'Password', 'password', 'current-password', '', '', 200)}
<button class="main">Log in</button></form>
<p><a href="/forgot">Forgot your password?</a></p>
<section class="stack tight"><h2>New here?</h2><a class="button" href="/signup${carry({ next, as })}">Create an account</a></section>
${test && demoGuest(next)}
</main>`);

export const signUp = ({ next, as, open, error, values = {}, test }) => page('Create an account', html`<main class="stack">
${brand}
<h1>Create an account</h1>
${problem(error)}${openWarning(open)}
<form method="post" action="/signup${carry({ next, as })}" class="stack" data-once>
${typed('name', 'Your name', 'text', 'name', values.name, '', 80)}
${typed('email', 'Email', 'email', 'username', values.email)}
${typed('password', 'Password', 'password', 'new-password', '', NEW_PASSWORD, 200)}
<p class="soft">We only use your email to log you in. It is stored encrypted, and we can't read your password.</p>
<button class="main">Create account</button></form>
<p>Have an account? <a href="/login${carry({ next, as })}">Log in</a></p>
${test && demoGuest(next)}
</main>`);

export const forgot = ({ open, error, email }) => page('Forgot your password', html`<main class="stack">
${brand}
<h1>Set a new password</h1>
<p>Use the recovery code you saved when you made your account. We can't email you a link yet.</p>
${problem(error)}${openWarning(open)}
<form method="post" action="/forgot" class="stack" data-once>
${typed('email', 'Email', 'email', 'username', email)}
${typed('code', 'Recovery code', 'text', 'off', '', '', 40)}
${typed('password', 'New password', 'password', 'new-password', '', NEW_PASSWORD, 200)}
<button class="main">Set password and log in</button></form>
<p><a href="/login">Back to log in</a></p>
</main>`);

/** The only time the code can be seen. */
export const recoveryCode = ({ code, next, fresh }) => page('Your recovery code', html`<main class="stack">
<h1>${fresh ? 'One last thing' : 'Your new recovery code'}</h1>
<p>Save this code somewhere safe, such as a password manager. It's the only way back in if you forget your password.</p>
<p class="code">${code}</p>
${copyBox('Recovery code', code)}
<p class="note"><strong>You won't see this again.</strong>${!fresh && ' Your old code has stopped working.'} Anyone with this code and your email can get into your account.</p>
<a class="main" href="${next}">I've saved it</a>
</main>`);

export const account = ({ account: { name, email }, error, saved, paypal }) => page('Your account', html`<main class="stack">
<h1>Your account</h1>
${problem(error)}${saved && html`<p class="note" role="status">${saved === 'paypal' ? (paypal?.email ? 'PayPal saved.' : 'PayPal removed.') : saved === 'password' ? 'Password changed. Your other devices are logged out.' : 'Your other devices are logged out.'}</p>`}
<p><strong>${name}</strong><br>${email}</p>
<form method="post" action="/logout"><button class="button">Log out</button></form>
${paypal && html`<details class="fold" ${!paypal.email && html`open`}><summary><h2>Get paid with PayPal</h2></summary><form method="post" action="/account/paypal" class="stack" data-once>
<p class="note"><strong>Test payments only.</strong> No real money moves yet. Use the email of a business account from PayPal's test site.</p>
<div class="stack tight"><label for="paypal"><strong>PayPal email</strong></label><input class="field" id="paypal" name="paypal" type="email" value="${paypal.email}" autocomplete="off" maxlength="254"><span class="soft">Ticket money goes straight to this account. Leave it empty to stop selling paid tickets.</span></div>
<div class="stack tight"><label for="paypal-password"><strong>Your password</strong></label><input class="field" id="paypal-password" name="current" type="password" autocomplete="current-password" maxlength="200" required></div>
<button class="button">Save PayPal</button></form></details>`}
<details class="fold"><summary><h2>Change password</h2></summary><form method="post" action="/account/password" class="stack" data-once>
${typed('current', 'Current password', 'password', 'current-password', '', '', 200)}
${typed('password', 'New password', 'password', 'new-password', '', NEW_PASSWORD, 200)}
<button class="button">Change password</button></form></details>
<details class="fold"><summary><h2>New recovery code</h2></summary><form method="post" action="/account/code" class="stack" data-once><p>For when you've lost your code, or someone else has seen it.</p>
<div class="stack tight"><label for="code-password"><strong>Your password</strong></label><input class="field" id="code-password" name="current" type="password" autocomplete="current-password" maxlength="200" required></div>
<button class="button">Make a new code</button></form></details>
<form method="post" action="/account/others" class="stack tight"><h2>Other devices</h2><p>Lost a phone, or used a shared computer?</p><button class="button">Log out everywhere else</button></form>
</main>`);

export const whatsOn = ({ person, events }) => page("What's on", html`<main class="stack">
<h1>What's on, ${person.name}?</h1>
${events.length > 0 ? html`<div class="stack tight">${events.map((e) => show(e, `/e/${e.slug}`, e.left < 1 ? 'Full' : e.left <= 10 ? `${places(e.left)} left` : priceFrom(e)))}</div>` : html`<p class="note">Nothing is open for bookings right now.</p>`}
</main>`);

export function yourTickets({ tickets, passed = [], real }) {
  const past = tickets.filter((b) => b.event.finished);
  const coming = tickets.filter((b) => !b.event.finished);
  const row = (b) => show(b.event, `/t/${b.token}`, people(b.size));
  return page('Your tickets', html`<main class="stack">
<h1>Your tickets</h1>
${coming.length > 0 ? html`<div class="stack tight">${coming.map(row)}</div>` : html`<p class="note">${real ? "No tickets yet. Book while you're logged in, or open a ticket link you already have and keep it here." : html`No tickets yet. <a href="/">See what's on</a>`}</p>`}
${passed.length > 0 && html`<section class="stack tight"><h2>Passed on</h2>${passed.map((p) => show(p.event, `/t/${p.token}`, 'Now with a friend'))}</section>`}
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

/** must is left out for a question that only some tickets ask. The browser adds it once that ticket is picked. */
const answerField = (q, values, must) => html`<div class="stack tight"><label for="answer_${q.id}"><strong>${q.text}</strong>${!q.required && html` <span class="soft">(optional)</span>`}</label><input class="field" id="answer_${q.id}" name="answer_${q.id}" value="${values.answers[q.id]}" maxlength="200" ${q.required && html`data-must`} ${must ? html`required` : ''}></div>`;

/** preview is the dashboard to go back to. It shows the same page, but nothing can be booked from it. */
const testNote = html`<p class="note"><strong>This is a test.</strong> No real money moves, so don't pay with a real card.</p>`;
/** Agreed rules for paid tickets. Shown before anyone pays. */
const refundRules = (open) => html`<details class="note" ${open && html`open`}><summary>If plans change</summary><ul><li>If the organiser cancels or moves it, you can have all your money back.</li><li>If you change your mind more than 7 days before, you get your money back, less the card fee.</li><li>After that, you get it back if someone else takes your place.</li><li>You can pass it to a friend for free any time before it's used. Any refund still goes to whoever paid.</li></ul></details>`;

export function eventPage({ event, values, error, key, preview, person, logIn, test }) {
  const look = lookOf(event);
  const most = Math.max(1, Math.min(MAX_PARTY, event.left));
  const many = event.tickets.length > 1;
  const [only] = event.tickets;
  const canPick = (t) => t.canBook && t.left > 0;
  const paid = event.tickets.some((t) => t.cents > 0);
  const allPaid = event.tickets.every((t) => t.cents > 0);
  const closed = event.finished ? 'This event has finished.' : !event.is_open ? 'Bookings are paused right now.' : !event.canBook ? 'This event has started, so online bookings are closed.' : event.left < 1 ? 'Sorry, this one is full.' : '';
  return page(event.title, html`${preview ? html`<main class="screen"><p class="preview"><strong>Preview.</strong> This is what guests ${event.draft ? 'will' : ''} see. <a href="${preview}">Back to dashboard</a></p>` : html`<form method="post" action="/e/${event.slug}/book" class="screen" data-once>`}
<header class="band ${look.id}">${art(look, 'wide')}<h1 class="poster">${event.title}</h1><strong>${summary(event.loads)}<br>${event.place}</strong></header>
<div class="stack pad">
${problem(error)}
${aboutText(event.about)}
${accessInfo(event)}
${!many && only.times.length > 1 && html`<section class="stack tight"><h2>You come to all of these</h2><ul class="list">${only.times.map((t) => html`<li>${spanText(t)}</li>`)}</ul></section>`}
${!closed && (event.after_info || event.contact) && html`<p class="soft">More details will be on your ticket.</p>`}
${closed ? html`<p class="note"><strong>${closed}</strong></p>` : html`
${many && html`<fieldset class="choices"><legend><h2>Pick one</h2></legend>${event.tickets.map((t) => html`<label class="choice"><input type="radio" name="ticket" value="${t.id}" data-cents="${t.cents}" data-left="${Math.min(MAX_PARTY, t.left)}" required ${canPick(t) ? '' : html`disabled`} ${String(t.id) === String(values.ticket) && canPick(t) ? html`checked` : ''}><span>${t.name && html`<strong>${t.name}</strong>`}${t.times.map((time) => (t.name ? html`<small>${spanText(time)}</small>` : html`<strong>${spanText(time)}</strong>`))}${t.info && html`<small class="info">${t.info}</small>`}</span><small class="cost">${price(t)}${(!t.canBook || t.left <= 10) && html`<span>${!t.canBook ? 'Closed' : t.left < 1 ? 'Full' : `${t.left} left`}</span>`}</small></label>`)}</fieldset>`}
${!many && only.name && only.name !== event.title && html`<strong>${only.name}</strong>`}${!many && aboutText(only.info)}
<div class="split"><label for="size">${!many && html`<strong class="price">${price(only)}${only.cents > 0 && html` <small>each</small>`}</strong> `}How many of you?</label><span class="stepper"><button type="button" data-step="-1" data-for="size" aria-label="One fewer">−</button><input id="size" name="size" data-cents="${many ? '' : only.cents}" type="number" inputmode="numeric" min="1" max="${most}" value="${Math.min(values.size, most)}" required><button type="button" data-step="1" data-for="size" aria-label="One more">+</button></span></div>
${!many && event.left <= 10 && html`<p class="soft">${places(event.left)} left.</p>`}
<div class="stack tight"><label for="name"><strong>Your name</strong></label><input class="field" id="name" name="name" value="${values.name}" autocomplete="name" maxlength="80" required></div>
${paid && html`<fieldset class="asks stack" ${many && html`data-paid`}><legend>${logIn ? 'You need an account to buy' : 'Your details'}</legend>
${logIn ? html`<p>Your ticket is kept in your account, so you can't lose it and nobody else can open it. Log in or create one, and we'll bring you back here.</p>` : html`<div class="stack tight"><label for="email"><strong>Email</strong></label><input class="field" id="email" name="email" type="email" value="${values.email}" autocomplete="email" maxlength="254" data-must ${allPaid ? html`required` : ''}></div>
<div class="stack tight"><label for="phone"><strong>Phone number</strong></label><input class="field" id="phone" name="phone" type="tel" value="${values.phone}" autocomplete="tel" maxlength="20" data-must ${allPaid ? html`required` : ''}></div>
<p class="soft">Your ticket goes into your account. Your email and phone number are only a backup. The organiser sees just part of your email, and we delete both from this booking ${FORGET_DAYS} days after the event.</p>`}
${test && testNote}${refundRules()}</fieldset>`}
${event.questions.map((q) => answerField(q, values, q.required))}
${event.tickets.filter((t) => t.questions.length > 0 && canPick(t)).map((t) => html`<fieldset class="asks stack" ${many && html`data-for-ticket="${t.id}"`}>${many && html`<legend>For ${ticketName(event, t.id)}</legend>`}${t.questions.map((q) => answerField(q, values, q.required && !many))}</fieldset>`)}
<p class="soft">${person || paid ? '' : 'No account and no mailing list. '}Only the organiser and their helpers see your name${event.questions.length > 0 || event.tickets.some((t) => t.questions.length > 0) ? ' and answers' : ''}.</p>
<input type="hidden" name="key" value="${key}">`}
${preview && html`<section class="note stack tight"><h2>After they book</h2>${event.after_info || event.contact ? html`<span class="soft">This only shows on their ticket.</span>${aboutText(event.after_info)}${event.contact && html`<p>Questions? Contact the organiser: <strong>${contactLink(event.contact)}</strong></p>`}` : html`<span>Nothing extra shows on their ticket yet.</span>`}</section>`}
</div>
<div class="pad">${brand}</div>
${preview ? html`<footer class="foot"><a class="button" href="${preview}">Back to dashboard</a></footer></main>` : html`${!closed && html`<footer class="foot"><button class="main" data-book ${logIn && html`data-log-in`} ${logIn && allPaid && html`formnovalidate`}>${allPaid ? (logIn ? 'Log in to buy' : 'Continue to payment') : 'Book my place'}</button></footer>`}</form>`}`);
}

/** The last step before a ticket. The demo pretends to be the payment company. */
export function checkout({ order, demo, paypal, error }) {
  const { event } = order;
  const look = lookOf(event);
  const back = html`<a class="button" href="/e/${event.slug}">Back to the event</a>`;
  if (order.status === 'refund') return page('Payment', html`<main class="stack"><h1>Your money needs to come back</h1><p>Your payment arrived after your places had gone, so you don't have a ticket. You are owed ${dollars(order.cents)}.</p>${event.contact && html`<p>Contact the organiser: <strong>${contactLink(event.contact)}</strong></p>`}</main>`, { tone: look.id });
  if (order.waiting) return page('Payment', html`<main class="stack"><h1>PayPal is checking your payment</h1><p>Your places are held. Your ticket will show up in <a href="/tickets">your tickets</a> once PayPal says yes, so don't pay again.</p>${brand}</main>`, { tone: look.id });
  if (order.status !== 'pending') return page('Order ended', html`<main class="stack"><h1>${order.status === 'expired' ? 'This order ran out of time' : 'Order cancelled'}</h1><p>You haven't paid anything, and the places are free for others again.</p>${back}</main>`, { tone: look.id });
  return page(`Pay, ${event.title}`, html`<main class="stack">
<h1>Check and pay</h1>
${problem(error)}
<section class="ticket"><h2>${event.title}</h2>${order.ticket?.name && order.ticket.name !== event.title && html`<strong>${order.ticket.name}</strong>`}${(order.ticket?.times ?? []).map((t) => html`<span>${spanText(t)}</span>`)}<span>${event.place}</span><hr><div class="split"><span>${places(order.size)} at ${dollars(order.cents / order.size)}</span><strong class="huge">${dollars(order.cents)}</strong></div><span>No other fees.</span></section>
<p>Your ticket goes into your account.${paypal ? ' PayPal sends its receipt to the email you use there.' : ''}</p>
<p class="soft">Your places are held for ${PAY_MINUTES} minutes from when you started.</p>
${refundRules(true)}
${demo ? html`<section class="note stack tight"><strong>This payment is pretend</strong><span>No card is needed, so please don't enter one anywhere. In the real version, you'd pay on the payment company's own page, and Front Left never sees your card.</span></section>
<form method="post" action="/o/${order.token}/pay" data-once><button class="main">Pretend to pay ${dollars(order.cents)}</button></form>` : paypal ? html`${testNote}
<form method="post" action="/o/${order.token}/pay" class="stack tight" data-once><button class="main">Pay ${dollars(order.cents)} with PayPal</button><span class="soft">You'll pay on PayPal's own page. Front Left never sees your card or PayPal password.</span></form>` : html`<p class="note">Payments aren't connected yet.</p>`}
<form method="post" action="/o/${order.token}/cancel" data-once><button class="button">Cancel and let the places go</button></form>
</main>`, { tone: look.id });
}

const REFUND = 'Any refund goes to whoever paid for it.';
/** Lets a guest hand their whole ticket to a friend, with a link they send themselves. */
const passPanel = ({ token, size, cents }, friendLink, wallet) => html`<details class="note pass" id="pass" ${friendLink && html`open`}><summary>Pass to a friend</summary><div class="stack tight">
${friendLink ? html`<p>Send this link to your friend yourself. It works once, and the ticket stays yours until they accept.</p>${copyBox('Link for your friend', friendLink)}
<form method="post" action="/t/${token}/unpass" data-once><button class="button">Cancel this link</button></form>
<form method="post" action="/t/${token}/pass" class="stack tight" data-once><button class="button">Make a new link</button><span class="soft">A new link ends this one.</span></form>` : html`<p>Can't come? Give ${size > 1 ? `all ${size} places` : 'your place'} to a friend for free. We'll make a link for you to send them.</p>
<form method="post" action="/t/${token}/pass" data-once><button class="button">Make a link</button></form>`}
<p class="soft">They see your name and the event's details, but not your answers or contact details. Once they accept, this ticket stops working for you.${wallet && ' So does any Google Wallet pass you saved, because the door goes by name.'}${cents > 0 && ` ${REFUND}`}</p></div></details>`;

/** Where a friend looks at a ticket and accepts it. */
export function friend({ pass, values, error, key, logIn, demo }) {
  const { event } = pass;
  const to = `/t/${pass.token}/friend`;
  return page(`A ticket for you, ${event.title}`, html`<main class="stack">
<h1>${pass.from} has a ticket for you</h1>
${problem(error)}
<section class="ticket"><strong class="huge">${people(pass.size)}</strong><hr><h2>${event.title}</h2>${pass.name && html`<strong>${pass.name}</strong>`}${pass.times.map((t) => html`<span>${spanText(t)}</span>`)}<span>${event.place}</span></section>
<p>It's free to accept, and it becomes your ticket.${pass.size > 1 && ` All ${pass.size} places come with it.`}${pass.paid && ` ${REFUND}`}</p>
${logIn ? html`<section class="note stack tight"><h2>Log in to accept</h2>${demo ? html`<p>This ticket is kept in an account. Log in as a guest, then open this link again.</p><a class="main" href="/">Go to the login</a>` : html`<p>This ticket is kept in an account, so nobody else can open it. We'll bring you back here.</p><a class="main" href="/login?as=guest&next=${to}">Log in</a><a class="button" href="/signup?as=guest&next=${to}">Create an account</a>`}</section>` : html`<form method="post" action="${to}" class="stack" data-once>
<div class="stack tight"><label for="name"><strong>Your name</strong></label><input class="field" id="name" name="name" value="${values.name}" autocomplete="name" maxlength="80" required></div>
${pass.questions.map((q) => answerField(q, values, q.required))}
<p class="soft">Only the organiser and their helpers see your name${pass.questions.length > 0 && ' and answers'}. ${pass.from} doesn't.</p>
<input type="hidden" name="key" value="${key}"><button class="main">Accept the ticket</button></form>`}
${brand}
</main>`, { tone: lookOf(event).id });
}

export const passEnded = (pass) => page('Link ended', html`<main class="stack"><h1>${pass?.used ? 'This link has been used' : "This link doesn't work"}</h1><p>${pass?.used ? 'Someone has already accepted this ticket. If that was you, open the ticket page you saved.' : pass ? pass.problem : 'It may have been cancelled or replaced. Ask your friend for a new one.'}</p>${brand}</main>`);

/** What the first guest finds at their old link. Nothing about the friend is on it. */
export const passedOn = ({ event, cents, receipt }) => page('Passed on', html`<main class="stack"><h1>You passed this ticket on</h1><p>Your ticket for ${event.title} now belongs to a friend, so this link doesn't open it any more. You don't need to do anything else.</p>${cents > 0 && html`<p><strong>You paid ${dollars(cents)}${isTest({ receipt }) && ', as a test'}.</strong> Any refund goes to you.${receipt && html`<br><span class="soft">Receipt number ${receipt}</span>`}</p>`}${brand}</main>`, { tone: lookOf(event).id });

export function ticket({ booking, error, link, kept, account, login, wallet, pass, canPass, friendLink }) {
  const { event } = booking;
  const look = lookOf(event);
  if (booking.cancelled) return page('Ticket cancelled', html`<main class="stack"><h1>This ticket was cancelled</h1><p>The organiser took ${booking.name} off the list for ${event.title}.</p>${event.contact && html`<p>Think that's a mistake? Contact them: <strong>${contactLink(event.contact)}</strong></p>`}</main>`, { tone: look.id });
  if (booking.size === 0) return page('Handed back', html`<main class="stack"><h1>All sorted, ${booking.name}</h1><p>Your places at ${event.title} are free for someone else. Thanks for letting them know.</p>${event.canBook && event.left > 0 && html`<a class="button" href="/e/${event.slug}">Book again</a>`}</main>`, { tone: look.id });
  return page(`Your ticket, ${event.title}`, html`<main class="stack">
<h1>You're in, ${booking.name}</h1>
${problem(error)}
<section class="ticket"><strong class="huge">${people(booking.size)}</strong>${booking.answers.map((a) => html`<span>${booking.answers.length > 1 ? `${a.text}: ` : ''}${a.answer}</span>`)}<hr><h2>${event.title}</h2>${booking.ticket?.name && booking.ticket.name !== event.title && html`<strong>${booking.ticket.name}</strong>`}${(booking.ticket?.times ?? []).map((t) => html`<span>${spanText(t)}</span>`)}<span>${event.place}</span></section>
<p>At the door, just say your name.</p>
${booking.cents > 0 && html`<p><strong>${dollars(booking.cents)} paid${isTest(booking) ? ', as a test' : ''}.</strong>${booking.receipt && html`<br><span class="soft">Receipt number ${booking.receipt}</span>`}</p>`}
${wallet && !event.finished && html`<div class="stack tight"><a href="/t/${booking.token}/wallet">Add to Google Wallet</a><span class="soft">Google gets your name, how many of you, and the event's details. If the event changes, the pass won't, so check here before you go.</span></div>`}
${pass && html`<details class="note"><summary>See it in Google Wallet</summary><div class="stack tight"><span class="soft">The demo doesn't add anything. The pass would show:</span><strong>${pass.title}</strong>${pass.ticket && html`<span>${pass.ticket}</span>`}<span>${pass.when}</span><span>${pass.place}</span><span>${pass.name}, ${pass.people}</span></div></details>`}
${aboutText(booking.ticket?.info ?? '')}
${(event.after_info || event.contact) && html`<section class="note stack tight"><h2>For people who are coming</h2>${aboutText(event.after_info)}${event.contact && html`<p>Questions? Contact the organiser: <strong>${contactLink(event.contact)}</strong></p>`}</section>`}
${aboutText(event.about)}
${accessInfo(event)}
<div class="stack tight">${kept ? html`<strong>This is saved in <a href="/tickets">your tickets</a></strong><span>${booking.cents > 0 && account ? 'Only you can open this link, once you are logged in.' : 'To show it on another phone, use this link.'}</span>` : html`<strong>${booking.cents > 0 ? 'Save this page' : 'Save this page to change your booking'}</strong><span>We don't send emails yet, so this link is your ticket.</span>`}${copyBox('Your ticket link', link)}${account && !kept && html`<form method="post" action="/t/${booking.token}/keep"><button class="button">Keep it in my tickets</button></form>`}${login && html`<p class="soft"><a href="/login?as=guest&next=/t/${booking.token}">Log in</a> to keep it with your other tickets.</p>`}</div>
${canPass && passPanel(booking, friendLink, wallet)}
${booking.cents > 0 && (booking.passed ? html`<p class="soft">This ticket was passed on. ${REFUND}</p>` : html`${refundRules()}<p class="soft">To ask for your money back, contact the organiser.</p>`)}
${booking.arrived === 0 && booking.cents === 0 && html`<details class="note"><summary>Can't come?</summary><form method="post" action="/t/${booking.token}/handback" class="stack tight" data-once><input type="hidden" name="from" value="${booking.size}">
${booking.size > 1 ? html`<label for="count">How many places are you handing back?</label><select class="field" id="count" name="count">${Array.from({ length: booking.size }, (_, i) => booking.size - i).map((n) => html`<option value="${n}">${n === booking.size ? `All ${n}` : n}</option>`)}</select>` : html`<input type="hidden" name="count" value="1"><span>This frees your place for someone else.</span>`}
<button class="button">Hand back</button></form></details>`}
${brand}
</main>`, { tone: look.id });
}

/** What the venue or a caterer needs to know. Never includes names. */
function numbersFor(event, now) {
  const sessions = new Map();
  const there = event.loads.map((l) => ({ ...l, n: l.n + l.held }));
  for (const l of there) sessions.set(spanText(l), (sessions.get(spanText(l)) ?? 0) + l.n);
  const lines = [...sessions].map(([time, n]) => `${time}: ${people(n)} booked`);
  if (sessions.size > 1) lines.push(`Most at once: ${people(peak(there))}`);
  return `${event.title}, ${event.place}\n${lines.join('\n')}\nRoom limit: ${event.capacity}${event.areas.length ? ` (${areasText(event.areas)})` : ''}${event.holds.length ? `\nHeld back: ${holdsText(event.holds)}` : ''}\nAs of ${when(now)}`;
}

export function venue({ event, venue: v, guests, now, places: mine, saved, tell, error }) {
  const known = mine.find((p) => p.id === v.place_id) ?? mine.find((p) => p.name.toLowerCase() === event.place.toLowerCase());
  const look = lookOf(event);
  const base = `/m/${event.manage_token}`;
  const asked = [...new Set([...event.questions, ...event.tickets.flatMap((t) => t.questions)].map((q) => q.text))].map((text) => ({ text, answers: guests.flatMap((g) => g.answers.filter((a) => a.text === text).map((a) => a.answer)) })).filter((q) => q.answers.length > 0);
  return page(`Venue, ${event.title}`, html`<main class="screen">
${sectionHead(event, 'venue', 'Guests only see where it is and the access list.')}
<div class="stack pad">
${problem(error)}${saved && html`<p class="note" role="status">${saved === 'place' ? 'Saved. Next time, pick it from Saved venues, next to where the event is.' : 'Saved.'}</p>`}${tell && html`<p class="warn">${tell}</p>`}
<form method="post" action="${base}/venue" id="venue-form" class="stack" data-once data-spans="${JSON.stringify(event.loads.map(({ start, end, open }) => ({ start, end, open })))}">
<section class="stack tight"><h2>Where it is</h2>
<label for="place"><strong>Location</strong></label><input class="field" id="place" name="place" value="${v.place ?? event.place}" maxlength="120" required>
${event.areas.length ? html`<div class="note stack tight"><strong>Fits ${event.capacity}</strong><span>${areasText(event.areas)}</span></div>` : html`<div class="split"><label for="capacity"><strong>How many people fit at once?</strong></label><span class="stepper"><button type="button" data-step="-1" data-for="capacity" aria-label="Fewer places">−</button><input id="capacity" name="capacity" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${v.capacity ?? event.capacity}" required><button type="button" data-step="1" data-for="capacity" aria-label="More places">+</button></span></div>`}
${event.holds.length > 0 && html`<p class="soft">Held back: ${holdsText(event.holds)}. <a href="${base}/edit">Change</a></p>`}
${mine.length > 0 && html`<a href="${base}/edit">Switch to a saved venue</a>`}</section>
<section class="stack tight"><h2>Your times</h2><p class="soft">${new Set(event.loads.map((l) => l.start.slice(0, 10))).size > 1 ? 'We use the same times for every day.' : 'We check these against your event.'}</p>
<div class="pair-times"><label><span>Get in from</span><input class="field" type="time" id="get_in" name="get_in" value="${v.get_in}"></label><label><span>Out by</span><input class="field" type="time" id="out_by" name="out_by" value="${v.out_by}"></label></div>
<ul class="notes" id="access" aria-live="polite">${accessNotes(event.loads, v.get_in, v.out_by).map((n) => html`<li class="${n.bad ? '' : 'fine'}">${n.text}</li>`)}</ul></section>
<section class="stack tight"><h2>Who to call</h2>
${!error && v.contacts.some((c) => c.reach) && html`<ul class="list">${v.contacts.filter((c) => c.reach).map((c) => html`<li class="row"><span><strong>${c.job || c.person || 'Contact'}</strong>${c.job && c.person && html`<small>${c.person}</small>`}</span><span>${contactLink(c.reach)}</span></li>`)}</ul>`}
${v.contacts.length > 0 ? html`<details class="note"><summary>Change contacts</summary><div class="stack tight">${rowList('contacts', 'c', v.contacts, contactRow, 'Add a contact')}</div></details>` : rowList('contacts', 'c', [], contactRow, 'Add a contact')}
<label for="notes"><strong>Notes</strong></label><textarea class="field" id="notes" name="notes" rows="3" maxlength="1000" placeholder="Where the keys are, how the alarm works">${v.notes}</textarea></section>
${accessBox(Array.isArray(v.access) || v.access === undefined ? event.access.join('\n') : v.access)}
<div class="note"><label class="tick"><input type="checkbox" name="remember" value="1" checked><span><strong>Save this venue for next time</strong></span></label><p class="soft">Keeps the room limit, times, contacts, access list, things you added to the list, and your parking, access and address details. ${known && html`<a href="/p/${known.token}">See what's saved</a>`}</p></div></form>
<section class="stack tight" id="numbers" data-questions="${JSON.stringify(asked)}"><h2>Numbers to pass on</h2><p class="soft">For the venue or caterer. Names are never included.</p>
${asked.map((q, i) => html`<label class="tick"><input type="checkbox" data-include="${i}"><span>Add answers to "${q.text}"</span></label>`)}
<textarea class="field" id="numbers-text" rows="6" readonly aria-label="Numbers to pass on">${numbersFor(event, now)}</textarea><button type="button" class="button" data-copy>Copy</button></section>
</div>
<footer class="foot"><button class="main" form="venue-form">Save venue</button></footer>
</main>`, { script: 'venue' });
}

const accessBox = (value) => html`<section class="stack tight"><h2>Access</h2><label for="access-list" class="soft">Guests see this before they book. One on each line, and only what you're sure of.</label><textarea class="field" id="access-list" name="access" rows="3" maxlength="2000">${value}</textarea>${wholeLines('access-list', accessIdeas)}</section>`;

const areaRow = (a, i) => html`<div class="area-row" data-area><label class="area-name"><span>Area</span><input class="field" name="a${i}_name" value="${a.name}" maxlength="60" placeholder="Stalls, Balcony, Foyer bar"></label><label><span>Fits</span><input class="field" name="a${i}_capacity" type="number" inputmode="numeric" min="1" max="${MAX_CAPACITY}" value="${a.capacity}" required></label><button type="button" class="cross" data-remove-area aria-label="Remove this area">×</button></div>`;

/** The venue editor. Without a token it is a new venue. */
export function place({ place: p, saved, error }) {
  const isNew = !p.token;
  const text = (name, label, more = '') => html`<div class="stack tight"><label for="${name}"><strong>${label}</strong></label><input class="field" id="${name}" name="${name}" value="${p[name] ?? ''}" ${more}></div>`;
  const area = (name, label, hint, value, chips) => html`<div class="stack tight"><label for="${name}"><strong>${label}</strong></label><span class="soft">${hint}</span><textarea class="field" id="${name}" name="${name}" rows="3" maxlength="${name === 'tasks' ? 4000 : 1000}">${value ?? ''}</textarea>${chips}</div>`;
  return page(isNew ? 'New venue' : `${p.name}, saved venue`, html`<main class="screen">
<header class="band free"><a href="${isNew ? '/new' : '/'}">${isNew ? 'New event' : 'Your events'}</a><div class="section-title">${icon('venue', 56)}<span><h1>${isNew ? 'New venue' : 'Edit venue'}</h1><span>${isNew ? 'Save it once, then pick it for any event.' : 'Fills in new events. Ones you\'ve already made don\'t change.'}</span></span></div></header>
<form method="post" action="${isNew ? '/new-venue' : `/p/${p.token}`}" class="stack pad" id="place-form" data-once>
${problem(error)}${saved && html`<div class="note stack tight" role="status"><strong>${saved === 'new' ? `${p.name} is saved` : 'Saved'}</strong>${saved === 'new' && html`<span>Pick it from Saved venues, next to the location, when you make an event.</span><a class="button" href="/new">Make an event</a>`}</div>`}
<section class="stack tight"><h2>The place</h2>
${text('name', 'Name', html`maxlength="120" required placeholder="Bowls club hall"`)}
</section>
<section class="stack tight"><h2>How many people fit?</h2><p class="soft">If tickets are for different parts, such as stalls and a balcony, add each one as an area.</p>
<div id="areas" class="stack tight ${p.areas.length > 1 ? '' : 'single'}">${p.areas.map(areaRow)}</div>
<div class="split"><strong id="area-total" role="status">${p.areas.length > 1 && `Fits ${p.areas.reduce((sum, a) => sum + (Number(a.capacity) || 0), 0)} in total`}</strong><button type="button" class="button slim" id="add-area" hidden>Add an area</button></div></section>
<section class="stack tight"><h2>Always held back</h2><p class="soft">Places that never go on sale here, such as crew or wheelchair spaces. You can change them for each event.</p>${holdRows(p.holds, p.areas.length > 1 ? p.areas : [], 'h')}</section>
<section class="stack tight"><h2>Usual times</h2><p class="soft">Leave these empty if they change each time.</p>
<div class="pair-times"><label><span>Get in from</span><input class="field" type="time" name="get_in" value="${p.get_in}"></label><label><span>Out by</span><input class="field" type="time" name="out_by" value="${p.out_by}"></label></div></section>
<section class="stack tight"><h2>Who to call</h2>
${rowList('contacts', 'c', p.contacts, contactRow, 'Add a contact')}
${area('notes', 'Private notes', 'Only you see these. Such as where the keys are.', p.notes)}</section>
${accessBox(p.access.join('\n'))}
<section class="stack tight"><h2>What guests need to know</h2>
${area('about', 'Before they book', 'Anyone looking at the event can read this.', p.about, promptChips('about', placeLabels.about.filter((l) => l !== 'Access')))}
${area('after_info', 'On their ticket', 'Only people who have booked see this.', p.after_info, promptChips('after_info', placeLabels.after_info))}</section>
<section class="stack tight"><h2>Every time you're here</h2>
${area('tasks', 'Always sort out', 'One on each line. They go on the checklist of each event here.', p.tasks.join('\n'), wholeLines('tasks', commonTasks))}</section>
</form>
${!isNew && html`<div class="pad"><details class="note"><summary>Remove this venue</summary><form method="post" action="/p/${p.token}/remove" class="stack tight"><span>This can't be undone. Your events stay as they are.</span><button class="button">Remove it</button></form></details></div>`}
<footer class="foot"><button class="main" form="place-form">Save venue</button></footer></main>`, { script: 'place' });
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
