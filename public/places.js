// Picking a saved venue fills in what was saved there. Picking none puts back what was there before.
const picker = document.getElementById('saved');

if (picker) {
  const places = JSON.parse(picker.dataset.places);
  const $ = (id) => document.getElementById(id);
  const fields = ['place', 'capacity', 'about', 'after_info'];
  const labelOf = (line) => line.slice(0, line.indexOf(':') + 1);
  const lines = (text) => text.split('\n').filter((line) => line.trim());
  const values = () => Object.fromEntries(fields.map((id) => [id, $(id).value]));
  let current = picker.value;
  let undo = null;

  function set(id, value) {
    $(id).value = value;
    $(id).dispatchEvent(new Event('input', { bubbles: true }));
  }

  // The last venue's own lines, such as its door code, must not follow the event somewhere else.
  function dropLines(place) {
    for (const id of ['about', 'after_info']) set(id, $(id).value.split('\n').filter((line) => !line.trim() || !lines(place[id]).includes(line)).join('\n').trim());
  }

  function putIn(place) {
    set('place', place.name);
    set('capacity', place.capacity);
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
    if (undo) for (const id of fields) if ($(id).value === undo.after[id]) set(id, undo.before[id]);
    const before = undo?.before ?? values();
    if (next) {
      if (places[current]) dropLines(places[current]);
      if (undo && places[undo.from]) dropLines(places[undo.from]);
      putIn(next);
      undo = { before, after: values(), from: undo ? undo.from : current };
    } else undo = null;
    current = picker.value;
    $('places-note').textContent = !next ? '' : picker.dataset.editing
      ? `Room limit is now ${next.capacity}. Saving also updates the contact and times on your Venue page.`
      : `Filled in from last time. Room limit: ${next.capacity}.`;
    name();
  });
  name();
  picker.hidden = false;
}
