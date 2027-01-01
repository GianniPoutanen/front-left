---
summary: Use the store's transaction(), never BEGIN or COMMIT, and never one inside another. Cloudflare and SQLite refuse.
files: src/store.js, src/local.js, src/worker.js, src/timetables.js
source: test/worker.test.js stand-in; nesting tried on 2027-01-02
checked: 2027-01-02
---

Durable Objects don't allow `BEGIN`, `COMMIT` or `SAVEPOINT` as SQL, so each place passes in its own `transaction`. On a computer it takes the write lock first, which is why two people can't both get the last place. Inside another one it fails with "cannot start a transaction within a transaction".

So: check and write in the same `transaction`. A helper that is also called from inside one must not open its own. `noteMove` in `src/timetables.js` is an example, and says so in its comment.
