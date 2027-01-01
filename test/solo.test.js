const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const page = path.join(__dirname, '..', 'app.html');

test('solo trial works from one file and remembers changes', { timeout: 60000 }, async t => {
  const before = fs.readFileSync(page, 'utf8');
  execFileSync('node', [path.join(__dirname, '..', 'solo', 'build.js')]);
  assert.equal(fs.readFileSync(page, 'utf8'), before, 'app.html is out of date: run node solo/build.js');
  const browser = await chromium.launch(); t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 375, height: 760 } }), errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  // Without the Google link, so tests never touch the family's real list.
  const alone = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'fc-')), 'app.html');
  fs.writeFileSync(alone, before.replace(/const API_URL = '[^']*';/, "const API_URL = '';"));
  await p.goto('file://' + alone);
  await p.fill('#g-name', 'Ann'); await p.click('#signin .main');
  await p.waitForSelector('.item'); const count = await p.locator('.item').count(); assert.ok(count > 50);
  await p.click('#go-date'); await p.fill('#dod', '2026-12-20'); await p.click('#save-dod');
  await p.click('[data-tab=list]'); await p.waitForSelector('text=Dec 30, 2026');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/solo.png' });
  await p.click('#add'); await p.fill('#d-title', 'Call the marina'); await p.click('#dlg-form .main');
  await p.waitForSelector('text=Call the marina');
  await p.locator('.item input').first().click(); await p.waitForFunction(() => /^1 of/.test(document.querySelector('#progress').textContent));
  await p.reload(); await p.waitForSelector('text=Call the marina');
  assert.match(await p.innerText('#progress'), /^1 of/);
  // Long paragraphs make phones treat the page as an article and offer Reader view.
  for (const tab of ['calendar', 'completed', 'contacts', 'more', 'grief', 'list']) {
    await p.click(`[data-tab=${tab}]`);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll('p, article, pre')].filter(x => x.textContent.length > 140).length), 0, tab);
    assert.equal(await p.locator('#grief details').count(), tab === 'grief' ? 5 : 0);
  }
  await p.click('[data-tab=more]'); await p.click('#reset'); await p.click('#reset');
  await p.waitForSelector('#g-name:visible'); await p.fill('#g-name', 'Ann'); await p.click('#signin .main');
  await p.waitForSelector('.item'); assert.equal(await p.locator('.item').count(), count);
  for (const [width, height] of [[320, 568], [375, 667], [393, 852]]) {
    await p.setViewportSize({ width, height });
    for (const tab of ['calendar', 'completed', 'contacts', 'more', 'grief', 'list']) {
      await p.click(`[data-tab=${tab}]`);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tab + ' at ' + width);
    }
    await p.locator('.item button').nth(1).click();
    const save = await p.locator('#dlg-form .main').boundingBox();
    assert.ok(save.y + save.height <= height, 'Save is on screen at ' + width);
    if (process.env.SHOTS && width === 393) await p.screenshot({ path: process.env.SHOTS + '/sheet.png' });
    await p.click('#dlg-form >> text=Cancel');
  }
  assert.deepEqual(errors, []);
});
