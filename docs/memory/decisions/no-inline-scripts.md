---
summary: The security policy blocks inline scripts, styles and other sites. Put code in public/ files and use classes.
files: src/app.js, src/views.js
source: HEADERS in src/app.js
checked: 2027-01-02
---

`HEADERS` in `src/app.js` allows scripts only from our own files, and styles only from our own files and Google Fonts. An inline `<script>`, `onclick=` or `style="..."` is silently ignored by the browser, and no test notices.

Only the page with the pay button may send a form to PayPal (`TO_PAYPAL`).

So: put the script in `public/` and pass data in `data-` attributes or hidden fields. Don't loosen the policy for a feature. Most pages are meant to work without their script ("Small helpers. Pages still work without them").
