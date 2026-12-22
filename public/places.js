// Picking a saved venue fills in what was saved there. Picking none puts back what was there before.
const picker = document.getElementById('saved');

if (picker) {
  const places = JSON.parse(picker.dataset.places);
  const $ = (id) => document.getElementById(id);
  const fields = ['place', 'capacity', 'about', 'after_info', 'areas', 'holds'];
  const labelOf = (line) => line.slice(0, line.indexOf(':') + 1);
  const lines = (text) => text.split('\n').filter((line) => line.trim());
  const values = () => Object.fromEntries(fields.map((id) => [id, $(id).value]));
  let current = picker.value;
  let undo = null;

  function set(id, value) {
    $(id).value = value;
    $(id).dispatchEvent(new Event('input', { bubbles: true }));
  }

  const list = (text) => JSON.parse(text);
  function dropHolds(place) {
    const same = (h) => JSON.stringify([h.what, h.area, h.places]);
    const theirs = list(place.holds).map(same);
    set('holds', JSON.stringify(list($('holds').value).filter((h) => !theirs.includes(same(h)))));
  }

  // The last venue's own lines, such as its door code, must not follow the event somewhere else.
  function dropLines(place) {
    dropHolds(place);
    for (const id of ['about', 'after_info']) set(id, $(id).value.split('\n').filter((line) => !line.trim() || !lines(place[id]).includes(line)).join('\n').trim());
  }

  function putIn(place) {
    set('place', place.name);
    set('capacity', place.capacity);
    set('areas', place.areas);
    // Places the organiser was already holding stay, next to the ones this venue always holds.
    const always = list(place.holds);
    const mine = list($('holds').value);
    const like = (a, b) => a.what.toLowerCase() === b.what.toLowerCase();
    set('holds', JSON.stringify([...always.map((a) => ({ ...a, id: mine.find((h) => like(a, h))?.id ?? '' })), ...mine.filter((h) => !always.some((a) => like(a, h)))]));
    for (const id of ['about', 'after_info']) {
      const fresh = lines(place[id]);
      const labels = fresh.map(labelOf).filter(Boolean);
      // Swap out a line that has the same label, so nothing is said twice.
      const kept = $(id).value.split('\n').filter((line) => !labels.some((label) => line.startsWith(label)));
      set(id, [...kept, ...fresh].join('\n').trim());
    }
  }

  const name = () => { picker.options[0].textContent = picker.value ? 'None, type it in' : 'Saved venues'; };
  picker.addEventListener('change', () => {
    const next = places[picker.value];
    // Anything typed since the last pick is kept.
    if (undo) for (const id of fields.filter((f) => $(f).value === undo.after[f])) set(id, undo.before[id]);
    const before = undo?.before ?? values();
    if (next) {
      if (places[current]) dropLines(places[current]);
      if (undo && places[undo.from]) dropLines(places[undo.from]);
      putIn(next);
      undo = { before, after: values(), from: undo ? undo.from : current };
    } else {
      undo = null;
      if (places[current]) dropHolds(places[current]);
      // Areas belong to a saved venue, so a typed-in place goes back to one room limit.
      if ($('areas').value !== '[]') set('areas', '[]');
    }
    current = picker.value;
    $('places-note').textContent = !next ? '' : picker.dataset.editing
      ? `It fits ${next.capacity}. Saving also updates the contact and times on your Venue page.`
      : `Filled in from last time. It fits ${next.capacity}.`;
    name();
  });
  name();
  picker.hidden = false;
}
