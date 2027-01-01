---
summary: The app uses only what Node has built in. Before adding any npm package, ask.
files: package.json, src/local.js
source: README, Run it; package.json has no dependencies
checked: 2027-01-02
---

The README promises "There is nothing to install", and `package.json` has no dependencies. Node 24 or newer has what is needed: `node:sqlite`, `node:test`, `node:crypto` and `fetch`. CI has no install step because of this.

The reason was not written down.

So: write the small thing yourself, or use what Node has. Cloudflare's `wrangler` is only run through `npx`, never added. If a package really is needed, ask the owner first.
