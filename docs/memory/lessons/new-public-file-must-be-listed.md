---
summary: A new file in public/ gives a 404 on a computer until it is listed at the top of src/server.js, yet it works online.
files: src/server.js
source: tried on 2027-01-02: an unlisted file gave 404
checked: 2027-01-02
---

`src/server.js` serves only the names in its `names` and `icons` lists, and sets their type from there. Cloudflare serves the whole `public/` folder, so a missing name only shows when running locally.

So: add the name to the list in the same change.
