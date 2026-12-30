# Family Checklist

A shared checklist for handling finances and paperwork after a father's death in Florida.
Family members open a link, type the shared password and their name, and work on one list.
Data lives in a private Google Sheet owned by one family member.

**To set it up, follow [SETUP.md](SETUP.md).**

- `google-app/`: the app (Google Apps Script). The starter checklist is at the bottom of `Code.gs`.
- `app.html` (shown by `index.html`, which has no text so phones do not use Reader view): a version that needs no setup. It saves on the device and can send the list to family as a link. Built from `google-app/` by `solo/`. After changing `google-app/`, run `node solo/build.js`.
- `test/`: tests that run the app against stand-ins for Google's services.
  Run `node --test test/*.test.js` (the browser test needs Playwright), or
  `node test/fake-google.js` to try the app locally.

This repository holds only code. Never commit family information or the password.
The checklist is general guidance, not legal or tax advice.
