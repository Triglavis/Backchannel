import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium, firefox, webkit} from 'playwright';

const browserType=({chromium,firefox,webkit}[process.env.ENGINE] || chromium);

test('X posts form a partial discussion with verified parent links', {timeout:30000}, async()=>{
  const source=await readFile(process.env.BC_SCRIPT || new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const regions=[...source.matchAll(/\/\/ #region hnewhere-test-export([\s\S]*?)\/\/ #endregion hnewhere-test-export/g)].map(m=>m[1]);
  const browser=await browserType.launch();
  try {
    const page=await browser.newPage();
    const result=await page.evaluate(code=>{
      const api=new Function(code+'\nreturn { collective:typeof xCollective === "function" ? xCollective : null, index:typeof xThreadIndex === "function" ? xThreadIndex : null };')();
      if(!api.collective || !api.index)return {available:false};
      const article='https://example.com/article?story=1';
      const posts=[
        {id:'101',author:'one',text:'A <script>bad</script> link',createdAt:100,permalink:'https://x.com/one/status/101',parentId:null},
        {id:'102',author:'two',text:'A reply',createdAt:110,permalink:'https://x.com/two/status/102',parentId:'101'},
        {id:'103',author:'three',text:'Unknown parent',createdAt:120,permalink:'https://x.com/three/status/103',parentId:'999'},
        {id:'101',author:'one',text:'duplicate',createdAt:100,permalink:'https://x.com/one/status/101',parentId:null},
      ];
      const discussion=api.collective(article,posts);
      const thread=api.index(discussion);
      return {available:true,source:discussion.source,article:discussion.articleURL,roots:thread.rootKeys,incomplete:thread.incomplete,
        parent:thread.byKey.get('x:102')?.parentKey,replies:thread.byKey.get('x:101')?.replyKeys,
        unknownParent:thread.byKey.get('x:103')?.parentKey,body:thread.byKey.get('x:101')?.bodyHTML};
    },regions.join('\n'));
    assert.equal(result.available,true,'X source normalization is available');
    assert.equal(result.source,'x');
    assert.equal(result.article,'https://example.com/article?story=1');
    assert.deepEqual(result.roots,['x:101','x:103']);
    assert.equal(result.incomplete,true,'bounded results must be disclosed as incomplete');
    assert.equal(result.parent,'x:101');
    assert.deepEqual(result.replies,['x:102']);
    assert.equal(result.unknownParent,null,'unknown parents cannot be invented');
    assert.doesNotMatch(result.body,/<script>/i,'post text cannot become executable markup');
  } finally {await browser.close()}
});

import {articleFor, launchApp, STORIES, waitFor} from './harness.mjs';

const xSearchHTML=(article)=>`<!doctype html><html><body>
<a data-testid="AppTabBar_Profile_Link" href="/fixture">Profile</a>
<article data-testid="tweet"><div data-testid="User-Name"><a href="/alice">Alice</a></div>
<div data-testid="tweetText">A public post about this article <a href="${article}">article</a></div>
<a href="/alice/status/101"><time datetime="2026-01-02T03:04:05Z">date</time></a></article>
</body></html>`;

async function readerCheckFinished(app){
  assert(await waitFor(async()=>await app.page.locator('#app-discussion-meta .app-sources-sync').count()>0&&await app.page.locator('#app-discussion-meta .app-sources-sync').getAttribute('aria-busy')!=='true'&&await app.page.locator('.discussion-progress-strip:not([aria-hidden="true"])').count()===0,15000),'the source checks finish');
}

test('an explicit X restriction pauses searches and recovers when X confirms account access', {timeout:30000}, async t => {
  const app = await launchApp({sharedStore:true, tabs:true, topHosts:['x.com'],
    settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false}});
  t.after(() => app.browser.close());
  const key = 'HNewhere:source_account:x';
  const profile = '<button data-testid="DashButton_ProfileIcon_Link">Account</button>';
  let searches = 0;
  await app.context.route('https://x.com/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/search') searches++;
    const body = url.pathname === '/settings/account'
      ? profile + '<a href="/settings/password">Password</a><a href="/settings/deactivate">Deactivate</a>' : profile +
      (url.pathname === '/home' ? '' : '<div role="alert">Your account has been locked</div>');
    return route.fulfill({contentType:'text/html',body});
  });
  await app.page.goto('https://backchnnl.app/');
  const rows = app.page.locator('#app-list-body .browse-title-link');
  await rows.first().click();
  await readerCheckFinished(app);
  assert.equal(app.store.get(key), 'restricted');
  await app.page.locator('#settings-toggle[data-source-warning]').waitFor({timeout:3000});
  await app.page.locator('[data-settings-section="content"][data-source-warning]').waitFor({state:'attached',timeout:3000});
  assert(!/restriction|verification/.test(await app.page.locator('#toast').innerText()));
  await rows.nth(1).click();
  await readerCheckFinished(app);
  assert.equal(searches, 1);
  const account = await app.context.newPage();
  await account.goto('https://x.com/home');
  await account.waitForTimeout(300);
  assert.equal(app.store.get(key), 'restricted');
  await account.goto('https://x.com/settings/account');
  assert(await waitFor(() => app.store.get(key) === 'signed-in'));
});

test('X reload errors badge Settings and Content without a Timeline notice', {timeout:30000}, async t => {
  const app = await launchApp({sharedStore:true, tabs:true, topHosts:['x.com'],
    settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false}});
  t.after(() => app.browser.close());
  let searches = 0;
  await app.context.route('https://x.com/**', route => {
    searches++;
    return route.fulfill({contentType:'text/html', body:'<button data-testid="DashButton_ProfileIcon_Link">Account</button>' +
      '<main data-testid="primaryColumn"><span>Something went wrong. Try reloading.</span><button>Retry</button></main>'});
  });
  await app.page.goto('https://backchnnl.app/');
  const rows = app.page.locator('#app-list-body .browse-title-link');
  await rows.first().waitFor();
  const toast = app.page.locator('#toast');
  await toast.evaluate(node => {
    window.xSearchNotices = [];
    new MutationObserver(() => {
      if (node.textContent.startsWith('X couldn’t load search results')) window.xSearchNotices.push(node.textContent);
    }).observe(node, {childList:true});
  });
  await rows.first().click();
  await readerCheckFinished(app);
  await rows.nth(1).click();
  await readerCheckFinished(app);
  assert.equal(searches, 2);
  assert.equal(app.store.get('HNewhere:source_account:x'), 'signed-in');
  assert.deepEqual(await app.page.evaluate(() => window.xSearchNotices), []);
  await app.page.locator('#settings-toggle[data-source-warning]').click({timeout:3000});
  await app.page.locator('[data-settings-section="content"][data-source-warning]').click({timeout:3000});
  await app.page.locator('[data-source-account="x"][data-account-state="reload"]').waitFor({timeout:3000});
});

test('enabled X shows a verified public post without partial-load diagnostics in Reader', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const app=await launchApp({sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false},responses:[{match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{id_str:'101',user:{screen_name:'alice'},text:'A public post about this article',entities:{urls:[{expanded_url:article}]}}}]});
  const opened=[];
  app.context.on('page',page=>opened.push(page));
  const hiddenControls = '<aside hidden><button data-testid="loginButton">Log in</button><div data-testid="error-detail">Earlier error</div></aside>';
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article).replace('</body>', hiddenControls + '</body>')}));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    assert(await app.page.locator('input[data-source="x"]').count(),'X is available in the source settings');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    const comment=app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
    await comment.waitFor({timeout:20000});
    assert.match(await comment.innerText(),/A public post about this article/);
    assert(opened.length>0,'a first-party X helper was opened');
    const menu=app.page.locator('#app-discussion-meta .page-header-disclosure');
    await menu.click();
    assert.equal(await app.page.locator('#app-discussion-meta .source-menu .discussion-source-status').count(),0,'bounded search results are shown without an implementation diagnostic');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('repeated X cards do not crowd another verified post out of Reader', {timeout:30000}, async t => {
  const article = STORIES[0].url;
  const app = await launchApp({sharedStore: true, tabs: true, topHosts: ['x.com'],
    settings: {sources: {hn: true, x: true}, frontPageMode: 'sources', updateCheck: false},
    responses: ['101', '102'].map(id => ({
      match: url => url.startsWith('https://cdn.syndication.twimg.com/') && new URL(url).searchParams.get('id') === id,
      json: {id_str: id, user: {screen_name: 'alice'}, text: 'Verified post ' + id, entities: {urls: [{expanded_url: article}]}},
    })),
  });
  t.after(() => app.browser.close());
  const result = xSearchHTML(article).match(/<article [\s\S]+<\/article>/)[0];
  const search = xSearchHTML(article).replace(result, result.repeat(20) + result.replace('/status/101', '/status/102'));
  await app.context.route('https://x.com/**', route => route.fulfill({contentType: 'text/html', body: search}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').first().click();
  for (const id of ['101', '102']) {
    await app.page.locator('#comments-content .comment[data-comment-id="x:' + id + '"]').waitFor({timeout: 12000});
  }
  const ids = app.requests.filter(entry => entry.url.startsWith('https://cdn.syndication.twimg.com/'))
    .map(entry => new URL(entry.url).searchParams.get('id'));
  assert.deepEqual(ids.sort(), ['101', '102']);
});

test('X is opt-in and opens no helper when disabled', {timeout:30000}, async()=>{
  const app=await launchApp({sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  const opened=[];app.context.on('page',page=>opened.push(page));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    const checkbox=app.page.locator('input[data-source="x"]').first();
    assert.equal(await checkbox.count(),1,'X is offered in source settings');
    assert.equal(await checkbox.isChecked(),false,'existing users do not enable X automatically');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    assert(await waitFor(()=>app.page.locator('#comments-content .comment').count().then(n=>n>0)));
    assert.equal(opened.length,0,'disabled X makes no helper tab');
  } finally {await app.browser.close()}
});

test('Sidebar verifies a publisher-cited X post independently of an empty search', {timeout:30000}, async t => {
  const article = STORIES[0].url;
  const post = id => 'https://x.com/Writer/status/' + id;
  const embed = (id, target) => ({
    type: 'rich', url: post(id), author_url: 'https://x.com/Writer',
    html: '<blockquote class="twitter-tweet"><p>Public response to <a href="' + target + '">the article</a>.</p>' +
      '<a href="' + post(id) + '">Date</a></blockquote>',
  });
  const app = await launchApp({appHost: new URL(article).host, sharedStore: true, tabs: true, topHosts: ['x.com'],
    settings: {sources: {hn: true, x: true}, autoOpenSidebar: true, updateCheck: false},
    responses: ['90', '91', '92', '93', '94'].map(id => ({
      match: url => url.startsWith('https://publish.x.com/oembed?') && new URL(url).searchParams.get('url') === post(id),
      json: embed(id, id === '91' ? article + '-unrelated' : article), status: id === '92' ? 403 : 200,
    }))});
  t.after(() => app.browser.close());
  await app.context.route(article, route => route.fulfill({contentType: 'text/html', body: '<article><h1>Article</h1><p>Coverage ' +
    ['90?s=19', '90', '91', '92'].map(id => '<a href="' + post(id) + '">X</a>').join(' ') + '</p>' +
    '<p hidden><a href="' + post('93') + '">Hidden</a></p></article><footer><a href="' + post('94') + '">Other</a></footer>'}));
  await app.context.route('https://x.com/**', route => route.fulfill({contentType: 'text/html',
    body: '<a data-testid="AppTabBar_Profile_Link">Profile</a><h2 role="heading">No results</h2>'}));
  await app.page.goto(article);
  const verified = app.page.locator('#comments-content .comment[data-comment-id="x:90"]');
  await verified.waitFor({timeout: 9000});
  assert.match(await verified.innerText(), /Public response to the article/);
  assert.equal(await app.page.locator('#comments-content .comment[data-comment-id^="x:"]').count(), 1);
  const requests = app.requests.filter(r => r.url.startsWith('https://publish.x.com/oembed?'));
  assert.deepEqual(requests.map(r => new URL(r.url).searchParams.get('url')).sort(), ['90', '91', '92'].map(post));
  assert(requests.every(r => r.anonymous));
});

for (const paused of [false, true]) test(paused ? 'Reader uses a publisher citation while X search is paused without opening a search tab'
  : 'Reader checks a citation when the article readout arrives after an empty search', {timeout:30000}, async t => {
  const article = STORIES[1].url;
  const post = 'https://x.com/Writer/status/90';
  const html = articleFor(article).html.replace('</article>', '<p>Response from <a href="' + post + '">the writer</a>.</p></article>');
  const app = await launchApp({sharedStore: true, tabs: true, topHosts: ['x.com'],
    values: paused ? {'HNewhere:source_account:x': 'restricted'} : {},
    settings: {sources: {hn: true, x: true}, frontPageMode: 'sources', updateCheck: false},
    responses: [
      {match: url => url === article, text: html, headers: 'content-type: text/html\r\nx-frame-options: DENY', delay: 3200},
      {match: url => url.startsWith('https://publish.x.com/oembed?'), json: {
        type: 'rich', url: post, author_url: 'https://x.com/Writer',
        html: '<blockquote class="twitter-tweet"><p>Read this <a href="' + article + '">article</a>.</p><a href="' + post + '">Date</a></blockquote>',
      }},
    ]});
  t.after(() => app.browser.close());
  let opened = 0;
  app.context.on('page', () => opened++);
  await app.context.route('https://x.com/**', route => route.fulfill({contentType: 'text/html',
    body: '<a data-testid="AppTabBar_Profile_Link">Profile</a><h2 role="heading">No results</h2>'}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').nth(1).click();
  const comment = app.page.locator('#comments-content .comment[data-comment-id="x:90"]');
  await comment.waitFor({timeout: 12000});
  if (paused) assert.equal(opened, 0);
  assert.match(await comment.innerText(), /Read this article/);
  assert.equal(app.requests.filter(r => r.url.startsWith('https://publish.x.com/oembed?')).length, 1);
});

test('a late publisher citation cannot restart X checks after a search refusal', {timeout:20000}, async t => {
  const article = STORIES[1].url;
  const html = articleFor(article).html.replace('</article>', '<p>See <a href="https://x.com/Writer/status/90">the response</a>.</p></article>');
  const app = await launchApp({sharedStore: true, tabs: true, topHosts: ['x.com'],
    settings: {sources: {hn: true, x: true}, frontPageMode: 'sources', updateCheck: false},
    responses: [{match: url => url === article, text: html, headers: 'content-type: text/html\r\nx-frame-options: DENY', delay: 2800}]});
  t.after(() => app.browser.close());
  await app.context.route('https://x.com/**', route => route.fulfill({contentType: 'text/html',
    body: '<main data-testid="primaryColumn"><div role="alert">Rate limit exceeded</div></main>'}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').nth(1).click();
  await app.page.locator('.bc-reader').getByText('the response', {exact: true}).waitFor();
  await readerCheckFinished(app);
  assert.equal(app.requests.filter(r => r.url.startsWith('https://publish.x.com/oembed?')).length, 0);
});

test('Reader loads a late X link-preview post using its independently verified public text', {timeout:45000}, async t => {
  const article = STORIES[0].url;
  const app = await launchApp({sharedStore: true, tabs: true, topHosts: ['x.com'],
    settings: {sources: {hn: true, x: true}, frontPageMode: 'sources', updateCheck: false},
    responses: [{match: url => url.startsWith('https://cdn.syndication.twimg.com/'), json: {
      id_str: '101', user: {screen_name: 'alice'}, text: 'Verified preview post', entities: {urls: [{expanded_url: article}]}
    }}]});
  t.after(() => app.browser.close());
  const card = '<article data-testid="tweet"><div data-testid="User-Name"><a href="https://x.com/alice">Alice</a></div>' +
    '<a data-testid="card.wrapper" href="' + article + '">Article preview</a>' +
    '<a href="https://x.com/alice/status/101"><time datetime="2026-01-02T03:04:05Z">Date</time></a></article>';
  await app.context.route('https://x.com/**', route => route.fulfill({contentType: 'text/html', body:
    '<main data-testid="primaryColumn"></main><script>setTimeout(() => document.querySelector("main").innerHTML = ' +
    JSON.stringify(card) + ', 9000)</script>'}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').first().click();
  const comment = app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
  await comment.waitFor({timeout: 20000});
  assert.match(await comment.innerText(), /Verified preview post/);
});

test('Reader waits for the contents of an already visible X result before completing discovery', {timeout:30000}, async t => {
  const article = STORIES[0].url;
  const app = await launchApp({sharedStore: true, tabs: true, topHosts: ['x.com'],
    settings: {sources: {hn: true, x: true}, frontPageMode: 'sources', updateCheck: false},
    responses: [{match: url => url.startsWith('https://cdn.syndication.twimg.com/'), json: {
      id_str: '101', user: {screen_name: 'alice'}, text: 'The verified post arrived', entities: {urls: [{expanded_url: article}]}
    }}]});
  t.after(() => app.browser.close());
  await app.context.route('https://x.com/**', route => route.fulfill({contentType: 'text/html', body:
    '<main data-testid="primaryColumn"><article data-testid="tweet" aria-busy="true">Loading</article></main>' +
    '<script>setTimeout(() => document.querySelector("main").innerHTML = ' + JSON.stringify(xSearchHTML(article)) + ', 2800)</script>'}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').first().click();
  const comment = app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
  await comment.waitFor({timeout: 8000});
  assert.match(await comment.innerText(), /The verified post arrived/);
});

test('a blocked X helper leaves the other sources readable without a search notice', {timeout:30000}, async()=>{
  const script=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const source=script.replace('init().catch(console.error);', 'if (location.hostname === "backchnnl.app") GM.openInTab = async () => null; init().catch(console.error);');
  const app=await launchApp({source,sharedStore:true,tabs:true,settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false}});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
    await readerCheckFinished(app);
    assert.equal(await app.page.locator('#comments-content .x-source-notice').count(),0,'an unsuccessful search does not add a source announcement');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('Reader verifies the article against the public X embed when syndication returns an empty object', {timeout:30000}, async (t) => {
  const article = STORIES[0].url;
  const post = 'https://twitter.com/alice/status/101';
  const embed = {
    type: 'rich', url: post, author_url: 'https://twitter.com/Alice',
    html: '<blockquote class="twitter-tweet"><p>A public correction<br>Read the <a href="' + article + '">article</a>.</p> — Alice <a href="' + post + '?ref_src=twsrc%5Etfw">January 2</a></blockquote>',
  };
  const app = await launchApp({sharedStore: true, tabs: true, topHosts: ['x.com'],
    settings: {sources: {hn: true, x: true}, frontPageMode: 'sources', updateCheck: false},
    responses: [
      {match: url => url.startsWith('https://cdn.syndication.twimg.com/'), json: {}},
      {match: url => url.startsWith('https://publish.x.com/oembed?'), json: embed},
    ],
  });
  t.after(() => app.browser.close());
  await app.context.route('https://x.com/**', route => route.fulfill({status: 200, contentType: 'text/html', body: xSearchHTML(article)}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').first().click();
  const comment = app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
  await comment.waitFor({timeout: 9000});
  assert.match(await comment.innerText(), /A public correction\s+Read the article/);
  const requests = app.requests.filter(r => r.url.startsWith('https://publish.x.com/oembed?'));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].anonymous, true);
  assert.equal(new URL(requests[0].url).searchParams.get('url'), 'https://x.com/alice/status/101');
});

test('visiting the old Reddit popular listing finishes Sidebar discovery without opening X', async (t) => {
  const script = await readFile(process.env.BC_SCRIPT || new URL('../../HNewhere.user.js', import.meta.url), 'utf8');
  const source = script.replace('init().catch(console.error);', 'init().then(() => document.documentElement.dataset.discoveryFinished = "yes").catch(console.error);');
  const app = await launchApp({source, appHost: 'old.reddit.com', sharedStore: true, tabs: true,
    topHosts: ['x.com'], settings: {sources: {x: true}, hideWithoutDiscussion: false, updateCheck: false}});
  t.after(() => app.browser.close());
  const opened = [];
  await app.context.route('https://x.com/search?**', route => {
    opened.push(route.request().url());
    return route.fulfill({contentType: 'text/html', body: '<a data-testid="AppTabBar_Profile_Link">Profile</a><h2 role="heading">No results</h2>'});
  });
  await app.page.route('https://old.reddit.com/r/popular/', route => route.fulfill({contentType: 'text/html',
    body: '<title>popular</title><main><a href="/r/news/comments/abc/story/">Story</a></main>'}));
  await app.page.goto('https://old.reddit.com/r/popular/');
  await app.page.locator('html[data-discovery-finished="yes"]').waitFor({state: 'attached', timeout: 25000});
  assert.equal(opened.length, 0);
  assert.deepEqual(app.errors, []);
});

test('X does not display a search card that cannot be confirmed as a public post', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const app=await launchApp({sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false},responses:[{match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{}}]});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)}));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id="x:101"]').count(),0,'unconfirmed X content is not displayed');
    await readerCheckFinished(app);
    assert.equal(await app.page.locator('#comments-content .x-source-notice').count(),0,'unverified results are quietly omitted');
  } finally {await app.browser.close()}
});

test('X rejects a card when the public post author does not match its displayed author', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const app=await launchApp({sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false},responses:[{match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{id_str:'101',user:{screen_name:'someone_else'}}}]});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)}));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id="x:101"]').count(),0,'a mismatched public post cannot authenticate the card');
    await readerCheckFinished(app);
    assert.equal(await app.page.locator('#comments-content .x-source-notice').count(),0,'an unmatched author does not add a source announcement');
  } finally {await app.browser.close()}
});

test('X public embed verification rejects mismatched posts and honors explicit denials', async (t) => {
  const script = await readFile(new URL('../../HNewhere.user.js', import.meta.url), 'utf8');
  const source = script.replace('init().catch(console.error);', 'globalThis.verifyXPost = xPublicPost;');
  const app = await launchApp({source});
  t.after(() => app.browser.close());
  await app.page.goto('https://backchnnl.app/');
  await app.page.waitForFunction(() => typeof globalThis.verifyXPost === 'function');
  const cases = await app.page.evaluate(async () => {
    const post = 'https://twitter.com/alice/status/101';
    const article = 'https://example.org/story';
    const base = {type: 'rich', url: post, author_url: 'https://x.com/alice',
      html: '<blockquote class="twitter-tweet"><p>Public text</p><a href="' + post + '">Date</a></blockquote>'};
    const verify = async (syndicationStatus, syndication, embed) => {
      let embedRequests = 0;
      GM.xmlHttpRequest = options => {
        const useEmbed = options.url.startsWith('https://publish.x.com/');
        if (useEmbed) embedRequests++;
        options.onload({status: useEmbed ? 200 : syndicationStatus, responseText: JSON.stringify(useEmbed ? embed : syndication)});
      };
      return {post: await globalThis.verifyXPost('101', 'alice'), embedRequests};
    };
    return [
      await verify(200, {}, {...base, url: post.replace('101', '102')}),
      await verify(200, {}, {...base, author_url: 'https://twitter.com/mallory'}),
      await verify(200, {}, {...base, html: base.html.replace(post, post.replace('/101', '/102'))}),
      await verify(200, {}, {...base, html: base.html.replace('</blockquote>', '<a href="' + article + '">Off-topic link</a></blockquote>')}),
      await verify(200, {__typename: 'TweetTombstone'}, base),
      await verify(200, {__typename: 'TweetUnavailable'}, base),
      await verify(200, {id_str: '101', text: 'Restricted post', user: {screen_name: 'alice', protected: true}}, base),
      await verify(403, {}, base),
      await verify(404, {}, base),
      await verify(429, {}, base),
    ];
  });
  assert.deepEqual(cases.slice(0, 3), Array(3).fill({post: null, embedRequests: 1}));
  assert.deepEqual(cases[3], {post: {text: 'Public text', links: [], parentId: null}, embedRequests: 1});
  assert.deepEqual(cases.slice(4), Array(6).fill({post: null, embedRequests: 0}));
});

test('X verification finishes when a manager never calls its request callbacks', {timeout:30000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('const X_REQUEST_TIMEOUT_MS = 3000;', 'const X_REQUEST_TIMEOUT_MS = 60;');
  source=source.replace('init().catch(console.error);', 'globalThis.__xTimeoutTest = { xResolvedLink, xPublicPost };');
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true},updateCheck:false}});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(globalThis.__xTimeoutTest));
    const result=await app.page.evaluate(async()=>{
      GM.xmlHttpRequest=()=>({abort(){}});
      return Promise.race([
        Promise.all([__xTimeoutTest.xResolvedLink('https://t.co/example','https://example.com/article'),__xTimeoutTest.xPublicPost('101','alice')]),
        new Promise(resolve=>setTimeout(()=>resolve('hung'),500)),
      ]);
    });
    assert.deepEqual(result,[null,null],'a timed-out redirect has an unknown destination');
  } finally {await app.browser.close()}
});

test('turning X off while verification is pending prevents the helper publishing posts', {timeout:45000}, async()=>{
  const script=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const source=script.replace('init().catch(console.error);', `if (location.hostname === "x.com") { const original=GM.setValue; GM.setValue=async (key,value)=>{ if (/^HNewhere:bridge_result:[a-f0-9]{32}$/.test(key)) await original("test:x-publication",value); return original(key,value); }; } init().catch(console.error);`);
  const article=STORIES[0].url;
  const app=await launchApp({source,sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false},responses:[{match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),delay:900,status:200,json:{id_str:'101',user:{screen_name:'alice'}}}]});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)}));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    assert(await waitFor(()=>app.requests.some(r=>r.url.startsWith('https://cdn.syndication.twimg.com/')),10000),'verification reached the public-post request');
    const settings=app.store.get('HNewhere:settings');app.store.set('HNewhere:settings',{...settings,sources:{...settings.sources,x:false}});
    await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor({timeout:15000});
    assert.equal(app.store.has('test:x-publication'),false,'the disabled source must not publish the collected post');
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id="x:101"]').count(),0);
  } finally {await app.browser.close()}
});

test('X post identities reject insecure or credential-bearing permalinks', {timeout:30000}, async()=>{
  const source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const regions=[...source.matchAll(/\/\/ #region hnewhere-test-export([\s\S]*?)\/\/ #endregion hnewhere-test-export/g)].map(m=>m[1]);
  const browser=await browserType.launch();
  try{
    const page=await browser.newPage();
    const result=await page.evaluate(code=>{
      const api=new Function(code+'\nreturn { xCollective };')();
      const post={id:'101',author:'alice',text:'post',createdAt:1,parentId:null};
      return ['http://x.com/alice/status/101','https://user:pass@x.com/alice/status/101','https://evil.example/alice/status/101'].map(permalink=>api.xCollective('https://example.com/a',[{...post,permalink}]));
    },regions.join('\n'));
    assert.deepEqual(result,[null,null,null]);
  }finally{await browser.close()}
});

test('X displays the public post text instead of unverified search-card text', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const app=await launchApp({sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false},responses:[{match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{id_str:'101',user:{screen_name:'alice'},text:'The verified public text',entities:{urls:[{expanded_url:article}]}}}]});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)}));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    const comment=app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
    await comment.waitFor({timeout:20000});
    assert.match(await comment.innerText(),/The verified public text/);
    assert.doesNotMatch(await comment.innerText(),/A public post about this article/);
  } finally {await app.browser.close()}
});

test('X is discovered in the article sidebar and refreshed by Sync', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const response={match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{id_str:'101',user:{screen_name:'alice'},text:'First public post',entities:{urls:[{expanded_url:article}]}}};
  const app=await launchApp({appHost:new URL(article).hostname,sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},autoOpenSidebar:true,updateCheck:false},responses:[response]});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)}));
  try {
    await app.page.goto(article);
    const comment=app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
    await comment.waitFor({timeout:20000});
    assert.match(await comment.innerText(),/First public post/);
    response.json.text='Updated public post';
    await app.page.locator('#browse-home-sync').click();
    assert(await waitFor(async()=>/Updated public post/.test(await comment.innerText().catch(()=>'')),15000),'Sync refreshes the X post');
    assert.equal(await comment.count(),1,'refresh does not duplicate a post');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('X search finishes when the manager never resolves opening a tab', {timeout:30000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('const X_SEARCH_WAIT_MS = 18000;', 'const X_SEARCH_WAIT_MS = 100;');
  source=source.replace('init().catch(console.error);', 'globalThis.__xOpenTest = { xSearchWindow };');
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true,x:true},updateCheck:false}});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(globalThis.__xOpenTest));
    const result=await app.page.evaluate(async()=>{
      GM.openInTab=()=>new Promise(()=>{});
      return Promise.race([
        __xOpenTest.xSearchWindow('https://example.com/article'),
        new Promise(resolve=>setTimeout(()=>resolve('hung'),2000)),
      ]);
    });
    assert.equal(result.status,'unavailable','a stalled tab open must not hang discovery');
  } finally {await app.browser.close()}
});

test('X resolves shortened links but rejects a different destination', {timeout:30000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);', 'globalThis.__xLinkTest = { xResolvedLink };');
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true},updateCheck:false},responses:[{match:url=>url==='https://t.co/example',status:200,text:'<meta http-equiv="refresh" content="0; URL=https://example.com/article?story=1">'}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(globalThis.__xLinkTest));
    const result=await app.page.evaluate(async()=>Promise.all([
      __xLinkTest.xResolvedLink('https://t.co/example','https://example.com/article?story=1'),
      __xLinkTest.xResolvedLink('https://t.co/example','https://example.com/article?story=2'),
      __xLinkTest.xResolvedLink('https://evil.example/example','https://example.com/article?story=1'),
      __xLinkTest.xResolvedLink('http://t.co/example','https://example.com/article?story=1'),
      __xLinkTest.xResolvedLink('https://example.com:8443/article?story=1','https://example.com/article?story=1'),
    ]));
    assert.deepEqual(result,[true,false,false,true,false]);
  } finally {await app.browser.close()}
});

test('a failed X refresh quietly keeps the previously displayed post', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const showSearch=Promise.withResolvers();
  const finishFirstWrite=Promise.withResolvers();
  const slowSets={prefix:'HNewhere:thread_cache:x:',armed:true,wait:finishFirstWrite.promise};
  const response={match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{id_str:'101',user:{screen_name:'alice'},text:'Previously displayed post',entities:{urls:[{expanded_url:article}]}}};
  const app=await launchApp({appHost:new URL(article).hostname,sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},autoOpenSidebar:true,updateCheck:false},responses:[response],slowSets});
  try {
    await app.context.route('https://x.com/**',async route=>{
      await showSearch.promise;
      await route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)});
    });
    await app.page.goto(article);
    const sync=app.page.locator('#browse-home-sync');
    await sync.waitFor({timeout:10000});
    showSearch.resolve();
    const comment=app.page.locator('#comments-content .comment[data-comment-id="x:101"]');
    await comment.waitFor({timeout:20000});
    assert(await waitFor(()=>!slowSets.armed),'the first X snapshot is still being saved');
    assert(await app.page.locator('#comment-sort').isDisabled(),'the sidebar is still rendering the first X discussion');
    assert.match(await comment.innerText(),/Previously displayed post/);
    const verificationCount=()=>app.requests.filter(({url})=>response.match(url)).length;
    const before=verificationCount();
    response.status=503;
    await sync.click();
    assert(await waitFor(()=>verificationCount()>before,10000),'Sync attempts X verification with the mocked 503');
    finishFirstWrite.resolve();
    assert(await waitFor(async()=>await sync.getAttribute('aria-busy')!=='true',15000),'Sync finishes after the failed verification');
    assert.equal(await app.page.locator('#comments-content .x-source-notice').count(),0,'a partial refresh does not add a search diagnostic');
    const [text]=await comment.allInnerTexts();
    assert.match(text ?? '',/Previously displayed post/,'the existing discussion remains readable');
  } finally {
    showSearch.resolve();
    finishFirstWrite.resolve();
    await app.browser.close();
  }
});

test('an X login redirect reports that sign-in is needed', {timeout:30000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);', 'globalThis.__xLoginTest = { dispatchXSearchWindow, stageBridgePayload, normalizeURL };');
  const nonce='0123456789abcdef0123456789abcdef';
  const app=await launchApp({source,appHost:'x.com',sharedStore:true,settings:{sources:{hn:true,x:true},updateCheck:false}});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>Sign in</body></html>'}));
  try {
    await app.page.goto('https://x.com/login#backchannel_x_search=1&nonce='+nonce);
    await app.page.waitForFunction(()=>Boolean(globalThis.__xLoginTest));
    await app.page.evaluate(async(nonce)=>{
      const target='https://example.com/article';
      window.close=()=>{};
      await __xLoginTest.stageBridgePayload(nonce,{kind:'x-search',nonce,target,query:'url:'+__xLoginTest.normalizeURL(target),expires:Date.now()+10000});
      await __xLoginTest.dispatchXSearchWindow();
    },nonce);
    assert.equal(app.store.get('HNewhere:bridge_result:'+nonce)?.status,'signin');
  } finally {await app.browser.close()}
});

test('X search cards pointing to other articles are a completed empty lookup', {timeout:30000}, async t=>{
  const script=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const source=script.replace('init().catch(console.error);', 'window.__checkX = async url => {const x=getSource("x");return [(await x.discover(url)).length,x.discoveryStatus(url)]}; init().catch(console.error);');
  const app=await launchApp({source,sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false}});
  t.after(()=>app.browser.close());
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML('https://example.com/different')}));
  await app.page.goto('https://backchnnl.app/');
  await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
  assert.deepEqual(await app.page.evaluate(()=>window.__checkX('https://murugappan.com/long-live-annas-archive/')),[0,'empty']);
});

test('X rejects a search card when the public post no longer links the article', {timeout:45000}, async()=>{
  const article=STORIES[0].url;
  const app=await launchApp({sharedStore:true,tabs:true,topHosts:['x.com'],settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false},responses:[{match:url=>url.startsWith('https://cdn.syndication.twimg.com/'),status:200,json:{id_str:'101',user:{screen_name:'alice'},text:'Edited post',entities:{urls:[{expanded_url:'https://example.com/other'}]}}}]});
  await app.context.route('https://x.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:xSearchHTML(article)}));
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().click();
    await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id="x:101"]').count(),0);
    await readerCheckFinished(app);
    assert.equal(await app.page.locator('#comments-content .x-source-notice').count(),0,'an unrelated result is quietly omitted');
  } finally {await app.browser.close()}
});

test('a failed X search uses the normal empty state when no source finds a discussion', {timeout:30000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);', 'if (location.hostname === "unknown.example.com") GM.openInTab = async () => null; init().catch(console.error);');
  const app=await launchApp({source,appHost:'unknown.example.com',sharedStore:true,tabs:true,settings:{sources:{hn:true,x:true},frontPageMode:'sources',updateCheck:false}});
  await app.context.route('https://unknown.example.com/article',route=>route.fulfill({status:200,contentType:'text/html',body:'<html><head><title>No matches</title></head><body>test</body></html>'}));
  try {
    await app.page.goto('https://unknown.example.com/article');
    await app.page.locator('#hn-submit-button').click({timeout:15000});
    assert(await waitFor(async()=>await app.page.locator('#comments-content .no-discussion').count()===1,5000));
    assert.match(await app.page.locator('#comments-content .no-discussion').textContent(),/No discussion found for this page yet/);
    assert.equal(await app.page.locator('#comments-content .x-source-notice').count(),0);
  } finally {await app.browser.close()}
});
