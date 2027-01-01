---
summary: A new kind of link (/x/token) must be added to isLink in src/worker.js, or it only works on the organiser's own browser online.
files: src/worker.js, src/app.js, test/worker.test.js
source: commit 549fbc8 fixed this for crew links
checked: 2027-01-02
---

Crew links worked on a computer and passed every test, but in the online demo they did not open from another phone. `src/worker.js` has a list of link types (`isLink`) that says when to read the demo's id from the link and not from the cookie. `c` was missing. On the organiser's own browser the cookie hid the mistake.

So: when `src/app.js` gets a new first part of an address that holds a token, add it to `isLink`. Add a test to `test/worker.test.js` that opens the link **without a cookie**.
