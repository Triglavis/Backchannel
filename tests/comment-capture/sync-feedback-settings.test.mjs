import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openSettings, frontPageHTML,launchApp,STORIES,waitFor} from './harness.mjs';

const script=async()=> (await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8')).replace('const TOAST_BRIEF_MS = 1800;','const TOAST_BRIEF_MS = 300;').replace('const TOAST_DISMISS_MS = 5200;','const TOAST_DISMISS_MS = 300;');

test('Reader starts one automatic sync for a stale feed on arrival', {timeout:15000}, async () => {
  const lastAttemptAt = Date.now() - 6 * 60 * 1000;
  const key = 'HNewhere:frontpage_feed:/hn/front/';
  const feed = 'https://news.ycombinator.com/news';
  const app = await launchApp({sharedStore:true,
    settings:{sources:{hn:true},sourceRefreshMinutes:5,updateCheck:false},
    values:{'HNewhere:app_sidebar_expanded':true,[key]:{timestamp:lastAttemptAt,status:'ok',stories:[{...STORIES[0],source:'hn'}]}},
    responses:[{match:url=>url===feed,delay:1200,text:frontPageHTML(STORIES)}],
  });
  try {
    await app.page.goto('https://backchnnl.app/');
    const sync = app.page.locator('#app-list-sync');
    await sync.waitFor();
    assert(await waitFor(() => app.requests.some(({url})=>url===feed), 3000));
    assert.equal(await sync.getAttribute('aria-busy'), 'true');
    const status = app.page.locator('#app-rail-status');
    await status.waitFor({timeout: 1000});
    assert.equal(await status.locator('.toast-glimmer').textContent(), 'Refreshing feeds…');
    const progress = await status.boundingBox();
    const brand = await app.page.locator('#app-rail-brand').boundingBox();
    const settings = await app.page.locator('#settings-toggle').boundingBox();
    assert(progress.width > 100 && progress.y + progress.height <= brand.y);
    assert.equal(brand.y + brand.height / 2, settings.y + settings.height / 2);
    assert(brand.x + brand.width < settings.x);
    assert(await waitFor(() => app.store.get(key)?.lastSuccessAt > lastAttemptAt, 4000));
    assert(await waitFor(async () => (await sync.getAttribute('aria-busy')) !== 'true', 4000));
    await status.waitFor({state:'hidden',timeout:1000});
    assert.deepEqual(await app.page.locator('#app-rail-brand').boundingBox(), brand);
    await app.page.reload();
    await app.page.locator('#app-list-sync').waitFor();
    assert.equal(app.requests.filter(({url})=>url===feed).length, 1);
  } finally {await app.browser.close();}
});

const phone={hasTouch:true,viewport:{width:390,height:844}};
const hnURL='https://news.ycombinator.com/news';
const hnKey='HNewhere:frontpage_feed:/hn/front/';
const redditKey='HNewhere:frontpage_feed:/reddit/front/';
const notices={'HNewhere:reddit_read_window_notice':2};
const redditRefreshKey='HNewhere:reddit_shared_refresh';

async function syncResult(app, selector = '#toast'){
  const status = app.page.locator(selector);
  assert(await waitFor(async () => ['Synced','Partial sync'].includes(await status.textContent()), 6000));
  return status.textContent();
}

for (const tabs of [false, true]) test(`automatic Reader Sync skips Reddit ${tabs ? 'until approval' : 'without manager tabs'}`, {timeout:20000}, async () => {
  const now = Date.now();
  const stale = now - 61 * 60_000;
  const savedReddit = {timestamp: stale, lastAttemptAt: stale, status: 'ok', stories: [
    {...STORIES[5], source: 'reddit', url: 'https://framed.example.com/post/91', title: 'Saved Reddit article'},
  ]};
  const app = await launchApp({
    sharedStore: true, handler: 'Userscripts', tabs, topHosts: ['www.reddit.com'],
    settings: {sources: {hn: true, reddit: true}, sourceRefreshMinutes: 60, updateCheck: false},
    values: {
      ...(!tabs && notices),
      [hnKey]: {timestamp: stale, status: 'ok', stories: [{...STORIES[0], source: 'hn'}]},
      [redditKey]: savedReddit,
    },
  });
  const {page, context, store} = app;
  const redditPaths = [];
  await context.route('https://www.reddit.com/**', route => {
    const path = new URL(route.request().url()).pathname;
    redditPaths.push(path);
    if (path === '/') return route.fulfill({contentType: 'text/html', body: '<title>Reddit fixture</title>'});
    return route.fulfill({json: path === '/api/me.json' ? {data: {name: 'fixture'}} : {data: {children: []}}});
  });
  try {
    await page.clock.install({time: now});
    await page.goto('https://backchnnl.app/');
    const notice = page.locator('#reddit-read-modal');
    if (tabs) await notice.waitFor();
    await page.locator('#app-list-body').getByRole('link', {name: 'Saved Reddit article', exact: true}).waitFor({timeout:5000});
    assert(await waitFor(() => store.get(hnKey)?.lastSuccessAt > stale, 5000), 'Hacker News still refreshes');
    assert.equal(await syncResult(app), 'Synced', 'unavailable Reddit transport does not make automatic Sync partial');
    await page.clock.fastForward(31_000);
    assert.deepEqual(store.get(redditKey), savedReddit);
    assert.deepEqual(redditPaths, []);

    if (tabs) await notice.getByRole('dialog').press('Escape');
    else await page.locator('#app-list-sync').click();
    assert(await waitFor(() => store.get(redditKey)?.lastSuccessAt > stale, 7000),
      tabs ? 'approval re-arms automatic Reddit refresh' : 'explicit Sync can open the Reddit popup');
    assert.deepEqual(redditPaths, ['/', '/api/me.json', '/r/popular.json']);
    assert.equal(await syncResult(app), 'Synced');
    assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); }
});

test('automatic Reddit helpers that time out before a listing honor the Sync schedule', {timeout:22000}, async () => {
  const source = (await readFile(process.env.BC_SCRIPT || new URL('../../HNewhere.user.js', import.meta.url), 'utf8'))
    .replace('const REDDIT_READ_CONNECT_TIMEOUT_MS = 10000;', 'const REDDIT_READ_CONNECT_TIMEOUT_MS = 500;');
  const now = Date.now();
  const stale = now - 6 * 60_000;
  const app = await launchApp({
    source, sharedStore: true, handler: 'Userscripts', tabs: true,
    settings: {sources: {reddit: true}, sourceRefreshMinutes: 5, updateCheck: false},
    values: {...notices, [redditKey]: {timestamp: stale, lastAttemptAt: stale, lastSuccessAt: stale, status: 'ok',
      stories: [{...STORIES[5], source: 'reddit', title: 'Saved Reddit article'}]}},
  });
  const {page, context, store} = app;
  const helpers = [];
  context.on('page', helper => helpers.push(helper));
  await context.route('https://www.reddit.com/**', route =>
    route.fulfill({contentType: 'text/html', body: '<title>Reddit without a ready helper</title>'}));
  try {
    await page.clock.install({time: now});
    await page.goto('https://backchnnl.app/');
    assert(await waitFor(() => helpers.length === 1 && helpers[0].url().includes('backchannel_read'), 7000));
    assert.equal(await syncResult(app), 'Partial sync');
    assert.equal(store.get(redditKey).lastAttemptAt, stale, 'no listing request reached the provider');
    assert.equal(store.get(redditKey).lastSuccessAt, stale);
    assert.equal(await page.locator('#app-list-body').getByRole('link', {name: 'Saved Reddit article', exact: true}).count(), 1);

    await page.clock.fastForward(31_000);
    assert.equal(await waitFor(() => helpers.length > 1, 2000), false, 'a local failure does not retry after the generic feed retry delay');
    await page.clock.fastForward(5 * 60_000);
    assert(await waitFor(() => helpers.length === 2, 7000), 'another helper can launch once the schedule is due');
    assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); }
});

for(const fail of [false,true]) test(`automatic phone Sync reports ${fail?'a fresh failure':'success'} despite an old feed failure`,{timeout:12000},async()=>{
  const now=Date.now();
  const stale=now-6*60_000;
  const app=await launchApp({...phone,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],
    settings:{sources:{hn:true,reddit:true},sourceRefreshMinutes:5,updateCheck:false},values:{...notices,
      [hnKey]:{timestamp:stale,status:'ok',stories:[{...STORIES[0],source:'hn'}]},
      [redditKey]:{timestamp:now,status:'unavailable',stories:[],retryAt:now+60_000},
    },responses:[{match:url=>url===hnURL,status:fail?503:200,text:fail?'Unavailable':frontPageHTML(STORIES)}]});
  try{
    await app.page.goto('https://backchnnl.app/');
    assert(await waitFor(()=>app.store.get(hnKey)?.lastAttemptAt>stale,4000),'Hacker News was attempted');
    assert.equal(app.store.get(redditKey)?.timestamp,now,'Reddit was still in its retry interval');
    assert.equal(app.context.pages().length,1);
    assert.equal(await syncResult(app),fail?'Partial sync':'Synced');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

async function syncPhoneList(page){
  await page.locator('#app[data-stage="list"]:not([data-moving]) #app-show-sidebar').tap();
  await page.locator('#app-list-sync:not([aria-busy=true])').tap();
  for (let attempt = 0; attempt < 5 && await page.locator('#app-rail').isVisible(); attempt++) {
    await page.touchscreen.tap(page.viewportSize().width - 8, 160);
    await page.locator('#app-rail').waitFor({state:'hidden', timeout:1000}).catch(() => {});
  }
  await page.locator('#app-rail').waitFor({state:'hidden', timeout:1000});
}

test('phone Sync completes when the previous article reports its language during refresh', async t => {
  const story = {...STORIES[0], source: 'hn'};
  const source = (await script()).replace('const request = ++state.listSeq;',
    `$& if (force) await rememberLook(${JSON.stringify(story.url)}, {articleLanguage: "fr"});`);
  const app = await launchApp({...phone, sharedStore: true, source,
    settings: {sources: {hn: true}, frontPageMode: 'sources', sourceRefreshMinutes: 0, updateCheck: false, articleLanguage: 'en'},
    values: {[hnKey]: {timestamp: Date.now(), stories: [story]}},
    responses: [{match: url => url === hnURL, text: frontPageHTML([story, STORIES[1]])}],
  });
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const list = page.locator('#app-list-body');
  const previous = list.getByRole('link', {name: story.title, exact: true});
  await previous.waitFor();
  const requests = () => app.requests.filter(({url}) => url === hnURL).length;
  const before = requests();
  await syncPhoneList(page);
  assert.equal(await syncResult(app), 'Synced');
  assert.equal(requests(), before + 1);
  await list.getByRole('link', {name: STORIES[1].title, exact: true}).waitFor();
  await previous.waitFor({state: 'detached'});
  assert.deepEqual(app.errors, []);
});

for (const surface of ['phone Reader', 'desktop Reader']) test(`${surface} Sync reports a feed failure after switching from Unread to All`, {timeout:18000}, async () => {
  const mobile = surface === 'phone Reader';
  const readStory = STORIES[5];
  const readURL = new URL(readStory.url);
  const lastSuccessAt = Date.now() - 60_000;
  const app = await launchApp({
    ...(mobile && phone),
    sharedStore: true,
    settings: {sources: {hn: true}, sourceRefreshMinutes: 0, updateCheck: false},
    values: {
      [hnKey]: {timestamp: lastSuccessAt, lastSuccessAt, status: 'ok', stories: [STORIES[0], readStory].map(story => ({...story, source: 'hn'}))},
      'HNewhere:seen_comments': {['url:' + readURL.host + readURL.pathname]: Math.floor(lastSuccessAt / 1000)},
    },
  });
  const {page} = app;
  const sync = page.locator('#app-list-sync');
  const list = page.locator('#app-list-body');
  const readRow = list.getByRole('link', {name: readStory.title, exact: true});
  try {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.goto('https://backchnnl.app/');
    await list.getByRole('link', {name: STORIES[0].title, exact: true}).first().waitFor({timeout:5000});
    assert.equal(await readRow.count(), 0, 'Unread hides the previously read link');
    await page.evaluate(url => {
      const request = window.__gmXHR;
      window.__gmXHR = async options => {
        if (options.url !== url) return request(options);
        await new Promise(resolve => window.__releaseFeed = resolve);
        return {status: 503, finalUrl: url, responseHeaders: 'content-type: text/html', text: 'Unavailable'};
      };
    }, hnURL);
    if (mobile) await syncPhoneList(page);
    else await sync.click();
    await page.waitForFunction(() => typeof window.__releaseFeed === 'function', null, {timeout:5000});
    assert.equal(await sync.getAttribute('aria-busy'), 'true');
    const filter = mobile ? '#app-heading-unread-filter' : '#app-unread-filter';
    const unread = page.locator(filter);
    await unread[mobile ? 'tap' : 'click']();
    await page.getByRole('menuitemradio', {name: 'All items', exact: true})[mobile ? 'tap' : 'click']();
    assert(await waitFor(async () => await unread.getAttribute('data-unread') === 'false', 4000));
    await page.evaluate(() => window.__releaseFeed());
    assert.equal(await syncResult(app, '#toast'), 'Partial sync');
    assert.equal(app.store.get(hnKey).status, 'unavailable');
    assert.equal(app.store.get(hnKey).lastSuccessAt, lastSuccessAt);
    await readRow.waitFor({timeout:5000});
    assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); }
});

const post={id:'fresh123',url:'https://framed.example.com/reddit',title:'A current Reddit feed story',author:'fixture',subreddit:'news',permalink:'/r/news/comments/fresh123/article/',num_comments:2,created_utc:Math.floor(Date.now()/1000)-60,score:20};
const listing={data:{children:[{kind:'t3',data:post}]}};

for (const {provider,searchHost,feedURL,settings,listing} of [
  {provider:'bsky',searchHost:'https://constellation.microcosm.blue/links/all?',
    feedURL:'https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?',
    settings:{frontPageMode:'topics',frontPageTopics:['technology']},listing:{feed:[]}},
  {provider:'mastodon',searchHost:'https://www.tootfinder.ch/rest/api/search/',
    feedURL:'https://mastodon.social/api/v1/trends/links?',settings:{frontPageMode:'sources'},listing:[]},
]) test('phone Sync refreshes '+provider+' feeds while its discussion search is rate limited',{timeout:20000},async()=>{
  const source=(await script()).replace('init().catch(console.error);',
    'window.__hasCooldown=()=>sourceReadCooldowns.size>0;init().catch(console.error);');
  const app=await launchApp({...phone,source,sharedStore:true,settings:{
    sources:{hn:true,[provider]:true},sourceRefreshMinutes:0,updateCheck:false,...settings,
  },responses:[
    {match:url=>url.startsWith(searchHost),status:429,headers:'Retry-After: 60',json:{error:'rate limited'}},
    {match:url=>url.startsWith(feedURL),status:200,json:listing},
  ]});
  try{
    await app.page.emulateMedia({reducedMotion:'reduce'});
    await app.page.goto('https://backchnnl.app/');
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Synced');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().tap();
    await app.page.waitForFunction(()=>window.__hasCooldown(),null,{timeout:6000});
    assert.equal(app.requests.filter(({url})=>url.startsWith(searchHost)).length,1);
    const initialFeeds=app.requests.filter(({url})=>url.startsWith(feedURL)).length;
    await app.page.locator('#app-bar-back').tap();
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Synced');
    assert(await waitFor(() => app.requests.filter(({url})=>url.startsWith(feedURL)).length === initialFeeds+1));
  }finally{await app.browser.close()}
});

test('a 429 with no Retry-After defers queued reads from the same feed host',{timeout:16000},async()=>{
  const isBlueskyFeed=url=>url.startsWith('https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?');
  const app=await launchApp({...phone,sharedStore:true,settings:{
    sources:{hn:true,bsky:true},frontPageMode:'topics',frontPageTopics:['world','us','technology','entertainment','sports','science'],
    sourceRefreshMinutes:0,updateCheck:false,
  },responses:[{match:isBlueskyFeed,status:429,json:{error:'rate limited'}}]});
  try{
    await app.page.goto('https://backchnnl.app/');
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Partial sync');
    const requests=app.requests.filter(({url})=>isBlueskyFeed(url));
    assert(requests.length>0&&requests.length<=3,'expected at most three in-flight reads, saw '+requests.length);
  }finally{await app.browser.close()}
});

test('phone Sync fetches combined Reddit topic feeds without redirecting to the homepage',{timeout:20000},async()=>{
  const topics=['entertainment','sports','science'];
  const expected=[
    '/r/entertainment%2Btelevision%2Bmovies%2Bgaming.json',
    '/r/nfl%2Bnba%2Bsoccer%2BCFB%2Bformula1%2BMMA%2Bbaseball%2Bhockey%2Bsports.json',
    '/r/science%2Bspace.json',
    '/r/popular.json',
  ];
  const app=await launchApp({...phone,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],
    settings:{sources:{hn:true,reddit:true},frontPageMode:'topics',frontPageTopics:topics,frontPageIncludeTopLinks:true,
      sourceRefreshMinutes:0,updateCheck:false},values:notices});
  const paths=[];
  await app.context.route('https://www.reddit.com/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/') return route.fulfill({status:200,contentType:'text/html',body:'<title>Reddit fixture</title>'});
    if(path==='/api/me.json') return route.fulfill({status:200,json:{data:{name:'fixture'}}});
    paths.push(path);
    // A redirect with redirect: "error" rejects fetch like an aborted request.
    if(path.includes('+')) return route.abort();
    return route.fulfill({status:200,json:listing});
  });
  try{
    await app.page.goto('https://backchnnl.app/');
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Synced');
    assert.deepEqual(paths.sort(),expected.sort(),'the helper makes one listing request per topic or Popular');
    assert.equal(app.store.get('HNewhere:reddit_poll')?.until||0,0,'a good run leaves no source-wide retry delay');
    assert(await app.page.locator('#app-list-body .browse-title-link',{hasText:post.title}).count()>0);
    assert(await waitFor(()=>app.context.pages().length===1,5000),'the helper closes after delivering the listings');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('phone Sync keeps a completed Reddit listing when another listing hits a rate limit', {timeout:22000}, async () => {
  const cooldownKey = 'HNewhere:reddit_poll';
  const bridgeKey = /^HNewhere:bridge_result:[0-9a-f]{32}$/;
  const replyKey = /^HNewhere:bridge_result:[0-9a-f]{32}:\d+$/;
  const successPath = '/r/science%2Bspace.json';
  const limitedPath = '/r/technology%2BFuturology.json';
  const successKey = 'HNewhere:frontpage_feed:science/reddit/subreddits/science+space';
  const app = await launchApp({
    ...phone, sharedStore: true, handler: 'Userscripts', tabs: true, topHosts: ['www.reddit.com'],
    settings: {sources: {hn: true, reddit: true}, frontPageMode: 'topics', frontPageTopics: ['science', 'technology'], sourceRefreshMinutes: 0, updateCheck: false},
    values: notices,
  });
  const {page, context, store} = app;
  const paths = [];
  let helpers = 0;
  context.on('page', () => helpers++);
  let releaseReader;
  const readerReady = new Promise(resolve => releaseReader = resolve);
  await context.exposeFunction('__waitForRedditReplies', () => readerReady);
  await page.addInitScript(pattern => {
    const readyKey = new RegExp(pattern);
    const getStore = window.__gmStore;
    window.__gmStore = async (op, key, value) => {
      if (op === 'get' && readyKey.test(key)) await window.__waitForRedditReplies();
      return getStore(op, key, value);
    };
  }, bridgeKey.source);
  await context.route('https://www.reddit.com/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({status: 200, contentType: 'text/html', body: '<title>Reddit fixture</title>'});
    if (path === '/api/me.json') return route.fulfill({status: 200, json: {data: {name: 'fixture'}}});
    paths.push(path);
    if (path === successPath) return route.fulfill({status: 200, json: listing});
    assert.equal(path, limitedPath);
    return route.fulfill({status: 429, headers: {'Retry-After': '60'}, json: {message: 'Rate limited'}});
  });
  try {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.goto('https://backchnnl.app/');
    await syncPhoneList(page);
    const replies = () => [...store].filter(([key, value]) => replyKey.test(key) && value.phase === 'response').map(([, value]) => value.response);
    assert(await waitFor(() => replies().length === 2 && store.get(cooldownKey)?.until > Date.now(), 7000),
      'the helper publishes both listings before Reader consumes them');
    assert.deepEqual(replies().map(response => response.status).sort(), [200, 429]);
    assert(replies().some(response => response.ok && response.json?.data?.children?.[0]?.data?.title === post.title));
    const cooldown = store.get(cooldownKey);
    releaseReader();

    const article = page.locator('#app-list-body').getByRole('link', {name: post.title, exact: true});
    assert.equal(await syncResult(app), 'Partial sync');
    assert.equal(await article.count(), 1, 'Reader shows the successful listing during the cooldown');
    assert(store.get(successKey).stories.some(story => story.title === post.title), 'the successful listing is cached');
    assert.deepEqual(store.get(cooldownKey), cooldown, 'reading the listing preserves the provider cooldown');
    assert(await waitFor(() => store.get(redditRefreshKey)?.state === 'done' && context.pages().length === 1, 5000));

    await page.locator('#toast').evaluate(node => {
      window.__syncMessages = [];
      new MutationObserver(() => window.__syncMessages.push(node.textContent)).observe(node, {childList: true, characterData: true, subtree: true});
    });
    await syncPhoneList(page);
    assert(await waitFor(() => page.evaluate(() => window.__syncMessages.includes('Syncing…') && window.__syncMessages.includes('Partial sync')), 5000));
    assert.equal(await article.count(), 1);
    assert.deepEqual(paths.sort(), [successPath, limitedPath].sort(), 'a second Sync during the cooldown makes no listing request');
    assert.equal(helpers, 1, 'the second Sync does not open a new Reddit helper');
    assert.deepEqual(app.errors, []);
  } finally {
    releaseReader();
    await app.browser.close();
  }
});

test('a Reddit discussion redirect leaves Popular available for the next phone Sync',{timeout:22000},async()=>{
  const app=await launchApp({...phone,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],
    settings:{sources:{hn:true,reddit:true},sourceRefreshMinutes:0,frontPageMode:'sources',updateCheck:false},values:notices});
  const redirectModes=[];
  let listings=0;
  await app.context.exposeFunction('__recordTestRedditRedirect',mode=>redirectModes.push(mode));
  await app.context.addInitScript(article=>{
    if(location.origin!=='https://www.reddit.com')return;
    const fetchReddit=window.fetch.bind(window);
    window.fetch=async (path,options={})=>{
      if(typeof path!=='string')return fetchReddit(path,options);
      const url=new URL(path,location.origin);
      if(url.pathname!=='/api/info.json'||url.searchParams.get('url')!==article) return fetchReddit(path,options);
      await window.__recordTestRedditRedirect(options.redirect||'follow');
      if(options.redirect==='error')throw new TypeError('A redirect is disallowed');
      return {type:'opaqueredirect',status:0,ok:false};
    };
  },STORIES[0].url);
  await app.context.route('https://www.reddit.com/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({status:200,contentType:'text/html',body:'<title>Reddit fixture</title>'});
    if(path==='/api/me.json')return route.fulfill({status:200,json:{data:{name:'fixture'}}});
    if(path==='/r/popular.json')listings++;
    return route.fulfill({status:200,json:listing});
  });
  try{
    await app.page.emulateMedia({reducedMotion:'reduce'});
    await app.page.goto('https://backchnnl.app/');
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Synced');
    assert(await waitFor(()=>app.store.get(redditRefreshKey)?.state==='done'&&app.context.pages().length===1,5000));
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().tap();
    assert(await waitFor(()=>redirectModes.length>0&&app.store.get(redditRefreshKey)?.state==='done'&&app.context.pages().length===1,8000));
    const before=listings;
    await app.page.locator('#app-bar-back').tap();
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Synced');
    assert.equal(listings,before+1,'the next Sync contacts Reddit Popular');
    assert(redirectModes.every(mode=>mode==='manual'),'the helper receives the redirect without following it');
    assert.equal(app.store.get('HNewhere:reddit_poll')?.until||0,0);
  }finally{await app.browser.close()}
});

test('manual phone Sync reports successful Reddit and then an actual feed failure',{timeout:20000},async()=>{
  const app=await launchApp({...phone,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],
    settings:{sources:{hn:true,reddit:true},sourceRefreshMinutes:0,updateCheck:false},values:notices});
  let fail=false;
  let redditFeedReads=0;
  await app.context.route('https://www.reddit.com/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/') return route.fulfill({status:200,contentType:'text/html',body:'<title>Reddit fixture</title>'});
    if(path==='/api/me.json') return route.fulfill({status:200,json:{data:{name:'fixture'}}});
    assert.equal(path,'/r/popular.json');
    redditFeedReads++;
    return route.fulfill({status:fail?503:200,json:fail?{message:'Unavailable'}:listing});
  });
  try{
    await app.page.goto('https://backchnnl.app/');
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Synced');
    assert.equal(await app.page.locator('#app-list-body .browse-title-link',{hasText:post.title}).count(),1);
    assert(await waitFor(()=>app.context.pages().length===1,5000),'the successful helper closed');
    fail=true;
    await syncPhoneList(app.page);
    assert.equal(await syncResult(app),'Partial sync');
    assert.equal(redditFeedReads,2,'both manual Syncs attempted Reddit');
    assert.equal(await app.page.locator('#app-list-body .browse-title-link',{hasText:post.title}).count(),1,'saved Reddit articles stay visible after a failed refresh');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('manual phone list Sync succeeds while an earlier Reddit discussion lookup fails',{timeout:22000},async()=>{
  const original=await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const seam='else batch.failed = true;';
  assert(original.includes(seam));
  const source=original.replace(seam, 'else { batch.failed = true; if (response.status === 404) window.__articleLookupFailed = true; }');
  const saved=Date.now();
  const app=await launchApp({...phone,source,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],
    settings:{sources:{hn:true,reddit:true},sourceRefreshMinutes:0,updateCheck:false},values:{...notices,
      [hnKey]:{timestamp:saved,status:'ok',stories:[{...STORIES[0],source:'hn'}]},
    }});
  let releaseArticle,releaseFeed;
  const articleGate=new Promise(resolve=>{releaseArticle=resolve});
  const feedGate=new Promise(resolve=>{releaseFeed=resolve});
  let articleRead=false;
  let feedRead=false;
  await app.context.route('https://www.reddit.com/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/')return route.fulfill({status:200,contentType:'text/html',body:'<title>Reddit fixture</title>'});
    if(url.pathname==='/api/me.json')return route.fulfill({status:200,json:{data:{name:'fixture'}}});
    if(url.pathname==='/r/popular.json'){
      feedRead=true;await feedGate;
      return route.fulfill({status:200,json:listing});
    }
    if(url.pathname==='/api/info.json'&&url.searchParams.get('url')===STORIES[0].url){
      articleRead=true;await articleGate;
      return route.fulfill({status:404,json:{message:'Not found'}});
    }
    return route.fulfill({status:200,json:{data:{children:[]}}});
  });
  try{
    await app.page.emulateMedia({reducedMotion:'reduce'});
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).tap();
    assert(await waitFor(()=>articleRead,5000),'the visible article started a Reddit discussion lookup');
    await app.page.locator('#app-bar-back').tap();
    await syncPhoneList(app.page);
    assert(await waitFor(()=>feedRead,5000),'the manual list Sync read the actual Reddit feed');
    releaseArticle();
    await app.page.waitForFunction(()=>window.__articleLookupFailed,null,{timeout:4000});
    releaseFeed();
    assert.equal(await syncResult(app),'Synced');
    assert.equal(await app.page.locator('#app-list-body .browse-title-link',{hasText:post.title}).count(),1);
    assert.deepEqual(app.errors,[]);
  }finally{releaseArticle();releaseFeed();await app.browser.close()}
});

test('phone list sync refreshes the feed without rechecking the hidden article', {timeout:15000}, async () => {
  const app = await launchApp({...phone,sharedStore:true,
    settings:{sources:{hn:true},sourceRefreshMinutes:0,updateCheck:false}});
  try {
    const {page} = app;
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('https://backchnnl.app/');
    await syncPhoneList(page);
    await page.locator('#app-list-body .browse-title-link').first().tap();
    await page.locator('#comments-content .comment').first().waitFor({state:'attached'});
    await page.locator('#app-bar-back').tap();
    await page.evaluate(() => {
      const request = window.__gmXHR;
      window.__gmXHR = options => options.url.includes('hn.algolia.com/api/v1/search') ?
        {status:503,finalUrl:options.url,responseHeaders:'content-type: application/json',text:'{}'} : request(options);
    });
    await syncPhoneList(page);
    assert(await waitFor(() => app.requests.filter(({url})=>url===hnURL).length===2, 5000));
    assert(await waitFor(async () => await page.locator('#app-list-sync').getAttribute('aria-busy')!=='true', 5000));
    assert.equal(await page.locator('#toast').textContent(), 'Synced');
  } finally {await app.browser.close();}
});

test('the phone Sidebar button shows the Refresh ring for as long as a refresh runs', {timeout:20000}, async t => {
  const app = await launchApp({...phone, sharedStore:true,
    settings:{sources:{hn:true}, frontPageMode:'sources', sourceRefreshMinutes:0, updateCheck:false},
    values:{[hnKey]:{timestamp:Date.now(), status:'ok', stories:[{...STORIES[0], source:'hn'}]}}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  const opener = page.locator('#app-show-sidebar');
  const refresh = page.locator('#app-list-sync');
  const ring = button => button.evaluate(node => {
    const {animationName, animationDuration, width, height, borderTopWidth, borderTopStyle, borderRadius} = getComputedStyle(node, '::after');
    return {animationName, animationDuration, width, height, borderTopWidth, borderTopStyle, borderRadius};
  });
  const angle = () => opener.evaluate(node => getComputedStyle(node, '::after').transform);
  const idle = await ring(opener);
  assert.notEqual(idle.animationName, 'sync-ring');

  await page.evaluate(url => {
    const request = window.__gmXHR;
    window.__gmXHR = async options => {
      if (options.url === url) await new Promise(resolve => window.__releaseFeed = resolve);
      return request(options);
    };
  }, hnURL);
  await page.locator('#app-list').evaluate(node => {
    for (const [type, y] of [['touchstart', 150], ['touchmove', 300], ['touchend', 300]]) {
      const point = {clientX: 120, clientY: y};
      node.dispatchEvent(Object.defineProperties(new Event(type, {bubbles: true, cancelable: true, composed: true}),
        {touches: {value: type === 'touchend' ? [] : [point]}, changedTouches: {value: [point]}}));
    }
  });
  await page.waitForFunction(() => typeof window.__releaseFeed === 'function');
  assert.equal(await refresh.isVisible(), false, 'the Refresh button is out of sight in the closed Sidebar');
  assert.equal((await ring(opener)).animationName, 'sync-ring', 'the Timeline shows that a refresh is running');
  assert.equal(await opener.locator('svg').isVisible(), true, 'the Sidebar icon stays inside the ring');
  const start = await angle();
  assert(await waitFor(async () => await angle() !== start, 2000), 'the ring turns');

  await opener.tap();
  await refresh.waitFor();
  assert.deepEqual(await ring(opener), await ring(refresh), 'both buttons wear the same ring');
  await page.keyboard.press('Escape');
  await refresh.waitFor({state: 'hidden'});
  assert.equal((await ring(opener)).animationName, 'sync-ring', 'closing the Sidebar leaves the ring on its button');

  await page.emulateMedia({reducedMotion: 'reduce'});
  assert(await waitFor(async () => (await ring(opener)).animationName === 'none'), 'Reduce Motion stops the turning');
  assert.equal((await ring(opener)).borderTopWidth, '2px', 'and keeps the ring');

  await page.evaluate(() => window.__releaseFeed());
  assert(await waitFor(async () => (await ring(opener)).borderTopWidth !== '2px', 5000), 'the ring leaves with the refresh');
  assert.equal(await refresh.getAttribute('aria-busy'), null);
  assert.deepEqual(app.errors, []);
});

test('a refresh that missed a source badges the phone Sidebar button until a refresh succeeds', {timeout:20000}, async t => {
  const source = (await script()).replace('init().catch(console.error);',
    `window.__failedRead=()=>finishRedditReadBatch({nonce:'fixture-failed',actionId:redditReadActionId,sequence:0,unresponsive:true,startedSyncRun:syncRunId});init().catch(console.error);`);
  const app = await launchApp({...phone, source, sharedStore:true,
    settings:{sources:{hn:true}, frontPageMode:'sources', sourceRefreshMinutes:0, updateCheck:false},
    values:{[hnKey]:{timestamp:Date.now(), status:'ok', stories:[{...STORIES[0], source:'hn'}]}}});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  const opener = page.locator('#app-show-sidebar');
  const refresh = page.locator('#app-list-sync');
  const badge = button => button.evaluate(node => {
    const {content, width, height, borderRadius, backgroundColor, color} = getComputedStyle(node, '::after');
    return {content, width, height, borderRadius, backgroundColor, color, description:node.getAttribute('aria-description')};
  });
  assert(!(await badge(opener)).content.includes('!'));
  await page.evaluate(() => window.__failedRead());
  assert.equal(await refresh.isVisible(), false, 'the Refresh button is out of sight in the closed Sidebar');
  const shown = await badge(opener);
  assert(shown.content.includes('!'), 'the Timeline shows that a source is missing');
  assert.equal(shown.description, 'Partial sync');
  assert.equal(await opener.getAttribute('data-tip'), null, 'the Sidebar button does not offer to retry');

  await opener.tap();
  await refresh.waitFor();
  assert.deepEqual(await badge(opener), await badge(refresh), 'both buttons wear the same badge');
  await refresh.tap();
  assert(await waitFor(async () => await refresh.getAttribute('aria-description') === 'Synced', 5000));
  assert.equal(await opener.getAttribute('data-issue'), null);
  assert.equal(await opener.getAttribute('aria-description'), null);
  assert(!(await badge(opener)).content.includes('!'));
  assert.deepEqual(app.errors, []);
});

for(const failed of [false,true])test(`Reader badges Refresh during sync and announces ${failed?'Partial sync':'Synced'}`,{timeout:15000},async()=>{
  const app=await launchApp({source:await script(),sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(failed=>{
      const request=window.__gmXHR;
      window.__gmXHR=async options=>{
        if(options.url==='https://news.ycombinator.com/news'){
          await new Promise(resolve=>window.__releaseFeed=resolve);
          if(failed)return{status:503,finalUrl:options.url,responseHeaders:'content-type: text/html',text:'Unavailable'};
        }
        return request(options);
      };
    },failed);
    await app.page.locator('#app-list-sync').click();
    await app.page.waitForFunction(()=>window.__releaseFeed);
    assert.equal(await app.page.locator('#toast').textContent(),'Syncing…');
    const button = app.page.locator('#app-list-sync');
    assert.equal(await app.page.locator('#toast.is-showing').count(), 0);
    assert.equal(await button.evaluate(node => getComputedStyle(node, '::after').borderTopWidth), '2px');
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.equal(await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),false,'progress stays on the button while a source is running');
    assert.equal(await app.page.locator('#app-list-sync').getAttribute('aria-busy'),'true','the Sync button keeps indicating the ongoing work');
    await app.page.evaluate(()=>window.__releaseFeed());
    const text=failed?'Partial sync':'Synced';
    assert(await waitFor(async()=>await app.page.locator('#toast').textContent()===text,3000),'completion reports the whole sync outcome');
    assert(await waitFor(async()=>await app.page.locator('#app-list-sync').getAttribute('aria-busy')!=='true',3000));
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.equal(await app.page.locator('#toast.is-showing').count(), 0);
    assert.equal(await button.getAttribute('aria-description'), text);
    assert.equal(await button.evaluate(node => node.hasAttribute('data-issue')), failed);
    assert.equal(await button.evaluate(node => getComputedStyle(node,'::after').content.includes('!')), failed);
    assert(await app.page.locator('#app-list-body .browse-title-link').count()>0,'the saved article list remains available');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('a Reddit transport failure badges Refresh until a successful sync',{timeout:15000},async()=>{
  const source=(await script()).replace('init().catch(console.error);',`window.__failedRead=()=>finishRedditReadBatch({nonce:'fixture-failed',actionId:redditReadActionId,sequence:0,unresponsive:true,startedSyncRun:syncRunId});init().catch(console.error);`);
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>window.__failedRead());
    const button = app.page.locator('#app-list-sync');
    assert.equal(await button.getAttribute('data-issue'), '');
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    assert.equal(await app.page.locator('#toast .toast-action').count(),0,'sync outcomes use the standard Sync control for another attempt');
    await button.click();
    assert(await waitFor(async () => await button.getAttribute('aria-description') === 'Synced', 4500));
    assert.equal(await button.getAttribute('data-issue'), null);
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.equal(await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),false);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('waiting for Reddit sign-in does not create a persistent instruction toast',{timeout:10000},async()=>{
  const source=(await script()).replace('init().catch(console.error);',`window.__waitForRedditLogin=async()=>{const now=Date.now(),batch={nonce:'fixture-login',created:now,expires:now+900};await save(BRIDGE_RESULT_PREFIX+batch.nonce,{source:REDDIT_READ_SOURCE,nonce:batch.nonce,ts:now,phase:'login',requestId:0});window.__loginWait=waitRedditReadReply(batch,0);};init().catch(console.error);`);
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true},updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>window.__waitForRedditLogin());
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.equal(await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),false,'a source waiting for authentication cannot leave instructions on screen');
    await app.page.evaluate(()=>window.__loginWait);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('a new Sidebar Sync briefly reports an unresolved cleanup after its previous result expired',{timeout:15000},async()=>{
  const source=(await script()).replace('init().catch(console.error);',`window.__pendingCleanup=()=>{pendingReadHelpers.add('fixture-pending');showReadHelperCleanupNotice();};init().catch(console.error);`);
  const app=await launchApp({source,appHost:new URL(STORIES[0].url).hostname,sharedStore:true,settings:{sources:{hn:true},autoOpenSidebar:true,frontPageMode:'sources',updateCheck:false}});
  try{
    await app.page.goto(STORIES[0].url);await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
    await app.page.locator("#sidebar-more").click();
    await app.page.locator('#browse-home-sync').waitFor();
    await app.page.evaluate(()=>window.__pendingCleanup());
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    assert(await waitFor(async()=>!await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),2000));
    await app.page.locator('#browse-home-sync').click();
    assert(await waitFor(async()=>await app.page.locator('#browse-home-sync').getAttribute('aria-busy')!=='true'&&await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),3000),'a new attempt has its own visible terminal result');
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    assert(await waitFor(async()=>!await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),2000));
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('searching Settings for Sync schedule opens the Content section',{timeout:15000},async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().waitFor({timeout:5000});
    await app.page.locator('#app-rail-search').click();
    await app.page.locator('#app-search-input').fill('Sync schedule');
    await app.page.locator('#app-search-results .app-search-item').filter({hasText:'Sync schedule'}).first().click({timeout:3000});
    await app.page.locator('#app-settings-modal').waitFor({state:'visible',timeout:3000});
    assert.equal(await app.page.locator('#app-settings-modal').getAttribute('data-section'),'content','the setting search result points to its own section');
    assert.equal(await app.page.locator('#setting-source-refresh').isVisible(),true);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

const DROPDOWNS=[
  {label:'Sync schedule',id:'setting-source-refresh',setting:'sourceRefreshMinutes',hint:'Determine how often sources should automatically sync.',saved:[15,'Every 15 minutes'],first:[5,'Every 5 minutes'],last:[0,'Manual'],below:'Sources table',gap:10},
  {label:'Keep older links',id:'setting-link-retention',setting:'linkRetentionDays',hint:'Determine how long older links should stay in Front\u00a0Pages.',saved:[14,'2 weeks'],first:[1,'1 day'],last:[30,'30 days'],below:'schedule above it',gap:20},
];

for(const [name,reader,width] of [['Reader',true,1440],['mobile Reader',true,390],['Sidebar',false,1440]])for(const {label,id,setting,hint,saved,first,last,below,gap} of DROPDOWNS)test(`${name} ${label} uses a custom dropdown with saved values and the requested layout`,{timeout:20000},async()=>{
  const app=await launchApp({viewport:{width,height:844},...(reader?{}:{appHost:new URL(STORIES[0].url).hostname}),sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',autoOpenSidebar:!reader,sourceRefreshMinutes:0,[setting]:saved[0],updateCheck:false}});
  try{
    await app.page.goto(reader?'https://backchnnl.app/':STORIES[0].url);
    await openSettings(app.page);
    await app.page.locator('[data-settings-section="content"]').click();
    const row=app.page.locator(`.settings-sync-schedule:has(#${id})`);
    await row.waitFor({timeout:3000});
    const toggle=row.getByRole('button',{name:new RegExp(label)});
    assert.equal(await row.locator('select').count(),0,'the visible control is an app dropdown');
    assert.match(await toggle.innerText(),new RegExp(saved[1]));
    assert.equal(await row.locator('.appearance-row-hint').textContent(),hint);
    const geometry=await row.evaluate(element=>{
      const box=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom}};
      return{row:box(element),label:box(element.querySelector('.appearance-row-label')),hint:box(element.querySelector('.appearance-row-hint')),toggle:box(element.querySelector('button')),previous:box(element.previousElementSibling),table:box(element.parentElement.querySelector('.sources-grid'))};
    });
    assert(geometry.toggle.x-geometry.label.right>=12,'the label and dropdown have a minimum horizontal gap');
    if (width > 700) {
      assert(Math.abs(geometry.toggle.x-geometry.table.x)<2,'the dropdown aligns with the Sources table');
      assert(Math.abs(geometry.hint.x-geometry.toggle.x)<2,'the desktop hint shares the dropdown’s leading edge');
      assert(geometry.hint.y>=geometry.toggle.bottom&&geometry.hint.y-geometry.toggle.bottom<=6,'the hint sits beneath the dropdown');
    } else {
      assert(Math.abs(geometry.row.right-geometry.toggle.right)<2,'the dropdown aligns to the far right');
      assert(geometry.hint.y>=geometry.label.bottom&&geometry.hint.y-geometry.label.bottom<=4,'the hint sits tightly below the label');
    }
    assert(geometry.label.y-geometry.previous.bottom>=10,`the row is separated from the ${below}`);
    const above=await row.evaluate(element=>Math.max(...[...element.previousElementSibling.querySelectorAll('*')].filter(node=>!node.children.length&&node.getClientRects().length).map(node=>node.getBoundingClientRect().bottom)));
    assert(Math.min(geometry.label.y,geometry.toggle.y)-above>=gap&&Math.min(geometry.label.y,geometry.toggle.y)-above<=40,`${Math.min(geometry.label.y,geometry.toggle.y)-above} px to the ${below}`);
    await toggle.click();
    const list=row.getByRole('listbox');
    assert.equal(await list.isVisible(),true);
    assert.equal(await list.getByRole('option',{selected:true}).innerText(),saved[1]);
    const bounds=await list.evaluate(menu=>{const box=menu.getBoundingClientRect(),content=menu.closest('.app-settings-content').getBoundingClientRect();return{top:box.top,bottom:box.bottom,clipTop:content.top,clipBottom:content.bottom}});
    assert(bounds.top>=bounds.clipTop&&bounds.bottom<=bounds.clipBottom,'all dropdown choices fit inside the visible settings content');
    const end=await list.getByRole('option',{name:last[1],exact:true}).boundingBox();
    await app.page.mouse.click(end.x+end.width/2,end.y+end.height/2);
    assert(await waitFor(()=>app.store.get('HNewhere:settings')?.[setting]===last[0],3000));
    await list.waitFor({state:'hidden',timeout:2000});
    assert.match(await toggle.innerText(),new RegExp(last[1]));
    await toggle.focus();await toggle.press('ArrowDown');
    await app.page.keyboard.press('Home');await app.page.keyboard.press('Enter');
    assert(await waitFor(()=>app.store.get('HNewhere:settings')?.[setting]===first[0],3000),'keyboard selection saves the numeric setting');
    await toggle.click();await app.page.keyboard.press('Escape');
    await list.waitFor({state:'hidden',timeout:2000});
    assert.equal(await toggle.evaluate(node=>node.getRootNode().activeElement===node),true,'Escape returns focus to the dropdown');
    await toggle.click();await app.page.locator('#app-settings-title').click();
    await list.waitFor({state:'hidden',timeout:2000});
    await app.page.reload();await openSettings(app.page);
    await app.page.locator('[data-settings-section="content"]').click();
    assert.match(await row.getByRole('button',{name:new RegExp(label)}).innerText(),new RegExp(first[1]),'the choice survives reload');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

for (const sourceName of ['article', 'X']) test(`Sidebar Sync honors a late ${sourceName} tab closure during refresh`, {timeout: 15000}, async t => {
  const source = (await script()).replace('init().catch(console.error);', `
    window.__syncWithLateReceipt = async (kind, status) => {
      const nonce = redditReadID();
      const ts = Date.now() - 1000;
      if (kind === 'X') {
        await save(X_HELPER_INDEX_KEY, [{nonce, ts}]);
        await save(BRIDGE_PAYLOAD_PREFIX + nonce, {kind: 'x-search', nonce, ts, done: true});
      } else {
        pendingReadHelpers.add(nonce);
      }
      return runSync(async () => {
        if (kind === 'X') {
          await save(BRIDGE_RESULT_PREFIX + nonce + ':closed', {source: 'backchannel-x-search', nonce, ts: Date.now()});
        } else {
          await save(readHelperRecordKey(nonce), {source: 'backchannel-read-helper', nonce, state: 'released', ts: Date.now()});
        }
        return {feedStates: [{source: 'hn', status}]};
      }, {feedOnly: true, allowHelper: false});
    };
    init().catch(console.error);`);
  const app = await launchApp({source, appHost: new URL(STORIES[0].url).hostname, sharedStore: true,
    settings: {sources: {hn: true}, autoOpenSidebar: true, sourceRefreshMinutes: 0, updateCheck: false}});
  t.after(() => app.browser.close());
  await app.page.goto(STORIES[0].url);
  await app.page.locator('#comments-content .comment[data-comment-id]').first().waitFor();
  for (const status of ['unavailable', 'ok']) {
    await app.page.evaluate(([kind, status]) => window.__syncWithLateReceipt(kind, status), [sourceName, status]);
    assert.equal(await app.page.locator('#toast').textContent(), status === 'ok' ? 'Synced' : 'Partial sync');
  }
});

for (const feedFails of [false,true]) test(`Reader fades refresh progress and keeps preferences during ${feedFails?'partial':'successful'} sync across article switches`, async t=>{
  const app=await launchApp({sharedStore:true,viewport:{width:1500,height:820},
    settings:{sources:{hn:true},frontPageMode:'sources',accentColor:'#6334b2',updateCheck:false,sourceRefreshMinutes:0},
    values:{'HNewhere:app_sidebar_expanded':true,[hnKey]:{timestamp:Date.now(),status:'ok',stories:STORIES.map(s=>({...s,source:'hn'}))}}});
  t.after(()=>app.browser.close());
  const {page}=app;
  page.setDefaultTimeout(5000);
  await page.goto('https://backchnnl.app/');
  const status=page.locator('#app-rail-status');
  const gear=page.locator('#settings-toggle');
  await page.locator('#app[data-sidebar-expanded]').waitFor();
  const start=await gear.boundingBox();
  await status.evaluate((node,fail)=>{
    const animate=node.animate.bind(node);
    node.animate=(frames,options)=>{
      (window.railFades ||= []).push(frames.map(frame=>Number(frame.opacity)));
      return animate(frames,options);
    };
    const request=window.__gmXHR;
    window.__gmXHR=async options=>{
      if(options.url==='https://news.ycombinator.com/news'){
        await new Promise(resolve=>window.releaseFeed=resolve);
        if(fail) return {status:503,finalUrl:options.url,responseHeaders:'content-type: text/html',text:'Unavailable'};
      }
      return request(options);
    };
  },feedFails);
  await page.locator('#app-list-sync').click();
  await page.waitForFunction(()=>window.releaseFeed);
  await status.waitFor();
  const titles=page.locator('#app-list-body .browse-title-link');
  await titles.first().click();
  await titles.filter({hasText:STORIES[7].title}).first().click();
  await page.locator('#comments-content [data-comment-id="hn:900801"]').waitFor();
  await status.evaluate(node=>Promise.all(node.getAnimations().map(anim=>anim.finished)));
  assert.deepEqual(await gear.boundingBox(),start);
  await page.evaluate(()=>window.releaseFeed());
  assert.equal(await syncResult(app),feedFails?'Partial sync':'Synced');
  await status.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>window.railFades),[[0,1],[1,0]]);
  assert.equal(await page.locator('#app-rail').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(99, 52, 178)');
  assert.deepEqual(await gear.boundingBox(),start);
  assert.deepEqual(app.errors,[]);
});

test('a failed feed cache write keeps the fresh Timeline without a sync loop', async t=>{
  const source=(await script()).replace('init().catch(console.error);',`
    const write=GM.setValue;
    GM.setValue=async (key,value)=>{
      if(key.startsWith("HNewhere:frontpage_") && !window.allowCacheWrite){
        window.blockedWrites=(window.blockedWrites||0)+1;
        throw new Error("Fixture cache unavailable");
      }
      return write(key,value);
    };
    init().catch(console.error);`);
  const app=await launchApp({source,sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',sourceRefreshMinutes:5,updateCheck:false},
    values:{[hnKey]:{timestamp:Date.now()-360000,status:'ok',stories:[{...STORIES[0],source:'hn'}]}},
    responses:[{match:url=>url===hnURL,text:frontPageHTML(STORIES)}]});
  t.after(()=>app.browser.close());
  const {page}=app;
  const count=()=>app.requests.filter(({url})=>url===hnURL).length;
  await page.goto('https://backchnnl.app/');
  await page.waitForFunction(()=>window.blockedWrites>=1,null,{timeout:4000});
  const title=page.locator('#app-list-body .browse-title-link',{hasText:STORIES[7].title}).first();
  await title.waitFor({timeout:3000});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(600);
  assert.equal(count(),1);
  await page.evaluate(()=>{window.allowCacheWrite=true});
  await page.locator('#app-list-navigation #app-list-sync').click();
  assert(await waitFor(()=>app.store.get(hnKey)?.lastSuccessAt>0,4000));
  assert.equal(count(),2);
  assert.deepEqual(app.errors,[]);
});

test('Reader leaves an inline Undo available through sync and announces routine successes quietly', async t => {
  const source = (await script()).replace('init().catch(console.error);', `
    window.showUndo = () => showToast("Removed from Collection", {persist: true, action: {
      label: "Undo", onAct: () => { window.restored = true; }
    }});
    window.confirmCopy = () => showToast("Link copied", {announce: true});
    init().catch(console.error);`);
  const app = await launchApp({source, sharedStore:true,
    values:{'HNewhere:frontpage_feed:/hn/front/': {timestamp:Date.now(),status:'ok',stories:[{...STORIES[0],source:'hn'}]}},
    settings:{sources:{hn:true}, sourceRefreshMinutes:0, frontPageMode:'sources', updateCheck:false}});
  t.after(() => app.browser.close());
  const {page} = app;
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link').first().waitFor();
  await page.evaluate(() => window.showUndo());
  const undo = page.locator('#app-list #toast').getByText('Undo',{exact:true});
  const banner = page.locator('#app-list #toast');
  assert.equal(await banner.evaluate(node => getComputedStyle(node).position), 'static');
  await page.locator('#app-list-sync').click();
  assert(await waitFor(async () => await page.locator('#app-list-sync').getAttribute('aria-description') === 'Synced', 5000));
  await undo.click({timeout:3000});
  assert(await page.evaluate(() => window.restored));
  await page.evaluate(() => window.confirmCopy());
  assert.equal(await banner.textContent(), 'Link copied');
  assert.equal(await page.locator('#toast.is-showing').count(), 0);
  assert.deepEqual(app.errors, []);
});
