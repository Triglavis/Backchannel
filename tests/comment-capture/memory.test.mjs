import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchApp, STORIES, waitFor} from './harness.mjs';

const scriptPath = process.env.BC_SCRIPT || new URL('../../HNewhere.user.js', import.meta.url);

test('the script fits one byte per character, so each frame holds the smaller copy', async () => {
  const wide = (await readFile(scriptPath, 'utf8')).match(/[^\x00-\xff]/gu) || [];
  assert.deepEqual([...new Set(wide)], []);
});

test('repeated annotation passes read each comment for quotes once', {timeout: 30000}, async t => {
  const app = await launchApp({sharedStore: true, settings: {sources: {hn: true}, annotations: true, frontPageMode: 'sources', updateCheck: false}});
  t.after(() => app.browser.close());
  await app.context.addInitScript(() => {
    if (window.top === window.self) return;
    window.quoteReads = {};
    const {get, set} = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    Object.defineProperty(Element.prototype, 'innerHTML', {configurable: true, get, set(value) {
      if (/extractQuotedTextCandidates/.test(new Error().stack)) window.quoteReads[value] = (window.quoteReads[value] || 0) + 1;
      set.call(this, value);
    }});
  });
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().click();
  const article = () => page.frames().find(frame => frame.url().startsWith(STORIES[0].url));
  const marks = () => article()?.locator('[data-hnewhere-annotation-overlay]').count() || 0;
  assert(await waitFor(async () => await marks() === 1, 12000));
  await page.locator('#settings-toggle').click();
  await page.locator('[data-settings-section="general"]').click();
  for (let pass = 0; pass < 2; pass++) {
    await page.locator('#setting-annotations').uncheck();
    assert(await waitFor(async () => await marks() === 0));
    await page.locator('#setting-annotations').check();
    assert(await waitFor(async () => await marks() === 1));
  }
  const reads = Object.values(await article().evaluate(() => window.quoteReads));
  assert(reads.length > 1, 'the page read comments for quotes');
  assert(Math.max(...reads) <= 1, JSON.stringify(reads));
  assert.deepEqual(app.errors, []);
});
