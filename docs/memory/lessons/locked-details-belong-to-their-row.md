---
summary: Encrypted contact details only open with the same label they were locked with. Copying them to another row makes them unreadable.
files: src/seal.js, src/store.js
source: comments in src/seal.js; the re-locking in src/store.js
checked: 2027-01-02
---

`seal.lock(text, about)` ties the text to whose it is, such as a booking's token. This stops someone swapping details between rows. It also means that changing a token, or copying the stored text to another row, leaves details that show as "can't be read".

So: when a row gets a new token, as when a ticket is passed to a friend, open the details with the old label and lock them with the new one. `relock` in `src/store.js` does this. Never change the wording of an existing label.
