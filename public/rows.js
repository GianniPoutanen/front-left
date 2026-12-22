// A list people add to one piece at a time, such as contacts or held-back places.
// It needs <div id="x" data-rows="c">, a <template id="x-row"> for an empty piece, and a button with data-add-row="x".
// Fields are marked data-part. With data-rows="c" they are sent as c0_person, c1_person and so on.
export function rowList(list, { max = 20, changed = () => {}, made = () => {} } = {}) {
  const add = document.querySelector(`[data-add-row="${list.id}"]`);
  const blank = document.getElementById(`${list.id}-row`);
  const rows = () => [...list.children];
  const parts = (row) => [...row.querySelectorAll('[data-part]')];

  function refresh() {
    if (list.dataset.rows) rows().forEach((row, i) => parts(row).forEach((p) => { p.name = `${list.dataset.rows}${i}_${p.dataset.part}`; }));
    add.hidden = rows().length >= max;
    changed();
  }
  function put(values = {}) {
    list.append(blank.content.cloneNode(true));
    const row = list.lastElementChild;
    for (const p of parts(row)) p.value = values[p.dataset.part] ?? '';
    made(row, values);
    return row;
  }
  add.addEventListener('click', () => { const row = put(); refresh(); parts(row)[0].focus(); });
  list.addEventListener('click', (e) => {
    if (!e.target.closest('[data-remove-row]')) return;
    rows().find((row) => row.contains(e.target)).remove();
    refresh();
    add.focus();
  });
  list.addEventListener('input', changed);
  add.hidden = rows().length >= max;
  return {
    rows,
    values: () => rows().map((row) => Object.fromEntries(parts(row).map((p) => [p.dataset.part, p.value.trim()]))),
    set(all) { list.replaceChildren(); all.forEach(put); refresh(); },
  };
}

/** Fills an area menu. Something that can't be matched asks again instead of guessing. */
export function areaOptions(select, areas, was) {
  select.replaceChildren(new Option('Pick an area', ''), ...areas.map((a) => new Option(a.capacity ? `${a.name} (fits ${a.capacity})` : a.name, a.name)));
  select.value = areas.find((a) => a.name === was)?.name ?? '';
  select.required = areas.length > 0;
}
