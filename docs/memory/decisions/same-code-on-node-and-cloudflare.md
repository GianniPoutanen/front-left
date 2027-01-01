---
summary: src/app.js, store.js and views.js run on both Node and Cloudflare. Keep files, sockets and node:sqlite out of them.
files: src/app.js, src/store.js, src/local.js, src/worker.js
source: commit 49664d8
checked: 2027-01-02
---

The app was split from its Node-only parts so that the demo could go on Cloudflare Workers. The same code serves both, and only `src/server.js`, `src/local.js` and `src/worker.js` know where they run.

So: anything that reads files, opens ports or touches `node:sqlite` goes in `server.js` or `local.js`, and is passed in as an option. `node:crypto` is fine in both, through Cloudflare's `nodejs_compat`. When something should work in the online demo too, add a test to `test/worker.test.js`.
