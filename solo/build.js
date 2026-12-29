// Builds the trial page, index.html at the top of the project, from the real app, so the trial always matches it. Run: node solo/build.js
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
let html = read('../google-app/Index.html');
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error('Expected exactly one: ' + from);
  html = html.replace(from, () => to);
};
const services = read('services.js').replace('/*CODE*/', () => read('../google-app/Code.gs'));
if (services.includes('</script')) throw new Error('Code.gs would end the script tag early');

swap('<meta charset="utf-8">', `<meta charset="utf-8">
<!-- Made by solo/build.js. Edit google-app/ and rebuild instead of editing this file. -->
<title>Family Checklist (solo trial)</title>
<meta name="claude:search" content="A checklist for handling finances and paperwork after a father's death in Florida. One person tries it alone: check off items, add new ones, set due dates, keep notes and contacts, and read about the stages of grief. White page with a dark green header and tabs.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="apple-mobile-web-app-title" content="Checklist">`);
swap('<label>Family password<input id="g-pass" type="password" autocomplete="current-password" required></label>', '<input id="g-pass" type="hidden">');
swap('A shared list for taking care of things together.', 'Solo trial: try the app on your own. No password is needed, and nobody else can see what you enter.');
swap('  <main class="wrap">', `  <main class="wrap">
    <p class="notice"><strong>Solo trial.</strong> Saved only in this browser. It won't carry over to the family version.</p>`);
swap(`      <h2>Print</h2>
      <p class="soft">Prints the whole list with notes and contacts. This works best on a computer.</p>
      <button id="print" style="margin-top:8px">Print the checklist</button>
`, `      <button id="print" hidden></button>
`);
swap('Everyone with the password can read everything here.', 'In the family version, everyone with the password can read everything.');
swap("toast('Added for everyone.')", "toast('Added.')");
swap('      <button id="signout">Sign out on this device</button>', `      <button id="signout">Sign in with another name</button>
      <h2>Start over</h2>
      <p class="soft">Erases everything you entered in this trial.</p>
      <button id="reset" class="danger" style="margin-top:8px" onclick="if (this.dataset.sure) soloReset(); else { this.dataset.sure = 1; this.textContent = 'Tap again to erase everything'; }">Erase and start over</button>`);
swap('<script>\n{', '<script>\n' + services + '</script>\n\n<script>\n{');
fs.writeFileSync(path.join(__dirname, '..', 'index.html'), html);
