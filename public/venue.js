// The organiser's venue page: ticking things off, checking times, and numbers to copy.
import './app.js';
import { accessNotes } from './schedule.js';

const $ = (id) => document.getElementById(id);

// Ticks save straight away without reloading, so half-typed contact details are kept.
let busy = false;
document.addEventListener('submit', async (e) => {
  if (!e.target.matches('[data-task]')) return;
  e.preventDefault();
  if (busy) return;
  busy = true;
  const body = new URLSearchParams(new FormData(e.target, e.submitter));
  const key = e.submitter?.dataset.key ?? 'add';
  try {
    const reply = await fetch(e.target.action, { method: 'POST', body });
    if (!reply.ok) throw new Error('That was not saved. Reload the page and try again.');
    const fresh = new DOMParser().parseFromString(await reply.text(), 'text/html').getElementById('tasks');
    $('tasks').replaceWith(fresh);
    fresh.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  } catch (error) {
    $('task-trouble').textContent = error instanceof TypeError ? 'No connection, so that was not saved. Try again.' : error.message;
    $('task-trouble').hidden = false;
  }
  busy = false;
});

const spans = JSON.parse($('venue-form').dataset.spans);
$('venue-form').addEventListener('input', () => {
  $('access').replaceChildren(...accessNotes(spans, $('get_in').value, $('out_by').value).map((n) => Object.assign(document.createElement('li'), { textContent: n.text, className: n.bad ? '' : 'fine' })));
});

// Answers that match are counted together.
const questions = JSON.parse($('numbers').dataset.questions);
const start = $('numbers-text').value;
$('numbers').addEventListener('change', () => {
  const parts = [...document.querySelectorAll('[data-include]:checked')].map((box) => {
    const { text, answers } = questions[box.dataset.include];
    const counts = new Map();
    for (const a of answers) { const k = a.toLowerCase(); counts.set(k, { a: counts.get(k)?.a ?? a, n: (counts.get(k)?.n ?? 0) + 1 }); }
    return `\n\n${text}\n${[...counts.values()].sort((x, y) => y.n - x.n).map(({ a, n }) => (n > 1 ? `${a} (${n} bookings)` : a)).join('\n')}`;
  });
  $('numbers-text').value = start + parts.join('');
  $('numbers-text').rows = Math.min(16, $('numbers-text').value.split('\n').length + 1);
});
