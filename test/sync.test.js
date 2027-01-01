// Two phones saving to one Google Sheet by themselves.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const { load } = require('./fake-google');
const HOME = 'https://jbt125-coder.github.io/familyplan/app.html', API = 'https://script.google.com/macros/s/TEST/exec', PASS = 'family pass 1';
const withUrl = url => fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8').replace(/const API_URL = '[^']*';/, () => `const API_URL = '${url}';`);

test('changes reach the other phone by themselves', { timeout: 60000 }, async t => {
  const sheet = load({ passcode: PASS }); sheet.g.setup();
  const browser = await chromium.launch(), errors = []; t.after(() => browser.close());
  const phone = async (html = withUrl(API)) => {
    const c = await browser.newContext({ viewport: { width: 393, height: 852 } }); c.setDefaultTimeout(8000);
    const s = { html, online: true };
    await c.route(HOME, r => r.fulfill({ contentType: 'text/html', body: s.html }));
    await c.route(API, r => (s.online ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(sheet.post(r.request().postData())) }) : r.abort()));
    const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e)));
    return Object.assign(s, { p, c });
  };
  const signIn = async (p, name, pass = PASS) => { await p.fill('#g-name', name); await p.fill('#g-pass', pass); await p.click('#signin .main'); };
  const saved = p => p.waitForSelector('#saved:has-text("Saved for everyone")');
  const row = (p, title) => p.locator('.item', { hasText: title });
  const soon = p => p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); }); // like coming back to the page
  const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' });

  // Ann has been using the page on her own; her list is kept and sent.
  const ann = await phone(withUrl('')); await ann.p.goto(HOME);
  await ann.p.fill('#g-name', 'Ann'); await ann.p.click('#signin .main');
  await ann.p.locator('.item input').first().click(); await ann.p.waitForSelector('text=Moved to Completed');
  await ann.p.fill('#b-text', 'Lunch Friday at noon'); await ann.p.click('#b-save'); await ann.p.waitForSelector('.event');
  assert.equal(await ann.p.locator('#saved').isVisible(), false); assert.ok(await ann.p.locator('#share').isVisible());
  ann.html = withUrl(API); await ann.p.reload();
  await ann.p.waitForSelector('text=Enter the family passcode once'); await shot(ann.p, 'gate-shared');
  assert.equal(await ann.p.inputValue('#g-name'), 'Ann');
  await signIn(ann.p, 'Ann', 'wrong pass'); await ann.p.waitForSelector('text=That passcode is not right');
  await signIn(ann.p, 'Ann'); await saved(ann.p);
  assert.match(await ann.p.innerText('#progress'), /^1 of/); assert.equal(await ann.p.locator('#share').isVisible(), false);

  // Bob is new, and sees it all.
  const bob = await phone(); await bob.p.goto(HOME); await signIn(bob.p, 'Bob'); await saved(bob.p);
  assert.match(await bob.p.innerText('#progress'), /^1 of/); await bob.p.waitForSelector('.event:has-text("Lunch")'); await shot(bob.p, 'synced');

  // Both add an item and change different parts of the same item at once.
  const add = async (p, title) => { await p.click('#add'); await p.fill('#d-title', title); await p.click('#dlg-form .main'); await p.waitForSelector('#dlg:not([open])', { state: 'attached' }); };
  await Promise.all([add(ann.p, 'From Ann'), add(bob.p, 'From Bob')]);
  await bob.p.click('#people .names button:has-text("Bob")'); await row(bob.p, 'Order certified').locator('button').first().click();
  await row(ann.p, 'Order certified').locator('input').click();
  await Promise.all([saved(ann.p), saved(bob.p)]); await bob.p.waitForTimeout(900); await soon(ann.p); await ann.p.waitForTimeout(300); await soon(bob.p);
  await ann.p.waitForSelector('text=From Bob'); await bob.p.waitForSelector('text=From Ann');
  const nums = p => p.evaluate(() => JSON.parse(localStorage['fc-solo-data']).sheets.Items.slice(-2).map(r => r[2] + r[14]).sort().join());
  assert.equal(await nums(ann.p), await nums(bob.p));
  const both = await bob.p.evaluate(() => { const r = JSON.parse(localStorage['fc-solo-data']).sheets.Items.find(r => r[2].startsWith('Order certified')); return [r[5], r[6], r[15]].join(); });
  assert.equal(both, 'done,Bob,Ann');

  // Dates, typed code, notes, statuses and contacts arrive as written.
  await ann.p.click('nav [data-tab=more]'); await ann.p.fill('#dod', '2026-08-31'); await ann.p.click('#save-dod'); await ann.p.click('nav [data-tab=list]');
  await add(ann.p, '<img src=x onerror=alert(1)> Call the marina');
  await row(ann.p, 'Call the marina').locator('.open').click(); await ann.p.selectOption('#d-status', 'waiting'); await ann.p.fill('#d-note', '=1+1 left a voicemail'); await ann.p.click('#dlg-form .main');
  await ann.p.waitForSelector('#dlg:not([open])', { state: 'attached' });
  await ann.p.click('nav [data-tab=contacts]'); await ann.p.click('#add'); await ann.p.fill('#d-name', 'First Bank'); await ann.p.fill('#d-phone', '+1 555-0100'); await ann.p.click('#dlg-form .main');
  await ann.p.waitForSelector('text=+1 555-0100'); await ann.p.click('nav [data-tab=list]'); await ann.p.waitForTimeout(1000); await saved(ann.p); await soon(bob.p);
  await bob.p.waitForSelector('text=Call the marina'); assert.equal(await bob.p.locator('.item img').count(), 0);
  assert.match(await bob.p.innerText('#sections'), /Feb 28, 2027/); // Aug 31 + 6 months
  await row(bob.p, 'Call the marina').locator('.open').click(); assert.equal(await bob.p.inputValue('#d-status'), 'waiting');
  assert.match(await bob.p.innerText('#dlg'), /=1\+1 left a voicemail/); await bob.p.click('#dlg-form >> text=Cancel');
  await bob.p.click('nav [data-tab=contacts]'); await bob.p.waitForSelector('text=+1 555-0100'); await bob.p.click('nav [data-tab=list]');

  // Delete and restore travel too.
  await row(ann.p, 'From Bob').locator('.open').click(); await ann.p.click('#dlg .danger'); await ann.p.waitForSelector('text=Deleted.'); await ann.p.waitForTimeout(1000); await saved(ann.p);
  await soon(bob.p); await row(bob.p, 'From Bob').waitFor({ state: 'detached' });
  await bob.p.click('nav [data-tab=more]'); await bob.p.click('#deleted button'); await bob.p.waitForSelector('text=Restored.');
  assert.match(await bob.p.innerText('#activity'), /Ann/); await bob.p.click('nav [data-tab=list]');

  // Without a connection the change is kept, even after closing the page, and sent later.
  ann.online = false; await row(ann.p, 'Confirm Social Security').locator('input').click();
  await ann.p.waitForSelector("text=It will send when you're back online"); await ann.p.reload(); await ann.p.waitForSelector('.item');
  assert.match(await ann.p.innerText('#progress'), /^3 of/);
  ann.online = true; await soon(ann.p); await saved(ann.p); await soon(bob.p);
  await bob.p.waitForFunction(() => /^3 of/.test(document.querySelector('#progress').textContent));

  // Long paragraphs bring back Reader view, and nothing may scroll sideways.
  await bob.p.setViewportSize({ width: 320, height: 568 });
  for (const tab of ['calendar', 'completed', 'contacts', 'more', 'list']) {
    await bob.p.click(`[data-tab=${tab}]`);
    assert.ok(await bob.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && ![...document.querySelectorAll('p')].some(x => x.textContent.length > 140)), tab);
    if (tab === 'more') await shot(bob.p, 'more-shared');
  }

  // A link sent before the switch still works: it asks for the passcode, then adds what it holds to the shared list.
  const old = await phone(withUrl('')); await old.p.goto(HOME); await old.p.fill('#g-name', 'Cy'); await old.p.click('#signin .main');
  await add(old.p, 'From an old link');
  const link = await old.p.evaluate(async () => {
    const z = new Blob([JSON.stringify(solo.pack('Cy', true))]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const bytes = new Uint8Array(await new Response(z).arrayBuffer());
    return '#u=' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + 'E';
  });
  const cy = await phone(); await cy.p.goto(HOME + link); await cy.p.waitForSelector('text=enter the family passcode'); await signIn(cy.p, 'Cy');
  await cy.p.waitForSelector('text=From an old link'); await cy.p.waitForTimeout(900); await saved(cy.p);
  await bob.p.click('[data-tab=list]'); await soon(bob.p); await bob.p.waitForSelector('text=From an old link'); await soon(ann.p); await ann.p.waitForSelector('text=From an old link');
  await ann.p.waitForTimeout(900);

  // Quiet phones don't rewrite the sheet.
  const rev = sheet.props.rev; await soon(ann.p); await soon(bob.p); await bob.p.waitForTimeout(500); assert.equal(sheet.props.rev, rev);

  // A new passcode asks everyone again, and nothing on the phone is lost.
  sheet.props.PASSCODE = 'brand new pass'; await soon(bob.p); await bob.p.waitForSelector('text=That passcode is not right');
  await signIn(bob.p, 'Bob', 'brand new pass'); await saved(bob.p); assert.match(await bob.p.innerText('#progress'), /^3 of/);
  assert.deepEqual(errors, []);
});
