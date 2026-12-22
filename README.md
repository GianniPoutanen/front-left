# Front Left

Simple ticketing for small events. This is the first working version: free events, from creating one to letting people in.

## Run it

You need [Node](https://nodejs.org) 24 or newer. There is nothing to install.

- `npm start` opens it on this computer only, at http://localhost:3000
- `npm run share` also lets phones on the same Wi-Fi use it. Windows may ask to allow Node through the firewall.
- `npm run demo` opens a demo with made-up events, at http://localhost:4000. It never touches your real events, phones on the same Wi-Fi can use it, and it resets when restarted or when you press **Start again**.
  The demo opens on a pretend login with two sides. **Guest** has what's on and your tickets. **Organiser** is the rest of the app. Both share the same events. The real app has no logins.
- `npm test` runs the automated tests

Events are saved in `data/app.db`. Delete the `data` folder to start again.

## Put the demo online

The demo can run on [Cloudflare Workers](https://developers.cloudflare.com/workers/). Each visitor gets their own copy of the made-up events, which is wiped 7 days after they start it. This is only for the demo, not for real events.

1. In the Cloudflare dashboard, create a Worker by importing this GitHub repository.
2. Name it `front-left`, leave the build command empty, and set the deploy command to `npx wrangler@4.176.2 deploy`.
3. Deploy, then open the address Cloudflare gives you.

After that, each push to `main` updates it. The settings are in `wrangler.jsonc`. To try it on your own computer first, run `npx wrangler@4.176.2 dev`, which downloads Cloudflare's tools (a few hundred MB).

## What it does

1. Pick a type of event. The form is already filled in.
   Add more dates, times or ticket types if you need them (each ticket can be duplicated, or have its places and times copied to another), and slide through the event to see how full the room could get.
2. On the second page, say what guests should know before they book, ask up to 5 questions, and add contact and private details that only show on the ticket. It is all optional. Each question says whether the door sees its answers.
3. The event starts as a draft on its dashboard. Check each section, see it as guests will, then open bookings and share the guest link. Until then the guest link gives nothing away. Bookings can be paused later.
4. Guests book up to 8 free places, with no account.
5. Whoever is on the door opens the door link, finds names and lets people in. Several phones can do this at once.

## Planning the venue

Each event's dashboard has a private Venue section with the location, room limit, a checklist, access times checked against the event, a venue contact, and numbers to copy for the venue or caterer. Guests and the door never see it.

Saving it can also remember the place. Next time, pick it from **Saved venues** beside the location, when making or editing an event, to fill in the room limit, times, contact, your own checklist items, and parking, access and address details.

## Links are the keys

There are no passwords. Under **Use another device** on the start page is one private link that opens all your events and places on another phone or computer. It is also your backup. If someone else gets it, make a new one there and the old link stops working.

Each event also has three links, and anyone who has a link can use it:

- **Guest link:** book places
- **Door link:** see the guest list and let people in
- **Private link:** see and change everything

## Not in this version

Payments, refunds, emails, seats, tables, ticket prices, and cancelling an event or one of its dates.

Before putting it on the public internet it needs HTTPS, organiser accounts, limits on repeated bookings, backups, a privacy notice and a time zone for each event. Times currently follow the clock of the computer running it.

## Dates, tickets and the room limit

An event has one room limit and one or more tickets. Each ticket covers one or more times:

- Time slots, or a show on three nights: one ticket for each, and guests pick one
- A course or a weekend pass: one ticket with several times, and guests come to all of them

A booking is only accepted if there is room at every moment that ticket covers. When one group leaves as another arrives, they don't count as overlapping, but the organiser is told if the changeover could be crowded. With no end time, places are held until 6 the next morning, in case people stay. The limit covers the whole room. Areas that share a limit across several tickets aren't supported yet.

## Where things are

- `src/store.js`: data and rules, such as never overselling
- `src/app.js`: addresses and requests
- `src/server.js` and `src/local.js`: running it on a computer
- `src/worker.js`: running the demo on Cloudflare
- `src/views.js`: pages
- `src/templates.js`: the ready-made events
- `public/schedule.js`: overlaps and room limits, shared by the server and the slider
- `src/demo.js`: the made-up events in the demo
- `public/room.js`: the time slider
- `public/places.js`: filling in a saved place
- `public/venue.js`: the organiser's venue page
- `public/form.js` and `public/guests.js`: the two pages of the event form
- `public/`: styles, small helpers and the door list
- `test/`: automated tests
