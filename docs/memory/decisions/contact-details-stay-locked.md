---
summary: Emails and phone numbers are encrypted when stored and masked when shown. The online demo never stores a whole one.
files: src/seal.js, src/store.js, src/local.js
source: README, Guests' details and payments; comments in src/seal.js
checked: 2027-01-02
---

They are only asked for with paid tickets, locked with AES-256-GCM before they are saved, and shown as `s•••@example.com`. The door, PayPal and Google Wallet never get them. They are deleted 30 days after the event. The key lives outside `data/`, so a copy of that folder is no use alone.

Without a key (`seal` is null, as online) only the masked part is stored.

So: a new field with contact details goes through the same `seal.lock`, or the mask when there is no seal. Add it to what `forgetOld` clears, and to the test "a stolen database does not give away contact details". Names and answers are not encrypted, which the README says openly.
