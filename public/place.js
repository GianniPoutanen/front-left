// The venue editor.
import './app.js';
import { promptChips } from './prompts.js';
import { areaOptions, rowList } from './rows.js';

promptChips(document.getElementById('place-form'));
rowList(document.getElementById('contacts'));

// ---- Areas ----
const areas = document.getElementById('areas');
const rows = () => [...areas.querySelectorAll('[data-area]')];
const part = (row, name) => row.querySelector(`[name$="_${name}"]`);

// Held places follow an area when it is renamed.
let names = [];
const areaPick = (row) => row.querySelector('[data-part="area"]');
const holds = rowList(document.getElementById('hold-list'), { made: (row) => areaOptions(areaPick(row), names) });
function nameAreas(all) {
  const next = all.length > 1 ? all.map((row) => ({ name: part(row, 'name').value.trim() })) : [];
  document.getElementById('holding').classList.toggle('no-areas', !next.length);
  for (const row of holds.rows()) {
    const pick = areaPick(row);
    const at = pick.selectedIndex;
    const same = next.length === names.length && at > 0;
    areaOptions(pick, next, pick.value);
    if (same) pick.selectedIndex = at;
  }
  names = next;
}

function refresh() {
  const all = rows();
  areas.classList.toggle('single', all.length === 1);
  all.forEach((row, i) => {
    for (const name of ['name', 'capacity']) part(row, name).name = `a${i}_${name}`;
    part(row, 'name').required = all.length > 1;
  });
  const sum = all.reduce((n, row) => n + (Math.floor(Number(part(row, 'capacity').value)) || 0), 0);
  document.getElementById('area-total').textContent = all.length > 1 ? `Fits ${sum.toLocaleString('en-AU')} in total` : '';
  document.getElementById('add-area').hidden = all.length >= 20;
  nameAreas(all);
}
document.getElementById('add-area').addEventListener('click', () => {
  const row = rows().at(-1).cloneNode(true);
  for (const input of row.querySelectorAll('input')) input.value = '';
  areas.append(row);
  refresh();
  const [first] = rows();
  // The first area had no name to fill in until now.
  part(part(first, 'name').value ? row : first, 'name').focus();
});
areas.addEventListener('click', (e) => {
  if (!e.target.closest('[data-remove-area]')) return;
  e.target.closest('[data-area]').remove();
  refresh();
  document.getElementById('add-area').focus();
});
areas.addEventListener('input', refresh);
refresh();
