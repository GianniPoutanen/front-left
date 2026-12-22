# Small event ticketing

Simple ticketing for small events. This is the first working version: free events, from creating one to letting people in.

## Run it

You need [Node](https://nodejs.org) 24 or newer. There is nothing to install.

- `npm start` opens it on this computer only, at http://localhost:3000
- `npm run share` also lets phones on the same Wi-Fi use it. Windows may ask to allow Node through the firewall.
- `npm test` runs the automated tests

Events are saved in `data/app.db`. Delete the `data` folder to start again.

## What it does

1. Pick a type of event. The form is already filled in.
2. Open bookings and share the guest link.
3. Guests book up to 8 free places, with no account.
4. Whoever is on the door opens the door link, finds names and lets people in. Several phones can do this at once.

## Links are the keys

There are no accounts yet. Each event has three links, and anyone who has a link can use it:

- **Guest link:** book places
- **Door link:** see the guest list and let people in
- **Private link:** see and change everything

## Not in this version

Payments, refunds, emails, seats, tables, time slots, several ticket prices, saved venues, and moving or cancelling an event.

Before putting it on the public internet it needs HTTPS, organiser accounts, limits on repeated bookings, backups, a privacy notice and a time zone for each event. Times currently follow the clock of the computer running it.

## Where things are

- `src/store.js`: data and rules, such as never overselling
- `src/server.js`: addresses and requests
- `src/views.js`: pages
- `src/templates.js`: the ready-made events
- `public/`: styles, small helpers and the door list
- `test/`: automated tests
