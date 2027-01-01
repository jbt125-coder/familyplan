// Builds the public page (index.html and app.html at the top of the project) from the real app, so the trial always matches it. Run: node solo/build.js
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
let html = read('../google-app/Index.html');
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error('Expected exactly one: ' + from);
  html = html.replace(from, () => to);
};
const url = read('../google-app/web-app-url.txt').trim();
if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) throw new Error('web-app-url.txt should hold the link ending in /exec');
const services = read('services.js').replace('/*API_URL*/', url).replace('/*CODE*/', () => read('../google-app/Code.gs'));
if (services.includes('</script')) throw new Error('Code.gs would end the script tag early');

swap('<meta charset="utf-8">', `<meta charset="utf-8">
<!-- Made by solo/build.js. Edit google-app/ and rebuild instead of editing this file. -->
<title>Family Checklist</title>
<meta name="claude:search" content="A checklist for handling finances and paperwork after a father's death in Florida. Check off items, add new ones, set due dates, keep notes and contacts, read about the stages of grief, and share one list with the family. White page with a dark green header and tabs.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="apple-mobile-web-app-title" content="Checklist">`);
swap('<label>Family password<input id="g-pass" type="password" autocomplete="current-password" required></label>', '<label data-when="shared">Family passcode<input id="g-pass" type="password" autocomplete="current-password"></label>');
swap('<p class="soft">A shared list for taking care of things together.</p>', '<p class="soft" id="gate-text">No password needed. What you enter stays on this device unless you send it to someone.</p>\n    <div id="gate-names" class="swatches"></div>');
swap('#gate button {', '#gate .main {');
swap('  <main class="wrap">', `  <main class="wrap">
    <div data-when="shared" id="saved" role="status">Connecting…</div>
    <div data-when="solo" class="notice row"><span style="flex:1 1 180px">Saved only on this device.</span><button id="share" class="main">Send my latest</button></div>`);
swap(`      <h2>Print</h2>
      <p class="soft">Prints the whole list with notes and contacts. This works best on a computer.</p>
      <button id="print" style="margin-top:8px">Print the checklist</button>
`, `      <button id="print" hidden></button>
      <div data-when="shared"><h2>Invite family</h2>
      <p class="soft">Send the website address. Tell them the passcode separately, such as by phone.</p>
      <button id="invite" class="main" style="margin-top:8px">Invite family</button></div>
      <div data-when="solo"><h2>Share with family</h2>
      <p class="soft">Text a link with your latest checklist. Family can send theirs back the same way.</p>
      <button id="share2" class="main" style="margin-top:8px">Send my latest</button>
      <label>Got a link? Tapping it normally adds the changes. If you use the Home Screen version, copy the link and paste it here instead.<input id="paste" autocomplete="off" placeholder="Paste the link"></label>
      <button id="paste-go" style="margin-top:8px">Add those changes</button></div>
`);
swap('Everyone with the password can read everything here.', 'Anyone with the passcode or your link can read this list.');
swap("toast('Added for everyone.')", "toast('Added.')");
swap('      <button id="signout">Sign out on this device</button>', `      <button id="signout">Sign in with another name</button>
      <h2>Start over</h2>
      <p class="soft" data-when="solo">Erases everything you entered in this list on this device.</p><p class="soft" data-when="shared">Clears the copy on this phone and signs out. The family list is not erased.</p>
      <button id="reset" class="danger" style="margin-top:8px" onclick="if (solo.unsent()) this.textContent = 'Some changes have not been sent yet. Try again in a moment.'; else if (this.dataset.sure) soloReset(); else { this.dataset.sure = 1; this.textContent = 'Tap again to confirm'; }">Erase and start over</button>`);
swap('<script>\n{', '<script>\n' + services + '</script>\n\n<script>\n{');
swap('/* ---- Start ---- */', read('share.js') + '/* ---- Start ---- */');
swap("  if (!token) return signedOut();", "  const news = await takeLink();\n  if (!token) return signedOut(news);");
swap("$('signout').onclick = () => signedOut();", "$('signout').onclick = () => { solo.forget(); signedOut(); };");
swap("function start(s) {", "function start(s) { solo.begin();");
swap("r.signedOut ? signedOut('Please sign in again.') : start(r.state);", "r.signedOut ? signedOut('Please sign in again.') : start(r.state);\n    if (news) toast(news);");
const out = f => path.join(__dirname, '..', f);
fs.writeFileSync(out('app.html'), html);

// Safari's Reader view looks for text in the page it opened, and hides the app if it finds an article.
// So the page people open has no text of its own: it only shows app.html in a full-screen frame.
const version = require('crypto').createHash('sha256').update(html).digest('hex').slice(0, 10); // stops phones pairing old and new files
fs.writeFileSync(out('index.html'), `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<!-- Made by solo/build.js. The checklist itself is in app.html. -->
<title>Family Checklist</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="apple-mobile-web-app-title" content="Checklist">
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: #fff; }
iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; }
</style>
</head>
<body>
<script>
// A list someone sent arrives after the "#". Hand it to the app, then clear it from the address.
const take = () => {
  const sent = location.hash.startsWith('#u=') ? location.hash : '';
  if (sent) history.replaceState(null, '', location.pathname + location.search);
  return sent;
};
const app = document.createElement('iframe');
app.title = 'Family Checklist';
app.allow = 'web-share; clipboard-write';
app.src = 'app.html?v=${version}' + take();
document.body.append(app);
addEventListener('hashchange', () => { const sent = take(); if (sent) app.contentWindow.location.hash = sent; });
</script>
</body>
</html>
`);
