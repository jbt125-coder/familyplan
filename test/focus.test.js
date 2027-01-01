// Today's focus: made there or sent from the checklist, and shared between phones.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const { load } = require('./fake-google');
const HOME = 'https://jbt125-coder.github.io/familyplan/app.html', API = 'https://script.google.com/macros/s/TEST/exec', PASS = 'family pass 1';
const withUrl = url => fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8').replace(/const API_URL = '[^']*';/, () => `const API_URL = '${url}';`);
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const md = n => { const [, m, d] = iso(n).split('-').map(Number); return m + '/' + d; };
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' });

test("Today's focus", { timeout: 60000 }, async t => {
  // OLD_CODE: an earlier Code.gs, to check that the one already in Google still works with this page.
  const sheet = load({ passcode: PASS, ...(process.env.OLD_CODE ? { code: process.env.OLD_CODE } : {}) }); sheet.g.setup();
  const browser = await chromium.launch(), errors = []; t.after(() => browser.close());
  const phone = async name => {
    const c = await browser.newContext({ viewport: { width: 393, height: 852 } }); c.setDefaultTimeout(8000);
    await c.route(HOME, r => r.fulfill({ contentType: 'text/html', body: withUrl(API) }));
    await c.route(API, r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(sheet.post(r.request().postData())) }));
    const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e)));
    await p.goto(HOME); await p.fill('#g-name', name); await p.fill('#g-pass', PASS); await p.click('#signin .main'); await p.waitForSelector('#saved:has-text("Saved for everyone")');
    return p;
  };
  const soon = p => p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const sent = async p => { await p.waitForTimeout(900); await p.waitForSelector('#saved:has-text("Saved for everyone")'); };
  const closed = p => p.waitForSelector('#dlg:not([open])', { state: 'attached' });
  const row = (p, text, box = '#focus-today') => p.locator(box + ' .item', { hasText: text });
  const line = async r => (await r.locator('.words').innerText()).replace(/\s+/g, ' ');
  const add = async (p, text, o = {}) => {
    await p.click('#focus-add'); await p.fill('#d-title', text);
    if (o.date) await p.fill('#d-date', o.date); if (o.time) await p.fill('#d-time', o.time); if (o.who !== undefined) await p.selectOption('#d-who', o.who);
    await p.click('#dlg-form .main'); await closed(p);
  };
  const ann = await phone('Ann'), bob = await phone('Bob'); await soon(ann); await ann.waitForSelector('#people >> text=Bob');
  assert.ok(await ann.evaluate(() => { const c = getComputedStyle(document.querySelector('#focus-add')); return c.color !== c.backgroundColor; }), '+ Focus can be read');
  const total = await ann.innerText('#progress');

  await add(ann, 'Call John 555-555-0100', { time: '09:00', who: 'Bob' });
  await add(ann, '7:30am Feed the cat'); // a typed time works too, and sorts first
  await add(ann, 'Pick up mail', { who: '' });
  await add(ann, 'Meet the CPA', { date: iso(1), time: '14:15' });
  await add(ann, 'Left from before', { date: iso(-1) });
  await ann.click('#focus-add'); await shot(ann, 'focus-add'); await ann.click('#dlg-form .main'); await ann.waitForSelector('text=Please type what needs'); await ann.click('#dlg-form >> text=Cancel');
  assert.deepEqual(await Promise.all((await ann.locator('#focus-today .item').all()).map(line)), [
    `61-A ${md(-1)} Left from before (Ann) Not finished yesterday`, `58-A ${md(0)} 7:30am Feed the cat (Ann)`, `57-A ${md(0)} 9am Call John 555-555-0100 (Bob)`, `59-A ${md(0)} Pick up mail`]);
  assert.equal(await row(ann, 'Call John').locator('a').getAttribute('href'), 'tel:5555550100');
  assert.match(await row(ann, 'Call John').getAttribute('class'), /c-yellow/); assert.match(await row(ann, 'Feed').getAttribute('class'), /c-blue/);
  assert.equal(await ann.innerText('#progress'), total); assert.equal(await ann.locator('#sections >> text=Feed the cat').count(), 0);
  await ann.evaluate(() => { document.querySelector('#toast').hidden = true; }); await shot(ann, 'focus');

  // What's ahead waits under Coming up.
  assert.equal((await ann.innerText('#focus-coming')).trim(), 'Coming up (1) ▸'); await ann.click('#focus-coming'); assert.equal(await line(row(ann, 'Meet', '#focus-later')), `60-A ${md(1)} 2:15pm Meet the CPA (Ann)`);

  // A checklist item can be sent here. It stays one item with its own number, and what was typed is kept.
  await ann.locator('#sections .item', { hasText: 'Order certified' }).locator('.open').click(); await ann.fill('#d-note', 'Ask for ten'); await shot(ann, 'focus-send'); await ann.click("text=Add to Today's focus");
  await ann.click('#toast >> text=Set a time'); await ann.fill('#d-time', '12:00'); await ann.click('#dlg-form .main'); await closed(ann);
  assert.equal(await line(row(ann, 'Order certified')), `3 ${md(0)} 12pm Order certified death certificates Ask for ten`);
  assert.match(await ann.locator('#sections .item', { hasText: 'Order certified' }).innerText(), /In Today's focus[\s\S]*1 note/);
  await ann.click('nav [data-tab=calendar]'); const cal = await ann.innerText('#calendar');
  for (const x of [/9am\s+Call John/, /12pm\s+Order certified/, /2:15pm\s+Meet the CPA/]) assert.match(cal, x);
  assert.equal(/Today's focus/.test(cal), false); await ann.click('nav [data-tab=list]');

  // Bob sees it all, and finishes his. Editing keeps the parts that weren't touched.
  await sent(ann); await soon(bob); await row(bob, 'Order certified').waitFor(); assert.equal(await bob.locator('#focus-today .item').count(), 5);
  await row(bob, 'Call John').locator('input').click(); await bob.waitForSelector('text=Moved to Completed'); await row(bob, 'Call John').waitFor({ state: 'detached' });
  await bob.click('#toast >> text=Undo'); await row(bob, 'Call John').waitFor(); await row(bob, 'Call John').locator('input').click(); await row(bob, 'Call John').waitFor({ state: 'detached' });
  await row(bob, 'Pick up').locator('.num').click(); await bob.fill('#d-time', '16:00'); await bob.selectOption('#d-who', 'Bob'); await bob.click('#dlg-form .main'); await closed(bob);
  assert.equal(await line(row(bob, 'Pick up')), `59-A ${md(0)} 4pm Pick up mail (Bob)`);
  await row(bob, 'Feed').locator('.open').click(); await bob.click('text=Notes and status'); await bob.fill('#d-note', 'Two scoops. Vet: (555) 555-0123'); await bob.click('#dlg-form .main'); await closed(bob);
  await bob.click('#people .names button:has-text("Bob")'); await row(bob, 'Left from').locator('.num').click(); await bob.waitForSelector('#focus-today .c-yellow:has-text("Left from")'); await bob.click('#people .names button:has-text("Bob")');
  await bob.click('nav [data-tab=completed]'); assert.match(await bob.innerText('#completed'), /57-A\s*9am Call John 555-555-0100[\s\S]*Bob/); await bob.click('nav [data-tab=list]');
  await sent(bob); await soon(ann); await ann.waitForSelector('#focus-today >> text=4pm'); assert.match(await line(row(ann, 'Feed')), /\(Ann\) Two scoops\. Vet: \(555\) 555-0123$/);
  assert.equal(await row(ann, 'Feed').locator('a').getAttribute('href'), 'tel:5555550123'); await ann.locator('#focus').scrollIntoViewIfNeeded(); await ann.evaluate(() => { document.querySelector('#toast').hidden = true; scrollTo(0, 0); }); await shot(ann, 'focus-notes'); assert.equal(await row(ann, 'Call John').count(), 0);

  // Taking it off leaves it on the checklist, everywhere. Checking a checklist item off clears it from both places.
  await row(ann, 'Order certified').locator('.open').click(); await ann.click('text=Take off'); await row(ann, 'Order certified').waitFor({ state: 'detached' });
  await ann.locator('#sections .item', { hasText: 'Look for the original' }).locator('.open').click(); await ann.click("text=Add to Today's focus"); await row(ann, 'Look for the original').waitFor();
  await sent(ann); await soon(bob); await row(bob, 'Order certified').waitFor({ state: 'detached' }); assert.equal(await bob.locator('#sections .item', { hasText: 'Order certified' }).count(), 1);
  await row(bob, 'Look for the original').locator('input').click(); await row(bob, 'Look for the original').waitFor({ state: 'detached' }); assert.match(await bob.innerText('#progress'), /^1 of/);
  await row(bob, 'Left from').locator('.open').click(); await bob.click('#dlg .danger'); await row(bob, 'Left from').waitFor({ state: 'detached' });

  for (const width of [320, 393]) {
    await ann.setViewportSize({ width, height: 700 });
    assert.ok(await ann.evaluate(() => document.documentElement.scrollWidth <= innerWidth && ![...document.querySelectorAll('p')].some(x => x.textContent.length > 140)), String(width));
  }
  // The page can be printed with everything in it.
  await ann.evaluate(() => { window.print = () => {}; document.querySelector('#print').click(); }); assert.match(await ann.locator('#printout').innerHTML(), /4pm Pick up mail/);

  // Left open overnight, tomorrow's items move up by themselves.
  const c = await browser.newContext({ viewport: { width: 320, height: 568 } }), night = await c.newPage();
  await night.clock.install({ time: new Date(2027, 0, 1, 23, 58) }); await c.route(HOME, r => r.fulfill({ contentType: 'text/html', body: withUrl('') })); await night.goto(HOME);
  const tick = async () => { for (let i = 0; i < 4; i++) { await night.clock.runFor(200); await night.evaluate(() => 0); } };
  await tick(); await night.fill('#g-name', 'Ann'); await night.click('#signin .main'); await tick(); await night.click('#focus-add'); await night.fill('#d-title', 'Early call'); await night.fill('#d-date', '2027-01-02'); await night.click('#dlg-form .main'); await tick();
  await night.waitForSelector('text=Coming up (1)'); await night.clock.runFor(180000); await night.waitForSelector('#focus-today >> text=Early call');
  assert.deepEqual(errors, []);
});
