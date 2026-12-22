import test from 'node:test';
import assert from 'node:assert/strict';
import { fillComposer, launchApp,STORIES,waitFor} from './harness.mjs';

async function ready(app){
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').first().click();
  await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
  await app.page.locator('#app-article-body iframe').waitFor();
  assert(await waitFor(async()=>await app.page.locator('#panel').evaluate(panel=>getComputedStyle(panel).transform==='none'),2000),'pane entrance has settled before measuring its edge');
}

async function assertHeaderAlignment(page, panel) {
  const targets = ['#app-toggle-sidebar', '#app-list-sync', '#app-rail-search', '#app-mark-read', '.app-select-links',
                   '#app-unread-filter', '#app-view-toggle', '#app-toggle-discussion', panel+' .page-header-disclosure'];
  const positions = await page.locator('#app').evaluate((root, targets) => targets.map(selector => {
    const el = root.querySelector(selector);
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {selector, center:rect.y + rect.height / 2, size:rect.height, glass:style.backdropFilter || style.webkitBackdropFilter};
  }), targets);
  for (const {selector, center, size, glass} of positions) {
    assert.equal(size, 28, selector);
    assert.match(glass, /blur/, selector);
    assert(Math.abs(center - positions[0].center) <= .5, JSON.stringify(positions));
  }
}

async function checkDiscussionDock(page, topic) {
  const viewport = page.viewportSize();
  const toggle = page.locator('#app-toggle-discussion');
  const paper = page.locator(topic ? '.app-topic-reading' : '#app-article');
  const panel = page.locator(topic ? '.app-topic-discussions' : '#panel');
  const controls = page.locator('#app-article-controls');
  const aligned = async below => {
    const [a,b] = await Promise.all([paper.boundingBox(), controls.boundingBox()]);
    return a && b && Math.abs(a.x+a.width-b.x-b.width-12)<1 &&
      (below ? Math.abs(a.y+a.height-b.y-b.height-12)<1 : b.y >= a.y && b.y-a.y < 18);
  };
  for (const [width, below] of [[topic?1030:1335,true], [topic?1600:1336,false]]) {
    await toggle.click();
    await panel.waitFor({state:'hidden'});
    await page.setViewportSize({...viewport,width});
    assert(await waitFor(() => aligned(below)), 'closed controls anticipate the next dock');
    await toggle.click();
    await panel.waitFor();
    await page.locator('#app:not(.discussion-moving)').waitFor();
    assert(await waitFor(async () => {
      const [a,b] = await Promise.all([paper.boundingBox(), panel.boundingBox()]);
      return a && b && (below ? Math.abs(a.y+a.height-b.y)<1 : b.x>=a.x+a.width-1) && await aligned(below);
    }), 'open controls follow the discussion edge');
    const bounds = await panel.boundingBox();
    assert(Math.abs(width-bounds.x-bounds.width)<10, 'the discussion reaches the window inset');
    assert.equal(await panel.locator('.discussion-close').count(),0);
  }
  await page.setViewportSize(viewport);
}

test('Article controls follow the Discussion dock on either side of the link breakpoint', async t => {
  const app=await launchApp({viewport:{width:1600,height:850},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(()=>app.browser.close());
  app.page.setDefaultTimeout(4000);
  await ready(app);
  await checkDiscussionDock(app.page,false);
  assert.deepEqual(app.errors,[]);
});

async function assertToolbarOrder(page, toolbar, selectors, axis = 'x') {
  const controls = selectors.map(selector => toolbar.locator(selector));
  const boxes = await Promise.all(controls.map(control => control.boundingBox()));
  assert(boxes.every(Boolean), 'all expected toolbar controls are visible');
  for (let index = 1; index < boxes.length; index++) {
    assert(boxes[index][axis] > boxes[index - 1][axis], `${selectors[index]} follows ${selectors[index - 1]} visually`);
  }

  await controls[0].focus();
  for (let index = 1; index < controls.length; index++) {
    await page.keyboard.press(process.env.ENGINE === 'webkit' ? 'Alt+Tab' : 'Tab');
    assert(await controls[index].evaluate(node => node.getRootNode().activeElement === node), `Tab reaches ${selectors[index]} after ${selectors[index - 1]}`);
  }
  return boxes;
}

test('Reader remembers the expanded Sidebar and uses the live theme across widths', async t => {
  const app = await launchApp({sharedStore: true, viewport: {width: 1100, height: 720},
    settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false, accentColor: '#663399'}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const rail = page.locator('#app-rail');
  const toggle = page.locator('#app-toggle-sidebar');
  const source = rail.locator('[data-app-view="source:hn"]');
  const label = source.locator('.rail-label');
  await source.waitFor();
  assert.equal(await label.isVisible(), false);
  const compact = await rail.boundingBox();
  await toggle.click();
  await label.waitFor();
  assert(await waitFor(async () => (await rail.boundingBox()).width > compact.width * 3, 1500));
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await source.click();
  const colors = () => source.evaluate(row => {
    const style = getComputedStyle(row);
    const bounds = row.getBoundingClientRect();
    const badge = row.querySelector('.rail-badge').getBoundingClientRect();
    const label = row.querySelector('.rail-label').getBoundingClientRect();
    return {fill: style.backgroundColor, text: style.color, rail: getComputedStyle(row.closest('nav')).backgroundColor,
            fits: badge.left >= label.right && badge.right <= bounds.right};
  });
  assert.deepEqual(await colors(), {fill: 'rgb(255, 255, 255)', text: 'rgb(102, 51, 153)', rail: 'rgb(102, 51, 153)', fits: true});
  await page.emulateMedia({colorScheme: 'dark'});
  assert(await waitFor(async () => (await colors()).rail !== 'rgb(102, 51, 153)'));
  const dark = await colors();
  assert.equal(dark.text, dark.rail);
  assert.equal(dark.fill, 'rgb(255, 255, 255)');
  await page.reload();
  await label.waitFor();
  await page.setViewportSize({width: 390, height: 720});
  const opener = page.locator('#app-show-sidebar');
  await opener.click();
  await label.waitFor();
  const drawer = await rail.boundingBox();
  assert(drawer.width > 240 && drawer.width < 350);
  await page.keyboard.press('Escape');
  await label.waitFor({state: 'hidden'});
  await opener.click();
  await source.click();
  await label.waitFor({state: 'hidden'});
  assert.equal(await source.getAttribute('aria-pressed'), 'true');
  await opener.click();
  await page.mouse.click(370, 300);
  await label.waitFor({state: 'hidden'});
  await page.setViewportSize({width: 1100, height: 720});
  await label.waitFor();
  await toggle.click();
  await page.reload();
  await source.waitFor();
  assert.equal((await rail.boundingBox()).width, compact.width);
  assert.deepEqual(app.errors, []);
});

test('wide Reader moves Expand Sidebar and Sync ahead of the Timeline title when collapsed',{timeout:20000},async()=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1600,height:950},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await ready(app);
    const actions = app.page.locator('#app-list > .app-pane-head .app-pane-actions');
    await assertToolbarOrder(app.page, actions, ['#app-mark-read', '.app-select-links', '#app-unread-filter']);
    assert.equal(await app.page.locator('#app-toggle-list').count(), 0);
    const tools = app.page.locator('#app-rail-tools');
    const buttons = ['#app-toggle-sidebar', '#app-list-sync', '#app-rail-search'];
    const leading = app.page.locator('#app-list-navigation');
    const [toggle,sync] = await assertToolbarOrder(app.page, leading, buttons.slice(0,2));
    const title = await app.page.locator('#app-list-title').boundingBox();
    assert(sync.x+sync.width<=title.x && title.width>0);
    assert.equal(toggle.y,sync.y);
    assert.equal(await tools.locator('button').count(),1);
    await assertHeaderAlignment(app.page, '#panel');
    await app.page.keyboard.press('[');
    await tools.locator(buttons[0]).waitFor();
    await app.page.keyboard.press('[');
    await leading.locator(buttons[0]).waitFor();
    await leading.locator(buttons[0]).click();
    await app.page.locator("#app[data-sidebar-expanded]:not(.sidebar-moving)").waitFor();
    await assertToolbarOrder(app.page, tools, buttons);
    await assertHeaderAlignment(app.page, '#panel');
    assert.equal(await app.page.locator('#app-toggle-discussion').evaluate(node=>Boolean(node.closest('#app-article-controls'))),true,'Discussion is available in the desktop toolbar');
    for(const [id,hidden] of [['#app-toggle-sidebar','list-hidden'],['#app-toggle-discussion','discussion-hidden']]){
      if (hidden === 'list-hidden') await app.page.keyboard.press('[');
      else await app.page.locator(id).click();
      assert(await waitFor(async()=>await app.page.locator('#app').evaluate((n,c)=>n.classList.contains(c),hidden),2000));
      const hit=await app.page.locator(id).evaluate(button=>{const r=button.getBoundingClientRect();return button.getRootNode().elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===button});
      assert(hit,'the collapsed panel toggle remains clickable');
      if(hidden==='list-hidden'){
        const whole=await app.page.locator('#app-toggle-discussion').evaluate(button=>{const r=button.getBoundingClientRect(),root=button.getRootNode();return [r.left+2,r.right-2].every(x=>root.elementFromPoint(x,r.y+r.height/2)?.closest('button')===button)});
        assert(whole,'hiding the list does not clip either half of the Discussion toggle');
      }
      if (hidden === 'list-hidden') await app.page.keyboard.press('[');
      else await app.page.locator(id).click();
      assert(await waitFor(async()=>!await app.page.locator('#app').evaluate((n,c)=>n.classList.contains(c),hidden),2000));
    }
    assert.equal(await app.page.locator('#app-toggle-discussion rect').count(),0,'Discussion uses a chat bubble rather than a pane glyph');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

for (const [width, heading] of [[1600, '#app-list > .app-pane-head'], [390, '#app-list-heading']]) {
  test(`${width}px Collection places view tabs between the toolbar and link list`, {timeout: 20000}, async () => {
    const topic = {id: 'story:archive', kind: 'story', label: 'Preserving an online archive'};
    const saved = [
      {key: 'saved.example.com/article', url: 'https://saved.example.com/article', title: 'A saved article'},
      {key: 'saved.example.org/article', url: 'https://saved.example.org/article', title: 'A related article'},
    ];
    const app = await launchApp({
      sharedStore: true,
      viewport: {width, height: 950},
      settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false},
      values: {
        'HNewhere:collection_filed': true,
        'HNewhere:collected_migrated': true,
        'HNewhere:collected': saved.map(entry => ({...entry, addedAt: 1700000000000, unwatched: true})),
      },
      responses: [{match: url => url === 'https://topics.backchnnl.app/api/topics', json: {
        version: 1, generatedAt: new Date().toISOString(), topics: [topic],
        pages: saved.map(({key}) => ({key, topicIds: [topic.id]})),
      }}],
    });
    try {
      const {page} = app;
      await page.goto('https://backchnnl.app/');
      await page.locator('#app-rail [data-app-view="collection"]').click();
      await page.locator('#app-list-body').getByRole('link', {name: 'A saved article', exact: true}).waitFor();
      const controls = ['.app-select-links', '.app-collection-filter', '.app-collection-import'];
      await assertToolbarOrder(page, page.locator(`${heading} .app-pane-actions`), controls);
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.locator(heading).getByRole('button', {name: 'Import bookmarks'}).click(),
      ]);
      assert.equal(await chooser.element().getAttribute('id'), 'bookmark-import-file');
      const tabs = page.getByRole('tablist', {name: 'Link view', exact: true});
      await tabs.waitFor();
      const [toolbar, tabStrip, list] = await Promise.all([page.locator(heading), tabs, page.locator('#app-list-body')].map(node => node.boundingBox()));
      assert(tabStrip.y >= toolbar.y + toolbar.height);
      assert(tabStrip.y + tabStrip.height <= list.y);
      assert.equal(await tabs.getByRole('tab', {name: 'By link', exact: true}).getAttribute('aria-selected'), 'true');
      assert.deepEqual(app.errors, []);
    } finally {
      await app.browser.close();
    }
  });
}

for (const colorScheme of ['light', 'dark']) test(`the open list row keeps text and its menu legible in ${colorScheme} mode`, async t => {
  const { browser, page } = await launchApp({ colorScheme, settings: { updateCheck: false, sources: { hn: true } } });
  t.after(() => browser.close());
  await page.goto('https://backchnnl.app/');
  const row = page.locator('#app-list-body .browse-row').first();
  await row.locator('.browse-title-link').click();
  assert(await waitFor(() => row.evaluate(node => node.classList.contains('is-open'))));
  await page.mouse.move(0, 0);
  const contrast = await page.locator('#app-list-body').evaluate(list => {
    const node = list.querySelector('.browse-row.is-open');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    const luminance = (rgb) => [...rgb.slice(0, 3)].map(value => value / 255)
      .reduce((sum, value, i) => sum + [0.2126, 0.7152, 0.0722][i] *
        (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4), 0);
    const paint = (color) => { context.fillStyle = color; context.fillRect(0, 0, 1, 1); };
    paint(getComputedStyle(node.closest('#app-list')).getPropertyValue('--surface'));
    paint(getComputedStyle(node).backgroundColor);
    const background = luminance(context.getImageData(0, 0, 1, 1).data);
    return ['.browse-title-link', '.timeline-publisher', '.timeline-art'].map(selector => {
      const color = getComputedStyle(node.querySelector(selector)).color;
      context.clearRect(0, 0, 1, 1);
      paint(color);
      const foreground = luminance(context.getImageData(0, 0, 1, 1).data);
      return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
    });
  });
  assert(contrast.every(value => value >= 4.5), `contrast for the title, metadata and menu is ${contrast.join(', ')}`);
});

test('wide Reader keeps its real article actions together in the toolbar',{timeout:20000},async()=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1600,height:950},votable:{[STORIES[0].id]:'updown'},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await ready(app);
    const ids=['#app-view-toggle','#app-article-actions [data-item-action="save"]','#app-toggle-discussion'];
    const boxes = await assertToolbarOrder(app.page, app.page.locator('#app-article-controls'), ids);
    const toolbar=await app.page.locator('#app-article-controls').boundingBox();
    for(const box of boxes){assert(Math.abs(box.y+box.height/2-(boxes[0].y+boxes[0].height/2))<1,'controls align horizontally');assert(box.y>=toolbar.y&&box.y+box.height<=toolbar.y+toolbar.height,'controls fit inside the toolbar')}
    await app.page.locator('#app-view-toggle').click();
    const menu=app.page.locator('#app-view-menu');await menu.waitFor();
    const m=await menu.boundingBox();assert(m.y>=0&&m.y+m.height<=950,'the style menu opens fully inside the viewport');
    await app.page.keyboard.press('Escape');
    assert.equal(await app.page.locator('#app-article-controls .vote-button').count(),0,'voting is absent from the toolbar');
    await app.page.locator('#app-article-actions [data-item-action="save"]').click();
    assert(await waitFor(async()=>/unsave/i.test(await app.page.locator('#app-article-actions [data-item-action="save"]').textContent()),3000),'the real save control still saves');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

for (const [width, hasTouch] of [[1600, false], [320, true]]) {
  test(`${width}px topic reading preserves the list toolbar and the compact Sources filter control`, {timeout: 20000}, async () => {
    const topic = {id: 'story:runtime-costs', kind: 'story', label: 'Runtime costs'};
    const pages = STORIES.slice(0, 2).map(({url}) => ({key: url.slice('https://'.length), topicIds: [topic.id]}));
    const app = await launchApp({
      sharedStore: true, viewport: {width, height: 850}, hasTouch, resubmissions: 1,
      settings: {sources: {hn: true}, frontPageMode: 'sources', sourceRefreshMinutes: 0, updateCheck: false},
      values: {
        'HNewhere:app_panes': {list: true, discussion: true},
        'HNewhere:frontpage_feed:/hn/front/': {
          timestamp: Date.now(), stories: STORIES.slice(0, 2).map(story => ({...story, source: 'hn', descendants: story.comments})),
        },
      },
      responses: [{match: url => url === 'https://topics.backchnnl.app/api/topics', json: {
        version: 1, generatedAt: new Date().toISOString(), topics: [topic], pages,
      }}],
    });
    try {
      const {page} = app;
      page.setDefaultTimeout(5000);
      const size = button => button.evaluate(node => [node, node.querySelector('svg')].map(part => {
        const {width, height} = part.getBoundingClientRect();
        return [width, height];
      }));
      await page.goto('https://backchnnl.app/');
      await page.getByRole('tab', {name: 'By topic', exact: true}).click();
      const card = page.locator('.app-topic-row').filter({hasText: topic.label});
      await card.click();
      await page.locator('.app-topic-article h1').getByText(topic.label, {exact: true}).waitFor();
      if (!hasTouch) {
        await page.locator('#app-toggle-sidebar').click();
        await page.locator('#app[data-sidebar-expanded]:not(.sidebar-moving)').waitFor();
        await assertHeaderAlignment(page, '#app-topic-discussions');
        await checkDiscussionDock(page, true);
      }
      if (hasTouch) {
        await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
        await page.locator('#app-bar-back').tap();
        await page.locator('#app[data-stage="list"]:not([data-moving])').waitFor();
      }
      assert(await card.isVisible());
      assert.equal(await page.getByRole('button', {name: 'Back to topics', exact: true}).isVisible(), false);
      await page.getByRole('tab', {name: 'By link', exact: true}).click();
      await page.locator('#app-list-body').getByRole('link', {name: STORIES[0].title, exact: true}).click();
      if (hasTouch) {
        await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
        await page.locator('#app-bar-discussion').click();
        await page.locator('#app[data-stage="discussion"]:not([data-moving])').waitFor();
      }
      const sources = page.locator('#app-discussion-meta');
      await sources.getByRole('button', {name: /across 2 discussions/}).click();
      await sources.locator('[data-discussion-key] input').first().uncheck();
      const closeSize = await size(page.locator('#filter-banner').getByRole('button', {name: 'Show all discussions', exact: true}));
      assert.deepEqual(closeSize, [[15, 15], [12, 12]]);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.browser.close();
    }
  });
}

for(const width of [390])test(`${width}px Reader expands article actions beside Discussion in the bottom-right`,{timeout:20000},async()=>{
  const story = STORIES[1];
  const app = await launchApp({
    sharedStore: true, viewport: {width, height: 900}, votable: {[story.id]: true},
    settings: {sources: {hn: true}, frontPageMode: 'sources', sourceRefreshMinutes: 0, updateCheck: false},
    values: {
      'HNewhere:frontpage_feed:/hn/front/': {
        timestamp: Date.now(), stories: [{...story, source: 'hn', descendants: story.comments}],
      },
    },
  });
  try{
    await app.page.goto('https://backchnnl.app/');
    const row = app.page.locator('#app-list-body .app-row').filter({hasText: story.title});
    let layout;
    assert(await waitFor(async () => {
      layout = await row.evaluateAll(rows => {
        const el = rows[0];
        if (rows.length !== 1 || !el.isConnected || !el.getClientRects().length) return null;
        return {more: el.querySelectorAll('.browse-more').length, padding: getComputedStyle(el).paddingRight};
      });
      return layout?.padding;
    }), 'the visible Timeline row has computed styles');
    assert.deepEqual(layout, {more: 0, padding: '16px'});
    await row.locator('.browse-title-link').click();
    const like=app.page.locator('#app-bar-like');
    const expand = app.page.locator('#app-bar-expand');
    await expand.waitFor();
    assert.equal(await like.isVisible(), false);
    await expand.click();
    await like.waitFor();
    await app.page.locator('#app-bar-view').waitFor();
    const letters = await app.page.locator('#app-bar-view .app-view-glyph').boundingBox();
    assert(letters.width >= 11 && letters.width <= 15, JSON.stringify(letters));
    assert.equal(await app.page.locator('#app-bar-open').count(), 0);
    const controls = ['#app-bar-expand', '#app-bar-like', '#app-bar-view', '#app-bar-save', '#app-bar-discussion'];
    const boxes = await assertToolbarOrder(app.page, app.page.locator('#app-bar'), controls);
    for(const box of boxes)assert(Math.abs(box.y+box.height/2-(boxes[0].y+boxes[0].height/2))<1,'controls share a horizontal center line');
    const last = boxes.at(-1);
    assert(width-last.x-last.width>=8 && width-last.x-last.width<=18,'the group stays at the right edge');
    const [vote]=await Promise.all([app.context.waitForEvent('page'),like.click()]);
    await vote.waitForURL(target=>target.hostname==='news.ycombinator.com'&&new URLSearchParams(target.hash.slice(1)).get('action')==='up');
    assert.equal(new URLSearchParams(new URL(vote.url()).hash.slice(1)).get('item'),String(story.id));
    await vote.close();
    await app.page.locator('#app-bar-view').click();
    const original = app.page.getByRole('link', {name: 'Open the original page'});
    assert.equal(await original.getAttribute('target'), '_blank');
    assert.equal(await original.getAttribute('href'), story.url);
    await app.page.locator('#app-bar-view').click();
    await app.page.locator('#app-bar-discussion').click();
    const compose = app.page.getByRole('button', {name: 'Comment and note composer'});
    await compose.waitFor();
    const header = app.page.locator('#panel > header');
    assert.equal(await header.getByRole('button', {name: 'Comment and note composer'}).count(), 1);
    const field = app.page.locator('#app-discussion-compose .composer-text');
    assert.equal(await field.isVisible(), false);
    await compose.click();
    await field.waitFor();
    assert.equal(await compose.getAttribute('aria-expanded'), 'true');
    const metrics = await field.evaluate(node => ({
      input: parseFloat(getComputedStyle(node).fontSize),
      placeholder: parseFloat(getComputedStyle(node, '::before').fontSize),
      padding: parseFloat(getComputedStyle(node).paddingBlockStart),
    }));
    assert(metrics.input >= 16 && metrics.placeholder < metrics.input && metrics.padding > 3);
    await fillComposer(field, 'Keep the draft between openings');
    await compose.click();
    assert.equal(await field.isVisible(), false);
    await compose.click();
    assert.equal(await field.innerText(), 'Keep the draft between openings');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('phone Reader keeps the viewport edges clear while pulling to sync', {timeout: 15000}, async t => {
  const app = await launchApp({
    sharedStore: true, hasTouch: true, viewport: {width: 390, height: 844},
    settings: {sources: {hn: true}, frontPageMode: 'sources', sourceRefreshMinutes: 0, updateCheck: false},
    values: {
      'HNewhere:frontpage_feed:/hn/front/': {
        timestamp: Date.now(), stories: STORIES.map(story => ({...story, source: 'hn', descendants: story.comments})),
      },
    },
  });
  t.after(() => app.browser.close());
  const {page} = app;
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  const viewport = page.locator('#app > .toast-viewport');
  const boxes = () => viewport.evaluate(node => node.getClientRects().length);
  assert.equal(await boxes(), 0, 'the notification wrapper adds no box on initial load');
  await page.evaluate(() => {
    const request = window.__gmXHR;
    window.__gmXHR = async options => {
      if (options.url === 'https://news.ycombinator.com/news') {
        await new Promise(resolve => { window.releasePullFeed = resolve; });
      }
      return request(options);
    };
  });
  const list = page.locator('#app-list');
  const canceled = await list.evaluate(node => {
    const touch = (type, y) => {
      const event = new Event(type, {bubbles: true, cancelable: true, composed: true});
      const point = {clientX: 120, clientY: y};
      Object.defineProperties(event, {
        touches: {value: type === 'touchend' ? [] : [point]},
        changedTouches: {value: [point]},
      });
      return node.dispatchEvent(event);
    };
    touch('touchstart', 150);
    const canceled = !touch('touchmove', 280);
    touch('touchend', 280);
    return canceled;
  });
  assert(canceled, 'the Reader handles the pull gesture');
  await page.waitForFunction(() => typeof window.releasePullFeed === 'function');
  const toast = viewport.locator('#toast');
  assert.equal(await toast.textContent(), 'Syncing…');
  assert.equal(await toast.evaluate(node => node.classList.contains('is-showing')), false);
  assert.equal(await page.locator('#app-list-sync').getAttribute('aria-busy'), 'true');
  assert.equal(await boxes(), 0, 'Sync feedback leaves the viewport edges clear');
  await page.evaluate(() => window.releasePullFeed());
  assert(await waitFor(async () => await toast.textContent() === 'Synced', 5000));
  assert.equal(await boxes(), 0, 'the viewport stays clear when pull Sync finishes');
  assert.deepEqual(app.errors, []);
});

test('every ARIA id reference in Reader names an element that exists', {timeout: 60000}, async () => {
  const app = await launchApp({sharedStore: true, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  const broken = () => app.page.evaluate(() => {
    const roots = [document, ...[...document.querySelectorAll('*')].filter((element) => element.shadowRoot).map((element) => element.shadowRoot)];
    const found = [];
    for (const root of roots) for (const element of root.querySelectorAll('[aria-controls], [aria-labelledby], [aria-describedby]')) {
      for (const attribute of ['aria-controls', 'aria-labelledby', 'aria-describedby']) {
        for (const id of (element.getAttribute(attribute) || '').split(/\s+/).filter(Boolean)) {
          if (!root.querySelector('#' + CSS.escape(id))) found.push(`${element.id || element.className} ${attribute}=${id}`);
        }
      }
    }
    return [...new Set(found)];
  });
  try {
    await app.page.goto('https://backchnnl.app/');
    const title = app.page.locator('#app-list-body .browse-title-link', {hasText: STORIES[0].title}).first();
    await title.waitFor({timeout: 10000});
    assert.deepEqual(await broken(), [], 'the list');
    await title.click();
    assert(await waitFor(async () => await app.page.locator('#comments-content .comment[data-comment-id]').count() > 0, 15000));
    assert.deepEqual(await broken(), [], 'an open article');
  } finally {await app.browser.close()}
});

test('the toolbar\'s Save control and pane toggles show plain tooltips', {timeout: 20000}, async () => {
  const app = await launchApp({sharedStore: true, viewport: {width: 1600, height: 950}, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  try {
    await ready(app);
    const tip = app.page.locator('.app-tip.icon-tip');
    for (const [selector, name] of [['#app-article-actions [data-item-action="save"]', 'Save'], ['#app-toggle-discussion', 'Discussion']]) {
      const control = app.page.locator(selector);
      await control.hover();
      await tip.waitFor();
      assert.equal((await tip.textContent()).replace(/\u00a0/g, ' '), name, selector);
      await app.page.mouse.move(800, 940);
      await tip.waitFor({state: 'hidden'});
    }
    assert.deepEqual(app.errors, []);
  } finally {
    await app.browser.close();
  }
});

test('the discussion composer opens from the header and minimizes without a floating compose button', {timeout: 20000}, async () => {
  const app = await launchApp({sharedStore: true, viewport: {width: 1600, height: 950}, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  try {
    await ready(app);
    const {page} = app;
    const bar = page.locator('#app-discussion-compose');
    const toggle = page.locator('#panel > header #app-bar-compose');
    await toggle.waitFor();
    assert.equal(await bar.isVisible(), false);
    const sources = await page.locator('#app-discussion-meta .page-header-disclosure').boundingBox();
    const button = await toggle.boundingBox();
    assert.equal(await page.locator('#app-compose-area .compose-toggle').count(), 0);
    assert(button.x >= sources.x + sources.width && Math.abs(button.y - sources.y) < 1);
    assert.deepEqual([button.width, button.height], [sources.width, sources.height]);
    await toggle.click();
    const field = bar.locator('.compose-field');
    await field.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    const minimize = page.locator('#app-compose-minimize');
    const corner = await field.boundingBox();
    const minus = await minimize.boundingBox();
    assert(Math.abs(minus.x + minus.width / 2 - corner.x) <= 14 && Math.abs(minus.y + minus.height / 2 - corner.y) <= 14, JSON.stringify({corner, minus}));
    await minimize.click();
    await bar.waitFor({state: 'hidden'});
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.browser.close();
  }
});
test('a saved draft opens the discussion composer on its own', {timeout: 20000}, async () => {
  const values = Object.fromEntries(STORIES.map(({id}) => ['HNewhere:comment_draft:' + id, 'An unfinished thought']));
  const app = await launchApp({sharedStore: true, values, viewport: {width: 1600, height: 950}, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  try {
    await ready(app);
    const {page} = app;
    await page.locator('#app-compose-area[data-open]').waitFor({timeout: 5000});
    const field = page.locator('#app-discussion-compose .composer-text');
    assert(await waitFor(async () => (await field.innerText()) === 'An unfinished thought'));
    assert.equal(await field.isVisible(), true);
    assert.equal(await page.locator('#app-bar-compose').getAttribute('aria-expanded'), 'true');
    assert.equal(await field.evaluate((node) => node.matches(':focus')), false, 'opening for a draft does not take focus');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.browser.close();
  }
});


test('no tooltip lists a keyboard shortcut', {timeout: 20000}, async () => {
  const app = await launchApp({sharedStore: true, viewport: {width: 1600, height: 950}, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  try {
    await ready(app);
    const tips = await app.page.evaluate(() => {
      const roots = [document, ...[...document.querySelectorAll('*')].map((node) => node.shadowRoot).filter(Boolean)];
      return roots.flatMap((root) => [...root.querySelectorAll('[data-tip], [title]')].map((node) => node.dataset.tip || node.getAttribute('title') || ''));
    });
    assert(tips.length > 10, 'tooltips were collected: ' + tips.length);
    const withKeys = tips.filter((tip) => /[⌘⇧⌥]|\b(Ctrl|Alt|Shift)\+/.test(tip));
    assert.deepEqual(withKeys, []);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.browser.close();
  }
});

test('Reader votes share the themed comment menu with keyboard actions for up and down', {timeout:20000}, async t => {
  const app = await launchApp({sharedStore:true, viewport:{width:1600,height:900},
    settings:{sources:{hn:true}, frontPageMode:'sources', updateCheck:false, accentColor:'#6334b2'},
    responses:[{match:url=>url==='https://news.ycombinator.com/item?id=9001', text:
      '<a id="up_900101" href="vote?id=900101&amp;how=up">up</a><a id="down_900101" href="vote?id=900101&amp;how=down">down</a>'}]});
  t.after(()=>app.browser.close());
  const {page,context}=app;
  page.setDefaultTimeout(4000);
  await ready(app);
  const row=page.locator('#comments-content [data-comment-id="hn:900101"] > .comment-layout');
  const button=row.locator('.comment-more');
  await row.locator('.reader-comment-vote:not(.hidden)').waitFor({state:'attached'});
  assert.equal(await row.locator('.comment-attribution button:visible').count(),1);
  assert.equal(await page.locator('#comments-content .vote-button').count(),0);
  assert.equal((await button.boundingBox()).width,24);
  const menu=page.locator('#app-row-menu');
  const items=menu.getByRole('menuitem',{name:/vote on Hacker News/i});
  async function verifyAccent(){
    const accent=await page.locator('#app').evaluate(n=>{
      const probe=document.createElement('span');
      probe.style.color='var(--accent)';
      n.append(probe);
      const color=getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    assert.equal(await items.first().evaluate(n=>getComputedStyle(n).backgroundColor),accent);
    assert.notEqual(await items.first().evaluate(n=>getComputedStyle(n).color),accent);
    assert.equal(await button.evaluate(n=>getComputedStyle(n).color),accent);
    return accent;
  }
  await button.click();
  await items.first().hover();
  assert.deepEqual((await items.allTextContents()).map(text=>text.replaceAll("\u00a0"," ")),['Upvote on Hacker News','Downvote on Hacker News']);
  assert.equal(await verifyAccent(),'rgb(99, 52, 178)');
  await items.first().focus();
  await page.keyboard.press('ArrowDown');
  assert(await items.last().evaluate(n=>n.matches(':focus')));
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  assert(await button.evaluate(n=>n.matches(':focus')));
  await button.press('Enter');
  await menu.waitFor();
  await items.first().hover();
  await page.locator('[data-accent="#ff6600"]').first().evaluate(n=>n.onclick());
  assert(await waitFor(async()=>await page.locator('#app').evaluate(n=>getComputedStyle(n).getPropertyValue('--accent').trim()!=='#6334b2'),2000));
  const lightOrange=await verifyAccent();
  assert.notEqual(lightOrange,'rgb(99, 52, 178)');
  await page.emulateMedia({colorScheme:'dark'});
  assert(await waitFor(async()=>await page.locator('#panel.hnewhere-dark').count(),2000));
  assert.notEqual(await verifyAccent(),lightOrange);
  await context.route('https://news.ycombinator.com/**', route=>route.fulfill({body:'Fixture'}));
  const popup=context.waitForEvent('page');
  await items.last().click();
  const voter=await popup;
  await voter.waitForURL(url=>url.searchParams.get('id')==='900101' && new URLSearchParams(url.hash.slice(1)).get('action')==='down');
  await voter.close();
  assert.deepEqual(app.errors,[]);
});

test('discussion opens through failed read-state and settings storage without changing the Reader accent', async t=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1500,height:850},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false,accentColor:'#6334b2'}});
  t.after(()=>app.browser.close());
  const {page}=app;
  page.setDefaultTimeout(5000);
  await ready(app);
  const rail=page.locator('#app-rail');
  const color=()=>rail.evaluate(el=>getComputedStyle(el).backgroundColor);
  const before=await color();
  assert.equal(before,'rgb(99, 52, 178)');
  await page.evaluate(()=>{
    const read=window.GM.getValue;
    window.GM.getValue=async (key,fallback)=>{
      if (key==='HNewhere:settings' || key==='HNewhere:seen_comments') throw new Error('Transient manager failure');
      return read(key,fallback);
    };
  });
  await page.locator('#app-list-body .browse-title-link',{hasText:STORIES[7].title}).first().click();
  const loaded=await waitFor(async()=>await page.locator('#comments-content [data-comment-id="hn:900801"]').count()>0,4000);
  const result={loaded,accent:await color()};
  assert.deepEqual(result,{loaded:true,accent:before},JSON.stringify(app.errors));
  assert.equal(app.store.get('HNewhere:settings').accentColor,'#6334b2');
});

test('resume web Reader after rapid switches without leaking the story into the page or another tab', async t=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1500,height:850},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page}=app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const titles=page.locator('#app-list-body .browse-title-link');
  await titles.first().click();
  await titles.filter({hasText:STORIES[7].title}).first().click();
  const comment=page.locator('#comments-content [data-comment-id="hn:900801"]');
  await comment.waitFor();
  await page.reload();
  await comment.waitFor();
  assert.equal(await page.locator('#app-article-body iframe').getAttribute('src'),STORIES[7].url);
  assert.equal(await page.locator('#comments-content [data-comment-id="hn:900101"]').count(),0);
  assert(!JSON.stringify(await page.evaluate(()=>[...Object.values(sessionStorage),...Object.values(localStorage)])).includes(STORIES[7].url));
  const other=await app.context.newPage();
  await other.goto('https://backchnnl.app/');
  await other.locator('#app-list-body .browse-title-link').first().waitFor({timeout:5000});
  assert.equal(await other.locator('#app-article-body iframe').count(),0);
  assert.deepEqual(app.errors,[]);
});

test('Reader Sources actions match the source row as the accent and theme change', async t => {
  const app = await launchApp({sharedStore:true, viewport:{width:1600,height:850},
    settings:{sources:{hn:true}, frontPageMode:'sources', accentColor:'#6334b2', updateCheck:false}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await ready(app);
  const panel = page.locator('#panel');
  await panel.locator('.page-header-disclosure').click();
  const row = panel.locator('#source-menu .source-menu-row').first();
  const refresh = panel.locator('#source-menu .app-sources-sync');
  await panel.locator('#source-menu .app-sources-sync:enabled').waitFor();
  const measure = item => item.evaluate(node => {
    const label = getComputedStyle(node.querySelector('.source-menu-option') || node);
    return [node.getBoundingClientRect().height, label.fontSize, label.fontWeight, label.color,
      getComputedStyle(node).backgroundColor];
  });
  const verify = async () => {
    await row.hover();
    const expected = await measure(row);
    const idle = await measure(refresh);
    await refresh.hover();
    const active = await measure(refresh);
    assert.deepEqual(active, expected);
    assert.equal(active[3], idle[3]);
    assert.notEqual(active[4], idle[4]);
    assert.notEqual(active[3], 'rgb(0, 0, 0)');
    return active;
  };
  const purple = await verify();
  await page.locator('[data-accent="#ff6600"]').first().evaluate(n => n.onclick());
  assert(await waitFor(async () => (await measure(refresh))[4] !== purple[4]));
  const orange = await verify();
  await page.emulateMedia({colorScheme:'dark'});
  await page.locator('#panel.hnewhere-dark').waitFor();
  const dark = await verify();
  assert.notEqual(dark[3], orange[3]);
  assert.deepEqual(app.errors, []);
});

test('web controls share hover, dark icon colors and fixed-size glyphs as counts change', async t=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1600,height:850},
    settings:{sources:{hn:true},frontPageMode:'sources',accentColor:'#6334b2',updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page}=app;
  page.setDefaultTimeout(5000);
  await ready(app);
  const [styleWidth, discussionWidth] = await Promise.all(['#app-view-toggle', '#app-toggle-discussion'].map(selector =>
    page.locator(selector + ' svg').evaluate(svg => svg.getBBox().width * svg.getBoundingClientRect().width / svg.viewBox.baseVal.width)));
  assert(Math.abs(styleWidth - discussionWidth) < 1, JSON.stringify({styleWidth, discussionWidth}));
  await page.locator('#app-toggle-sidebar').click();
  await page.locator('#app[data-sidebar-expanded]:not(.sidebar-moving)').waitFor();
  assert.equal(await page.locator('#app-rail > .rail-rule').count(),0);
  for(const selector of ['#app-list-sync','#app-rail-brand','#settings-toggle']){
    const glyph=page.locator(selector+' svg');
    const box=await glyph.boundingBox();
    const size=selector==='#app-rail-brand'?13:17;
    assert.equal(box.width,size,selector);
    assert.equal(box.height,size,selector);
    if(selector==='#app-list-sync') assert(await glyph.evaluate(n=>n.getBBox().width/n.viewBox.baseVal.width>.76));
  }
  const hover=async selector=>{
    const el=page.locator(selector);
    await el.hover();
    return el.evaluate(n=>{
      const s=getComputedStyle(n);
      return [s.backgroundImage,s.boxShadow,s.borderColor];
    });
  };
  assert.deepEqual(await hover('#app-mark-read'),await hover('#panel .page-header-disclosure'));
  assert.deepEqual(await hover('#app-mark-read'),await hover('#panel #comment-sort'));
  const sort=page.locator('#panel #comment-sort');
  await sort.click();
  const choice=page.locator('#comment-sort-options [data-value="best"]');
  await choice.hover();
  const menuTheme=()=>choice.evaluate(node=>{
    const probe=document.createElement('span');
    probe.style.color='var(--accent)';
    node.append(probe);
    const accent=getComputedStyle(probe).color;
    probe.remove();
    const style=getComputedStyle(node);
    return [accent,style.backgroundColor,getComputedStyle(node,'::before').color,style.color];
  });
  const verifyMenu=async()=>{
    const [accent,fill,check,text]=await menuTheme();
    assert.equal(fill,accent);
    assert.equal(check,text);
    assert.notEqual(text,fill);
    assert.equal(await sort.getAttribute('aria-expanded'),'true');
    return fill;
  };
  assert.equal(await verifyMenu(),'rgb(99, 52, 178)');
  await page.locator('[data-accent="#ff6600"]').first().evaluate(n=>n.onclick());
  assert(await waitFor(async()=>(await menuTheme())[0]!=='rgb(99, 52, 178)'));
  const orange=await verifyMenu();
  await page.emulateMedia({colorScheme:'dark'});
  await page.locator('#panel.hnewhere-dark').waitFor();
  assert.notEqual(await verifyMenu(),orange);
  await page.keyboard.press('Escape');
  const sizes=await page.locator('#app-toggle-discussion').evaluate(button=>{
    const badge=button.querySelector('.rail-badge'), initial=badge.textContent;
    const sizes=['','2','13.5k'].map(count=>{
      badge.textContent=count;
      const rect=button.getBoundingClientRect();
      const icon=button.querySelector('svg').getBoundingClientRect();
      return {width:rect.width,right:rect.right,height:rect.height,glyph:icon.width};
    });
    badge.textContent=initial;
    return sizes;
  });
  assert.equal(sizes[0].width,28);
  assert(sizes[2].width>sizes[1].width && sizes[1].width>sizes[0].width);
  assert(sizes.every(s=>s.glyph===17 && s.height===28 && Math.abs(s.right-sizes[0].right)<0.01),JSON.stringify(sizes));
  const filter=page.locator('#app-unread-filter');
  await filter.click();
  await page.locator('#app-row-menu').waitFor();
  const active=()=>filter.evaluate(n=>getComputedStyle(n).backgroundColor);
  const initialFill=await active();
  const discussion=page.locator('#app-toggle-discussion');
  const discussionFill=()=>discussion.evaluate(n=>getComputedStyle(n).backgroundColor);
  assert.equal(await discussionFill(),initialFill);
  await page.locator('[data-accent="#1d1d1f"]').first().evaluate(n=>n.onclick());
  assert(await waitFor(async()=>await active()!==initialFill,2000));
  assert.equal(await discussionFill(),await active());
  for(const selector of ['#app-list-sync','#settings-toggle','#app-mark-read','#app-unread-filter',
      '#app-view-toggle','#app-toggle-discussion','#panel .page-header-disclosure','#panel #comment-sort']){
    assert.equal(await page.locator(selector).evaluate(n=>getComputedStyle(n).color),'rgb(255, 255, 255)',selector);
  }
  assert(await page.locator('#app-row-menu').isVisible());
  assert.deepEqual(app.errors,[]);
});

test('Reader command palette floats over the current article and preserves the Timeline', async t => {
  const app = await launchApp({sharedStore:true,viewport:{width:1150,height:720},
    settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false,accentColor:'#6334b2'}});
  t.after(()=>app.browser.close());
  const {page}=app;
  page.setDefaultTimeout(5000);
  await ready(app);
  const list=page.locator('#app-list-body');
  const trigger=page.locator('#app-rail-search');
  const palette=page.getByRole('dialog',{name:'Search Backchannel'});
  const input=palette.getByRole('searchbox');
  const current=palette.locator('.app-search-item[aria-current=true]');
  const offset=await list.evaluate(el=>el.scrollTop=180);
  assert.equal(await list.evaluate(el=>el.scrollTop),offset);
  await trigger.click();
  await palette.waitFor();
  await palette.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  assert(await palette.evaluate(el=>el.matches(':modal') && !el.closest('#app-list')));
  assert(await input.evaluate(el=>el.matches(':focus')));
  const box=await palette.boundingBox();
  assert(Math.abs(box.x+box.width/2-575)<1 && box.width>(await list.boundingBox()).width);
  assert.equal(await palette.locator('.app-search-item-note:not(:empty)').count(),3);
  const highlight=()=>current.evaluate(el=>getComputedStyle(el).backgroundColor);
  assert.match(await highlight(),/99, 52, 178/);
  await page.locator('[data-accent="#ff6600"]').first().evaluate(n=>n.onclick());
  assert(await waitFor(async()=>!/99, 52, 178/.test(await highlight())));
  await page.emulateMedia({colorScheme:'dark'});
  assert(await waitFor(async()=>await current.evaluate(el=>{
    const style=getComputedStyle(el);
    const rgb=style.getPropertyValue('--accent-rgb').trim().replace(/, */g,', ');
    return rgb && style.backgroundColor.includes(rgb) && getComputedStyle(el.querySelector('.app-search-icon')).color==='rgb(255, 255, 255)';
  })));
  await input.fill('frnt pgs');
  assert.match(await current.textContent(),/Front\sPages/);
  await palette.getByRole('button',{name:'Clear search',exact:true}).click();
  assert.equal(await input.inputValue(),'');
  await page.mouse.click(20,60);
  await palette.waitFor({state:'hidden'});
  assert(await trigger.evaluate(el=>el.matches(':focus')));
  assert.equal(await list.evaluate(el=>el.scrollTop),offset);
  const modifier=await page.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform)?'Meta':'Control');
  await page.keyboard.press(modifier+'+k');
  await input.fill('fixture story');
  await current.locator('.browse-thumb-wrap').waitFor();
  const first=await current.getAttribute('id');
  await input.press('ArrowDown');
  assert.notEqual(await input.getAttribute('aria-activedescendant'),first);
  const title=await current.locator('.app-search-item-title').textContent();
  await input.press('Enter');
  await palette.waitFor({state:'hidden'});
  await page.locator('#app-list-body .browse-row.is-open',{hasText:title}).first().waitFor();
  await page.locator('#app-toggle-sidebar').click();
  await trigger.click();
  await input.fill('appearance');
  await input.press('Enter');
  await page.locator('#app-settings-modal[data-section=appearance]').waitFor();
  assert.deepEqual(app.errors,[]);
});

test('Phone Reader search opens the same command palette and clears or dismisses in place', async t => {
  const app=await launchApp({sharedStore:true,viewport:{width:390,height:790},hasTouch:true,
    settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page}=app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  await page.locator('#app-search').tap();
  const palette=page.getByRole('dialog',{name:'Search Backchannel'});
  const input=palette.getByRole('searchbox');
  await input.fill('Fixture story 8');
  await palette.locator('.browse-thumb-wrap').first().waitFor();
  await page.setViewportSize({width:390,height:390});
  assert.equal(await input.inputValue(),'Fixture story 8');
  assert(await palette.evaluate(el=>el.matches(':modal') && el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
  await palette.getByRole('button',{name:'Clear search',exact:true}).tap();
  assert.equal(await input.inputValue(),'');
  await palette.getByRole('button',{name:'Close search',exact:true}).tap();
  await palette.waitFor({state:'hidden'});
  assert(await page.locator('#app-list-body').isVisible());
  assert.deepEqual(app.errors,[]);
});
