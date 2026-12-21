import test from 'node:test';
import assert from 'node:assert/strict';
import {launchApp, waitFor} from './harness.mjs';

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
    assert.deepEqual(order,['sources-grid','appearance-row','front-page-chooser','settings-article-language','settings-hidden-list']);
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
