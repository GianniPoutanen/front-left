---
summary: Overlap and room limit rules live only in public/schedule.js, shared by the server and the slider. Never copy them.
files: public/schedule.js, src/store.js, public/room.js
source: comment at the top of public/schedule.js
checked: 2027-01-02
---

The server and the browser import the same file, "so what the organiser sees on the slider is what bookings are held to".

So: change the rule there and both follow. It has to run in a browser and in Node, so it can't import anything that only one of them has. Leaving at 7 and arriving at 7 do not overlap, and with no end time places are held until 6 the next morning.
