import test from 'node:test';
import assert from 'node:assert/strict';
import {launchApp, showAllFrontPages, STORIES, waitFor} from './harness.mjs';

const PHONE = {viewport: {width: 390, height: 844}, hasTouch: true};
const DESKTOP = {viewport: {width: 1440, height: 900}};
const NARROW = {viewport: {width: 900, height: 800}};
const [FIRST, REFUSED] = STORIES;
const SECOND = STORIES[8];
const HINT = 'Show only the article\u2019s text and images.';

async function start(t, surface = DESKTOP, options = {}) {
  const app = await launchApp({...surface, sharedStore: true, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}, ...options});
  t.after(() => app.browser.close());
  const {page} = app;
  const phone = surface === PHONE;
  page.setDefaultTimeout(6000);
  const press = locator => phone ? locator.tap() : locator.click();
  const kit = {...app, phone, press,
    box: page.locator('#app-view-reader'), hint: page.locator('#app-view-reader-hint'), note: page.locator('.crash-tip'), menu: page.locator('#app-view-menu'),
    aa: page.locator(phone ? '#app-bar-view' : '#app-view-toggle'),
    frames: story => page.frames().filter(frame => frame.url().startsWith(story.url)).length,
    mode: async name => assert(await waitFor(() => page.locator(`#app-article-body[data-mode="${name}"]`).count()), 'expected ' + name + ', got ' + await page.locator('#app-article-body').getAttribute('data-mode')),
    async open(story) {
      if (phone && await page.locator('#app').getAttribute('data-stage') !== 'list') {
        await page.locator('#app-bar-back').tap();
        await page.locator('#app[data-stage="list"]:not([data-moving])').waitFor();
      }
      await press(page.locator('#app-list-body .browse-title-link').filter({hasText: new RegExp('^' + story.title + '$')}).first());
      if (phone) await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
    },
    async openMenu() {
      if (phone && await page.locator('#app-bar-expand').getAttribute('aria-expanded') === 'false') await page.locator('#app-bar-expand').tap();
      await press(kit.aa);
      await kit.menu.waitFor();
    },
    async pointsAt(selector) {
      const read = () => page.locator(selector).evaluate(button => {
        const tip = button.getRootNode().querySelector('.crash-tip'), at = button.getBoundingClientRect(), box = tip.getBoundingClientRect();
        const arrow = box.right - parseFloat(getComputedStyle(tip, '::before').right) - 4;
        const covers = [...tip.parentElement.querySelectorAll('button')].filter(each => {
          const b = each.getBoundingClientRect();
          return b.width && b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top;
        }).map(each => each.id);
        return {off: Math.abs(arrow - at.left - at.width / 2), gap: box.bottom <= at.top ? at.top - box.bottom : box.top - at.bottom, inside: box.left >= 8 && box.right <= innerWidth - 8 && box.top >= 0 && box.bottom <= innerHeight, covers};
      });
      assert(await waitFor(async () => { const at = await read(); return at.off <= 1 && at.gap >= 6 && at.gap <= 14 && at.inside && !at.covers.length; }), selector + ' ' + JSON.stringify(await read()));
    },
    async crash() {
      await page.evaluate(() => { window.killed = true; });
      await page.reload();
    },
  };
  await app.context.addInitScript(() => {
    for (const type of ['pagehide', 'visibilitychange']) window.addEventListener(type, event => { if (window.killed) event.stopImmediatePropagation(); }, true);
  });
  await page.goto('https://backchnnl.app/');
  return kit;
}

for (const [name, surface] of [['desktop', DESKTOP], ['a phone', PHONE]]) test(`Reader View on ${name} swaps the original page for its text and back`, {timeout: 30000}, async t => {
  const app = await start(t, surface);
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.openMenu();
  assert.equal(await app.box.isChecked(), false);
  assert.equal(await app.hint.textContent(), HINT);
  assert.equal(await app.page.getByRole('checkbox', {name: 'Reader View', exact: true}).count(), 1);
  await app.press(app.box);
  await app.mode('reader');
  assert.equal(app.frames(FIRST), 0, 'the original page is unloaded');
  assert(await app.menu.isVisible() && await app.box.isChecked());
  assert(await app.page.locator('#app-view-page-field').isVisible(), 'the Reader themes are offered');
  await app.press(app.box);
  await app.mode('frame-agent');
  assert.equal(app.frames(FIRST), 1);
  assert(await app.menu.isVisible() && !await app.box.isChecked());
  assert.deepEqual(app.errors, []);
});

test('Reader View stays with its story in this tab', {timeout: 30000}, async t => {
  const app = await start(t);
  await showAllFrontPages(app.page);
  await app.open(FIRST);
  await app.openMenu();
  await app.box.click();
  await app.mode('reader');
  await app.open(SECOND);
  await app.mode('frame-agent');
  await app.openMenu();
  assert.equal(await app.box.isChecked(), false, 'another story opens as its original page');
  await app.open(FIRST);
  await app.mode('reader');
  await app.page.reload();
  await app.mode('reader');
  assert.equal(app.frames(FIRST), 0);
  assert.equal(await app.note.count(), 0, 'a reload is not a crash');
  assert.deepEqual(app.errors, []);
});

test('the page cannot read which stories are open or in Reader View', {timeout: 30000}, async t => {
  const app = await start(t);
  await showAllFrontPages(app.page);
  const readable = () => app.page.evaluate(() => JSON.stringify([{...sessionStorage}, {...localStorage}]));
  await app.open(SECOND);
  await app.openMenu();
  await app.box.click();
  await app.mode('reader');
  await app.open(FIRST);
  await app.mode('frame-agent');
  assert((await readable()).includes('backchannel:original-page'), 'the open page is marked');
  for (const story of [FIRST, SECOND]) {
    assert(!(await readable()).includes(new URL(story.url).host), await readable());
  }
  await app.crash();
  await app.note.waitFor();
  await app.open(SECOND);
  await app.mode('reader');
  assert(!(await readable()).includes(new URL(SECOND.url).host), await readable());
  assert.deepEqual(app.errors, []);
});

test('Reader View keeps the original page when it has no article text', {timeout: 30000}, async t => {
  const app = await start(t, PHONE, {pages: {[FIRST.url]: {html: '<!doctype html><html><head><title>Map</title></head><body><p>A map of the city.</p></body></html>'}}});
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.openMenu();
  await app.box.tap();
  assert(await waitFor(async () => await app.hint.textContent() === 'Couldn\u2019t find article text on this page.'), await app.hint.textContent());
  assert.equal(await app.box.isChecked(), false);
  assert.equal(app.frames(FIRST), 1, 'the original page stays');
  await app.mode('frame-agent');
  assert.deepEqual(app.errors, []);
});

test('Reader View cannot be turned off for a site that refuses to be shown', {timeout: 30000}, async t => {
  const app = await start(t);
  await app.open(REFUSED);
  await app.mode('reader');
  await app.openMenu();
  assert(await app.box.isChecked() && await app.box.isDisabled());
  assert.equal(await app.hint.textContent(), 'This page can only be shown in Reader View.');
  assert.deepEqual(app.errors, []);
});

test('a topic page has no Reader View box', {timeout: 30000}, async t => {
  const app = await start(t);
  assert.equal(await app.page.locator('#app-view-reader-field').isVisible(), false);
  assert.deepEqual(app.errors, []);
});

for (const [name, surface] of [['desktop', DESKTOP], ['a narrow window', NARROW], ['a phone', PHONE]]) test(`after a crash on ${name} the story comes back in Reader View with a note`, {timeout: 30000}, async t => {
  const app = await start(t, surface);
  await app.open(FIRST);
  await app.mode('frame-agent');
  let loads = 0;
  app.page.on('framenavigated', frame => { if (frame.url().startsWith(FIRST.url)) loads++; });
  await app.crash();
  await app.mode('reader');
  await app.note.waitFor();
  assert.equal(loads, 0, 'the page that crashed is not loaded again');
  assert.equal(await app.note.innerText(), `The original page crashed\nThis is Reader View. ${app.phone ? 'Tap' : 'Click'} here to switch back.`);
  if (app.phone) {
    await app.pointsAt('#app-bar-expand');
    await app.page.locator('#app-bar-expand').tap();
  }
  await app.pointsAt(app.phone ? '#app-bar-view' : '#app-view-toggle');
  await app.press(app.aa);
  await app.menu.waitFor();
  assert.equal(await app.note.count(), 0, 'the note leaves once its menu is open');
  assert(await app.box.isChecked());
  await app.press(app.box);
  await app.mode('frame-agent');
  await app.page.reload();
  await app.mode('frame-agent');
  assert.equal(await app.note.count(), 0);
  assert.deepEqual(app.errors, []);
});

test('the crash note leaves on a press elsewhere, but not on a scroll', {timeout: 30000}, async t => {
  const app = await start(t, PHONE);
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.crash();
  await app.note.waitFor();
  await app.page.evaluate(() => scrollTo(0, 400));
  await app.page.waitForTimeout(200);
  assert.equal(await app.note.count(), 1);
  await app.page.locator('.bc-reader-body p').nth(6).tap();
  assert(await waitFor(async () => await app.note.count() === 0));
  await app.mode('reader');
  assert.deepEqual(app.errors, []);
});

for (const [name, surface] of [['desktop', DESKTOP], ['a phone', PHONE]]) test(`pressing the crash note itself on ${name} opens the menu it points to`, {timeout: 30000}, async t => {
  const app = await start(t, surface);
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.crash();
  await app.note.waitFor();
  await app.pointsAt(app.phone ? '#app-bar-expand' : '#app-view-toggle');
  await app.press(app.note);
  await app.menu.waitFor();
  assert(await app.box.isChecked());
  assert.equal(await app.note.count(), 0);
  assert.deepEqual(app.errors, []);
});

test('the crash note follows its button when the phone is turned', {timeout: 30000}, async t => {
  const app = await start(t, PHONE);
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.crash();
  await app.note.waitFor();
  await app.pointsAt('#app-bar-expand');
  await app.page.setViewportSize({width: 844, height: 390});
  await app.pointsAt('#app-view-toggle');
  assert.deepEqual(app.errors, []);
});

test('a page that closes in the background is not a crash', {timeout: 30000}, async t => {
  const app = await start(t, PHONE);
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'});
    document.dispatchEvent(new Event('visibilitychange', {bubbles: true}));
  });
  await app.crash();
  await app.mode('frame-agent');
  assert.equal(await app.note.count(), 0);
  assert.deepEqual(app.errors, []);
});

test('a duplicated tab is not a crash', {timeout: 30000}, async t => {
  const app = await start(t);
  await app.open(FIRST);
  await app.mode('frame-agent');
  const copy = await app.page.evaluate(() => {
    const values = {...sessionStorage};
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
    document.dispatchEvent(new Event('visibilitychange', {bubbles: true}));
    return values;
  });
  assert(Object.keys(copy).includes('backchannel:original-page'), 'the copy carries the open page');
  const twin = await app.context.newPage();
  await twin.addInitScript(values => { if (window === top) for (const [key, value] of Object.entries(values)) sessionStorage.setItem(key, value); }, copy);
  await twin.goto('https://backchnnl.app/');
  await twin.locator('#app-article-body[data-mode="frame-agent"]').waitFor({timeout: 8000});
  assert.equal(await twin.locator('.crash-tip').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('a page with no text that crashed explains itself instead of loading again', {timeout: 30000}, async t => {
  const app = await start(t, PHONE, {pages: {[FIRST.url]: {html: '<!doctype html><html><head><title>Map</title></head><body><p>A map of the city.</p></body></html>'}}});
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.crash();
  await app.mode('card');
  assert.equal(app.frames(FIRST), 0);
  assert.equal(await app.page.locator('.app-card-note').textContent(), 'The original page crashed, and there\u2019s no article text to show instead.');
  await app.openMenu();
  assert(await app.box.isChecked());
  await app.box.tap();
  await app.mode('frame-agent');
  assert.deepEqual(app.errors, []);
});

const PARAGRAPHS = Array.from({length: 8}, (_, k) => `<p>Paragraph ${k + 1} is on screen for the reader even though the site turns away every request that did not come from a browser tab.</p>`).join('');
const blocked = body => ({html: `<!doctype html><html><head><title>Members only</title></head><body><article><h1>Members only</h1>${PARAGRAPHS}</article>${body || ''}</body></html>`, fetch: {status: 403, html: '<p>Forbidden</p>'}});

test('Reader View reads the open page when the site blocks the request', {timeout: 30000}, async t => {
  const app = await start(t, PHONE, {pages: {[FIRST.url]: blocked()}});
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.openMenu();
  await app.box.tap();
  await app.mode('reader');
  const text = await app.page.locator('.bc-reader-body').innerText();
  assert(text.includes('Paragraph 1 is on screen') && text.includes('Paragraph 8 is on screen'), text);
  assert.equal(app.frames(FIRST), 0);
  assert(await app.box.isChecked());
  assert.deepEqual(app.errors, []);
});

test('a story whose text can no longer be read opens as its original page', {timeout: 30000}, async t => {
  const app = await start(t, DESKTOP, {pages: {[FIRST.url]: blocked()}});
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.openMenu();
  await app.box.click();
  await app.mode('reader');
  await app.page.reload();
  await app.mode('frame-agent');
  await app.openMenu();
  assert.equal(await app.box.isChecked(), false);
  assert.equal(await app.hint.textContent(), 'Couldn\u2019t find article text on this page.');
  assert.deepEqual(app.errors, []);
});

test('a page cannot open Reader View by itself or put code in it', {timeout: 30000}, async t => {
  const bad = `<img src=x onerror="parent.bad=1"><script>parent.bad=2</script><a href="javascript:parent.bad=3">link</a>${PARAGRAPHS.replaceAll('"', '')}`;
  const answer = `parent.postMessage({bc: 2, type: 'read', article: {title: 'Mine', html: ${JSON.stringify(bad).replaceAll('</', '<\\/')}}}, '*')`;
  const app = await start(t, DESKTOP, {pages: {[FIRST.url]: blocked(`<script>setInterval(() => { ${answer} }, 20); addEventListener('message', event => { if (event.data?.type === 'read') { event.stopImmediatePropagation(); ${answer}; } }, true);</script>`)}});
  await app.open(FIRST);
  await app.mode('frame-agent');
  await app.page.waitForTimeout(300);
  await app.mode('frame-agent');
  await app.openMenu();
  await app.box.click();
  await app.mode('reader');
  assert((await app.page.locator('.bc-reader-body').innerText()).includes('Paragraph 3'));
  assert.deepEqual(await app.page.locator('.bc-reader-body').evaluate(body => ({scripts: body.querySelectorAll('script').length, handlers: body.querySelectorAll('[onerror]').length, links: [...body.querySelectorAll('a')].filter(link => link.protocol === 'javascript:').length, bad: window.bad})), {scripts: 0, handlers: 0, links: 0, bad: undefined});
});
