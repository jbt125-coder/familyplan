# Family Checklist

A shared checklist for handling finances and paperwork after a father's death in Florida.
Family members open the website, type the family passcode and their name, and work on one list.
Changes save by themselves to a private Google Sheet owned by one family member.

**To set it up, follow [SETUP.md](SETUP.md).**

- `google-app/Code.gs`: the list's rules and the starter checklist. It runs in Google and also inside the page, so each phone keeps its own copy. After changing it, rebuild, and also paste it into Google and deploy a new version.
- `google-app/Index.html`: the screens.
- `google-app/web-app-url.txt`: the Google web app link ending in `/exec`. While it is empty, the page saves only on the device and sends the list by link.
- `app.html` (shown by `index.html`, which has no text so phones do not use Reader view): the website. Built by `solo/`. After changing `google-app/` or `solo/`, run `node solo/build.js`.
- `test/`: tests that run the app against stand-ins for Google's services.
  Run `node --test test/*.test.js` (some need Playwright).

This repository holds only code. Never commit family information or the passcode.
The checklist is general guidance, not legal or tax advice.
