---
summary: Changing an event never silently moves or deletes what people entered. Offer it on the dashboard and let the organiser decide.
files: src/timetables.js, src/store.js
source: commits 36f1dad and 2900696; README, Moving timetables with an event
checked: 2027-01-02
---

When every date of an event moves by the same number of days, the dashboard asks whether to move its timetables too. "Nothing moves unless the organiser says so." Other changes get no offer, only a note when entries are left outside the event.

The same idea is elsewhere. Removed tickets, times and questions are marked `removed`, so "nothing a guest wrote disappears". Events keep their own copy of a saved venue, so changing one never changes the other. Changes that would strand people who have booked are refused.

So: when a change affects something else the person entered, ask, keep the question until it is answered, and make answering twice harmless.
