// Two family members using the page at the same time. Needs Playwright.
const test = require('node:test'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { load, serve } = require('./fake-google');

test('two people share the list', { timeout: 120000 }, async t => {
  const app = load({ password: 'testing123' }), server = serve(app);
  await new Promise(r => server.listen(0, r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const url = 'http://localhost:' + server.address().port, errors = [];
  const join = async name => {
    const p = await (await browser.newContext({ viewport: { width: 375, height: 760 } })).newPage();
    p.on('pageerror', e => errors.push(String(e)));
    await p.goto(url);
    await p.fill('#g-name', name); await p.fill('#g-pass', 'testing123'); await p.click('#signin button');
    await p.waitForSelector('.item');
    return p;
  };
  const shot = (p, n) => process.env.SHOTS ? p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' }) : null;
  const ann = await join('Ann'), bob = await join('Bob');

  await ann.click('#go-date');
  await ann.fill('#dod', '2026-08-31'); await ann.click('#save-dod');
  await ann.click('[data-tab=list]');
  await ann.waitForFunction(() => document.body.innerText.includes('Sep 10, 2026'));
  assert.match(await ann.innerText('#sections'), /Feb 28, 2027/); // Aug 31 + 6 months
  await shot(ann, 'list');

  await ann.click('#add');
  await ann.fill('#d-title', '<img src=x onerror=alert(1)> Call the marina'); await ann.selectOption('#d-section', 'Vehicles and boats'); await ann.selectOption('#d-who', 'Bob');
  await ann.click('#dlg-form .main'); await ann.waitForSelector('#dlg:not([open])', { state: 'attached' });

  await bob.waitForSelector('text=Call the marina', { timeout: 12000 }); // arrives without reloading
  assert.equal(await bob.locator('.item img').count(), 0);
  await bob.click('text=Mine'); assert.equal(await bob.locator('.item').count(), 1);
  await bob.click('text=Call the marina'); await bob.selectOption('#d-status', 'waiting'); await bob.fill('#d-note', 'Left a voicemail');
  await shot(bob, 'item');
  await bob.click('#dlg-form .main'); await bob.waitForSelector('text=1 note'); assert.match(await bob.innerText('#sections'), /57-A/);
  await ann.waitForSelector('text=1 note', { timeout: 12000 });

  await bob.locator('.item input').click(); await bob.click('#toast >> text=Add note'); await bob.fill('#d-note', 'All set'); await bob.click('#dlg-form .main'); await bob.waitForSelector('#dlg:not([open])', { state: 'attached' }); await bob.waitForSelector('text=Nothing is assigned to you');
  await ann.waitForFunction(() => /^1 of/.test(document.querySelector('#progress').textContent), null, { timeout: 12000 });

  await ann.click('[data-tab=contacts]'); await ann.click('#add'); await ann.fill('#d-name', 'First Bank'); await ann.fill('#d-phone', '+1 555-0100');
  await ann.click('#dlg-form .main'); await ann.waitForSelector('text=+1 555-0100');

  await ann.click('[data-tab=list]'); await ann.locator('.item button').first().click(); await ann.click('#dlg .danger');
  await ann.click('[data-tab=more]'); await ann.click('#deleted button'); await ann.waitForSelector('text=Nothing has been deleted');
  await shot(ann, 'more');

  await ann.click('nav [data-tab=more]'); await ann.click('[data-tab=grief]'); await ann.click('text=Bargaining');
  assert.equal(await ann.locator('#add').isVisible(), false);
  await ann.setViewportSize({ width: 320, height: 760 });
  assert.ok(await ann.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await ann.setViewportSize({ width: 375, height: 760 });
  await ann.evaluate(() => { document.querySelector('#toast').hidden = true; });
  await shot(ann, 'grief');

  await ann.reload(); await ann.waitForSelector('.item'); // stays signed in
  await ann.route('**/call', r => r.abort());
  await ann.locator('.item input').first().click();
  await ann.waitForSelector("text=That didn't save");
  assert.equal(await ann.locator('.item input').first().isChecked(), false);
  await ann.click('#people .names button >> nth=1'); await ann.locator('.item button').first().click();
  await ann.waitForFunction(() => !document.querySelector('.item').className.includes('c-')); // the highlight is taken back

  for (const p of [ann, bob]) assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  app.g.savePassword_('something new');
  await bob.waitForSelector('text=Please sign in again', { timeout: 12000 });
  assert.deepEqual(errors, []);
});
