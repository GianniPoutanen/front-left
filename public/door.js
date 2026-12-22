// The door list. It checks for changes every few seconds, so several phones stay in step.
const $ = (id) => document.getElementById(id);
const base = location.pathname.replace(/\/$/, '');
let guests = [], left = 0, busy = false, version = 0;
let offline = false, lostSave = false;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function trouble(text) { $('trouble').textContent = text; $('trouble').hidden = !text; }

async function call(path, body) {
  const mine = ++version;
  let response;
  try {
    response = await fetch(`${base}/${path}`, body ? { method: 'POST', body: new URLSearchParams(body) } : {});
  } catch {
    offline = true;
    if (body) lostSave = true;
    throw new Error(body ? 'No connection, so that was not saved. Try again.' : 'No connection. This list may be out of date.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'That did not work. Try again.');
  if (mine === version) { ({ guests, left } = data); draw(); }
}

async function save(path, body) {
  if (busy) return;
  busy = true; draw();
  let saved = false;
  try { await call(path, body); trouble(''); saved = true; offline = lostSave = false; } catch (error) { trouble(error.message); await call('list').catch(() => {}); }
  busy = false; draw();
  return saved;
}

const arrive = (guest, arrived) => save('arrive', { id: guest.id, arrived });

function draw() {
  const find = $('find').value.trim().toLowerCase();
  const focus = document.activeElement?.dataset?.key;
  const shown = guests.filter((g) => `${g.name} ${g.answer}`.toLowerCase().includes(find));
  $('inside').textContent = guests.reduce((n, g) => n + g.arrived, 0);
  $('all').textContent = guests.reduce((n, g) => n + g.size, 0);
  $('guests').replaceChildren(...shown.map((g) => {
    const allIn = g.arrived === g.size;
    const label = allIn ? `${g.size} in` : g.arrived ? `Let other ${g.size - g.arrived} in` : `Let ${g.size} in`;
    const names = el('span', {}, el('strong', { textContent: g.name }));
    const detail = g.is_walk_in ? 'Walk-in' : g.answer;
    if (detail && detail !== g.name) names.append(el('small', { textContent: detail }));
    const main = el('button', { className: 'let', type: 'button', disabled: busy, onclick: () => arrive(g, allIn ? 0 : g.size) }, names, el('span', { textContent: label }));
    main.dataset.key = `let-${g.id}`;
    const row = el('li', { className: allIn ? 'here' : '' }, main);
    if (g.size > 1) {
      const step = (text, name, by) => {
        const b = el('button', { type: 'button', textContent: text, disabled: busy || g.arrived + by < 0 || g.arrived + by > g.size, onclick: () => arrive(g, g.arrived + by) });
        b.setAttribute('aria-label', `${name}, ${g.name}`);
        b.dataset.key = `${name}-${g.id}`;
        return b;
      };
      row.append(el('div', { className: 'some' }, step('−', 'One fewer here', -1), el('span', { textContent: `${g.arrived} of ${g.size} here` }), step('+', 'One more here', 1)));
    }
    return row;
  }));
  $('nobody').hidden = shown.length > 0;
  $('nobody').textContent = find ? 'Nobody by that name. Check the spelling, or add them as a walk-in.' : 'Nobody has booked yet.';
  $('walkin').disabled = busy || left < 1;
  $('walkin').textContent = left < 1 ? 'Full, no walk-ins' : 'Add a walk-in';
  if (focus) document.querySelector(`[data-key="${focus}"]`)?.focus();
}

$('find').addEventListener('input', draw);
// The key stays the same until it is saved, so trying again after a dropout can't add two people.
let walkInKey = '';
$('walkin').addEventListener('click', async () => {
  walkInKey ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  $('find').value = '';
  if (await save('walkin', { key: walkInKey })) walkInKey = '';
});

async function refresh() {
  if (busy || document.hidden) return;
  try {
    await call('list');
    if (offline) trouble(lostSave ? 'Back online. Check the last person you let in, in case it was not saved.' : '');
    offline = false;
  } catch (error) {
    if (!lostSave) trouble(error.message);
  }
}
refresh();
setInterval(refresh, 3000);
document.addEventListener('visibilitychange', refresh);
