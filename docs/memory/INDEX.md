<!-- Made by "npm run memory". Don't edit it by hand. -->
# Project memory

[architecture](architecture.md): how the app fits together today. Read it before your first change.

## Decisions

- [ask-before-moving-peoples-work](decisions/ask-before-moving-peoples-work.md): Changing an event never silently moves or deletes what people entered. Offer it on the dashboard and let the organiser decide.
- [contact-details-stay-locked](decisions/contact-details-stay-locked.md): Emails and phone numbers are encrypted when stored and masked when shown. The online demo never stores a whole one.
- [no-inline-scripts](decisions/no-inline-scripts.md): The security policy blocks inline scripts, styles and other sites. Put code in public/ files and use classes.
- [no-packages](decisions/no-packages.md): The app uses only what Node has built in. Before adding any npm package, ask.
- [only-paypal-says-paid](decisions/only-paypal-says-paid.md): An order becomes a ticket only after our server asks PayPal. Never trust the guest coming back, and keep it on the sandbox.
- [private-links-show-the-least](decisions/private-links-show-the-least.md): A private link shows only what its holder needs. A new kind of link starts off and can be replaced or turned off.
- [room-rules-live-in-one-place](decisions/room-rules-live-in-one-place.md): Overlap and room limit rules live only in public/schedule.js, shared by the server and the slider. Never copy them.
- [same-code-on-node-and-cloudflare](decisions/same-code-on-node-and-cloudflare.md): src/app.js, store.js and views.js run on both Node and Cloudflare. Keep files, sockets and node:sqlite out of them.
- [times-are-wall-clock-text](decisions/times-are-wall-clock-text.md): Event times are stored as local text like 2027-02-20T19:00, with no time zone. Don't convert them to UTC.

## Lessons

- [locked-details-belong-to-their-row](lessons/locked-details-belong-to-their-row.md): Encrypted contact details only open with the same label they were locked with. Copying them to another row makes them unreadable.
- [new-link-type-needs-the-worker](lessons/new-link-type-needs-the-worker.md): A new kind of link (/x/token) must be added to isLink in src/worker.js, or it only works on the organiser's own browser online.
- [new-public-file-must-be-listed](lessons/new-public-file-must-be-listed.md): A new file in public/ gives a 404 on a computer until it is listed at the top of src/server.js, yet it works online.
- [schema-changes-must-open-old-databases](lessons/schema-changes-must-open-old-databases.md): There is no migration tool. New columns are added at startup after checking they are missing, and old databases must still open.
- [use-the-stores-transaction](lessons/use-the-stores-transaction.md): Use the store's transaction(), never BEGIN or COMMIT, and never one inside another. Cloudflare and SQLite refuse.
