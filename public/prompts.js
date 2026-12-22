// Buttons that add a line to a text box: either a label to finish, such as "Parking: ", or a whole line.
export function promptChips(root, changed = () => {}) {
  for (const chips of root.querySelectorAll('[data-prompts]')) {
    const box = document.getElementById(chips.dataset.prompts);
    chips.hidden = false;
    chips.addEventListener('click', (e) => {
      const { prompt, line } = e.target.dataset;
      if (!prompt && !line) return;
      const start = line ?? `${prompt}: `;
      let row = box.value.split('\n').findIndex((text) => (line ? text.trim().toLowerCase() === line.toLowerCase() : text.startsWith(`${prompt}:`)));
      if (row < 0) {
        const text = box.value.trimEnd();
        if (text.length + start.length + 1 > box.maxLength) return;
        box.value = text ? `${text}\n${start}` : start;
        row = box.value.split('\n').length - 1;
        changed();
      }
      const end = box.value.split('\n').slice(0, row + 1).join('\n').length;
      box.focus();
      box.setSelectionRange(end, end);
    });
  }
}
