// Two phones passing the list back and forth by link.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const HOME = 'https://jbt125-coder.github.io/familyplan/';

test('a link carries the latest list, and changes can come back', { timeout: 60000 }, async t => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8').replace(/const API_URL = '[^']*';/, "const API_URL = '';"), errors = [];
  const browser = await chromium.launch(); t.after(() => browser.close());
  const phone = async () => {
    const c = await browser.newContext({ viewport: { width: 393, height: 852 } }); c.setDefaultTimeout(8000);
    await c.route(HOME + '**', r => r.fulfill({ contentType: 'text/html', body: html }));
    await c.addInitScript(() => { navigator.share = async d => { window.sent = d.url; }; });
    const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e))); return p;
  };
  const signIn = async (p, name) => { await p.fill('#g-name', name); await p.click('#signin .main'); await p.waitForSelector('.item'); };
  const send = async p => {
    await p.click('[data-tab=list]'); await p.click('#share'); await p.waitForSelector('#dlg .main:not([disabled])');
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/share.png' });
    await p.click('#dlg .main'); await p.waitForFunction(() => window.sent);
    await p.waitForSelector('#dlg:not([open])', { state: 'attached' });
    return p.evaluate(() => { const s = window.sent; window.sent = ''; return s; });
  };
  const row = (p, title) => p.locator('.item', { hasText: title });

  const tick = async (p, title, note) => { await row(p, title).locator('input').click(); if (note) { await p.click('#toast >> text=Add note'); await p.fill('#d-note', note); await p.click('#dlg-form .main'); } else await p.waitForSelector('text=Moved to Completed'); await p.waitForSelector('#dlg:not([open])', { state: 'attached' }); };
  const mark = async (p, who, title) => { const b = p.locator('#people .names button', { hasText: who }); await b.click(); await row(p, title).locator('button').first().click(); await p.waitForSelector('.item[class*=c-]:has-text("' + title + '")'); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/mark-test.png' }); await b.click(); };
  const ann = await phone(); await ann.goto(HOME); await signIn(ann, 'Ann');
  await ann.click('#go-date'); await ann.fill('#dod', '2026-12-20'); await ann.click('#save-dod'); await ann.click('[data-tab=list]');
  await tick(ann, 'Look for the original will');
  await ann.click('#add'); await ann.fill('#d-title', '=Call José ❤ <b>marina</b>'); await ann.click('#dlg-form .main'); await ann.waitForSelector('text=Call José');
  await row(ann, 'Look for a trust').locator('.open').click(); await ann.fill('#d-note', 'Checked the safe'); await ann.click('#dlg-form .main');
  await ann.waitForSelector('text=1 note');
  await ann.click('[data-tab=contacts]'); await ann.click('#add'); await ann.fill('#d-name', 'First Bank'); await ann.click('#dlg-form .main'); await ann.waitForSelector('text=First Bank');
  await ann.click('[data-tab=list]');
  const event = async (text, date) => { await ann.fill('#b-text', text); if (date) await ann.fill('#b-date', date); await ann.click('#b-save'); await ann.waitForSelector('.event:has-text("' + text + '")'); };
  await event('Bring photos <b>'); await event('Meet the attorney', '2099-01-05'); await event('Old event', '2020-01-05');
  await ann.click('.event:has-text("Bring photos") >> text=Edit'); await ann.fill('#b-text', 'Bring albums'); await ann.click('#b-save'); await ann.waitForSelector('.event:has-text("Bring albums")');
  if (process.env.SHOTS) await ann.screenshot({ path: process.env.SHOTS + '/board.png' });
  await ann.click('[data-tab=completed]'); await ann.click('#add'); await ann.fill('#d-text', 'Returned the cable <b>box'); await ann.click('#dlg-form .main'); await ann.waitForSelector('#completed >> text=Returned the cable <b>box');
  await ann.click('#completed >> text=Edit'); await ann.fill('#d-text', 'Returned the rental car'); await ann.click('#dlg-form .main'); await ann.waitForSelector('#completed >> text=rental car');
  await ann.click('#completed >> text=Remove'); await ann.click('#toast >> text=Undo'); await ann.waitForSelector('#completed >> text=rental car');
  if (process.env.SHOTS) await ann.screenshot({ path: process.env.SHOTS + '/extra.png' });
  const link1 = await send(ann);
  assert.ok(link1.startsWith(HOME + '#u=') && link1.length < 2000, 'length ' + link1.length);

  const bob = await phone(); await bob.goto(link1);
  await bob.waitForSelector('text=Ann sent you'); await signIn(bob, 'Bob');
  assert.equal(new URL(bob.url()).hash, '');
  assert.match(await bob.innerText('#progress'), /^1 of 57/);
  assert.equal(await row(bob, '=Call José ❤ <b>marina</b>').count(), 1);
  assert.match(await bob.innerText('#sections'), /1 note[\s\S]*Dec 30, 2026|Dec 30, 2026[\s\S]*1 note/);
  assert.deepEqual((await bob.locator('.event').allInnerTexts()).map(t => /attorney|albums|Old event|photos/.exec(t)[0]), ['attorney', 'albums', 'Old event']);
  await bob.click('[data-tab=completed]'); assert.match(await bob.innerText('#completed'), /Other things completed \(1\)[\s\S]*rental car[\s\S]*Ann/); await bob.click('[data-tab=list]');
  await bob.click('.event:has-text("albums") >> text=Remove'); await bob.waitForSelector('.event:has-text("albums")', { state: 'detached' });
  await bob.click('[data-tab=contacts]'); await bob.waitForSelector('text=First Bank'); await bob.click('[data-tab=list]');

  // Each changes something different; both changes survive.
  await tick(bob, 'Order certified death'); await mark(bob, 'Bob', 'Find out which kind');
  await ann.click('[data-tab=list]'); await ann.waitForTimeout(1100); await tick(ann, 'Find out which kind', 'Simple kind');
  const link2 = await send(bob);
  await ann.click('[data-tab=more]'); await ann.fill('#paste', 'Here you go: ' + link2); await ann.click('#paste-go');
  await ann.waitForSelector("text=Updated with Bob's latest changes"); assert.match(await ann.innerText('#progress'), /^3 of 57/);

  assert.equal(await ann.locator('.event').count(), 2);
  // The same item: Bob's highlight and Ann's later tick are both kept.
  const both = await ann.evaluate(() => { const r = JSON.parse(localStorage['fc-solo-data']).sheets.Items.find(r => r[2].startsWith('Find out which kind')); return [r[5], r[6], r[15]]; });
  assert.deepEqual(both, ['done', 'Bob', 'Ann']);
  await ann.click('[data-tab=completed]'); assert.match(await ann.innerText('#completed'), /Simple kind/);
  if (process.env.SHOTS) await ann.screenshot({ path: process.env.SHOTS + '/completed.png' });

  // Calendar: a note on an item, a note in the box, and a corrected date that travels by link.
  await ann.click('nav [data-tab=calendar]');
  assert.ok(await ann.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const open = await ann.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return [d.getMonth() + 1, d.getDate()].join('/'); });
  await ann.click('nav [data-tab=list]'); await event('Meet Mr. Smith about the deed ' + open + ' at 2pm');
  await ann.click('nav [data-tab=calendar]'); await ann.locator('.line', { hasText: 'Mr. Smith' }).first().click();
  assert.match(await ann.innerText('#cal-day'), /2pm[\s\S]*Meet Mr\. Smith about the deed/);
  if (process.env.SHOTS) await ann.screenshot({ path: process.env.SHOTS + '/calendar.png', fullPage: true });
  await ann.locator('#cal-day .card', { hasText: 'Smith' }).locator('text=Change date').click(); await ann.fill('#d-move', '2031-03-04'); await ann.click('#dlg-form .main');
  await ann.waitForSelector('#calendar >> text=March 2031'); assert.match(await ann.innerText('#cal-day'), /Tuesday, March 4[\s\S]*Smith/);
  await bob.goto('about:blank'); await bob.goto(await send(ann)); await bob.waitForSelector('.item'); await bob.click('nav [data-tab=calendar]');
  assert.equal(await bob.evaluate(() => JSON.parse(localStorage['fc-solo-data']).sheets.Notes.filter(r => /Smith/.test(r[4]) && !r[5]).map(r => r[6]).join()), '2031-03-04');

  // An old link must not undo anything, and a cut-off link must not break the page.
  await ann.goto('about:blank'); await ann.goto(link1); await ann.waitForSelector('text=You already have everything'); assert.match(await ann.innerText('#progress'), /^3 of 57/);
  await bob.goto('about:blank'); await bob.goto(link2.slice(0, -30)); await bob.waitForSelector('text=incomplete'); assert.match(await bob.innerText('#progress'), /^3 of 57/);

  // Worst case size: every item ticked.
  await ann.evaluate(() => { const s = JSON.parse(localStorage['fc-solo-data']); s.sheets.Items.slice(1).forEach((r, i) => { r[5] = 'done'; r[11] = 'Ann'; r[12] = r[16] = new Date(Date.now() - i * 7654321).toISOString(); r[15] = 'Ann'; r[17] = JSON.stringify({ status: Math.floor(Date.now() / 1000) - i * 7654 }); }); localStorage['fc-solo-data'] = JSON.stringify(s); });
  await ann.reload(); await ann.waitForSelector('#share'); const big = await send(ann); console.log('normal link', link1.length, 'all done', big.length);
  assert.deepEqual(errors, []);
});
