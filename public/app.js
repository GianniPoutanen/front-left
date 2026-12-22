// Small helpers. Every form still works without them.
for (const button of document.querySelectorAll('[data-step]')) {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.for);
    const next = (Number(input.value) || 0) + Number(button.dataset.step);
    input.value = Math.min(Number(input.max), Math.max(Number(input.min), next));
  });
}

for (const box of document.querySelectorAll('[data-shows]')) {
  const target = document.getElementById(box.dataset.shows);
  const update = () => { target.hidden = !box.checked; };
  box.addEventListener('change', update);
  update();
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const input = button.parentElement.querySelector('input');
    input.select();
    let copied = false;
    try { await navigator.clipboard.writeText(input.value); copied = true; } catch { copied = document.execCommand('copy'); }
    button.textContent = copied ? 'Copied' : 'Press Ctrl+C';
    setTimeout(() => { button.textContent = 'Copy'; }, 2000);
  });
}

for (const form of document.querySelectorAll('[data-once]')) {
  form.addEventListener('submit', () => { for (const b of form.querySelectorAll('button:not([type=button])')) b.disabled = true; });
}
// Coming back with the browser's back button should not leave buttons stuck.
addEventListener('pageshow', (e) => { if (e.persisted) for (const b of document.querySelectorAll('[data-once] button')) b.disabled = false; });
