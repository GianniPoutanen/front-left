// Small helpers. Pages still work without them.
for (const button of document.querySelectorAll('[data-step]')) {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.for);
    const next = (Number(input.value) || 0) + Number(button.dataset.step);
    input.value = Math.min(Number(input.max), Math.max(Number(input.min), next));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

for (const choice of document.querySelectorAll('[data-left]')) {
  const update = () => {
    if (!choice.checked) return;
    const size = document.getElementById('size');
    size.max = choice.dataset.left;
    size.value = Math.min(Number(size.value) || 1, Number(size.max));
  };
  choice.addEventListener('change', update);
  update();
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const input = button.parentElement.querySelector('input:not([type=checkbox]), textarea');
    input.select();
    let copied = false;
    try { await navigator.clipboard.writeText(input.value); copied = true; } catch { copied = document.execCommand('copy'); }
    button.textContent = copied ? 'Copied' : 'Press Ctrl+C';
    setTimeout(() => { button.textContent = 'Copy'; }, 2000);
  });
}

for (const form of document.querySelectorAll('[data-once]')) {
  form.addEventListener('submit', (e) => {
    if (e.defaultPrevented) return;
    for (const b of form.querySelectorAll('button:not([type=button])')) b.disabled = true;
  });
}
// A link to a folded section opens it.
const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
if (target instanceof HTMLDetailsElement) target.open = true;

// Coming back with the browser's back button should not leave buttons stuck.
addEventListener('pageshow', (e) => { if (e.persisted) for (const b of document.querySelectorAll('[data-once] button')) b.disabled = false; });
