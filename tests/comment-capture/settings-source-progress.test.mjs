import test from 'node:test';
import assert from 'node:assert/strict';
import { launchApp, STORIES, waitFor } from './harness.mjs';

for (const surface of ['Reader', 'Sidebar']) {
  test(`${surface} source setup keeps Reddit off until sign-in finishes`, async t => {
    const reader = surface === 'Reader';
    const address = reader ? 'https://backchnnl.app/' : STORIES[0].url;
    const app = await launchApp({appHost: new URL(address).hostname, sharedStore: true, handler: 'Userscripts',
      topHosts: ['www.reddit.com'], values: {'HNewhere:reddit_read_window_notice': 2},
      settings: {sources: {}, sourceRefreshMinutes: 0, updateCheck: false}});
    t.after(() => app.browser.close());
    await app.context.route('https://www.reddit.com/**', route => route.fulfill({contentType: 'text/html',
      body: '<header><button id="login-button">Sign in</button></header>'}));
    await app.page.goto(address);
    if (!reader) await app.page.locator('#hn-setup-button').click();
    const picker = app.page.locator(reader ? '#app-onboarding' : '.source-picker');
    const save = picker.getByRole('button', {name: reader ? 'Start reading' : 'Save', exact: true});
    await picker.locator('input[data-source="hn"]').check();
    const reddit = picker.locator('input[data-source="reddit"]');
    const opened = app.context.waitForEvent('page');
    await reddit.click();
    const login = await opened;
    await login.waitForFunction(() => !!sessionStorage.getItem('backchannel:source-signin'));
    assert(await save.isDisabled());
    assert(!app.store.get('HNewhere:settings')?.sources?.reddit);
    const closed = login.waitForEvent('close');
    await login.evaluate(() => { document.querySelector('header button').id = 'expand-user-drawer-button'; });
    await closed;
    await reddit.waitFor();
    assert(await reddit.isChecked());
    await save.click();
    assert(await waitFor(() => app.store.get('HNewhere:source_account:reddit') === 'signed-in'));
    assert.equal(app.store.get('HNewhere:settings').sources.reddit, true);
  });

  test(`${surface} source setup preserves X enabled in another tab`, async t => {
    const reader = surface === 'Reader';
    const address = reader ? 'https://backchnnl.app/' : STORIES[0].url;
    const key = 'HNewhere:settings';
    const app = await launchApp({appHost: new URL(address).hostname, sharedStore: true,
      settings: {sources: {}, sourceRefreshMinutes: 0, updateCheck: false}});
    t.after(() => app.browser.close());
    await app.page.goto(address);
    if (!reader) await app.page.locator('#hn-setup-button').click();
    const picker = app.page.locator(reader ? '#app-onboarding' : '.source-picker');
    await picker.locator('input[data-source="hn"]').check();
    const lobsters = picker.locator('input[data-source="lobsters"]');
    await lobsters.check();
    await lobsters.uncheck();
    app.store.set(key, {...app.store.get(key), sources: {x: true, future: true, lobsters: true}});
    await picker.getByRole('button', {name: reader ? 'Start reading' : 'Save', exact: true}).click();
    assert(await waitFor(() => app.store.get(key).sources.hn === true));
    assert.deepEqual(app.store.get(key).sources, {x: true, future: true, hn: true, lobsters: false});
    assert.deepEqual(app.errors, []);
  });

  test(`${surface} replaces only pending source checkboxes and restores the saved choices`, async () => {
    const reader = surface === 'Reader';
    const address = reader ? 'https://backchnnl.app/' : STORIES[0].url;
    const key = 'HNewhere:settings';
    const app = await launchApp({ appHost: new URL(address).hostname, sharedStore: true,
      settings: { sources: { hn: true, future: true }, autoOpenSidebar: !reader, updateCheck: false } });
    const gate = Promise.withResolvers();
    try {
      await app.page.goto(address);
      await app.page.locator('#settings-toggle').click();
      await app.page.locator('[data-settings-section="content"]').click();
      const lobsters = app.page.getByRole('checkbox', { name: 'Lobsters', exact: true });
      const lemmy = app.page.getByRole('checkbox', { name: 'Lemmy', exact: true });
      const progress = app.page.getByRole('progressbar', { name: 'Enabling Lobsters' });
      await lobsters.scrollIntoViewIfNeeded();
      const before = await lobsters.boundingBox();
      assert.ok(before);
      Object.assign(app.slowSets, { armed: true, prefix: key, wait: gate.promise });
      await lobsters.click();
      assert.ok(await waitFor(() => !app.slowSets.armed, 3000), 'the preference write is in flight');
      assert.ok(await progress.isVisible(), 'a named spinner replaces the checkbox before the write finishes');
      const pending = await progress.boundingBox();
      for (const field of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(before[field] - pending[field]) < 1, field);
      assert.equal(await lobsters.count(), 0);
      assert.equal(Boolean(app.store.get(key).sources.lobsters), false);
      await lemmy.click();
      assert.ok(await app.page.getByRole('progressbar', { name: 'Enabling Lemmy' }).isVisible());
      gate.reject(new Error('Fixture write failed'));
      await lobsters.waitFor();
      await lemmy.waitFor();
      assert.equal(await lobsters.isChecked(), false);
      assert.equal(await lemmy.isChecked(), true);
      await lobsters.click();
      await lobsters.waitFor();
      assert.equal(await lobsters.isChecked(), true);
      assert.equal(app.store.get(key).sources.lobsters, true);
      assert.equal(app.store.get(key).sources.lemmy, true);
      assert.equal(app.store.get(key).sources.future, true);
      assert.equal(Object.hasOwn(app.store.get(key).sources, 'x'), false);
      assert.deepEqual(app.errors, []);
    } finally {
      gate.resolve();
      await app.browser.close();
    }
  });
}

test('legacy source migration and a simultaneous Settings edit retain X', async t => {
  const key = 'HNewhere:settings';
  const migration = 'HNewhere:seeded_sources';
  const slowGets = {key: 'HNewhere:migrated', armed: false, afterRead: true, ms: 750};
  const app = await launchApp({sharedStore: true, topHosts:['x.com'], slowGets, settings: {sources: {hn: true}, sourceRefreshMinutes: 0, updateCheck: false}});
  t.after(() => app.browser.close());
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#settings-toggle').click();
  await app.page.locator('[data-settings-section="content"]').click();
  const tab = await app.context.newPage();
  await app.context.route('https://x.com/**', route=>route.fulfill({contentType:'text/html',body:'<button data-testid="DashButton_ProfileIcon_Link">Account</button>'}));
  app.store.delete(migration);
  app.store.set(key, {sourceRefreshMinutes: 0, updateCheck: false});
  slowGets.armed = true;
  await tab.goto('https://backchnnl.app/');
  assert(await waitFor(() => !slowGets.armed), 'the migration read the old settings');
  await app.page.locator('#settings-panel input[data-source="x"]').click();
  assert(await waitFor(() => app.store.get(migration)));
  await app.page.locator('#settings-panel input[data-source="x"]:enabled:visible').waitFor();
  assert.equal(app.store.get(key).sources?.x, true);
  assert.equal(app.store.get(key).sources.hn, true);
  assert.deepEqual(app.errors, []);
});

for (const [surface, provider] of [['Reader', 'reddit'], ['Sidebar', 'x']]) {
  test(`${surface} clears the ${provider} connection indicator when its source is turned off`, async t => {
    const reader = surface === 'Reader';
    const address = reader ? 'https://backchnnl.app/' : STORIES[0].url;
    const origin = provider === 'reddit' ? 'https://www.reddit.com' : 'https://x.com';
    const providerProfile = provider === 'reddit'
      ? '<header><form class="logout" method="post" action="/logout"></form></header><div id="logout-list-item">Log out</div>'
      : '<button data-testid="SideNav_AccountSwitcher_Button">Account</button>';
    const connectionKey = 'HNewhere:source_account:' + provider;
    const app = await launchApp({appHost: new URL(address).hostname, sharedStore: true,
      topHosts: [new URL(origin).hostname], settings: {
        sources: {hn: true, [provider]: true}, autoOpenSidebar: !reader, sourceRefreshMinutes: 0, updateCheck: false
      }});
    t.after(() => app.browser.close());
    await app.context.route(origin + '/**', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><body>' + providerProfile + '</body>'
    }));
    await app.page.goto(address);
    const providerPage = await app.context.newPage();
    await providerPage.goto(origin + '/');
    assert(await waitFor(() => app.store.get(connectionKey) === 'signed-in', 2000), 'the provider displays a signed-in session');
    await app.page.bringToFront();
    await app.page.locator('#settings-toggle').click();
    await app.page.locator('[data-settings-section="content"]').click();
    const account = app.page.locator('[data-source-account="' + provider + '"]');
    assert(await waitFor(async () => await account.getAttribute('data-account-state') === 'signed-in'),
      'the open Settings pane loads the saved account state');
    await app.page.locator('input[data-source="' + provider + '"]').uncheck();
    assert(await waitFor(async () => await account.getAttribute('data-account-state') === 'disabled'));
    assert.equal(app.store.get(connectionKey) ?? null, null);
    assert.equal(app.store.get('HNewhere:settings').sources[provider], false);
    await providerPage.reload();
    assert.equal(app.store.get(connectionKey) ?? null, null, 'the disabled source cannot reconnect through ordinary browsing');
  });

  test(`${surface} unchecks only ${provider} after a confirmed first-party sign-out`, async () => {
    const reader = surface === 'Reader';
    const address = reader ? 'https://backchnnl.app/' : STORIES[0].url;
    const reddit = provider === 'reddit';
    const origin = reddit ? 'https://old.reddit.com' : 'https://x.com';
    const control = reddit ? '<div id="header-bottom-right"><form method="post" action="/logout" class="logout"><a href="#">Log out</a></form></div>'
      : '<button data-testid="confirmationSheetConfirm">Log out</button>';
    const guest = reddit ? '<div id="header-bottom-right"><span class="user"><a class="login-required" href="/login">Log in</a></span></div>'
      : '<a href="/i/flow/login" data-testid="loginButton">Log in</a>';
    const sources = {hn: true, reddit: true, x: true, future: true};
    const key = 'HNewhere:settings';
    const app = await launchApp({appHost: new URL(address).hostname, topHosts: [new URL(origin).hostname], sharedStore: true,
      settings: {sources, autoOpenSidebar: !reader, sourceRefreshMinutes: 0, updateCheck: false},
      values: {'HNewhere:reddit_read_window_notice': 2}});
    try {
      await app.page.goto(address);
      await app.page.locator('#settings-toggle').click();
      await app.page.locator('[data-settings-section="content"]').click();
      const checkbox = app.page.locator('input[data-source="' + provider + '"]');
      assert.equal(await checkbox.isChecked(), true);
      await app.context.route(origin + '/**', route => route.fulfill({contentType: 'text/html',
        body: '<!doctype html><body>' + (new URL(route.request().url()).pathname === '/welcome' ? guest : control) + '</body>'}));
      const tab = await app.context.newPage();
      await tab.goto(origin + '/welcome');
      assert.deepEqual(app.store.get(key).sources, sources, 'a login link alone preserves the preference');
      await tab.goto(origin + (reddit ? '/r/news/' : '/logout'));
      const logout = tab.getByText('Log out', {exact: true});
      await logout.evaluate(node => node.click());
      assert.equal(await tab.evaluate(() => sessionStorage.getItem('backchannel:source-signout:userscript')), null);
      await logout.click();
      assert(await waitFor(() => [...app.store.values()].some(value => value?.kind === 'source-signout')));
      assert.deepEqual(app.store.get(key).sources, sources, 'intent alone preserves the preference');
      if (reddit) await tab.goto(origin + '/welcome');
      else await tab.evaluate(html => { history.replaceState(null, '', '/'); document.body.innerHTML = html; }, guest);
      assert(await waitFor(() => app.store.get(key).sources[provider] === false));
      await app.page.bringToFront();
      assert(await waitFor(async () => !await checkbox.isChecked()));
      assert.deepEqual(app.store.get(key).sources, {...sources, [provider]: false});
      assert.deepEqual(app.errors, []);
    } finally { await app.browser.close(); }
  });
}

for (const provider of ['reddit','x']) test('Reader confirms '+provider+' sign-in before enabling and closes only the login tab', async t=>{
  const reddit=provider==='reddit';
  const host=reddit?'www.reddit.com':'x.com';
  const origin='https://'+host;
  const key='HNewhere:source_account:'+provider;
  const app=await launchApp({sharedStore:true, topHosts:[host], handler:'Userscripts', tabs:true,
    settings:{sources:{hn:true}, sourceRefreshMinutes:0, updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page,context,store}=app;
  context.setDefaultTimeout(5000);
  await context.route(origin+'/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const body=path.endsWith('login/')||path.endsWith('login')?
      '<header><button id="login-button" data-testid="loginButton">Sign in</button></header>':
      reddit?'<header><button id="expand-user-drawer-button">Account</button></header>':'<button data-testid="AppTabBar_Profile_Link">Account</button>';
    return route.fulfill({contentType:'text/html',body});
  });
  await page.goto('https://backchnnl.app/');
  await page.locator('#settings-toggle').click();
  await page.locator('[data-settings-section="content"]').click();
  const box=page.locator('#settings-panel input[data-source="'+provider+'"]');
  const account=page.locator('[data-source-account="'+provider+'"]');
  const login=async target=>{
    const opened=context.waitForEvent('page');
    await target.click();
    const tab=await opened;
    await tab.getByText('Sign in').waitFor();
    await tab.waitForFunction(()=>!!sessionStorage.getItem('backchannel:source-signin'));
    assert(!await tab.evaluate(()=>Boolean(window.opener)));
    assert(!store.get('HNewhere:settings').sources[provider]);
    assert(await box.isHidden());
    return tab;
  };
  const canceled=await login(box);
  await canceled.close();
  await box.waitFor();
  assert(!await box.isChecked());
  assert(!store.get('HNewhere:settings').sources[provider]);
  const tab=await login(account);
  const closed=tab.waitForEvent('close');
  if(reddit) await tab.goto(origin+'/home',{waitUntil:'commit'});
  else {
    await tab.evaluate(()=>{
      history.replaceState(null,'','/account/access');
      document.body.innerHTML='<button data-testid="AppTabBar_Profile_Link">Account</button>';
    });
    await tab.waitForTimeout(700);
    assert(!tab.isClosed());
    assert(!store.get('HNewhere:settings').sources.x);
    await tab.evaluate(()=>history.replaceState(null,'','/home'));
  }
  await closed;
  await box.waitFor();
  assert(await box.isChecked());
  assert.equal(store.get('HNewhere:settings').sources[provider],true);
  assert.equal(store.get(key),'signed-in');
  assert(await waitFor(async()=>await account.getAttribute('data-account-state')==='signed-in'));
  assert.equal(await page.locator('#settings-toggle[data-source-warning]').count(),0);
  const ordinary=await context.newPage();
  await ordinary.goto(origin+'/home');
  await ordinary.waitForTimeout(500);
  assert(!ordinary.isClosed());
  assert.deepEqual(app.errors,[]);
});

test('Reader flags an enabled Reddit source without a local sign-in and clears both badges after reconnecting',async t=>{
  const app=await launchApp({sharedStore:true,topHosts:['www.reddit.com'],handler:'Userscripts',values:{'HNewhere:reddit_read_window_notice':2},
    settings:{sources:{hn:true,reddit:true},sourceRefreshMinutes:0,updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page,context,store}=app;
  context.setDefaultTimeout(6000);
  await context.route('https://www.reddit.com/**',route=>{
    if(new URL(route.request().url()).pathname==='/api/me.json') return route.fulfill({json:{data:{name:'fixture'}}});
    return route.fulfill({contentType:'text/html',body:'<main>Reddit</main>'});
  });
  await page.goto('https://backchnnl.app/');
  const gear=page.locator('#settings-toggle');
  const content=page.locator('[data-settings-section="content"]');
  for(const target of [gear,content]){
    assert(await waitFor(()=>target.evaluate(n=>n.hasAttribute('data-source-warning'))));
    await target.click();
    assert.equal(await target.evaluate(n=>getComputedStyle(n,'::after').content),'"!"');
  }
  const box=page.locator('#settings-panel input[data-source="reddit"]');
  assert.equal(await content.evaluate(n=>getComputedStyle(n,'::after').position),'absolute');
  assert(await box.evaluate(n=>n.indeterminate));
  assert.equal(await box.evaluate(n=>getComputedStyle(n,'::after').transform),'none');
  const opened=context.waitForEvent('page');
  await page.locator('[data-source-account="reddit"]').click();
  const login=await opened;
  await login.waitForFunction(()=>!!sessionStorage.getItem('backchannel:source-signin'));
  const closed=login.waitForEvent('close');
  await login.goto('https://www.reddit.com/',{waitUntil:'commit'});
  await closed;
  await box.waitFor();
  assert.equal(store.get('HNewhere:source_account:reddit'),'signed-in');
  assert(await waitFor(()=>box.evaluate(n=>n.checked&&!n.indeterminate)));
  assert.equal(await page.locator('[data-source-warning]').count(),0);
  assert.deepEqual(app.errors,[]);
});

test('Reader clears both source badges after a same-page Reddit login in an ordinary tab', async t => {
  const app=await launchApp({sharedStore:true,topHosts:['www.reddit.com'],handler:'Userscripts',values:{'HNewhere:reddit_read_window_notice':2},
    settings:{sources:{hn:true,reddit:true},sourceRefreshMinutes:0,updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page,context,store}=app;
  context.setDefaultTimeout(5000);
  await context.route('https://www.reddit.com/**',route=>route.fulfill({contentType:'text/html',
    body:'<header><button id="login-button">Sign in</button></header>'}));
  await page.goto('https://backchnnl.app/');
  const account=page.locator('[data-source-account="reddit"]');
  const tab=await context.newPage();
  await tab.goto('https://www.reddit.com/');
  const key='HNewhere:source_account:reddit';
  assert(await waitFor(()=>store.get(key)==='signed-out'));
  assert(await waitFor(async()=>await account.getAttribute('data-account-state')==='signed-out'));
  assert.equal(await page.locator('[data-source-warning]').count(),2);
  await tab.locator('#login-button').evaluate(button=>button.outerHTML='<button id="expand-user-drawer-button">Account</button>');
  assert(await waitFor(()=>store.get(key)==='signed-in',3000));
  await page.bringToFront();
  await page.locator('#settings-toggle').click();
  await page.locator('[data-settings-section="content"]').click();
  assert(await waitFor(async()=>await account.getAttribute('data-account-state')==='signed-in'));
  assert.equal(await page.locator('[data-source-warning]').count(),0);
  assert(!tab.isClosed());
  assert.deepEqual(app.errors,[]);
});

test('Reader flags a restricted X login without enabling the source', async t => {
  const app=await launchApp({sharedStore:true,topHosts:['x.com'],handler:'Userscripts',tabs:true,
    settings:{sources:{hn:true},sourceRefreshMinutes:0,updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page,context,store}=app;
  context.setDefaultTimeout(5000);
  await context.route('https://x.com/**',route=>route.fulfill({contentType:'text/html',
    body:'<h1>Your account has been locked</h1>'}));
  await page.goto('https://backchnnl.app/');
  await page.locator('#settings-toggle').click();
  await page.locator('[data-settings-section="content"]').click();
  const box=page.locator('#settings-panel input[data-source="x"]');
  const opened=context.waitForEvent('page');
  await box.click();
  const login=await opened;
  await login.getByText('Your account has been locked').waitFor();
  await box.waitFor();
  assert(!await box.isChecked());
  assert(!store.get('HNewhere:settings').sources.x);
  assert.equal(await page.locator('[data-source-account="x"]').getAttribute('data-account-state'),'restricted');
  assert.equal(await page.locator('[data-source-warning]').count(),2);
  assert.deepEqual(app.errors,[]);
});
