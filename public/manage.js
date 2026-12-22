import './app.js';
import { colourOf, roomView } from './room.js';

const root = document.getElementById('room');
root.hidden = false;
const plan = JSON.parse(root.dataset.plan);
// A draft has no bookings yet, so it only shows what could happen.
roomView(root, { showBooked: plan.live }).update(plan);
for (const dot of document.querySelectorAll('[data-dot]')) dot.style.background = colourOf(dot.dataset.dot);
