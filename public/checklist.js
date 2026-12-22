// Ticking things off the organiser's list.
import './app.js';

const $ = (id) => document.getElementById(id);

// On a phone, the picked day can start off the side of the screen.
for (const tab of document.querySelectorAll('.days [aria-current]')) tab.parentElement.scrollLeft = tab.offsetLeft - tab.parentElement.offsetLeft - 60;

// Ticks save straight away without reloading.
let busy = false;
document.addEventListener('submit', async (e) => {
  if (!e.target.matches('[data-task]')) return;
  e.preventDefault();
  if (busy) return;
  busy = true;
  const body = new URLSearchParams(new FormData(e.target, e.submitter));
  const key = e.submitter?.dataset.key ?? 'add';
  try {
    const reply = await fetch(e.target.action, { method: 'POST', body });
    if (!reply.ok) throw new Error('That was not saved. Reload the page and try again.');
    const fresh = new DOMParser().parseFromString(await reply.text(), 'text/html').getElementById('tasks');
    $('tasks').replaceWith(fresh);
    fresh.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  } catch (error) {
    $('task-trouble').textContent = error instanceof TypeError ? 'No connection, so that was not saved. Try again.' : error.message;
    $('task-trouble').hidden = false;
  }
  busy = false;
});
