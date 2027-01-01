---
summary: An order becomes a ticket only after our server asks PayPal. Never trust the guest coming back, and keep it on the sandbox.
files: src/payments.js, src/paypal.js, src/store.js
source: comments in src/payments.js and src/paypal.js; README, PayPal test payments
checked: 2027-01-02
---

The guest's browser returning from PayPal proves nothing. `check` in `src/payments.js` asks PayPal, and compares the mark and the amount with the order before `completeOrder` makes the ticket.

- No clear answer changes nothing. The order is marked `sent` before taking money, so that a lost answer is asked for again by `sweep`.
- Nobody is charged once their places have gone to others.
- Work on one order runs one at a time (`alone`), so two tabs can't charge twice.
- The real PayPal address is left out of `src/paypal.js` on purpose. Adding it is the owner's decision, and never part of another change.
