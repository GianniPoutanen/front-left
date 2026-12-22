// html`...` escapes every value, unless the value is itself made with html`...`.
class Safe { constructor(text) { this.text = text; } toString() { return this.text; } }
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function render(value) {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  if (value instanceof Safe) return value.text;
  return String(value).replace(/[&<>"']/g, (c) => MAP[c]);
}

export const html = (parts, ...values) => new Safe(parts.reduce((out, part, i) => out + render(values[i - 1]) + part));
