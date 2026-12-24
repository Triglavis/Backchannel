import test from 'node:test';
import assert from 'node:assert/strict';
import {launchApp, openSettings, waitFor} from './harness.mjs';

test('Collection activity can be paused and Content groups topic and link filters', {timeout: 20000}, async t => {
  const app = await launchApp({sharedStore: true, settings: {
    sources: {hn: true}, hiddenTopics: ['Technology'], frontPageMode: 'sources', updateCheck: false
  }});
  t.after(() => app.browser.close());
  const page = app.page;
  const open = async () => {
    await page.goto('https://backchnnl.app/');
    await page.locator('#settings-toggle').click();
  };
  await open();
  await page.locator('[data-settings-section="notifications"]').click();
  const updates = page.getByRole('checkbox', {name: 'Send notifications for watched items'});
  assert(await updates.isChecked());
  await updates.uncheck();
  assert(await waitFor(() => app.store.get('HNewhere:settings')?.watchUpdates === false));
  await page.reload();
  await page.locator('#settings-toggle').click();
  await page.locator('[data-settings-section="notifications"]').click();
  await updates.waitFor();
  assert(await waitFor(async () => !(await updates.isChecked())), JSON.stringify(app.store.get('HNewhere:settings')?.watchUpdates));
  await page.locator('[data-settings-section="content"]').click();
  const filters = page.getByRole('group', {name: 'Filters', exact: true});
  await filters.getByRole('listbox', {name: 'Hidden topics and links'}).waitFor();
  await filters.getByRole('button', {name: 'Show again, Technology', exact: true}).waitFor();
  assert.deepEqual(app.errors, []);
});

for(const theme of ['light','dark'])test(`Settings use aligned actions and theme colors in ${theme} mode`,{timeout:20000},async()=>{
  const app=await launchApp({sharedStore:true,version:'1.6.19-alpha',settings:{sources:{hn:true},frontPageMode:'sources',theme,annotations:true,updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#settings-toggle').click();
    const colors=await app.page.locator('a[href="https://mozilla.github.io/pdf.js/"]').evaluate(link=>{
      const probe=document.createElement('span');probe.style.color='var(--accent)';link.after(probe);
      const result={link:getComputedStyle(link).color,accent:getComputedStyle(probe).color};probe.remove();return result;
    });
    assert.equal(colors.link,colors.accent,'pdf.js uses the theme accent');
    const layout=await app.page.locator('#settings-cache-clear').evaluate(button=>{
      const row=button.closest('.appearance-row');if(!row)return null;
      const b=button.getBoundingClientRect(),l=row.querySelector('.appearance-row-label').getBoundingClientRect();
      const hint=row.querySelector('.appearance-row-hint').getBoundingClientRect();
      return{gap:b.left-l.right,center:Math.abs(b.top+b.height/2-l.top-l.height/2),hint:Math.abs(b.left-hint.left)};
    });
    assert(layout,'cache actions share the label/control row');
    assert(layout.gap>=11&&layout.center<2&&layout.hint<2, JSON.stringify(layout));
    const centers=await app.page.locator('.app-settings-nav').evaluate(nav=>
      [...nav.querySelectorAll('svg')].map(icon=>{const b=icon.getBoundingClientRect();return b.top+b.height/2;}));
    assert(Math.max(...centers)-Math.min(...centers)<2,"Settings toolbar icons share a center line");
    await app.page.locator('[data-settings-section="content"]').click();
    const order = await app.page.locator('#settings-panel').evaluate(panel =>
      [...panel.querySelectorAll('.sources-grid,.settings-sync-schedule,.front-page-chooser,#settings-article-language,#settings-hidden-list')].map(e=>e.id||e.classList[0]));
    assert.deepEqual(order,['sources-grid','appearance-row','appearance-row','front-page-chooser','settings-article-language','settings-hidden-list']);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('Reader keeps website highlights, watched activity and browser badges independent', {timeout: 20000}, async t => {
  const app = await launchApp({sharedStore: true, settings: {
    sources: {hn:true}, annotations:true, safariAnnotations:false, updateCheck:false
  }});
  t.after(() => app.browser.close());
  const {page} = app;
  const settings = () => app.store.get('HNewhere:settings');
  await page.addInitScript(() => {
    window.badges = [];
    window.prompts = 0;
    Object.defineProperties(navigator, {
      setAppBadge: {value: async count => window.badges.push(count)},
      clearAppBadge: {value: async () => window.badges.push('clear')},
    });
    Object.defineProperty(window, 'Notification', {value:class {
      static permission = 'default';
      static async requestPermission() { window.prompts++; return this.permission = 'granted'; }
    }});
  });
  await page.goto('https://backchnnl.app/');
  await page.locator('#settings-toggle').click();
  const select = name => page.locator('[data-settings-section="'+name+'"]').click();
  await select('sidebar');
  const sites = page.locator('#setting-sidebar-annotations');
  assert.equal(await sites.isChecked(), false);
  await sites.check();
  assert(await waitFor(() => settings().safariAnnotations === true));
  await select('general');
  await page.locator('#setting-annotations').uncheck();
  assert(await waitFor(() => settings().annotations === false && settings().safariAnnotations));
  await select('notifications');
  assert.equal(await page.evaluate(() => window.prompts), 0);
  await page.getByRole('button', {name:/Allow browser notifications/}).click();
  assert(await waitFor(() => settings().webWatchAlerts));
  assert.equal(await page.evaluate(() => window.prompts), 1);
  const badge = page.getByRole('checkbox', {name:'Show unread count on app icon'});
  await badge.check();
  assert(await waitFor(async () => await page.evaluate(() => window.badges.some(Number.isInteger))));
  await badge.uncheck();
  assert(await waitFor(async () => await page.evaluate(() => window.badges.at(-1) === 'clear')));
  assert(settings().webWatchAlerts && !settings().webBadge);
  assert.deepEqual(app.errors, []);
});

for (const surface of ['Reader', 'Sidebar']) test(`${surface} Sources on a phone uses the same table as the rest of Settings`, {timeout: 30000}, async t => {
  const reader = surface === 'Reader';
  const address = reader ? 'https://backchnnl.app/' : 'https://unknown.example.com/article';
  const app = await launchApp({appHost: new URL(address).hostname, viewport: {width: 390, height: 844}, hasTouch: true, sharedStore: true,
    settings: {sources: {hn: true}, frontPageMode: 'sources', sourceRefreshMinutes: 0, updateCheck: false}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(8000);
  if (!reader) await app.context.route(address, route => route.fulfill({contentType: 'text/html',
    body: '<html><head><meta name="viewport" content="width=device-width"><title>Page</title></head><body><p>Text</p></body></html>'}));
  await page.goto(address);
  if (reader) await page.locator('#app-show-sidebar').click();
  else {
    await page.locator('#hn-submit-button').click();
    await page.locator('#panel-menu-toggle, #header-menu-toggle, [aria-label="More"], [aria-label="More options"], [aria-label="Menu"]').first().click();
  }
  await page.locator('#settings-toggle, [role=menuitem]:has-text("Settings")').first().click();
  const table = selector => page.locator(selector).evaluate(n => {
    const box = n.getBoundingClientRect(), style = getComputedStyle(n);
    return {left: box.left, width: box.width, border: style.borderTopWidth + ' ' + style.borderTopColor, radius: style.borderTopLeftRadius};
  });
  await page.locator('[data-settings-section="shortcuts"]').click();
  const shortcuts = await table('.shortcut-table');
  const row = await page.locator('.shortcut-row').first().evaluate(n => n.getBoundingClientRect().height);
  await page.locator('[data-settings-section="content"]').click();
  assert.deepEqual(await table('#app-settings-content .sources-grid'), shortcuts);
  assert(await page.locator('.source-table-head').isVisible(), 'the column headings show');
  const cells = await page.locator('#app-settings-content .source-cell').evaluateAll(list => list.map(n => {
    const box = n.getBoundingClientRect(), account = n.querySelector('.source-account-button')?.getBoundingClientRect();
    return {left: box.left, height: box.height, account: account && account.right};
  }));
  assert.equal(new Set(cells.map(cell => cell.left)).size, 1, 'one source per row');
  assert(cells.every(cell => Math.abs(cell.height - row) <= 1), JSON.stringify({row, cells}));
  assert.equal(new Set(cells.map(cell => cell.account).filter(Boolean)).size, 1, 'account buttons share a column');
  assert.equal(await page.locator('[data-app-section="content"] > .sources-subhead').first().evaluate(n => getComputedStyle(n).borderTopWidth), '0px');
  await page.locator('#app-settings-content input[data-source="lobsters"]').click();
  assert(await waitFor(() => app.store.get('HNewhere:settings')?.sources?.lobsters === true));
  assert.deepEqual(app.errors, []);
});

for (const [name, viewport, line, gap] of [['a phone', {width: 390, height: 844}, 1, 29], ['a tablet', {width: 834, height: 1112}, 0, 22], ['desktop', {width: 1280, height: 860}, 0, 22]]) test(`Filters has the same spacing as Front Pages on ${name}`, {timeout: 20000}, async t => {
  const app = await launchApp({viewport, hasTouch: !!line, sharedStore: true, settings: {sources: {hn: true}, frontPageMode: 'sources', updateCheck: false}});
  t.after(() => app.browser.close());
  const {page} = app;
  await page.goto('https://backchnnl.app/');
  await openSettings(page);
  await page.locator('[data-settings-section="content"]').click();
  await page.locator('#settings-hidden-list').waitFor();
  const [front, filters] = await page.locator('#settings-panel').evaluate(panel => {
    const words = element => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect(); };
    const round = value => Math.round(value * 2) / 2;
    return ['Front Pages', 'Filters'].map(name => {
      const head = [...panel.querySelectorAll('.sources-subhead, .settings-subheading')].find(each => each.textContent.replace(/\u00a0/g, ' ').trim() === name && each.getClientRects().length);
      const above = [...panel.querySelectorAll('*')].filter(each => !each.children.length && each.getClientRects().length && each.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING);
      const style = getComputedStyle(head);
      return {gap: round(words(head).top - Math.max(...above.map(each => each.getBoundingClientRect().bottom))), hint: round(words(head.nextElementSibling).top - words(head).top),
        line: parseFloat(style.borderTopWidth), margin: style.marginTop, padding: style.paddingTop, align: style.textAlign, edge: round(head.getBoundingClientRect().right), below: round(parseFloat(getComputedStyle(head.nextElementSibling).marginBottom)), font: style.fontSize + ' ' + style.fontWeight, colon: getComputedStyle(head, '::after').content};
    });
  });
  assert.deepEqual({...filters, gap: 0, below: 0}, {...front, gap: 0, below: 0});
  assert.deepEqual({line: filters.line, below: filters.below}, {line, below: 14});
  assert(Math.abs(filters.gap - gap) <= 1, JSON.stringify(filters));
  assert.deepEqual(app.errors, []);
});
