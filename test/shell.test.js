// The page people open (index.html) only frames the app (app.html).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const HOME = 'https://jbt125-coder.github.io/familyplan/';
// Without the Google link, so tests never touch the family's real list.
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/const API_URL = '[^']*';/, "const API_URL = '';");

test('the framed app keeps saved lists, opens sent links and can share', { timeout: 60000 }, async t => {
  const browser = await chromium.launch(), errors = []; t.after(() => browser.close());
  const phone = async () => {
    const c = await browser.newContext({ viewport: { width: 393, height: 852 } }); c.setDefaultTimeout(8000);
    await c.route(HOME + '**', r => r.fulfill({ contentType: 'text/html', body: read(new URL(r.request().url()).pathname.endsWith('app.html') ? 'app.html' : 'index.html') }));
    await c.addInitScript(() => { navigator.share = async d => { window.top.sent = d.url; }; });
    const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e)));
    return { p, f: p.frameLocator('iframe') };
  };
  const ann = await phone();
  // A list saved by the earlier, unframed page is still there.
  await ann.p.goto(HOME + 'app.html'); await ann.p.fill('#g-name', 'Ann'); await ann.p.click('#signin .main');
  await ann.p.locator('.item input').first().click(); await ann.p.waitForSelector('text=Moved to Completed');
  await ann.p.goto(HOME); await ann.f.locator('.item').first().waitFor();
  assert.match(await ann.f.locator('#progress').innerText(), /^1 of/);
  // What Reader view would see: nothing.
  assert.equal((await ann.p.evaluate(() => document.body.innerText)).trim(), '');
  const box = await ann.f.locator('nav').boundingBox(); assert.ok(Math.abs(box.y + box.height - 852) < 2, 'tabs reach the bottom');

  await ann.f.locator('#share').click(); await ann.f.locator('#dlg .main:not([disabled])').click();
  await ann.p.waitForFunction(() => window.sent); const link = await ann.p.evaluate(() => window.sent);
  const bob = await phone(); await bob.p.goto(link);
  await bob.f.locator('text=Ann sent you').waitFor(); assert.equal(new URL(bob.p.url()).hash, '');
  await bob.f.locator('#g-name').fill('Bob'); await bob.f.locator('#signin .main').click(); await bob.f.locator('.item').first().waitFor();
  assert.match(await bob.f.locator('#progress').innerText(), /^1 of/);
  // A link opened while the page is already open.
  await bob.p.evaluate(l => { location.href = l; }, link);
  await bob.f.locator('text=You already have everything').waitFor();
  assert.deepEqual(errors, []);
});
