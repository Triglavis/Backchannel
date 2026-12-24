import test from 'node:test';
import assert from 'node:assert/strict';
import { fillComposer, frontPageHTML, launchApp,STORIES,waitFor} from './harness.mjs';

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

test('Refresh and Sources share one syncing ring that turns with the Refresh arrows',{timeout:20000},async()=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1600,height:950},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await ready(app);
    await app.page.emulateMedia({reducedMotion:'no-preference'});
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    await app.page.locator('#app-discussion-meta .page-header-disclosure').waitFor();
    const ring=selector=>app.page.locator(selector).evaluate(node=>{
      node.setAttribute('aria-busy','true');
      const style=getComputedStyle(node,'::after');
      const turning=node.getAnimations({subtree:true}).find(animation=>animation.animationName===style.animationName);
      turning.pause();turning.currentTime=250;
      const quarter=new DOMMatrix(getComputedStyle(node,'::after').transform);
      return {name:style.animationName,length:style.animationDuration,width:style.width,height:style.height,border:style.borderTopWidth,color:style.borderTopColor,radius:style.borderRadius,quarter:Math.round(quarter.b),icon:getComputedStyle(node.querySelector('svg')).visibility};
    });
    const refresh=await ring('#app-list-sync'),sources=await ring('#app-discussion-meta .page-header-disclosure');
    assert.deepEqual(sources,refresh);
    assert.equal(refresh.quarter,-1,'the ring turns counterclockwise');
    assert.equal(refresh.icon,'visible');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('the phone article Back button points left like the topic Back button',{timeout:20000},async()=>{
  const app=await launchApp({sharedStore:true,viewport:{width:390,height:844},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    const icon=selector=>app.page.locator(selector+' svg').innerHTML();
    assert.equal(await icon('#app-bar-back'),await icon('#app-list-topic-back'));
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('wide Reader moves Expand Sidebar and Sync ahead of the Timeline title when collapsed',{timeout:20000},async()=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1600,height:950},settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await ready(app);
    const actions = app.page.locator('#app-list > .app-pane-head .app-pane-actions');
    await assertToolbarOrder(app.page, actions, ['#app-mark-read', '.app-select-links', '#app-unread-filter']);
    assert.equal(await app.page.locator('#app-toggle-list').count(), 0);
    const tools = app.page.locator('#app-rail-tools');
    const buttons = ['#app-toggle-sidebar', '#app-rail-search', '#app-list-sync'];
    const leading = app.page.locator('#app-list-navigation');
    const [toggle,sync] = await assertToolbarOrder(app.page, leading, ['#app-toggle-sidebar', '#app-list-sync']);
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
      if (width <= 700) await page.locator('#app-show-sidebar').click();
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
      if (hasTouch) {
        await sources.locator('[data-next="source:hn"]').click();
        await sources.locator('.source-level:visible .source-next').first().click();
      }
      await sources.locator('[data-discussion-key] input:visible').first().uncheck();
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
      'HNewhere:source_account:hn': 'signed-in',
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
    const rise = () => expand.locator('.app-expand-rise').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).d);
    assert.equal(await rise(), 1, 'collapsed actions show a plus');
    assert.notEqual(await expand.innerHTML(), await app.page.locator('#app-bar-back').innerHTML());
    await expand.click();
    await like.waitFor();
    assert(await waitFor(async () => await rise() === 0), 'open actions show a minus');
    await app.page.locator('#app-bar-view').waitFor();
    for (const selector of ['#app-bar-view', '#app-bar-save', '#app-bar-discussion']) {
      const button = app.page.locator(selector);
      assert.equal((await button.boundingBox()).height, 36);
      assert(Math.abs((await button.locator('svg').boundingBox()).width - 17) < 0.1);
      assert.equal(await button.evaluate(el => getComputedStyle(el).borderTopWidth), '1px');
    }
    assert.equal(await app.page.locator('#app-bar-discussion .rail-badge').textContent(), String(story.comments));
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
    const compose = app.page.getByRole('button', {name: 'Write a comment'});
    await compose.waitFor();
    const header = app.page.locator('#panel > header');
    assert.equal(await header.getByRole('button', {name: 'Write a comment'}).count(), 1);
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
test('writing a comment on a phone keeps the article hidden behind the keyboard area and keeps its place', {timeout: 20000}, async () => {
  const app = await launchApp({sharedStore: true, viewport: {width: 390, height: 844}, hasTouch: true, values: {'HNewhere:source_account:hn': 'signed-in'}, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  try {
    const {page} = app;
    page.setDefaultTimeout(8000);
    await page.goto('https://backchnnl.app/');
    await page.locator(`#app-list-body .browse-title-link[href="${STORIES[1].url}"]`).first().tap();
    await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
    await page.locator('.bc-reader p').first().waitFor();
    await page.locator('.bc-reader').evaluate(node => { node.style.minHeight = '4000px'; });
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.locator('#app-bar-discussion').tap();
    await page.locator('#app[data-stage="discussion"]:not([data-moving])').waitFor();
    const base = page.locator('.sheet-paper');
    assert.equal(await base.count(), 0, 'nothing extra is drawn while reading');
    await page.locator('#app-bar-compose').tap();
    const field = page.locator('#app-discussion-compose .composer-text');
    assert(await waitFor(() => field.evaluate(node => node.getRootNode().activeElement === node)), 'the composer takes focus');
    const read = () => base.evaluate(node => {
      const root = node.getRootNode(), sheet = root.querySelector('#panel'), box = node.getBoundingClientRect(), panel = sheet.getBoundingClientRect(), style = getComputedStyle(node);
      return {position: style.position, below: box.bottom - innerHeight, lap: panel.bottom - box.top, left: box.left, right: box.right - innerWidth,
        under: node.nextElementSibling === sheet && style.zIndex === getComputedStyle(sheet).zIndex, same: style.backgroundColor === getComputedStyle(sheet).backgroundColor,
        clip: getComputedStyle(sheet).clipPath};
    });
    const check = (now, when) => {
      assert.equal(now.position, 'absolute', when + ': iOS cuts fixed elements off at the bottom of the page box');
      assert(now.below > 440, when + ': reaches behind the whole keyboard ' + JSON.stringify(now));
      assert(now.lap > 0 && now.under && now.same, when + ': tucked under the sheet in its own color ' + JSON.stringify(now));
      assert(now.left <= 0 && now.right >= 0, when);
      assert.match(now.clip, /^inset\(.+ 0px 0px\)$/, when + ': the shadow of the sheet stops at its lower edge');
    };
    check(await read(), 'on focus');
    const strip = await page.locator('#app-discussion-compose').evaluate(node => {
      const box = node.getBoundingClientRect(), panel = node.closest('#panel').getBoundingClientRect(), cover = getComputedStyle(node, '::before');
      return {gap: panel.bottom - box.bottom, cover: -parseFloat(cover.bottom), color: cover.backgroundColor, paper: getComputedStyle(node.closest('#panel')).backgroundColor};
    });
    assert(strip.gap > 0 && strip.cover > strip.gap - 0.5 && strip.color === strip.paper, 'no sliced comment text under the composer ' + JSON.stringify(strip));
    await page.evaluate(() => window.scrollTo(0, 1360));
    assert(await waitFor(async () => (await read()).below > 440), 'follows the page when iOS scrolls it');
    check(await read(), 'after iOS scrolls the page');
    await field.evaluate(node => node.blur());
    assert(await waitFor(async () => (await base.count()) === 0));
    assert(await waitFor(async () => await page.evaluate(() => scrollY) === 900), 'the article is back where it was, not at ' + await page.evaluate(() => scrollY));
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
    const [accent,fill]=await page.locator('#app').evaluate(n=>['var(--accent)','var(--control-active,var(--accent))'].map(color=>{
      const probe=document.createElement('span');
      probe.style.color=color;
      n.append(probe);
      const value=getComputedStyle(probe).color;
      probe.remove();
      return value;
    }));
    assert.equal(await items.first().evaluate(n=>getComputedStyle(n).backgroundColor),accent);
    assert.notEqual(await items.first().evaluate(n=>getComputedStyle(n).color),accent);
    assert.equal(await button.evaluate(n=>getComputedStyle(n).backgroundColor),fill);
    assert.notEqual(await button.evaluate(n=>getComputedStyle(n).color),fill);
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

for (const phone of [false, true]) test(`every icon button on ${phone ? 'a phone' : 'a desktop'} rests, answers and lights up the same way`, {timeout:40000}, async t => {
  const saved = STORIES[1];
  const at = Date.now() - 9e6;
  const app = await launchApp({sharedStore:true, hasTouch:phone, viewport:phone ? {width:393,height:852} : {width:1600,height:850},
    settings:{sources:{hn:true}, frontPageMode:'sources', updateCheck:false},
    values:{'HNewhere:collected':[{key:new URL(saved.url).host + new URL(saved.url).pathname, url:saved.url, title:saved.title,
      addedAt:at, collected:{at}, favorite:{at}, unwatched:true}], 'HNewhere:collected_migrated':true, 'HNewhere:collection_filed':true}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.emulateMedia({reducedMotion:'reduce', colorScheme:'light'});
  const quiet = ['#comments-content .comment-more', '.collection-tag-more'];
  const press = button => phone ? button.tap() : button.click();
  const savedPage = [async () => {
    if (phone) {
      await page.locator('.app-discussion-close').tap();
      await page.locator('#app-bar-back').tap();
    } else await page.locator('#app-search-close').click();
    await press(page.locator('#app-list-body .browse-title-link', {hasText:saved.title}).first());
    if (phone) await page.locator('#app-bar-discussion').tap();
    await page.locator('.collection-tag-more').waitFor();
  }, ['.collection-tag-more']];
  const scenes = phone ? [
    [async () => {}, ['#app-show-sidebar', '#app-heading-unread-filter', '.app-select-links:visible', '#app-search']],
    [async () => {
      await page.locator('#app-list-body .browse-title-link', {hasText:STORIES[0].title}).first().tap();
      await page.locator('#app-bar-expand').tap();
      await page.locator('#app-bar-save').waitFor();
    }, ['#app-bar-back', '#app-bar-expand', '#app-bar-view', '#app-bar-save', '#app-bar-discussion']],
    [async () => {
      await page.locator('#app-bar-discussion').tap();
      await page.locator('#comment-sort').waitFor();
    }, ['#comment-sort', '.page-header-disclosure', '.app-discussion-close', '#comments-content .comment-more']],
    savedPage,
  ] : [
    [async () => {
      await page.locator('#app-list-body .browse-title-link', {hasText:STORIES[0].title}).first().click();
      await page.locator('#comments-content .comment').first().waitFor();
    }, ['#app-toggle-sidebar', '#app-list-sync', '#app-mark-read', '.app-select-links:visible', '#app-unread-filter',
      '#app-view-toggle', '#app-toggle-discussion', '#app-bar-compose', '#comment-sort', '.page-header-disclosure', '#comments-content .comment-more']],
    [async () => {
      await page.locator('#settings-toggle').click();
      await page.locator('#app-settings-close').waitFor();
    }, ['#app-settings-close']],
    [async () => {
      await page.locator('#app-settings-close').click();
      await page.locator('#app-rail-search').click();
      await page.locator('#app-search-close').waitFor();
    }, ['#app-search-close']],
    savedPage,
  ];
  const read = button => button.evaluate(node => {
    node.getAnimations({subtree:true}).forEach(motion => motion.finish());
    const {color, backgroundColor, backgroundImage, outlineStyle, outlineWidth, outlineColor} = getComputedStyle(node);
    return {color, backgroundColor, backgroundImage, outline:[outlineStyle, outlineWidth, outlineColor].join(' ')};
  });
  const looks = {light:[], dark:[]};
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  for (const [enter, selectors] of scenes) {
    await enter();
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({colorScheme});
      await page.locator(colorScheme === 'dark' ? '#panel.hnewhere-dark' : '#panel:not(.hnewhere-dark)').waitFor({state:'attached'});
      for (const selector of selectors) {
        const button = page.locator('#app').locator(selector).first();
        await button.waitFor();
        const switches = await button.evaluate(node => ['aria-pressed', 'aria-expanded'].find(name => node.hasAttribute(name)) || '');
        const set = value => button.evaluate((node, [name, value]) => node.setAttribute(name, value), [switches, value]);
        const before = switches && await button.getAttribute(switches);
        const filtered = await button.evaluate(node => node.hasAttribute('data-filtered'));
        if (switches) await set('false');
        await page.mouse.move(phone ? 200 : 700, 420);
        const {color:rest} = await read(button);
        await button.hover();
        await page.mouse.down();
        const pressed = (await read(button)).backgroundImage;
        await page.mouse.move(phone ? 200 : 700, 420);
        await page.mouse.up();
        await button.evaluate(node => node.blur());
        await page.keyboard.press('Shift');
        await button.evaluate(node => node.focus({focusVisible:true}));
        const {outline} = await read(button);
        const ringCutBy = await button.evaluate(node => {
          const {outlineWidth, outlineOffset} = getComputedStyle(node);
          const reach = parseFloat(outlineWidth) + parseFloat(outlineOffset) - .5;
          const box = node.getBoundingClientRect();
          for (let parent = node.parentElement; parent; parent = parent.parentElement) {
            const {overflowX, overflowY} = getComputedStyle(parent);
            if (overflowX === 'visible' && overflowY === 'visible') continue;
            const edge = parent.getBoundingClientRect();
            if (box.left - reach < edge.left || box.right + reach > edge.right || box.top - reach < edge.top || box.bottom + reach > edge.bottom) return parent.id || parent.className;
          }
          return '';
        });
        assert.equal(ringCutBy, '', `${colorScheme} ${selector}: the focus ring is whole`);
        await button.evaluate(node => node.blur());
        const look = {selector, rest, pressed, outline, on:null};
        if (switches) {
          await set('true');
          const {color, backgroundColor} = await read(button);
          look.on = color + ' on ' + backgroundColor;
          await set(before);
        }
        if (filtered) look.rest = look.pressed = null;
        if (quiet.includes(selector)) look.rest = null;
        if (process.env.ENGINE === 'firefox' && selector === '#comment-sort') look.pressed = null;
        looks[colorScheme].push(look);
      }
    }
    await page.emulateMedia({colorScheme:'light'});
    await page.locator('#panel:not(.hnewhere-dark)').waitFor({state:'attached'});
  }
  for (const [scheme, list] of Object.entries(looks)) for (const state of ['rest', 'pressed', 'outline', 'on']) {
    const kinds = new Map();
    for (const look of list) if (look[state]) kinds.set(look[state], [...kinds.get(look[state]) || [], look.selector]);
    assert.equal(kinds.size, 1, `${scheme} ${state}: ${JSON.stringify([...kinds])}`);
  }
  assert.equal(looks.dark[0].rest, 'rgb(255, 255, 255)');
  assert.match(looks.light[0].outline, /solid 2px/);
  assert(looks.light.some(({pressed}) => pressed && pressed !== 'none'));
  assert.deepEqual(app.errors, []);
});

test('the article actions slide out of the plus button and back into it', {timeout:20000}, async t => {
  const app = await launchApp({sharedStore:true, hasTouch:true, viewport:{width:393,height:852},
    settings:{sources:{hn:true}, frontPageMode:'sources', updateCheck:false}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link', {hasText:STORIES[0].title}).first().tap();
  await page.locator('#app-bar-expand').waitFor();
  await page.waitForTimeout(600);
  const press = () => page.locator('#app-bar').evaluate(async bar => {
    const expand = bar.querySelector('#app-bar-expand');
    const actions = ['#app-bar-view', '#app-bar-save'].map(id => bar.querySelector(id));
    const center = node => node.getBoundingClientRect().left + node.getBoundingClientRect().width / 2;
    const read = () => ({centers:[expand, ...actions].map(node => Math.round(center(node))),
      drawn:actions.map(node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible'),
      opacity:actions.map(node => Number(getComputedStyle(node).opacity))});
    const before = read();
    expand.click();
    const motions = bar.getAnimations({subtree:true});
    for (const motion of motions) {
      motion.pause();
      motion.currentTime = 90;
    }
    const during = read();
    for (const motion of motions) motion.finish();
    return {before, during, after:read()};
  });
  const opened = await press();
  const closed = await press();
  assert.deepEqual(opened.before.drawn, [false, false]);
  assert.deepEqual(opened.after, {centers:opened.after.centers, drawn:[true, true], opacity:[1, 1]});
  for (const [name, {before, during, after}] of Object.entries({opened, closed})) {
    assert.deepEqual(during.drawn, [true, true], name + ' shows both actions on the way');
    assert(during.opacity.every(value => value > 0 && value < 1), name + ' fades: ' + during.opacity);
    const between = (value, a, b) => value > Math.min(a, b) && value < Math.max(a, b);
    assert(between(during.centers[0], before.centers[0], after.centers[0]), name + ' moves the button along: ' + JSON.stringify({before, during, after}));
  }
  assert.deepEqual(closed.after, opened.before, 'closing returns to where it started');
  const style = page.locator('#app-view-menu');
  const rested = () => waitFor(() => page.locator('#app-bar').evaluate(bar => !bar.getAnimations({subtree:true}).length));
  await page.locator('#app-bar-expand').tap();
  await page.locator('#app-bar-view').tap();
  await style.waitFor();
  assert(await rested());
  const settled = await style.boundingBox();
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  assert.deepEqual(await style.boundingBox(), settled, 'the Style menu ends up over the settled button');
  await page.locator('#app-bar-view').tap();
  await style.waitFor({state:'hidden'});
  await page.locator('#app-bar-expand').tap();
  assert(await rested());
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('#app-bar').evaluate(bar => {
    bar.querySelector('#app-bar-expand').click();
    return bar.getAnimations({subtree:true}).length;
  }), 0, 'Reduce Motion shows the actions at once');
  assert.deepEqual(app.errors, []);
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

test('phone Timeline keeps a centered title, themed segments and Search in reach while scrolling', async t => {
  const app = await launchApp({
    viewport: {width: 393, height: 740}, hasTouch: true, sharedStore: true,
    settings: {sources: {hn: true}, frontPageMode: 'sources', accentColor: '#6334b2', updateCheck: false},
  });
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  const title = page.getByRole('heading', {level: 1, name: 'Front Pages', exact: true});
  const search = page.locator('#app-search');
  const rail = page.locator('#app-rail');
  const heading = page.locator('#app-list-toolbar');
  const tabs = page.locator('#app-list-view');
  const selected = tabs.locator('[aria-selected="true"]');
  assert(await rail.isHidden());
  const before = await heading.boundingBox();
  const tabBoxes = await tabs.getByRole('tab').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().width));
  assert.equal(tabBoxes.length, 2);
  assert(Math.abs(tabBoxes[0] - tabBoxes[1]) <= 1);
  await page.evaluate(() => scrollTo(0, 440));
  assert(await page.evaluate(() => scrollY > 300));
  assert.deepEqual(await heading.boundingBox(), before);
  await tabs.waitFor({state: 'hidden'});
  assert(await title.isVisible());
  await page.evaluate(() => scrollBy(0, -30));
  await tabs.waitFor();
  assert(await page.evaluate(() => scrollY > 300), 'a reversal reveals the segments away from the top');
  await page.evaluate(() => scrollTo(0, 510));
  await tabs.waitFor({state: 'hidden'});
  await page.evaluate(() => scrollTo(0, 0));
  await tabs.waitFor();
  assert(await title.evaluate(el => Math.abs(el.getBoundingClientRect().x + el.offsetWidth/2 - innerWidth/2) < 1 && !el.closest('button')));
  const box = await search.boundingBox();
  assert(box.x <= 20 && box.y + box.height >= 720);
  const colors = () => selected.evaluate(node => {
    const s = getComputedStyle(node);
    return [s.backgroundColor, s.color];
  });
  const initial = await colors();
  assert.equal(initial[0], 'rgb(99, 52, 178)');
  assert.notEqual(initial[0], initial[1]);
  await page.locator('[data-accent="#ff6600"]').first().evaluate(n => n.onclick());
  assert(await waitFor(async () => (await colors())[0] !== initial[0]));
  await page.emulateMedia({colorScheme: 'dark'});
  await page.locator('#panel.hnewhere-dark').waitFor({state:'attached'});
  const dark = await colors();
  assert.notEqual(dark[0], dark[1]);
  await page.locator('#app-show-sidebar').tap();
  const first = rail.locator('[data-app-view="all"]');
  await first.waitFor();
  assert(await rail.locator('#app-toggle-sidebar').isHidden());
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-hnewhere-app]').shadowRoot;
    const list = root.getElementById('app-list');
    const drawer = root.getElementById('app-rail');
    return list.inert && Math.abs(list.getBoundingClientRect().left) < 1 && drawer.getBoundingClientRect().left > 0 && !drawer.getAnimations().length;
  }, null, {timeout: 3000});
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert((await rail.boundingBox()).width < 280);
  assert((await first.boundingBox()).height <= 38);
  assert(await first.locator('.rail-label').evaluate(el => parseFloat(getComputedStyle(el).fontSize) <= 14));
  const drawerSearch = rail.locator('#app-rail-search');
  const position = await drawerSearch.boundingBox();
  const sync = await rail.locator('#app-list-sync').boundingBox();
  assert(position.y < 30 && position.y === sync.y && position.x + position.width < sync.x, 'Sidebar Search sits immediately left of Sync at the top');
  assert(await search.isHidden());
  await drawerSearch.tap();
  await page.locator('#app-search-input').waitFor();
  await rail.waitFor({state: 'hidden'});
  assert.equal((await heading.boundingBox()).x, before.x);
  assert.deepEqual(app.errors, []);
});

test('phone Sidebar floats inside Safari over a stationary Timeline with a full busy footer', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const app = await launchApp({viewport:{width:393,height:695},hasTouch:true,isMobile:true,colorScheme:'dark',sharedStore:true,
    values:{'HNewhere:frontpage_feed:/hn/front/':{timestamp:Date.now(),status:'ok',stories:STORIES.map(story => ({...story,source:'hn'}))}},
    responses:[{match:url => url === 'https://news.ycombinator.com/news',text:frontPageHTML(STORIES),gate}],
    settings:{sources:{hn:true},frontPageMode:'sources',accentColor:'#6334b2',updateCheck:false}});
  t.after(() => { release(); return app.browser.close(); });
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-row').first().waitFor();
  const surface = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--backchannel-reader-canvas').trim());
  const timeline = await surface();
  await page.locator('#app-show-sidebar').tap();
  const rail = page.locator('#app-rail');
  const background = () => rail.evaluate(el => getComputedStyle(el).backgroundColor);
  const color = await background();
  assert.notEqual(timeline, color);
  assert.equal(await surface(), timeline);
  await page.locator('[data-accent="#ff6600"]').first().evaluate(el => el.onclick());
  assert(await waitFor(async () => await background() !== color && await surface() === timeline));
  const before = await rail.evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
    const app = el.closest('#app');
    app.style.setProperty('--app-safe-top','59px');
    app.style.setProperty('--app-safe-bottom','34px');
    return el.querySelector('#app-rail-footer').getBoundingClientRect().top;
  });
  await rail.locator('#app-list-sync').tap();
  const progress = rail.locator('#app-rail-status');
  await progress.waitFor();
  const geometry = await rail.evaluate(el => {
    const footer = el.querySelector('#app-rail-footer');
    const status = el.querySelector('#app-rail-status');
    const cover = el.getRootNode().getElementById('app-dismiss-sidebar');
    const rect = status.getBoundingClientRect();
    const drawer = el.getBoundingClientRect();
    return {x:drawer.left,y:drawer.top,end:drawer.bottom,round:parseFloat(getComputedStyle(el).borderRadius),
      shade:getComputedStyle(cover).backgroundColor,
      after:footer.getBoundingClientRect().top, height:innerHeight, bottom:rect.bottom,
      width:rect.width, rail:el.getBoundingClientRect().width, left:rect.left,
      top:el.querySelector('#app-rail-tools').getBoundingClientRect().top};
  });
  assert(geometry.x >= 8 && geometry.y >= 59 && geometry.round >= 14 && geometry.end < geometry.height - 34);
  assert.notEqual(geometry.shade, 'rgba(0, 0, 0, 0)');
  assert.equal(before, geometry.after);
  assert.equal(geometry.left, geometry.x);
  assert.equal(geometry.width, geometry.rail);
  assert.equal(geometry.bottom, geometry.end);
  assert(geometry.top >= 59 && geometry.after + 36 <= geometry.height - 34);
  release();
  await progress.waitFor({state:'hidden'});
  await page.locator('#app-dismiss-sidebar').tap({position:{x:360,y:100}});
  await rail.waitFor({state:'hidden'});
  assert.equal(await surface(), await page.locator('#app-list').evaluate(el => getComputedStyle(el).backgroundColor));
  assert.deepEqual(app.errors, []);
});

test('phone Timeline scrolls through the safe areas while controls stay inside them', async t => {
  const app = await launchApp({viewport:{width:393,height:852},hasTouch:true,isMobile:true,sharedStore:true,
    settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(() => app.browser.close());
  const {page} = app;
  await page.goto('https://backchnnl.app/');
  const rows = page.locator('#app-list-body .browse-row');
  await rows.first().waitFor();
  await page.locator('#app').evaluate(el => {
    el.style.setProperty('--app-safe-top', '59px');
    el.style.setProperty('--app-safe-bottom', '34px');
  });
  const heading = page.locator('#app-list-heading');
  const search = await page.locator('#app-search').boundingBox();
  assert(search.y + search.height <= 852 - 34);
  assert.equal((await heading.boundingBox()).y, 59);
  const first = await rows.first().boundingBox();
  await page.evaluate(y => scrollTo(0, y - 10), first.y);
  assert(await waitFor(async () => (await rows.first().boundingBox()).y <= 11, 2000));
  assert.equal((await heading.boundingBox()).y, 59);
  assert(await rows.evaluateAll(nodes => nodes.some(node => node.getBoundingClientRect().bottom > innerHeight - 34)));
  assert.deepEqual(app.errors, []);
});

test('phone Reader discussion sheet resizes, keeps Notes available and omits unauthenticated replies', async t => {
  const app = await launchApp({
    viewport: {width: 375, height: 800}, hasTouch: true, sharedStore: true,
    settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false},
    values: {'HNewhere:source_account:hn': 'signed-out'},
  });
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().tap();
  await page.locator('#app[data-stage="article"]:not([data-moving]) #app-bar-discussion').tap();
  const panel = page.locator('#app[data-stage="discussion"]:not([data-moving]) #panel');
  await panel.locator('#comments-content .comment').first().waitFor();
  assert(await page.locator('#app-bar').isHidden());
  assert(await panel.locator('#app-bar-compose').isHidden());
  const segments = panel.locator('.discussion-switch button');
  assert.equal(await segments.count(), 2);
  assert(await segments.evaluateAll(buttons => buttons.every(button =>
    parseFloat(getComputedStyle(button).paddingInlineStart) >= 10 && button.scrollWidth <= button.clientWidth)));
  const grab = panel.locator('.discussion-grabber');
  const {x, y, width, height} = await grab.boundingBox();
  assert(height >= 44 && y >= 300);
  const scroll = await page.evaluate(() => scrollY);
  await page.mouse.move(x + width/2, y + height/2);
  await page.mouse.down();
  await page.mouse.move(x + width/2, 44, {steps: 8});
  await page.mouse.up();
  assert(await waitFor(async () => (await grab.getAttribute('aria-expanded')) === 'true'));
  assert.equal(await page.evaluate(() => scrollY), scroll);
  assert(await waitFor(async () => (await panel.boundingBox()).y < 20));
  await panel.locator('#discussion-notes').tap();
  await panel.locator('.article-notepad').waitFor();
  await panel.locator('.app-discussion-close').tap();
  await page.locator('#app[data-stage="article"]:not([data-moving]) #app-bar-discussion').waitFor();
  assert.deepEqual(app.errors, []);
});


test('Settings keeps its glass close button at the leading edge and the title centered', async t => {
  const app = await launchApp({viewport:{width:393,height:695},hasTouch:true,isMobile:true,sharedStore:true,
    settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-show-sidebar').tap();
  await page.locator('#settings-toggle').tap();
  const close = page.locator('#app-settings-close');
  await close.waitFor();
  for (const width of [393,1140]) {
    await page.setViewportSize({width,height:695});
    await page.locator('[data-settings-section="content"]').click();
    const header = await close.evaluate(button => {
      const title = button.parentNode.querySelector('#app-settings-title');
      const mid = el => el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
      const style = getComputedStyle(button);
      return {title:title.textContent, offset:mid(title)-mid(button.parentNode),
        left:button.getBoundingClientRect().left-button.parentNode.getBoundingClientRect().left,
        blur:style.backdropFilter || style.webkitBackdropFilter, radius:style.borderRadius};
    });
    assert.equal(header.title,'Settings');
    assert(Math.abs(header.offset) < 1 && header.left < 18, JSON.stringify(header));
    assert.match(header.blur, /blur/);
    assert.equal(header.radius,'50%');
  }
  await close.click();
  await page.locator('#app-settings-modal').waitFor({state:'hidden'});
  assert.deepEqual(app.errors,[]);
});

test('phone Reader keeps the full feed while mounting only nearby Timeline rows', async t => {
  const timestamp = Date.now();
  const stories = Array.from({length:512},(_,i)=>({...STORIES[0],id:80000+i,source:'hn',
    url:'https://test.example.org/story/'+i,title:'Story number '+i,time:Math.floor(timestamp/1000)-i,descendants:12}));
  const app = await launchApp({viewport:{width:393,height:695},hasTouch:true,isMobile:true,sharedStore:true,
    settings:{sources:{hn:true},frontPageMode:'sources',sourceRefreshMinutes:0,updateCheck:false},
    values:{'HNewhere:frontpage_feed:/hn/front/':{timestamp,stories,status:'ok'}}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const rows = page.locator('#app-list-body .browse-row');
  await rows.first().waitFor();
  const total = page.locator('[data-app-badge="all"]');
  assert(await waitFor(async () => await total.textContent() === String(stories.length)));
  assert(await rows.count() <= 64);
  const first = await rows.first().locator('.browse-title-link').textContent();
  const scrollLast = () => rows.last().evaluate(el => el.scrollIntoView({block:'end'}));
  for (let i=0; i<5; i++) {
    const last = await rows.last().locator('.browse-title-link').textContent();
    await scrollLast();
    assert(await waitFor(async () => await rows.last().locator('.browse-title-link').textContent() !== last, 2500));
  }
  assert(await waitFor(async () => await rows.count() <= 128));
  assert.equal(await total.textContent(),String(stories.length));
  const shown = await rows.evaluateAll(nodes => nodes.filter(node => {
    const box = node.getBoundingClientRect();
    return box.top > 100 && box.bottom < innerHeight - 80;
  }).map(node => node.querySelector('.browse-title-link').href));
  assert(shown.length >= 2);
  const byAddress = url => page.locator('#app-list-body .browse-title-link[href="'+url+'"]');
  await byAddress(shown[0]).tap();
  await page.locator('#app[data-stage=article]:not([data-moving]) #app-bar-back').tap();
  await page.locator('#app[data-stage=list]:not([data-moving])').waitFor();
  assert(await waitFor(async () => await total.textContent() === String(stories.length-1)));
  assert.equal(await byAddress(shown[0]).count(), 0);
  const neighbor = await byAddress(shown[1]).boundingBox();
  assert(neighbor && neighbor.y > 0 && neighbor.y < 695, 'Back should return to the same neighborhood after removing a read link');
  await page.evaluate(() => window.scrollTo(0,0));
  assert(await waitFor(async () => await rows.first().locator('.browse-title-link').textContent() === first));
  await rows.first().locator('.browse-title-link').tap();
  await page.locator('#app[data-stage=article]').waitFor();
  assert.deepEqual(app.errors,[]);
});

test('phone Reader releases the article and discussion on Back and reopens the same link', async t => {
  const app = await launchApp({viewport:{width:393,height:695},hasTouch:true,isMobile:true,sharedStore:true,
    values:{'HNewhere:app_unread_filters':{all:false},'HNewhere:frontpage_feed:/hn/front/':{timestamp:Date.now(),stories:[{...STORIES[0],source:'hn'}],status:'ok'}},
    settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const url = STORIES[0].url;
  const link = page.locator('#app-list-body .browse-title-link[href="'+url+'"]').first();
  const comments = page.locator('#comments-content .comment').first();
  const frame = page.locator('#app-article-body iframe');
  for (const reducedMotion of ['no-preference','reduce']) {
    await page.emulateMedia({reducedMotion});
    await link.tap();
    await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
    await frame.waitFor();
    await page.locator('#app-bar-discussion').tap();
    await comments.waitFor();
    await page.locator('#panel .app-discussion-close').tap();
    await page.locator('#app[data-stage="article"]:not([data-moving]) #app-bar-back').tap();
    await page.locator('#app[data-stage="list"]:not([data-moving])').waitFor();
    assert.equal(await frame.count(),0);
    assert.equal(await comments.count(),0);
  }
  assert.deepEqual(app.errors,[]);
});

test('phone Reader pages topics and links independently and keeps every article searchable', async t => {
  const timestamp = Date.now();
  const topics = Array.from({length:75},(_,i)=>({id:'story:district-'+i,kind:'story',label:'New telescope at observatory district '+i,curated:true}));
  const stories = Array.from({length:topics.length*2},(_,i)=>({id:90000+i,source:'hn',topic:'technology',
    title:i===149 ? 'Rare violet telescope' : 'Research in observatory '+i, url:'https://district.example.org/report/'+i,
    time:Math.floor(timestamp/1000)-i,descendants:300-i}));
  const pages = stories.map((story,i)=>({key:story.url.slice(8),topicIds:[topics[Math.floor(i/2)].id]}));
  const app = await launchApp({viewport:{width:393,height:695},hasTouch:true,isMobile:true,sharedStore:true,
    settings:{sources:{hn:true},frontPageMode:'topics',frontPageTopics:['technology'],sourceRefreshMinutes:0,updateCheck:false},
    values:{'HNewhere:app_browse_topics':true,'HNewhere:frontpage_feed:technology/hn/front/':{timestamp,stories}},
    responses:[{match:url => url === 'https://topics.backchnnl.app/api/topics',json:{version:1,generatedAt:new Date(timestamp).toISOString(),topics,pages}}]});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const cards = page.locator('#app-list-body .app-topic-row');
  await cards.first().waitFor();
  assert(await cards.count() <= 48);
  assert(await waitFor(() => page.locator('#app-list-body').evaluate(list => {
    const next = list.querySelector('[data-timeline-page="1"]');
    if (!next) return false;
    if (next.getBoundingClientRect().top >= innerHeight) next.scrollIntoView({block:'start'});
    return Boolean(next.querySelector('.app-topic-row'));
  })), 'the second page of topics mounts when scrolled into view');
  const tabs = page.locator('#app-list-view');
  await tabs.waitFor({state:'hidden'});
  await page.evaluate(()=>scrollTo(0,0));
  await tabs.waitFor();
  await tabs.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await page.getByRole('tab',{name:'By link',exact:true}).tap();
  const rows = page.locator('#app-list-body .browse-row');
  await rows.first().waitFor();
  assert(await rows.count() <= 48);
  assert.equal(await cards.count(),0);
  assert.equal(await page.locator('[data-app-badge="all"]').textContent(),String(stories.length));
  assert.equal(await rows.filter({hasText:'Rare violet telescope'}).count(),0);
  await page.locator('#app-search').tap();
  await page.locator('#app-search-input').fill('Rare violet telescope');
  await page.locator('#app-search-page').getByText('Rare violet telescope',{exact:true}).first().waitFor();
  assert.deepEqual(app.errors,[]);
});

test('phone articles slide in from the right and leave the same way while the discussion still rises',{timeout:25000},async t=>{
  const app=await launchApp({viewport:{width:390,height:844},hasTouch:true,settings:{sources:{hn:true},updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page}=app;
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  // Four times longer, so a slow machine sees enough of the move too.
  await page.evaluate(()=>{const animate=Element.prototype.animate;Element.prototype.animate=function(frames,timing){return animate.call(this,frames,{...timing,duration:timing.duration*4});};});
  const record=()=>page.evaluate(()=>{
    const root=document.querySelector('[data-hnewhere-sidebar]').shadowRoot;
    const frames=window.__slide=[];
    const read=node=>{const m=new DOMMatrix(getComputedStyle(node).transform);return {x:Math.round(m.e),y:Math.round(m.f),shown:node.getClientRects().length>0};};
    const app=root.getElementById('app');
    let seen=false;
    const step=()=>{
      const moving=app.dataset.moving;
      if(moving){seen=true;frames.push({moving,article:read(root.getElementById('app-article')),bar:read(root.getElementById('app-bar-back')),panel:read(root.getElementById('panel')),scrollX,wide:document.documentElement.scrollWidth-innerWidth});}
      if(moving||!seen)requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const slid=async stage=>{
    await page.locator('#app[data-stage="'+stage+'"]:not([data-moving])').waitFor();
    const frames=await page.evaluate(()=>window.__slide);
    assert(frames.length>3,'the move was observed: '+frames.length);
    assert(frames.every(frame=>frame.scrollX===0&&frame.wide<=0),'the page never becomes wider than the screen: '+JSON.stringify(frames[0]));
    return frames;
  };
  const sideways=(frames,arriving)=>{
    const xs=frames.map(frame=>frame.article.x);
    assert(frames.every(frame=>frame.article.y===0&&frame.bar.y===0),'nothing moves vertically');
    assert(Math.max(...xs)>100&&Math.min(...xs)>=0,'the article is off to the right: '+xs);
    assert(xs.every((x,i)=>!i||(arriving?x<=xs[i-1]:x>=xs[i-1])),'it moves one way: '+xs);
    const shown=frames.filter(frame=>frame.bar.shown);
    assert(arriving||shown.length>3,'the controls leave with the article');
    assert(shown.every(frame=>Math.abs(frame.article.x-frame.bar.x)<=6),'its controls move with it: '+JSON.stringify(shown.map(frame=>[frame.article.x,frame.bar.x])));
  };
  await record();
  await page.locator('#app-list-body .browse-title-link').first().tap();
  sideways(await slid('article'),true);
  await page.locator('#app-bar-discussion').waitFor();
  await record();
  await page.locator('#app-bar-discussion').tap();
  const sheet=await slid('discussion');
  assert(sheet.every(frame=>frame.panel.x===0&&frame.article.x===0)&&Math.max(...sheet.map(frame=>frame.panel.y))>100,'the discussion rises from below');
  await page.locator('#app-bar-discussion').evaluate(button=>button.click());
  await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
  await record();
  await page.locator('#app-bar-back').tap();
  sideways(await slid('list'),false);
  assert.deepEqual(app.errors,[]);
});
