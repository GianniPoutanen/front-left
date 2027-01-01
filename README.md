# Front Left

Simple ticketing for small events. This is an early version: from creating an event to letting people in. Free events work fully. Paid tickets only work with pretend money, in the demo or through PayPal's test site.

## Run it

You need [Node](https://nodejs.org) 24 or newer. There is nothing to install.

- `npm start` opens it on this computer only, at http://localhost:3000
- `npm run share` also lets phones on the same Wi-Fi use it. Windows may ask to allow Node through the firewall.
- `npm run demo` opens a demo with made-up events, at http://localhost:4000. It never touches your real events, phones on the same Wi-Fi can use it, and it resets when restarted or when you press **Start again**.
  The demo opens on a pretend login with two sides. **Guest** has what's on and your tickets. **Organiser** is the rest of the app. Both share the same events. The real app has real accounts instead.
- `npm test` runs the automated tests

Events are saved in `data/app.db`. Delete the `data` folder to start again.

## Put the demo online

The demo can run on [Cloudflare Workers](https://developers.cloudflare.com/workers/). Each visitor gets their own copy of the made-up events, which is wiped 7 days after they start it. This is only for the demo, not for real events.

1. In the Cloudflare dashboard, create a Worker by importing this GitHub repository.
2. Name it `front-left`, leave the build command empty, and set the deploy command to `npx wrangler@4.176.2 deploy`.
3. Deploy, then open the address Cloudflare gives you.

After that, each push to `main` updates it. The settings are in `wrangler.jsonc`. To try it on your own computer first, run `npx wrangler@4.176.2 dev`, which downloads Cloudflare's tools (a few hundred MB).

## What it does

1. Press **New event**, then start from scratch or from an example with the details already filled in.
   Add more dates, times or ticket types if you need them (each ticket can be duplicated, or have its places and times copied to another), and slide through the event to see how full the room could get.
2. On the second page, say what guests should know before they book, ask up to 5 questions, and add contact and private details that only show on the ticket. It is all optional. Each question says whether the door sees its answers.
3. The event starts as a draft on its dashboard. Check each section, see it as guests will, then open bookings and share the guest link. Until then the guest link gives nothing away. Bookings can be paused later.
4. Guests book up to 8 places. Free ones don't need an account, but with one their tickets stay together. Paid tickets need an account and stay in it, so nobody else can open them. They also ask for an email and phone number, and places are held for 30 minutes while someone pays.
5. Whoever is on the door opens the door link, finds names and lets people in. Several phones can do this at once.

## Dashboard sections

Each event's dashboard leads to a page for each part of running it.

**Needed to go live, and working now**

1. Tickets & Passes: ticket types, places, and how full the room gets
2. Calendar & Schedule: a tab for each day, with ticket times and your own timetables. Make one for each stage, area or job, repeat entries through the day, and tick jobs off. Each timetable can have a private link for crew. If every date of an event moves by the same number of days, the dashboard offers to move the timetables too
3. Venue & Floor Plan: details, contact and access (no floor plan yet)
4. Checklist & Planning
5. Wristbands & Access: the door list and its link (no wristbands yet)
6. Sales & Analytics: bookings by ticket and who is coming (no charts yet)

**Later, in this order**

1. Timeline & Runsheet
2. Crew & Staff
3. Budget & Costs
4. Team Comms
5. Stage & Production

Sections are listed at the top of the dashboard code in `src/views.js`.

## Planning the venue

The Venue section has the location, room limit, access times checked against the event, a venue contact, and numbers to copy for the venue or caterer. The checklist has its own section. Guests and the door never see either.

Press **Add a venue** on the New event page to save a place you use often, or save one from an event's Venue section. Next time, pick it from **Saved venues** beside the location, when making or editing an event, to fill in the room limit, times, contact, your own checklist items, and parking, access and address details.

## Guests' details and payments

- **Card details** are never asked for or stored. Real payments will happen on a payment company's own page.
- **Emails and phone numbers** are only asked for with paid tickets. They are encrypted (AES-256-GCM) before they are saved. Pages only ever show part of them, and the door sees neither.
- **The key** that unlocks them is made on first start, in `contact-details.key`, or can be set as `FRONT_LEFT_KEY` (32 bytes, base64). Keep a copy somewhere safe and apart from the `data` folder. Without it the details can't be read again. Never put it on GitHub: `.gitignore` leaves it out.
- **Deleting:** emails and phone numbers go 30 days after the event, and orders nobody paid for go after a day. This happens while the app is running. Copies of the database you made yourself are not cleaned up.
- **The online demo** never saves a whole email or phone number, only the part it shows.

Names, answers to questions and private links are **not** encrypted in the database. Someone who takes over the computer running the app could get the key as well as the data.

## Accounts

You need an account to put on an event. One account does both sides: your events, and your tickets.

- **Passwords** need at least 10 characters and are stored as scrypt hashes, so nobody can read them. Recovery codes and logins are stored as hashes too.
- **Forgotten passwords** are reset with a recovery code, shown once when the account is made. There are no reset emails yet, so someone who loses both can't get back in.
- **Guessing** is limited to 5 tries every 15 minutes for each account from one address, with wider limits on top.
- **Logins** last 30 days. Changing the password logs out every other device.
- **Emails aren't checked yet**, so tickets are never matched to an account by email address.
- **Events made before accounts existed** still open with their private link until you log in on the browser that has them and press **Add to my account**.
- The accounts need `contact-details.key`. Without it, nobody can log in.

Passwords are only private over HTTPS. With `npm run share`, others on the same Wi-Fi could read what is typed, and the login page says so. When the app runs behind HTTPS, set `FRONT_LEFT_HTTPS=1` so that logins are only ever sent over it. Behind a proxy, every visitor currently looks like one address, so the limits on tries would be shared.

## PayPal test payments

This sells paid tickets with pretend money. It only talks to PayPal's test site, so real payments can't happen yet.

1. Log in to the [PayPal developer site](https://developer.paypal.com/dashboard/) with a PayPal account, or make one there.
2. Under **Apps & Credentials**, stay on **Sandbox** and open the default app, or create one. You need its client ID and secret.
3. In this project's folder, make a file called `paypal-test.key` with this in it. Git leaves the file out, so the keys are never shared.

   ```json
   {"id": "your client ID", "secret": "your secret"}
   ```

4. Restart the app. It says **PayPal test payments are on**.
5. Under **Testing Tools > Sandbox Accounts**, PayPal has made you two pretend accounts, a business and a personal one. In Front Left, open **Account > Get paid with PayPal** and add the business account's email.
6. Put a paid event on sale, open its guest link in a private window, press **Log in to buy**, then **Be a demo guest**. Buy a ticket, and log in on PayPal's page with the personal account's email and password.

The money goes straight to the organiser's PayPal account. Front Left only makes a ticket after asking PayPal whether the right amount arrived. If the answer gets lost, it asks again every 5 minutes. PayPal is told the event's name and the price, but not the guest's name, email, phone number or answers.

Organisers send refunds themselves, from PayPal. Each ticket has a receipt number, such as `TEST-1A2B3C4D5E`, to search for there. A refund made in PayPal doesn't take the guest off the list yet.

Anyone can buy a ticket with pretend money while this is on, so only use it for events that are tests too. Take `paypal-test.key` away and restart to turn it off.

## Google Wallet

Tickets can have an **Add to Google Wallet** link. It stays hidden until you set it up, and it never shows in the demo, which has a preview instead.

1. Create an issuer account in the [Google Pay & Wallet console](https://pay.google.com/business/console) and note its issuer number.
2. Follow Google's [setup guide](https://developers.google.com/wallet/tickets/events/getting-started/onboarding-guide) to make a service account, give it access to the issuer account, and download its JSON key.
3. Keep that file outside this project, or name it `google-wallet.key` so that `.gitignore` leaves it out.
4. Start the app with `FRONT_LEFT_WALLET_ISSUER` set to the issuer number and `FRONT_LEFT_WALLET_KEY` set to the file's full path.

New issuer accounts only work for test users until Google approves them. Before asking for approval, swap the text link for Google's [official button](https://developers.google.com/wallet/tickets/events/resources/brand-guidelines).

Google gets the guest's name, how many people, the ticket type and the event's details, and only when the guest presses the link. It never gets their email, phone number or answers. Saved passes don't change if the event does.

## Passing a ticket to a friend

Guests can always pass a ticket on for free, until the event finishes or someone on it has been let in. Under **Pass to a friend** on the ticket page they make a one-time link and send it themselves. They can cancel it until it is accepted, and making a new one ends the old one.

- **The friend** sees the event, date, ticket type, number of places and who it is from. They enter their name, answer that ticket's questions and accept. A paid ticket needs them to log in first and then belongs to their account. A free one doesn't.
- **The first guest** keeps the ticket until then. Afterwards their link and account only show that it was passed on. Neither of them sees the other's answers, and the friend never sees the first guest's email or phone number.
- **The whole booking** moves, so no places are freed or taken. The guest list and the door show the friend's name.
- **Payments** stay with whoever paid, and so do refunds. Sales shows who paid and the receipt number next to the friend's name.
- **A Google Wallet pass** the first guest saved can't be taken back, but the link in it no longer opens the ticket, and the door goes by name.

## Links

Each event has links that anyone can use if they have them:

- **Guest link:** book places
- **Door link:** see the guest list and let people in, so only share it with helpers
- **Crew link:** see one timetable and, if it uses ticks, tick its jobs off. It can't change anything else or show other timetables. Links start off. On a timetable's page, the organiser can make one, replace it or turn it off, and an old link stops working at once

A free ticket's link opens it for anyone who has it. A paid ticket only opens for the account that bought it, or the friend's account it was passed to. A link for a friend works once. An event's dashboard and a saved venue also have addresses, but they only open for the organiser who owns them, once they are logged in.

## Not in this version

Real payments, refunds, sending emails or texts, seats, tables, and cancelling an event or one of its dates. Tickets can have prices, but outside the demo an event with paid tickets can't be opened until PayPal test payments are set up.

Before putting it on the public internet it needs HTTPS, visitor addresses passed on by the proxy, checked emails, an independent security review, backups, a privacy notice and a time zone for each event. Times currently follow the clock of the computer running it.

## Dates, tickets and the room limit

An event has one room limit and one or more tickets. Each ticket covers one or more times:

- Time slots, or a show on three nights: one ticket for each, and guests pick one
- A course or a weekend pass: one ticket with several times, and guests come to all of them

A booking is only accepted if there is room at every moment that ticket covers. When one group leaves as another arrives, they don't count as overlapping, but the organiser is told if the changeover could be crowded. With no end time, places are held until 6 the next morning, in case people stay. 

A saved venue can be split into areas, such as stalls and a balcony. Each area has its own limit, and the venue fits whatever they add up to. Picking that venue for a new event makes a ticket for each area. Several tickets, such as adult and child, can share one area's places.

When an event has more than one kind of ticket, each can have its own description and up to 5 questions. Only people who pick that ticket are asked. Questions on the second page are for everyone.

On **Tickets & Passes**, organisers can put a named person in a held place. It takes nothing off sale. They get their own ticket link and show on the door list with what the place is held for, which their ticket doesn't mention.

A saved venue can also keep several contacts, an access list that guests see before they book, and places that are always held back, such as crew or wheelchair spaces. All of these are lists that people add to and name themselves. New lists like these should use `public/rows.js` and `rowList` in `src/views.js`.

## Moving timetables with an event

Timetable entries keep their own dates. When every date of an event moves by the same number of days, even if its hours change too, the dashboard asks whether to move its timetables as well. Nothing moves unless the organiser says so. Moving keeps the times of day and clears the ticks, because the work has to be done again.

The question waits until it is answered, and adds up if the event moves again first. It goes away if the organiser starts putting entries on new days by hand. Other changes, such as moving only some dates or changing only the hours, don't get an offer. If they leave entries outside the event's days, with a day allowed on each side, the dashboard says so after saving.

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
- `docs/memory/`: decisions, lessons and how it all fits together, for whoever works on it next. `AGENTS.md` says how to use it
- `scripts/memory.js`: makes the index of that memory, and checks it
