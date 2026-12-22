import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {launchApp, STORIES, waitFor} from './harness.mjs';

async function redditTransport(reply) {
  const full=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const boot=full.lastIndexOf('\n\tif (isSidebarSettingsPage) {');
  assert(boot>0);
  const source = full.slice(0, boot) + `
    requestWithMeta = async url => fixtureRequest(url);
    return {
      reddit: getSource("reddit"),
      lobsters: getSource("lobsters"),
      captureSnapshot(stories) {
        const fetchedAt = Date.now();
        for (const story of stories) threadCache.set(story.key, {at: fetchedAt});
        rememberRedditPage(stories, stories.map(() => ({empty: false})), {connected: true, created: fetchedAt});
        return redditPageRefreshes.get(openPageKey());
      },
    };
  })();`;
  const storage=new Map(),requests=[];
  const context=vm.createContext({
    GM:{info:{scriptHandler:'Tampermonkey'},getValue:async(key,fallback)=>storage.get(key)??fallback,
      setValue:async(key,value)=>storage.set(key,value)},
    URL,URLSearchParams,crypto,console,setTimeout,clearTimeout,setInterval,clearInterval,location:new URL('https://backchnnl.app/'),
    document:{querySelector(){return null;}},addEventListener(){},removeEventListener(){},
    fixtureRequest(address){const url=new URL(address);requests.push(url);return reply(url);},
  });
  vm.runInContext('window=top=self=globalThis',context);
  return {...vm.runInContext(source,context),requests};
}

test('the Cyberattacks citation finds the Reddit thread with an HTML-escaped AP address', async () => {
  const article = 'https://apnews.com/article/unemployment-systems-offline-cyberattacks-ai-states-f1b7a062c2e6266ad4f1fb999c92f292';
  const post = {id: '1yinlu1', title: 'Unemployment systems offline', subreddit: 'news', num_comments: 8,
    url: article + '?utm_source=app&amp;utm_medium=iOS_share&amp;utm_campaign=copy_link',
    permalink: '/r/news/comments/1yinlu1/article/'};
  const {reddit} = await redditTransport(() => ({ok: true, status: 200, json: {data: {children: [{kind: 't3', data: post}]}}}));
  const hits = await reddit.discover(article);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].key, 'reddit:1yinlu1');
  assert.equal(hits[0].articleURL, article + '?utm_source=app&utm_medium=iOS_share&utm_campaign=copy_link');
  const known = await reddit.recover({id: post.id, url: article});
  assert.equal(known[0]?.key, hits[0].key);
  assert.equal((await reddit.discover(article + '?edition=other')).length, 0);
});

test('Reddit checks the exact publisher path first and preserves meaningful query values', async()=>{
  const publisher='https://www.psypost.org/new-psychology-research-on-609000-people-challenges-the-idea-that-women-are-more-emotionally-intelligent-across-the-board';
  const {reddit,requests}=await redditTransport(()=>({ok:true,status:200,json:{data:{children:[]}}}));
  await reddit.discover(publisher+'/?part=one%26two&utm_source=campaign#highlight');
  const info=requests.filter(url=>url.pathname==='/api/info.json');
  assert.deepEqual(info.map(url=>url.searchParams.get('url')),[publisher+'/?part=one%26two',publisher+'?part=one%26two']);
  assert.equal(requests.find(url=>url.pathname==='/search.json').searchParams.get('q'),'url:'+publisher+'?part=one%26two');
});

test('a missing Lobsters domain and empty Reddit listings leave the article without a source', async()=>{
  const article='https://murugappan.com/long-live-annas-archive/';
  const {lobsters,reddit}=await redditTransport(url=>{
    if (url.hostname==='lobste.rs') {
      assert.equal(url.pathname,'/domains/murugappan.com.json');
      return {ok:false,status:404};
    }
    if (url.pathname==='/search.json') return {ok:false,status:503};
    return {ok:true,status:200,json:{kind:'Listing',data:{children:[]}}};
  });
  assert.equal((await reddit.discover(article)).length,0);
  assert.equal((await lobsters.discover(article)).length,0);
  for (const status of [403,429,500]) {
    const failed=await redditTransport(()=>({ok:false,status}));
    await assert.rejects(failed.lobsters.discover(article), /Source response unavailable/);
  }
});

test('Reddit distinguishes two empty URL lookups from a denied URL lookup', async()=>{
  for (const denyAt of [1, 2, 3]) {
    let count = 0;
    const {reddit} = await redditTransport(() => ++count === denyAt
      ? {ok:false, status:403, json:{error:403}}
      : {ok:true, status:200, json:{kind:'Listing', data:{children:[]}}});
    const lookup = reddit.discover('https://journal.example.org/article');
    if (denyAt === 3) assert.equal((await lookup).length, 0);
    else await assert.rejects(lookup, /403/);
    assert.equal(count, denyAt);
  }
});

test('Reddit refuses a known thread without an alternate content request', async()=>{
  const {reddit,requests}=await redditTransport(url=>url.hostname==='www.reddit.com'
    ? {ok:false,status:403,json:{message:'Forbidden',error:403}} : {ok:true,status:200,json:{data:[]}});
  const thread=await reddit.loadThread({id:'1yipryx',key:'reddit:1yipryx',commentCount:745});
  assert.equal(thread.rootKeys.length,0);
  assert.deepEqual(requests.map(url=>url.hostname+url.pathname),['www.reddit.com/comments/1yipryx.json']);
});

test('the browser Reddit reader keeps valid replies around malformed rows', async () => {
  const id = 'abc';
  const reply = (id, extra = {}) => ({kind: 't1', data: {id, link_id: 't3_abc', parent_id: 't3_abc', body: 'Public comment', ...extra}});
  const nested = reply('nested', {parent_id: 't1_first'});
  const first = reply('first', {replies: {data: {children: [null, nested]}}});
  const second = reply('second', {replies: {data: {children: {invalid: 1}}}});
  const wrong = reply('wrong', {link_id: 't3_def'});
  const listing = (...children) => ({kind: 'Listing', data: {children}});
  const {reddit, requests} = await redditTransport(() => ({ok: true, status: 200, json: [
    listing({kind: 't3', data: {id}}), listing(first, null, {kind: 'more', data: {children: 'invalid'}}, wrong, second),
  ]}));
  const thread = await reddit.loadThread({id, key: 'reddit:' + id, commentCount: 3});
  assert.deepEqual([...thread.rootKeys], ['reddit:first', 'reddit:second']);
  assert.deepEqual([...(await thread.getComment('reddit:first')).replyKeys], ['reddit:nested']);
  assert.equal(thread.rootMore, null);
  assert.equal(requests.length, 1);
});

test('a published Reddit permalink requests the documented community comment listing once', async () => {
  const id = '1yie9x2';
  const path = '/r/psychology/comments/' + id;
  const permalink = 'https://www.reddit.com' + path + '/new_psychology_research_on_609000_people/';
  const listing = (...children) => ({kind: 'Listing', data: {children}});
  const post = {kind: 't3', data: {id}};
  const comment = {kind: 't1', data: {id: 'note', link_id: 't3_' + id, parent_id: 't3_' + id, body: 'Public comment'}};
  for (const status of [200, 403]) {
    const {reddit, requests} = await redditTransport(url => {
      assert.equal(url.origin, 'https://www.reddit.com');
      assert.equal(url.pathname, path + '.json');
      return {ok: status === 200, status, json: status === 200 ? [listing(post), listing(comment)] : {error: 403}};
    });
    const thread = await reddit.loadThread({key: 'reddit:' + id, id, permalink, commentCount: 1});
    assert.deepEqual([...thread.rootKeys], status === 200 ? ['reddit:note'] : []);
    assert.equal(requests.length, 1);
  }
});

test('cached generic Reddit links use the community saved with the discussion', async () => {
  const id = '1yipryx';
  const permalink = 'https://www.reddit.com/comments/' + id;
  for (const [label, prefix] of [['r/science', '/r/science'], ['r/science/other', '']]) {
    const {reddit, requests} = await redditTransport(() => ({ok: false, status: 403, json: {error: 403}}));
    await reddit.loadThread({source: 'reddit', key: 'reddit:' + id, id, label, permalink, commentCount: 745});
    assert.deepEqual(requests.map(url => url.pathname), [prefix + '/comments/' + id + '.json']);
  }
});

test('a Safari discussion snapshot keeps only matching canonical Reddit permalinks', async () => {
  const {captureSnapshot} = await redditTransport(() => { throw Error('Unexpected network request'); });
  const origin = 'https://www.reddit.com';
  const snapshot = captureSnapshot([
    {source: 'reddit', key: 'reddit:abc', id: 'abc', permalink: origin + '/comments/abc/', label: 'r/science'},
    {source: 'reddit', key: 'reddit:def', id: 'def', permalink: origin + '/r/psychology/comments/def/article/'},
    {source: 'reddit', key: 'reddit:ghi', id: 'ghi', permalink: origin + '/r/science/comments/abc/'},
  ]);
  assert.deepEqual([...snapshot.keys], ['reddit:abc', 'reddit:def', 'reddit:ghi']);
  assert.deepEqual({...snapshot.permalinks}, {
    'reddit:abc': origin + '/r/science/comments/abc/',
    'reddit:def': origin + '/r/psychology/comments/def/article/',
  });
});

for (const [scenario, title] of [
  ['public', 'Sidebar makes its rendered Reddit discussion available to the native reader'],
  ['private', 'Sidebar does not share an article association for a private Reddit discussion'],
  ['signed-out', 'Sidebar does not share an article association after Reddit sign-out'],
]) test(title, {timeout:15000}, async () => {
  const article = STORIES[0].url;
  const articleKey = 'HNewhere:reddit_page_cache:framed.example.com/gc';
  const id = 'sidebar1';
  const key = `reddit:${id}`;
  const threadKey = `HNewhere:thread_cache:${key}`;
  const permalink = `/r/news/comments/${id}/article/`;
  const post = {id, url: article, title: STORIES[0].title, subreddit: 'news', subreddit_type: scenario === 'private' ? 'private' : 'public', permalink, num_comments: 1};
  const comment = {kind: 't1', data: {id: 'sidebarcomment', body: 'A Reddit reply', author: 'reader', parent_id: `t3_${id}`, link_id: `t3_${id}`, created_utc: 1, replies: ''}};
  const listing = {data: {children: [{kind: 't3', data: post}]}};
  const pending = Promise.withResolvers();
  const slowSets = {prefix: threadKey, armed: scenario === 'signed-out', wait: pending.promise};
  const app = await launchApp({sharedStore: true, topHosts: [new URL(article).hostname], handler: 'Tampermonkey', slowSets,
    settings: {sources: {hn: false, reddit: true}, autoOpenSidebar: true, sourceRefreshMinutes: 0, updateCheck: false}, responses: [
      {match: url => new URL(url).pathname === '/api/info.json', json: listing},
      {match: url => new URL(url).pathname === '/search.json', json: {data: {children: []}}},
      {match: url => new URL(url).pathname === `/r/news/comments/${id}.json`, json: [listing, {data: {children: [comment]}}]},
    ]});
  try {
    await app.page.goto(article);
    await app.page.getByText('A Reddit reply', {exact: true}).waitFor({timeout: 8000});
    if (scenario === 'signed-out') {
      assert(await waitFor(() => !slowSets.armed, 3000), 'sign-out occurs while the old thread write is still pending');
      app.store.set('HNewhere:source_account:reddit', 'signed-out');
      pending.resolve();
    }
    assert(await waitFor(() => app.store.has(threadKey), 3000), 'Sidebar stores the rendered replies');
    assert(await waitFor(() => app.store.get('HNewhere:seen_comments')?.[key], 2000), 'Sidebar finishes processing the discussion');
    const snapshot = app.store.get(articleKey);
    if (scenario === 'public') {
      assert(snapshot, 'Sidebar also stores the article-to-thread association');
      assert.deepEqual(snapshot.keys, [key]);
      assert.deepEqual(snapshot.permalinks, {[key]: `https://www.reddit.com${permalink}`});
      assert.equal(snapshot.since, app.store.get(threadKey).at);
      assert.equal(snapshot.token, undefined, 'the native association does not qualify as a signed-in browser refresh');
    } else {
      assert.equal(snapshot, undefined, 'Sidebar keeps the article-to-thread association private');
    }
    assert.deepEqual(app.errors, []);
  } finally { pending.resolve(); await app.browser.close(); }
});

test('Reddit article discovery stops on an access denial or a sign-in page', async () => {
  const article = 'https://journal.example.org/article';
  for (const denied of [
    {status: 403, json: {}}, {status: 401, json: {error: 401}},
    {status: 200, contentType: 'text/html', json: null}, {status: 0, type: 'opaqueredirect', json: null},
  ]) {
    const {reddit, requests} = await redditTransport(() => ({ok: false, ...denied}));
    await assert.rejects(reddit.discover(article), /Reddit/);
    assert.deepEqual(requests.map(url => url.hostname + url.pathname), ['www.reddit.com/api/info.json']);
  }
});

test('the Reddit reader stops discovery when its source session is refused', {timeout: 15000}, async t => {
  const source = (await readFile(new URL('../../HNewhere.user.js', import.meta.url), 'utf8'))
    .replace('init().catch(console.error);', `window.__checkDiscussion = async () => {
      await loadSettings();
      return runRedditReadAction(() => getSource("reddit").discover("https://publisher.example/article"));
    };
    if (location.hostname === "www.reddit.com") init().catch(console.error);`);
  const app = await launchApp({source, sharedStore: true, handler: 'Userscripts', tabs: true, topHosts: ['www.reddit.com'],
    settings: {sources: {reddit: true}, updateCheck: false}});
  t.after(() => app.browser.close());
  const paths = [];
  await app.context.route('https://www.reddit.com/**', route => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    return path === '/' ? route.fulfill({contentType: 'text/html', body: '<title>Reddit</title>'})
      : route.fulfill({status: 403, contentType: 'application/json', body: '{"error":403}'});
  });
  await app.page.goto('https://backchnnl.app/');
  await app.page.waitForFunction(() => Boolean(window.__checkDiscussion));
  const outcome = await app.page.evaluate(async () => {
    try { await window.__checkDiscussion(); return 'ok'; } catch (error) { return error.message; }
  });
  assert.deepEqual(paths.filter(path => path !== '/'), ['/api/me.json']);
  assert.equal(app.requests.filter(({url}) => url.includes('photon-reddit.com')).length, 0);
  assert.match(outcome, /403/);
});

test('Reddit comments use the post ID when saved metadata has a missing or mismatched permalink', async t=>{
  const source=(await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8'))
    .replace('init().catch(console.error);','globalThis.__redditSource = getSource("reddit");');
  const id='1yhovt7',commentId='example';
  const root={kind:'t3',data:{id,subreddit_type:'public'}};
  const comment={kind:'t1',data:{id:commentId,body:'Available public reply',author:'reader',parent_id:'t3_'+id,link_id:'t3_'+id}};
  const listing=child=>({kind:'Listing',data:{children:[child]}});
  const app=await launchApp({source,handler:'Tampermonkey',settings:{sources:{reddit:true},updateCheck:false},responses:[
    {match:url=>new URL(url).pathname==='/comments/'+id+'.json',json:[listing(root),listing(comment)]},
    {match:url=>new URL(url).hostname==='www.reddit.com',status:403,json:{reason:'private'}},
  ]});
  t.after(()=>app.browser.close());
  await app.page.goto('https://backchnnl.app/');
  await app.page.waitForFunction(()=>Boolean(window.__redditSource));
  for(const permalink of ['https://www.reddit.com','https://www.reddit.com/r/topic/comments/wrong/wrong/']) {
    const keys=await app.page.evaluate(async({id,permalink})=>{
      const thread=await __redditSource.loadThread({id,key:'reddit:'+id,permalink,commentCount:1});
      return thread.rootKeys;
    },{id,permalink});
    assert.deepEqual(keys,['reddit:'+commentId]);
  }
  assert.deepEqual(app.requests.filter(({url})=>new URL(url).hostname==='www.reddit.com').map(({url})=>new URL(url).pathname),
    ['/comments/'+id+'.json','/comments/'+id+'.json']);
});

for (const commentsAvailable of [true,false]) test(`a known large Reddit discussion is ${commentsAvailable?'loaded':'reported unavailable'} when its metadata lookup fails`, {timeout:45000}, async()=>{
  const url=STORIES[0].url,id='large123',now=Math.floor(Date.now()/1000);
  const post={id,url,title:STORIES[0].title,author:'reader',subreddit:'news',subreddit_name_prefixed:'r/news',permalink:`/r/news/comments/${id}/article/`,num_comments:4028,created_utc:now-3600,score:100};
  const redditStory={source:'reddit',id,url,title:post.title,by:post.author,score:post.score,time:post.created_utc,descendants:post.num_comments,site:'r/news',permalink:'https://www.reddit.com'+post.permalink};
  const hnStory={source:'hn',id:String(STORIES[0].id),url,title:STORIES[0].title,by:STORIES[0].by,score:STORIES[0].points,time:STORIES[0].time,descendants:STORIES[0].comments};
  const cache={timestamp:Date.now(),rows:[{story:redditStory,also:[hnStory]}],sources:['hn','reddit'],topics:[]};
  const app=await launchApp({sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',sourceRefreshMinutes:0,updateCheck:false},values:{'HNewhere:reddit_read_window_notice':2,'HNewhere:frontpage_cache:hn,reddit':cache}});
  const paths=[];
  await app.context.route('https://www.reddit.com/**',async route=>{
    const request=new URL(route.request().url()),path=request.pathname;paths.push(path+request.search);
    if(path==='/')return route.fulfill({status:200,contentType:'text/html',body:'<title>Reddit fixture</title>'});
    if(path==='/api/me.json')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:{name:'fixture'}})});
    if(path==='/api/info.json' && request.searchParams.has('id'))return route.fulfill({status:403,contentType:'application/json',body:'{"reason":"private"}'});
    if(path.includes('/comments/')) {
      if(!commentsAvailable)return route.fulfill({status:403,contentType:'application/json',body:'{"reason":"private"}'});
      const comment={kind:'t1',data:{id:'knowncomment',body:'A comment from the known Reddit discussion',author:'reader',parent_id:'t3_'+id,link_id:'t3_'+id,created_utc:now-60,replies:''}};
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{data:{children:[{kind:'t3',data:post}]}},{data:{children:[comment]}}])});
    }
    return route.fulfill({status:200,contentType:'application/json',body:'{"data":{"children":[]}}'});
  });
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:post.title}).first().click();
    assert(await waitFor(async()=>await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]').count()>0,20000),'another source remains available');
    assert(await waitFor(async()=>await app.page.locator('#app-discussion-meta .app-sources-sync').count()>0 && await app.page.locator('#app-discussion-meta .app-sources-sync').getAttribute('aria-busy')!=='true',20000),'all source checks settle after the first comments appear');
    const disclosure=app.page.locator('#app-discussion-meta .page-header-disclosure');
    await disclosure.click();
    const menu=app.page.locator('#app-discussion-meta .source-menu');
    const entry=menu.locator('.source-menu-row').filter({has:menu.page().locator('[data-discussion-key="reddit:'+id+'"]')});
    assert.equal(await entry.count(),1,'the known Reddit discussion appears once');
    assert.equal(await entry.locator('.choice-label').textContent(),'Reddit');
    assert.equal(await entry.locator('.source-menu-count').textContent(),'4028');
    assert.match(await entry.locator('.discussion-thread-link').getAttribute('href'),/\/r\/news\/comments\/large123\//);
    assert.equal(await menu.locator('.source-failures [data-discussion-key="reddit:'+id+'"]').count(),commentsAvailable?0:1);
    assert(paths.some(path=>path.includes('/comments/large123.json')),'the actual Reddit thread was attempted');
    if(commentsAvailable) {
      assert(await waitFor(async()=>await app.page.locator('#comments-content .comment[data-comment-id="reddit:knowncomment"]').count()===1,10000),'the available Reddit comment appears');
      assert.equal(await menu.locator('.discussion-source-status').count(),0,'a smaller response does not add a load diagnostic');
      assert.doesNotMatch(await menu.innerText(),/\d+ loaded/i,'only the reported comment total is shown');
    }
    else assert.equal(await menu.locator('.discussion-source-status').count(),0,'an unavailable thread does not add a load diagnostic');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('a known Reddit fallback only accepts the matching safe discussion URL', {timeout:15000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);','globalThis.__redditFeedFallback = redditDiscussionFromFeed;');
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true},updateCheck:false}});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(window.__redditFeedFallback));
    const result=await app.page.evaluate(()=>{
      const story={id:'large123',url:'https://example.com/article',permalink:'https://www.reddit.com/r/news/comments/large123/article/',descendants:4028,site:'r/news'};
      return [story,{...story,permalink:'https://www.reddit.com/r/news/comments/other/article/'},{...story,permalink:'https://evil.example/r/news/comments/large123/article/'},{...story,permalink:'https://www.reddit.com/r/news/comments/large123/article/?x=1'},{...story,url:'https://user:pass@example.com/article'}].map(item=>__redditFeedFallback(item));
    });
    assert.equal(result[0]?.key,'reddit:large123');
    assert.equal(result[0]?.commentCount,4028);
    assert.deepEqual(result.slice(1),[null,null,null,null]);
  } finally {await app.browser.close()}
});

test('a successful empty Reddit metadata response does not restore an old feed post', {timeout:15000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);','globalThis.__redditSource = getSource("reddit");');
  const app=await launchApp({source,sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:true,reddit:true},updateCheck:false},responses:[{match:url=>url.startsWith('https://www.reddit.com/api/info.json'),status:200,json:{data:{children:[]}}}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(window.__redditSource));
    const result=await app.page.evaluate(()=>__redditSource.recover({id:'large123',url:'https://example.com/article',permalink:'https://www.reddit.com/r/news/comments/large123/article/',descendants:4028}));
    assert.deepEqual(result,[]);
  } finally {await app.browser.close()}
});

test('Reader does not restore a stale feed post after an authoritative empty Reddit lookup', {timeout:30000}, async()=>{
  const url=STORIES[0].url,id='large123';
  const redditStory={source:'reddit',id,url,title:STORIES[0].title,by:'reader',score:100,time:Math.floor(Date.now()/1000)-3600,descendants:4028,site:'r/news',permalink:`https://www.reddit.com/r/news/comments/${id}/article/`};
  const hnStory={source:'hn',id:String(STORIES[0].id),url,title:STORIES[0].title,by:STORIES[0].by,score:STORIES[0].points,time:STORIES[0].time,descendants:STORIES[0].comments};
  const cache={timestamp:Date.now(),rows:[{story:redditStory,also:[hnStory]}],sources:['hn','reddit'],topics:[]};
  const app=await launchApp({sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',sourceRefreshMinutes:0,updateCheck:false},values:{'HNewhere:reddit_read_window_notice':2,'HNewhere:frontpage_cache:hn,reddit':cache}});
  let lookups=0,threads=0;
  await app.context.route('https://www.reddit.com/**',route=>{
    const request=new URL(route.request().url()),path=request.pathname;
    if(path==='/')return route.fulfill({status:200,contentType:'text/html',body:'<title>Reddit fixture</title>'});
    if(path==='/api/me.json')return route.fulfill({status:200,contentType:'application/json',body:'{"data":{"name":"fixture"}}'});
    if(path==='/api/info.json' && request.searchParams.has('id')) {lookups++;return route.fulfill({status:lookups===1?200:403,contentType:'application/json',body:lookups===1?'{"data":{"children":[]}}':'{"reason":"private"}'});}
    if(path.includes('/comments/'))threads++;
    return route.fulfill({status:200,contentType:'application/json',body:'{"data":{"children":[]}}'});
  });
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:redditStory.title}).first().click();
    assert(await waitFor(async()=>await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]').count()>0,20000));
    assert(await waitFor(async()=>await app.page.locator('#app-discussion-meta .app-sources-sync').count()>0 && await app.page.locator('#app-discussion-meta .app-sources-sync').getAttribute('aria-busy')!=='true',20000));
    await app.page.locator('#app-discussion-meta .page-header-disclosure').click();
    assert.doesNotMatch(await app.page.locator('#app-discussion-meta .source-menu').innerText(),/r\/news/i);
    assert.equal(lookups,1,'Reader does not repeat the already completed metadata lookup');
    assert.equal(threads,0);
  } finally {await app.browser.close()}
});

test('malformed Reddit metadata retains a valid known feed discussion', {timeout:15000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);','globalThis.__redditSource = getSource("reddit");');
  const app=await launchApp({source,sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:true,reddit:true},updateCheck:false},responses:[{match:url=>url.startsWith('https://www.reddit.com/api/info.json'),status:200,json:{}}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(window.__redditSource));
    const result=await app.page.evaluate(()=>__redditSource.recover({id:'large123',url:'https://example.com/article',permalink:'https://www.reddit.com/r/news/comments/large123/article/',descendants:4028}));
    assert.equal(result[0]?.key,'reddit:large123');
  } finally {await app.browser.close()}
});

for (const wrongURL of [false,true]) test(`a matching Reddit metadata item with ${wrongURL?'a different article URL':'missing required fields'} is handled safely`, {timeout:15000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);','globalThis.__redditSource = getSource("reddit");');
  const post=wrongURL?{id:'large123',url:'https://example.com/different',permalink:'/r/news/comments/large123/article/',num_comments:4028}:{id:'large123'};
  const app=await launchApp({source,sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:true,reddit:true},updateCheck:false},responses:[{match:url=>url.startsWith('https://www.reddit.com/api/info.json'),status:200,json:{data:{children:[{kind:'t3',data:post}]}}}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(window.__redditSource));
    const result=await app.page.evaluate(()=>__redditSource.recover({id:'large123',url:'https://example.com/article',permalink:'https://www.reddit.com/r/news/comments/large123/article/',descendants:4028}));
    if(wrongURL)assert.deepEqual(result,[],'a confirmed different destination is not restored');
    else {assert.equal(result[0]?.key,'reddit:large123');assert.equal(result[0]?.permalink,'https://www.reddit.com/r/news/comments/large123/article/');assert.equal(result[0]?.articleURL,'https://example.com/article');}
  } finally {await app.browser.close()}
});

test('a timed-out Reddit metadata lookup retains a valid known feed discussion', {timeout:15000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('const RECOVER_CEILING_MS = 30000;','const RECOVER_CEILING_MS = 200;');
  source=source.replace('init().catch(console.error);','globalThis.__redditRecoveryTest = { recoverAppRowThreads, getSource };');
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true,reddit:true},updateCheck:false}});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(window.__redditRecoveryTest));
    const result=await app.page.evaluate(async()=>{
      __redditRecoveryTest.getSource('reddit').recover=()=>new Promise(()=>{});
      return __redditRecoveryTest.recoverAppRowThreads([{source:'reddit',id:'large123',url:'https://example.com/article',permalink:'https://www.reddit.com/r/news/comments/large123/article/',descendants:4028}],[]);
    });
    assert.equal(result[0]?.key,'reddit:large123');
  } finally {await app.browser.close()}
});

for (const moreMode of ['complete','partial','none']) test(`a short Reddit response with ${moreMode} expandable coverage reports completeness`, {timeout:15000}, async()=>{
  let source=await readFile(new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  source=source.replace('init().catch(console.error);','globalThis.__redditSource = getSource("reddit");');
  const comment={kind:'t1',data:{id:'one',body:'A comment',author:'reader',parent_id:'t3_large123',link_id:'t3_large123',created_utc:1,replies:''}};
  const children=[comment,...(moreMode!=='none'?[{kind:'more',data:{children:['two','three'],count:moreMode==='complete'?4027:2}}]:[])];
  const app=await launchApp({source,sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:true,reddit:true},updateCheck:false},responses:[{match:url=>url.includes('/r/news/comments/large123.json'),status:200,json:[{data:{children:[]}},{data:{children}}]}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.waitForFunction(()=>Boolean(window.__redditSource));
    const result=await app.page.evaluate(async()=>{
      const thread=await __redditSource.loadThread({source:'reddit',key:'reddit:large123',id:'large123',commentCount:4028,permalink:'https://www.reddit.com/r/news/comments/large123/article/'});
      return {incomplete:thread.incomplete,more:thread.rootMore?.ids||[]};
    });
    assert.equal(result.incomplete,moreMode!=='complete');
    assert.deepEqual(result.more,moreMode!=='none'?['two','three']:[]);
  } finally {await app.browser.close()}
});

for (const refused of [0,403,503]) test(`Sync on a discussion checks Reddit again after an access failure (HTTP ${refused||200})`, {timeout:45000}, async()=>{
  const url=STORIES[0].url,id='live1',now=Math.floor(Date.now()/1000);
  const post={id,name:'t3_'+id,url,title:STORIES[0].title,author:'poster',subreddit:'news',subreddit_name_prefixed:'r/news',permalink:`/r/news/comments/${id}/article/`,num_comments:2,created_utc:now-3600,score:40};
  const comment=(cid,body)=>({kind:'t1',data:{id:cid,name:'t1_'+cid,body,author:'reader',parent_id:'t3_'+id,link_id:'t3_'+id,created_utc:now-60,score:5,replies:''}});
  const archived=[comment('archived1','Archived Reddit comment')];
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',updateCheck:false},
    values:{'HNewhere:reddit_tier':{tier:'archive',timestamp:Date.now()}},
    responses:[
      {match:u=>u.startsWith('https://arctic-shift.photon-reddit.com/api/posts/search'),json:{data:[post]}},
      {match:u=>u.startsWith('https://arctic-shift.photon-reddit.com/api/comments'),get json(){return {data:archived}}},
      ...(refused?[{match:u=>u.startsWith('https://www.reddit.com/'),status:refused,json:{message:'Refused'}}]:[]),
      {match:u=>u.startsWith('https://www.reddit.com/api/info.json?url='),json:{data:{children:[{kind:'t3',data:post}]}}},
      {match:u=>u.startsWith('https://www.reddit.com/search.json'),json:{data:{children:[]}}},
      {match:u=>u.startsWith(`https://www.reddit.com/r/news/comments/${id}.json?`),json:[{data:{children:[{kind:'t3',data:post}]}},{data:{children:[comment('fresh1','Live Reddit comment')]}}]},
    ]});
  const live=()=>app.requests.filter(({url})=>url.startsWith('https://www.reddit.com/')).map(({url})=>url);
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    const comments=app.page.locator('#comments-content');
    assert(await waitFor(async()=>/Archived Reddit comment/.test(await comments.innerText().catch(()=>'')),20000),'the held tier reads the archive');
    const before=live().length;
    const sync=app.page.locator('#app-list-sync');
    assert(await waitFor(async()=>await sync.getAttribute('aria-busy')!=='true'&&!await sync.isDisabled(),20000),'checks settle');
    archived.unshift(comment('archived2','Newly archived Reddit comment'));
    await sync.click();
    const asked=await waitFor(()=>live().length>before,8000);
    assert(asked,'Sync asks Reddit again');
    if(refused) {
      assert(await waitFor(async()=>await sync.getAttribute('aria-busy')!=='true'&&!await sync.isDisabled(),20000),'Sync settles');
      const threadRefused=refused===403 && live().slice(before).some(address=>new URL(address).pathname.includes('/comments/'));
      if(threadRefused)assert.doesNotMatch(await comments.innerText(),/Newly archived Reddit comment/,'a denied thread is not fetched again from an alternate');
      else assert.match(await comments.innerText(),/Newly archived Reddit comment/,'Sync still reads the archive');
      assert.equal(app.store.get('HNewhere:reddit_tier')?.tier,'archive','the archive stays held');
    } else {
      assert(await waitFor(async()=>/Live Reddit comment/.test(await comments.innerText().catch(()=>'')),10000),'the live thread replaces the archive');
      assert(await waitFor(()=>app.store.get('HNewhere:reddit_tier')?.tier==='loid',6000),'a successful answer restores access');
    }
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});
