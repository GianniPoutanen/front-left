// The second page of the event form, and moving between the two pages.
const $ = (id) => document.getElementById(id);
const form = $('event-form');
const editing = form.hasAttribute('data-editing');
const list = $('questions');
let current = 'tickets';

// ---- Moving between pages ----
function show(name, { focus = true } = {}) {
  current = name;
  for (const part of form.querySelectorAll('[data-page]')) part.hidden = part.dataset.page !== name;
  $('next').hidden = editing || name === 'guests';
  $('save').hidden = !editing && name === 'tickets';
  $('back').hidden = !editing && name === 'guests';
  $('to-tickets').hidden = editing || name === 'tickets';
  $('done').hidden = true;
  if (editing) {
    $('pages').hidden = false;
    for (const b of $('pages').children) b.setAttribute('aria-pressed', b.dataset.go === name);
  } else {
    $('step').hidden = false;
    $('step').textContent = name === 'tickets' ? 'Step 1 of 2: tickets' : `Step 2 of 2: ${$('title').value.trim()}`;
  }
  if (!focus) return;
  scrollTo(0, 0);
  if (name === 'guests') $('guests-title').focus({ preventScroll: true });
}

const pageFromAddress = () => (location.hash === '#guests' ? 'guests' : 'tickets');
function go(name) {
  if (name === current) return;
  // Moving on shows what still needs filling in, before the page changes.
  if (name === 'guests' && !editing && !form.reportValidity()) return;
  history.pushState(null, '', name === 'guests' ? '#guests' : location.pathname);
  show(name);
}
$('next').addEventListener('click', () => go('guests'));
$('to-tickets').addEventListener('click', () => go('tickets'));
$('pages')?.addEventListener('click', (e) => { if (e.target.dataset.go) go(e.target.dataset.go); });
addEventListener('popstate', () => show(pageFromAddress()));

// Pressing Enter on the first page moves on, rather than opening bookings early.
form.addEventListener('submit', (e) => {
  if (editing || current === 'guests') return;
  e.preventDefault();
  go('guests');
}, true);

// A browser can't point at a missing answer on a hidden page, so turn to it first.
let turned = false;
form.addEventListener('invalid', (e) => {
  if (turned) return;
  turned = true;
  setTimeout(() => { turned = false; });
  const name = e.target.closest('[data-page]')?.dataset.page;
  if (name && name !== current) show(name, { focus: false });
  const fold = e.target.closest('details');
  if (fold) fold.open = true;
}, true);

// ---- Tap a prompt to start a line ----
for (const chips of form.querySelectorAll('[data-prompts]')) {
  const box = $(chips.dataset.prompts);
  chips.hidden = false;
  chips.addEventListener('click', (e) => {
    const { prompt } = e.target.dataset;
    if (!prompt) return;
    const start = `${prompt}: `;
    let row = box.value.split('\n').findIndex((line) => line.startsWith(`${prompt}:`));
    if (row < 0) {
      const text = box.value.trimEnd();
      if (text.length + start.length + 1 > box.maxLength) return;
      box.value = text ? `${text}\n${start}` : start;
      row = box.value.split('\n').length - 1;
      summarise();
    }
    const end = box.value.split('\n').slice(0, row + 1).join('\n').length;
    box.focus();
    box.setSelectionRange(end, end);
  });
}

// ---- What each closed section holds ----
function summarise() {
  const say = (id, text) => { $(`fold-${id}`).querySelector('[data-summary]').textContent = text; };
  const n = rows().length;
  say('before', $('about').value.trim().replace(/\s+/g, ' ') || 'Nothing added');
  say('ask', n === 0 ? 'None' : n === 1 ? '1 question' : `${n} questions`);
  const contact = $('contact').value.trim();
  const details = $('after_info').value.trim();
  say('after', contact && details ? 'Contact and private details' : contact ? 'Contact' : details ? 'Private details' : 'Nothing added');
}
form.addEventListener('input', summarise);

// ---- Questions ----
const rows = () => [...list.querySelectorAll('[data-question]')];
const part = (row, name) => row.querySelector(`[data-field="${name}"]`);

function refresh() {
  const all = rows();
  all.forEach((row, i) => {
    row.querySelector('legend').textContent = `Question ${i + 1}`;
    for (const name of ['id', 'text', 'required', 'door']) part(row, name).name = `q${i}_${name}`;
  });
  const used = new Set(all.map((row) => part(row, 'text').value.trim()));
  const full = all.length >= 5;
  $('ready').hidden = full;
  $('enough').hidden = !full;
  for (const b of $('ready').children) b.hidden = Boolean(b.dataset.ready) && used.has(b.dataset.ready);
  summarise();
}

$('ready').addEventListener('click', (e) => {
  const text = e.target.dataset.ready;
  if (text === undefined) return;
  list.append($('question-row').content.cloneNode(true));
  const row = rows().at(-1);
  part(row, 'text').value = text;
  part(row, 'door').checked = 'door' in e.target.dataset;
  refresh();
  part(row, text ? 'required' : 'text').focus();
});
list.addEventListener('click', (e) => {
  if (!('removeQuestion' in e.target.dataset)) return;
  e.target.closest('[data-question]').remove();
  refresh();
  $('ready').querySelector('button:not([hidden])').focus();
});
list.addEventListener('input', refresh);
refresh();

// A saved event can open on either page. A new one starts at the beginning unless the server sent it back.
show(form.dataset.start === 'guests' || (editing && pageFromAddress() === 'guests') ? 'guests' : 'tickets', { focus: false });
