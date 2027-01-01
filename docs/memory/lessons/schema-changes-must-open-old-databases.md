---
summary: There is no migration tool. New columns are added at startup after checking they are missing, and old databases must still open.
files: src/store.js, src/timetables.js, test/journey.test.js
source: the ALTER TABLE lines in src/store.js and the tests that open older databases
checked: 2027-01-02
---

People have events in `data/app.db` from every earlier version. `createStore` runs each time the app starts, so each change checks `pragma_table_info` first and then runs `ALTER TABLE ... ADD COLUMN` with a default that is right for old rows. Example: events from before drafts existed get `was_opened` 1.

So: never only edit a `CREATE TABLE IF NOT EXISTS`, because tables that are already there don't change. Put moved data and dropped columns in one `transaction`. Add a test that opens a database in the old shape, like "events saved by the first version still open".
