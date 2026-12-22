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

// Questions that belong to one ticket only show once it is picked. Typed answers stay if they change their mind.
const asks = document.querySelectorAll('[data-for-ticket]');
if (asks.length) {
  const update = () => {
    const picked = document.querySelector('[name=ticket]:checked')?.value;
    for (const box of asks) box.hidden = box.disabled = box.dataset.forTicket !== picked;
  };
  for (const input of document.querySelectorAll('[data-for-ticket] [data-must]')) input.required = true;
  for (const choice of document.querySelectorAll('[name=ticket]')) choice.addEventListener('change', update);
  update();
}

for (const peek of document.querySelectorAll('[data-peek]')) {
  peek.hidden = false;
  const field = peek.parentElement.querySelector('[type=password]');
  peek.firstChild.addEventListener('change', (event) => { field.type = event.target.checked ? 'text' : 'password'; });
}

// Paid tickets need somewhere to send them, and the button says what it will cost.
const book = document.querySelector('[data-book]');
if (book) {
  const size = document.getElementById('size');
  const box = document.querySelector('[data-paid]');
  for (const input of box?.querySelectorAll('[data-must]') ?? []) input.required = true;
  const update = () => {
    const picked = document.querySelector('[name=ticket]:checked');
    const cents = Number(picked?.dataset.cents ?? (size.dataset.cents || 0));
    const choices = [...document.querySelectorAll('[name=ticket]')];
    const paid = cents > 0 || (!picked && choices.length > 0 && choices.every((c) => c.dataset.cents > 0));
    const total = cents * (Number(size.value) || 1);
    if (box) box.hidden = box.disabled = !paid;
    const logIn = paid && 'logIn' in book.dataset;
    book.formNoValidate = logIn;
    book.textContent = logIn ? 'Log in to buy' : cents ? `Continue to payment, $${(total / 100).toFixed(total % 100 ? 2 : 0)}` : paid ? 'Continue to payment' : 'Book my place';
  };
  book.form.addEventListener('input', update);
  book.form.addEventListener('change', update);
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
