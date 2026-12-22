// The organiser's venue page: checking times and numbers to copy.
import './app.js';
import { promptChips } from './prompts.js';
import { rowList } from './rows.js';
import { accessNotes } from './schedule.js';

const $ = (id) => document.getElementById(id);
rowList($('contacts'));
promptChips($('venue-form'));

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
