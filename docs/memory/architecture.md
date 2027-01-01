# How Front Left fits together

What is true today. Change this file when the shape changes. The list of files is in `README.md`, under "Where things are".

## One app, two places it runs

- `src/app.js` answers every request, and runs the same on Node and on Cloudflare. It is given a store and options, and knows nothing about either place.
- `src/store.js` and `src/timetables.js` hold all data and rules, with no HTTP or HTML. They are given a small database object with `exec`, `prepare`, `transaction` and `close`.
- `src/server.js` and `src/local.js` run it on a computer, with `node:sqlite` and a file in `data/`.
- `src/worker.js` runs only the demo online. Each visitor gets a Durable Object with their own copy, wiped after 7 days. The id of the demo is on the end of every link.
- `public/schedule.js` has the rules for dates, overlaps and room limits. The server and the browser both use it.

## What a request goes through

1. The first part of the address picks the page: `e` guest, `m` organiser, `d` door, `c` crew, `t` ticket, `o` order, `p` saved venue, `me` own list.
2. The next part is a long random token, and for most pages that is what gives access. Organiser pages and paid tickets also check the account.
3. Forms are refused when they come from another site (`checkSameSite`).
4. A `Problem` is a mistake the person can fix, and its message is shown to them. An `HttpError` is everything else that was expected.
5. Pages are made in `src/views.js` with `html`, which escapes every value.

## Money

An order holds places for 30 minutes. It turns into a booking only when PayPal's test site says the right amount arrived (`src/payments.js`). Anything unclear is asked again every 5 minutes. The demo pretends instead. No real money can move.

## Getting it out

GitHub Actions runs `npm test` on pull requests and on `main`. Cloudflare builds every push to `main` and puts the online demo live. There is no live site for real events.

## Tests

`test/journey.test.js` drives the real server and store with a clock it controls. `test/worker.test.js` runs `src/worker.js` against a small stand-in for Cloudflare, which is not the same as trying it there. `test/memory.test.js` checks this folder.
