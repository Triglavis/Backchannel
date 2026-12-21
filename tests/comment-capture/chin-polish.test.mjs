import test from 'node:test';
import assert from 'node:assert/strict';
import { launchApp, STORIES, waitFor } from './harness.mjs';

const settings = { sources: { hn: true }, frontPageMode: 'sources', updateCheck: false, accentColor: '#6334b2' };
const base = 'https://backchnnl.app/';

test('Sidebar animates both ways and keeps the themed logo pinned beside the Timeline', async t => {
  const app = await launchApp({ sharedStore: true, viewport: { width: 1100, height: 640 }, settings });
  t.after(() => app.browser.close());
  const { page } = app;
  page.setDefaultTimeout(5000);
  await page.goto(base);
  const brand = page.locator('#app-rail-brand');
  const logoSize = async () => {
    const {width,height}=await brand.locator('svg').boundingBox();
    assert.equal(width,height);
    return width;
  };
  const start = await brand.boundingBox();
  assert.equal(await logoSize(),12);
  assert.equal(await brand.locator('path').evaluate(path => getComputedStyle(path).fill), 'rgb(255, 255, 255)');
  const rail = page.locator('#app-rail');
  const frames = () => rail.evaluate(async node => {
    const root = node.closest('#app');
    const list = root.querySelector('#app-list'), toggle = root.querySelector('#app-toggle-sidebar');
    const left = () => list.getBoundingClientRect().left - root.getBoundingClientRect().left;
    const start = left();
    const initialToggle = toggle.getBoundingClientRect().left;
    toggle.click();
    const animations = [list,toggle,root.querySelector('#app-list-sync')].map(item => item.getAnimations()[0]);
    if (!animations.every(Boolean)) throw new Error('Missing Timeline or control motion');
    for(const motion of animations) motion.currentTime = motion.effect.getComputedTiming().duration / 2;
    const middle = left();
    const midToggle = toggle.getBoundingClientRect().left;
    await Promise.all(animations.map(a => a.finished));
    while (root.classList.contains('sidebar-moving')) await new Promise(requestAnimationFrame);
    const finalToggle = toggle.getBoundingClientRect().left;
    if ((midToggle-initialToggle)*(midToggle-finalToggle)>=0) throw new Error('Sidebar button jumped');
    return [start, middle, left()];
  });
  const opening = await frames();
  assert(opening.some(width => width > 50 && width < 204));
  assert.equal(opening.at(-1), 204);
  assert.equal(await logoSize(),13);
  assert.deepEqual(await brand.boundingBox(), start);
  const settingsButton = page.locator('#app-rail-footer #settings-toggle');
  const gear = await settingsButton.boundingBox();
  assert.equal(gear.y, start.y);
  assert.equal(gear.height, start.height);
  assert(gear.x > start.x + start.width);
  await settingsButton.click();
  await page.locator('#app-settings-modal').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#app-settings-modal').waitFor({state: 'hidden'});
  const tools = await page.locator('#app-rail-tools button').evaluateAll(buttons =>
    buttons.map(button => [button.offsetWidth, button.offsetHeight]));
  assert.deepEqual(tools, [[28,28], [28,28], [28,28]]);
  const closing = await frames();
  assert(closing.some(width => width > 50 && width < 204));
  assert.equal(closing.at(-1), 50);
  assert.equal(await logoSize(),12);
  assert.deepEqual(await brand.boundingBox(), start);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#app-toggle-sidebar').click();
  assert.equal((await rail.boundingBox()).width, 204);
  assert.deepEqual(app.errors, []);
});

test('Sidebar scrolls under the floating tools and logo and leaves room below the collapsed sources', async t => {
  const app = await launchApp({sharedStore:true, viewport:{width:1100,height:330}, settings:{
    ...settings, frontPageMode:'topics', frontPageTopics:['world','technology','science','health'],
    sources:{hn:true,lemmy:true,lobsters:true,bsky:true},
  }});
  t.after(()=>app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto(base);
  const sources = page.locator('#app-rail.rail-overflowing #app-rail-sources');
  await sources.waitFor();
  assert(await waitFor(()=>sources.evaluate(el=>el.closest('nav').querySelector('#settings-toggle').getBoundingClientRect().top-el.getBoundingClientRect().bottom>=12)));
  await page.locator('#app-toggle-sidebar').click();
  await page.locator('#app[data-sidebar-expanded]:not(.sidebar-moving)').waitFor();
  const nav = page.locator('#app-rail-navigation');
  const layout = await nav.evaluate(el=>{
    const root=el.closest('nav');
    const box=node=>node.getBoundingClientRect();
    const tools=root.querySelector('#app-rail-tools');
    const footer=root.querySelector('#app-rail-footer');
    const mark=footer.querySelector('a');
    const first=el.querySelector('[data-app-view="all"]');
    const last=el.querySelector('#app-rail-sources').lastElementChild;
    const initial=box(first).top>=box(tools).bottom;
    el.scrollTop=el.scrollHeight;
    const end=box(last).bottom<=box(footer).top;
    el.scrollTop/=2;
    return {initial,end,top:box(el).top<=box(tools).top && box(first).top<box(tools).bottom,
      bottom:box(el).bottom>=box(footer).bottom && box(last).bottom>box(footer).top,
      clear:[tools,footer].every(node=>getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)'),
      backing:getComputedStyle(mark).borderRadius==='50%' && getComputedStyle(mark).backgroundColor!=='rgba(0, 0, 0, 0)'};
  });
  assert.deepEqual(layout,{initial:true,end:true,top:true,bottom:true,clear:true,backing:true});
  for(const id of ['app-toggle-sidebar','app-list-sync','app-rail-search','settings-toggle','app-rail-brand']){
    await page.locator('#'+id).click({trial:true});
  }
  assert.deepEqual(app.errors,[]);
});

test('Sidebar opens Front Pages directly and keeps Collection filters expandable', async t => {
  const first = { ...STORIES[0], time: Math.floor(Date.now() / 1000), source: 'hn' };
  const older = { ...STORIES[1], time: first.time - 172800, source: 'hn' };
  const app = await launchApp({ sharedStore: true, settings: { ...settings, sourceRefreshMinutes: 0 },
    values: {
      'HNewhere:app_sidebar_expanded': true,
      'HNewhere:frontpage_feed:/hn/front/': { timestamp: Date.now(), status: 'ok', stories: [first,older] },
      'HNewhere:favorites': [{ ...first, key: first.url.slice(8), kind: 'discussion', addedAt: Date.now() }],
    } });
  t.after(() => app.browser.close());
  const { page } = app;
  page.setDefaultTimeout(5000);
  await page.goto(base);
  const view = key => page.locator('#app-rail [data-app-view="' + key + '"]');
  const titles = page.locator('#app-list-body .browse-title-link');
  await titles.first().waitFor();
  assert.equal(await page.locator('[aria-controls="rail-all"]').count(), 0);
  assert.equal(await view('today').count(), 0);
  assert.equal(await view('unread').count(), 0);
  await view('all').click();
  assert.equal(await view('all').getAttribute('aria-pressed'), 'true');
  assert(await waitFor(async () => await titles.count() === 2));
  await page.locator('[aria-controls="rail-collection"]').click();
  for (const [key, label] of [['favorites','Favorites'], ['notes','Notes & quotes'], ['discussion','New discussions']]) {
    await view('collection:' + key).click();
    assert.equal(await page.locator('#app-list-title').textContent(), label);
    assert(await waitFor(async () => await titles.count() === (key === 'favorites' ? 1 : 0)));
  }
  await view('collection').click();
  await titles.first().waitFor();
  assert.equal(await page.locator('#app-list-title').textContent(), 'Collection');
  assert.deepEqual(app.errors, []);
});

for (const colorScheme of ['light', 'dark']) {
  test('floating article buttons reflect saved and open states in ' + colorScheme + ' mode', async t => {
    const app = await launchApp({ sharedStore: true, colorScheme, settings });
    t.after(() => app.browser.close());
    const { page } = app;
    page.setDefaultTimeout(5000);
    await page.goto(base);
    await page.locator('#app-list-body .browse-title-link').first().click();
    const group = page.locator('#app-article-controls');
    const save = group.locator('[data-item-action="save"]');
    const icon = () => save.evaluate(el => getComputedStyle(el, '::after').maskImage);
    const outline = await icon();
    await save.click();
    assert(await waitFor(async () => /unsave/i.test(await save.textContent())));
    assert.notEqual(await icon(), outline);
    const color = button => button.evaluate(el => getComputedStyle(el).color);
    const selected = await color(save);
    const toggle = group.locator('#app-toggle-discussion');
    const fill = el => el.evaluate(node => getComputedStyle(node).backgroundColor);
    const active = await fill(toggle);
    assert.equal(await color(toggle.locator('svg')), 'rgb(255, 255, 255)');
    assert.equal(active, await fill(page.locator('#panel .discussion-switch [aria-pressed=true]')));
    await toggle.click();
    assert(await waitFor(async () => await fill(toggle) !== active));
    await toggle.click();
    assert(await waitFor(async () => await fill(toggle) === active));
    const style = group.locator('#app-view-toggle');
    await style.click();
    assert.equal(await color(style), selected);
    await page.keyboard.press('Escape');
    await save.click();
    assert(await waitFor(async () => (await icon()) === outline));
    if (colorScheme === 'dark') {
      assert.equal(selected, 'rgb(255, 255, 255)');
      assert.equal(await color(save), selected);
      assert.notEqual(await save.evaluate(n=>getComputedStyle(n).backgroundColor),
                      await group.locator('#app-toggle-discussion').evaluate(n=>getComputedStyle(n).backgroundColor));
    } else assert.notEqual(await color(save), selected);
    assert.deepEqual(app.errors, []);
  });
}
