---
summary: A private link shows only what its holder needs. A new kind of link starts off and can be replaced or turned off.
files: src/app.js, src/timetables.js, src/views.js
source: commit dec02df; README, Links; comments in src/timetables.js
checked: 2027-01-02
---

Guest, door, crew and pass-on links work for anyone who has them, so each one is given only its own part. Guests never see the door or organiser links, the door never sees contact details, and a crew page gets one timetable and never the whole event. Crew links start off, and an old one stops working at once when it is replaced or turned off.

So: pass the view only the fields that page may show, as `crewView` does. Keep tokens out of data that other pages use: `timetablesOf` leaves the crew link out for that reason. Test what the page must not contain, as in "a crew page gives away nothing private". Wrong links give a plain 404.
