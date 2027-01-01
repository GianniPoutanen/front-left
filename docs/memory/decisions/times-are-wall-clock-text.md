---
summary: Event times are stored as local text like 2027-02-20T19:00, with no time zone. Don't convert them to UTC.
files: public/schedule.js, src/store.js, src/worker.js
source: comments in public/schedule.js and wallClock in src/store.js
checked: 2027-01-02
---

Times are what the clock on the venue's wall says (`YYYY-MM-DDTHH:MM`), compared as text or as minutes. They are "never tied to a time zone". On Cloudflare, where the clock is UTC, `clockIn` in `src/worker.js` gives the store a clock that reads as the visitor's.

So: use `wallClock`, and `minutes` and `wall` from `public/schedule.js`. Take the time from the store's `now`, never `new Date()`, or tests with their own clock and the online demo both go wrong. Don't use `toISOString()` for event times. Moments that are not about the event, such as `created_at` and `expires_at`, are real time and that is fine.

A time zone for each event is listed in the README as needed before the public internet. That would replace this.
