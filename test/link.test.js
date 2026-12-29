// Two phones passing the list back and forth by link.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const HOME = 'https://jbt125-coder.github.io/familyplan/';

test('a link carries the latest list, and changes can come back', { timeout: 60000 }, async t => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), errors = [];
  const browser = await chromium.launch(); t.after(() => browser.close());
  const phone = async () => {
    const c = await browser.newContext({ viewport: { width: 393, height: 852 } }); c.setDefaultTimeout(8000);
    await c.route(HOME + '**', r => r.fulfill({ contentType: 'text/html', body: html }));
    await c.addInitScript(() => { navigator.share = async d => { window.sent = d.url; }; });
    const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e))); return p;
  };
  const signIn = async (p, name) => { await p.fill('#g-name', name); await p.click('#signin button'); await p.waitForSelector('.item'); };
  const send = async p => {
    await p.click('[data-tab=list]'); await p.click('#share'); await p.waitForSelector('#dlg .main:not([disabled])');
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/share.png' });
    await p.click('#dlg .main'); await p.waitForFunction(() => window.sent);
    await p.waitForSelector('#dlg:not([open])', { state: 'attached' });
    return p.evaluate(() => { const s = window.sent; window.sent = ''; return s; });
  };
  const row = (p, title) => p.locator('.item', { hasText: title });

  const ann = await phone(); await ann.goto(HOME); await signIn(ann, 'Ann');
  await ann.click('#go-date'); await ann.fill('#dod', '2026-12-20'); await ann.click('#save-dod'); await ann.click('[data-tab=list]');
  await row(ann, 'Look for the original will').locator('input').click();
  await ann.click('#add'); await ann.fill('#d-title', '=Call José ❤ <b>marina</b>'); await ann.click('#dlg-form .main'); await ann.waitForSelector('text=Call José');
  await row(ann, 'Look for a trust').locator('button').click(); await ann.fill('#d-note', 'Checked the safe'); await ann.click('#dlg-form .main');
  await ann.waitForSelector('text=1 note');
  await ann.click('[data-tab=contacts]'); await ann.click('#add'); await ann.fill('#d-name', 'First Bank'); await ann.click('#dlg-form .main'); await ann.waitForSelector('text=First Bank');
  const link1 = await send(ann);
  assert.ok(link1.startsWith(HOME + '#u=') && link1.length < 1500, 'length ' + link1.length);

  const bob = await phone(); await bob.goto(link1);
  await bob.waitForSelector('text=Ann sent you'); await signIn(bob, 'Bob');
  assert.equal(new URL(bob.url()).hash, '');
  assert.match(await bob.innerText('#progress'), /^1 of 57/);
  assert.equal(await row(bob, '=Call José ❤ <b>marina</b>').count(), 1);
  assert.match(await bob.innerText('#sections'), /1 note[\s\S]*Dec 30, 2026|Dec 30, 2026[\s\S]*1 note/);
  await bob.click('[data-tab=contacts]'); await bob.waitForSelector('text=First Bank'); await bob.click('[data-tab=list]');

  // Each changes something different; both changes survive.
  await row(bob, 'Order certified death').locator('input').click();
  await row(ann, 'Gather insurance').count(); await ann.click('[data-tab=list]'); await row(ann, 'Gather insurance').locator('input').click();
  const link2 = await send(bob);
  await ann.click('[data-tab=more]'); await ann.fill('#paste', 'Here you go: ' + link2); await ann.click('#paste-go');
  await ann.waitForSelector("text=Updated with Bob's latest changes"); assert.match(await ann.innerText('#progress'), /^3 of 57/);

  // An old link must not undo anything, and a cut-off link must not break the page.
  await ann.goto('about:blank'); await ann.goto(link1); await ann.waitForSelector('text=You already have everything'); assert.match(await ann.innerText('#progress'), /^3 of 57/);
  await bob.goto('about:blank'); await bob.goto(link2.slice(0, -30)); await bob.waitForSelector('text=incomplete'); assert.match(await bob.innerText('#progress'), /^2 of 57/);

  // Worst case size: every item ticked.
  await ann.evaluate(() => { const s = JSON.parse(localStorage['fc-solo-data']); s.sheets.Items.slice(1).forEach((r, i) => { r[5] = 'done'; r[11] = 'Ann'; r[12] = new Date(Date.now() - i * 7654321).toISOString(); }); localStorage['fc-solo-data'] = JSON.stringify(s); });
  await ann.reload(); await ann.waitForSelector('#share'); const big = await send(ann); console.log('normal link', link1.length, 'all done', big.length);
  assert.deepEqual(errors, []);
});
