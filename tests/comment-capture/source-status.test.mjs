import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchApp, STORIES, waitFor} from './harness.mjs';

function feedFixture() {
  let healthy=false;
  const response={match:url=>url.includes('lemmy.world/api/v3/post/list'),get status(){return healthy?200:503},get json(){return healthy?{posts:[]}:{error:'fixture outage'}}};
  const hn={source:'hn',id:String(STORIES[0].id),url:STORIES[0].url,title:STORIES[0].title,by:STORIES[0].by,score:STORIES[0].points,time:STORIES[0].time,descendants:STORIES[0].comments};
  const lemmy={source:'lemmy',id:'765',url:'https://framed.example.com/probe-lemmy',title:'Saved Lemmy article',by:'reader',score:9,time:STORIES[0].time,descendants:3};
  return {
    response,
    recover(){healthy=true},
    cache:{timestamp:Date.now()-600000,rows:[{story:hn,also:[]},{story:lemmy,also:[]}],sources:['hn','lemmy'],topics:[]},
  };
}

test('Reader shows a source failure only in that source view and clears it after recovery', {timeout:30000}, async()=>{
  const fixture=feedFixture();
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,lemmy:true},frontPageMode:'sources',updateCheck:false},
    values:{'HNewhere:frontpage_cache:hn,lemmy':fixture.cache},responses:[fixture.response]});
  try {
    await app.page.goto('https://backchnnl.app/');
    const list=app.page.locator('#app-list-body');
    await list.locator('.browse-title-link',{hasText:STORIES[0].title}).first().waitFor({timeout:10000});
    assert.equal(await list.locator('.browse-feed-status').count(),0,'the combined list does not headline a single source failure');
    assert(await list.locator('.browse-title-link',{hasText:'Saved Lemmy article'}).count(),'saved articles remain available');
    await app.page.locator('#app-rail [data-app-view="all"]').click();
    assert(await waitFor(async()=>await app.page.locator('#app-rail [data-app-view="all"]').getAttribute('aria-pressed')==='true',5000));
    assert.equal(await list.locator('.browse-feed-status').count(),0,'the All view also stays free of individual source warnings');

    await app.page.locator('#app-rail [data-app-view="source:lemmy"]').click();
    await list.locator('.browse-title-link',{hasText:'Saved Lemmy article'}).first().waitFor({timeout:10000});
    assert.match(await list.locator('.browse-feed-status').textContent(),/Lemmy.*unavailable.*Showing saved articles/i);

    await app.page.locator('#app-rail [data-app-view="source:hn"]').click();
    await list.locator('.browse-title-link',{hasText:STORIES[0].title}).first().waitFor({timeout:10000});
    assert.equal(await list.locator('.browse-feed-status').count(),0,'a healthy source view does not show another source failure');

    await app.page.locator('#app-rail [data-app-view="source:lemmy"]').click();
    await list.locator('.browse-feed-status').waitFor({timeout:10000});
    fixture.recover();
    await app.page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+60000});
    await app.page.locator('#app-list-sync').click();
    assert(await waitFor(async()=>await app.page.locator('#app-list-sync').getAttribute('aria-busy')!=='true',10000));
    assert.equal(await list.locator('.browse-feed-status').count(),0,'a successful empty refresh clears the old failure');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('an entirely unavailable front page still explains why no articles are shown', {timeout:20000}, async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{lemmy:true},frontPageMode:'sources',updateCheck:false},
    responses:[{match:url=>url.includes('lemmy.world/api/v3/post/list'),status:503,json:{error:'fixture outage'}}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    const list=app.page.locator('#app-list-body');
    assert(await waitFor(async()=>/could not load front\s+pages/i.test(await list.innerText()),10000));
    assert.equal(await list.locator('.browse-title-link').count(),0);
    await app.page.locator('#app-rail [data-app-view="source:lemmy"]').click();
    assert(await waitFor(async()=>/lemmy.*unavailable/i.test(await list.innerText()),10000),'the selected source explains its failure');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('Reader reports an active Reddit network backoff as unavailable', {timeout:15000}, async()=>{
  const now=Date.now();
  const app=await launchApp({handler:'Userscripts',tabs:true,sharedStore:true,
    settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',sourceRefreshMinutes:0,updateCheck:false},
    values:{
      'HNewhere:reddit_read_window_notice':2,
      'HNewhere:reddit_poll':{until:now+60000,status:'unavailable',failures:5,httpStatus:0},
      'HNewhere:frontpage_feed:/reddit/front/':{timestamp:now,status:'ok',stories:[{...STORIES[0],source:'reddit'}]},
    },
  });
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-rail [data-app-view="source:reddit"]').click();
    await app.page.locator('#app-list-sync').click();
    const message=app.page.locator('#app-list-body .browse-feed-status');
    await message.waitFor();
    assert.match(await message.textContent(),/Reddit is unavailable.*Showing saved articles/);
    assert(await waitFor(async()=>await app.page.locator('#toast').textContent()==='Partial sync',4000));
    assert.equal(app.context.pages().length,1,'the backoff prevents another Reddit request');
  } finally {await app.browser.close()}
});

test('a Lemmy 503 cooldown stays unavailable when Reader skips a feed on the same host', {timeout:20000}, async()=>{
  const script=await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const source=script.replace('init().catch(console.error);',
    'window.__hasCooldown=()=>sourceReadCooldowns.size>0;init().catch(console.error);');
  const isFeed=url=>url.startsWith('https://lemmy.world/api/v3/post/list?');
  const app=await launchApp({source,sharedStore:true,settings:{
    sources:{hn:true,lemmy:true},frontPageMode:'sources',sourceRefreshMinutes:0,updateCheck:false,
  },responses:[
    {match:url=>url.startsWith('https://lemmy.world/api/v3/search?'),status:503,headers:'Retry-After: 60',json:{error:'unavailable'}},
    {match:isFeed,status:200,json:{posts:[]}},
  ]});
  try {
    const {page}=app;
    await page.goto('https://backchnnl.app/');
    const sync=page.locator('#app-list-sync');
    await sync.click();
    assert(await waitFor(async()=>await page.locator('#toast').textContent()==='Synced',5000));
    const initialFeeds=app.requests.filter(({url})=>isFeed(url)).length;
    assert.equal(initialFeeds,1);
    await page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    await page.waitForFunction(()=>window.__hasCooldown(),null,{timeout:6000});
    await page.locator('#app-rail [data-app-view="source:lemmy"]').click();
    await sync.click();
    assert(await waitFor(async()=>await page.locator('#toast').textContent()==='Partial sync',5000));
    const warning=page.locator('#app-list-body').getByText(/Lemmy (is unavailable|requests are temporarily limited)/);
    assert.match(await warning.textContent(),/Lemmy is unavailable right now/);
    assert.equal(app.requests.filter(({url})=>isFeed(url)).length,initialFeeds,'Sync honors the retry delay for the same host');
  } finally {await app.browser.close()}
});

test('Reader does not report a complete outage when one source returns a valid empty feed', {timeout:20000}, async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{lobsters:true,lemmy:true},frontPageMode:'sources',updateCheck:false},
    responses:[
      {match:url=>url.includes('lobste.rs/hottest.json'),status:200,json:[]},
      {match:url=>url.includes('lemmy.world/api/v3/post/list'),status:503,json:{error:'fixture outage'}},
    ]});
  try {
    await app.page.goto('https://backchnnl.app/');
    const list=app.page.locator('#app-list-body');
    assert(await waitFor(async()=>/could not load front\s+pages|nothing here right now/i.test(await list.innerText()),10000));
    assert.match(await list.innerText(),/nothing here right now/i,'one successful feed is not a complete outage');
    await app.page.locator('#app-rail [data-app-view="source:lemmy"]').click();
    assert(await waitFor(async()=>/lemmy.*unavailable/i.test(await list.innerText()),10000));
    await app.page.locator('#app-rail [data-app-view="source:lobsters"]').click();
    assert(await waitFor(async()=>/nothing here right now/i.test(await list.innerText()),10000));
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('a topic containing a failed source does not headline that source in the topic view', {timeout:20000}, async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,lemmy:true},frontPageMode:'topics',frontPageTopics:['technology'],updateCheck:false},
    responses:[{match:url=>url.includes('lemmy.world/api/v3/post/list'),status:503,json:{error:'fixture outage'}}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    const list=app.page.locator('#app-list-body');
    await list.locator('.browse-title-link',{hasText:STORIES[0].title}).first().waitFor({timeout:10000});
    await app.page.locator('#app-rail [data-app-view="topic:technology"]').click();
    assert(await waitFor(async()=>await app.page.locator('#app-rail [data-app-view="topic:technology"]').getAttribute('aria-pressed')==='true',5000));
    assert.equal(await list.locator('.browse-feed-status').count(),0);
    await app.page.locator('#app-rail [data-app-view="source:lemmy"]').click();
    assert(await waitFor(async()=>/lemmy.*unavailable/i.test(await list.innerText()),10000));
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

for (const surface of ['Reader', 'Sidebar']) test(`${surface} distinguishes a complete topic outage from a valid empty topic`, {timeout:20000}, async () => {
  const sidebar = surface === 'Sidebar';
  const url = sidebar ? STORIES[0].url : 'https://backchnnl.app/';
  const businessKey = 'HNewhere:frontpage_feed:business/bsky/feed/at://did:plc:cndfx4udwgvpjaakvxvh7wm5/app.bsky.feed.generator/flipboard-biz';
  let healthy = false;
  const app = await launchApp({
    sharedStore: true,
    ...(sidebar && {topHosts: [new URL(url).hostname]}),
    settings: {sources: {hn: true, bsky: true}, frontPageMode: 'topics', frontPageTopics: ['business', 'technology'],
      autoOpenSidebar: sidebar, updateCheck: false},
    responses: [
      {match: url => url.includes('/app.bsky.feed.getFeed') && url.includes('flipboard-biz'),
        get status() { return healthy ? 200 : 503; },
        get json() { return healthy ? {feed: []} : {error: 'fixture outage'}; }},
      {match: url => url.includes('/app.bsky.feed.getFeed') && url.includes('flipboard-tech'), json: {feed: []}},
    ],
  });
  const {page, store} = app;
  try {
    await page.clock.install();
    await page.goto(url);
    if (sidebar) {
      await page.locator('#comments-content .comment[data-comment-id^="hn:"]').first().waitFor({timeout:10000});
      await page.locator('#browse-toggle .wordmark-root').click();
      await page.locator('#browse-tab-all').click();
    }
    const list = page.locator(sidebar ? '#browse-list' : '#app-list-body');
    await list.getByRole('link', {name: STORIES[5].title, exact: true}).waitFor();
    assert(await waitFor(() => store.get(businessKey)?.status === 'unavailable', 5000));

    if (sidebar) {
      await page.locator('#browse-tab-interests').click();
      await page.locator('#browse-list').getByRole('button', {name: 'Business', exact: true}).click();
    } else {
      await page.locator('#app-rail [data-app-view="topic:business"]').click();
    }
    const empty = list.locator('.browse-empty').filter({hasNotText: 'Loading Front Pages…'});
    await empty.waitFor({timeout:5000});
    assert.match(await empty.textContent(), /Could not load Front\sPages/);

    healthy = true;
    await page.clock.fastForward(31_000);
    await page.locator(sidebar ? '#browse-home-sync' : '#app-list-sync').click();
    assert(await waitFor(() => store.get(businessKey)?.status === 'ok', 5000));
    await list.getByText('Nothing here right now.', {exact: true}).waitFor();
    assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); }
});

test('Sidebar confines feed failure notices to the selected source', {timeout:30000}, async()=>{
  const fixture=feedFixture();
  const url=STORIES[0].url;
  const app=await launchApp({sharedStore:true,topHosts:[new URL(url).hostname],settings:{sources:{hn:true,lemmy:true},
    autoOpenSidebar:true,frontPageMode:'sources',updateCheck:false},
    values:{'HNewhere:frontpage_cache:hn,lemmy':fixture.cache},responses:[fixture.response]});
  try {
    await app.page.goto(url);
    await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]').first().waitFor({timeout:15000});
    await app.page.locator('#browse-toggle .wordmark-root').click();
    const list=app.page.locator('#browse-list');
    await list.locator('.browse-title-link',{hasText:'Saved Lemmy article'}).first().waitFor({timeout:10000});
    assert.doesNotMatch(await app.page.locator('#toast').textContent(),/Lemmy.*unavailable/i,'the combined view does not show a source failure toast');
    assert.equal(await list.locator('.browse-feed-status').count(),0);

    await app.page.locator('#browse-tab-all').click();
    await app.page.locator('#browse-tab-interests').click();
    await app.page.locator('#browse-list').getByRole('button', {name: 'Lemmy', exact: true}).click();
    await list.locator('.browse-feed-status').waitFor({timeout:10000});
    assert.match(await list.locator('.browse-feed-status').textContent(),/Lemmy.*unavailable.*Showing saved articles/i);

    await app.page.locator('#browse-tab-all').click();
    assert(await waitFor(async()=>await list.locator('.browse-title-link',{hasText:STORIES[0].title}).count()>0,10000));
    assert.equal(await list.locator('.browse-feed-status').count(),0,'the message clears when leaving the source view');
    assert.doesNotMatch(await app.page.locator('#toast').textContent(),/Lemmy.*unavailable/i);
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('Sidebar explains when every front-page source is unavailable', {timeout:30000}, async()=>{
  const url=STORIES[0].url;
  const app=await launchApp({sharedStore:true,topHosts:[new URL(url).hostname],settings:{sources:{hn:true,lemmy:true},
    autoOpenSidebar:true,frontPageMode:'sources',updateCheck:false},responses:[
      {match:address=>address==='https://news.ycombinator.com/news',status:503,text:''},
      {match:address=>address.includes('lemmy.world/api/v3/post/list'),status:503,json:{error:'fixture outage'}},
    ]});
  try {
    await app.page.goto(url);
    await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]').first().waitFor({timeout:15000});
    await app.page.locator('#browse-toggle .wordmark-root').click();
    const list=app.page.locator('#browse-list');
    assert(await waitFor(async()=>/could not load front\s+pages/i.test(await list.innerText()),10000));
    assert.equal(await list.locator('.browse-title-link').count(),0);
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

const savedReddit={...STORIES[0],source:'reddit',id:'abc12',url:'https://framed.example.com/reddit-saved',title:'Saved Reddit article'};
const freshReddit={kind:'Listing',data:{children:[{kind:'t3',data:{id:'abc12',name:'t3_abc12',title:'Fresh Reddit article',url:'https://framed.example.com/reddit-fresh',permalink:'/r/test/comments/abc12/fresh/',subreddit:'test',author:'poster',score:50,num_comments:7,created_utc:STORIES[0].time,domain:'framed.example.com',is_self:false,over_18:false}}]}};
const redditListing=url=>/reddit\.com\/r\/[^/]+\.json/.test(url);
const failedEarlier=now=>({'HNewhere:frontpage_feed:/reddit/front/':{timestamp:now-3600000,lastAttemptAt:now-3600000,lastSuccessAt:now-7200000,dataFetchedAt:now-7200000,status:'unavailable',retryAt:now-3540000,stories:[savedReddit]}});

test('a failure from an earlier session is not reported while the new check is in flight', {timeout:30000}, async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',updateCheck:false},
    values:failedEarlier(Date.now()),responses:[{match:redditListing,delay:3000,status:200,json:freshReddit}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-rail [data-app-view="source:reddit"]').click();
    const list=app.page.locator('#app-list-body');
    let shownWhileChecking=false;
    const start=Date.now();
    while(Date.now()-start<6000&&!/Fresh Reddit article/.test(await list.innerText().catch(()=>''))){
      if(app.requests.some(({url})=>redditListing(url))&&/Reddit is unavailable/.test(await list.innerText().catch(()=>''))) shownWhileChecking=true;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert(app.requests.some(({url})=>redditListing(url)),'the new check is sent');
    assert(!shownWhileChecking,'no failure is reported while the check is in flight');
    assert(await waitFor(async()=>/Fresh Reddit article/.test(await list.innerText()),5000),'the fresh listing arrives');
    assert.equal(await list.locator('.browse-feed-status').count(),0);
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

test('a check that fails again reports the failure once it settles', {timeout:30000}, async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',updateCheck:false},
    values:failedEarlier(Date.now()),responses:[{match:redditListing,delay:1500,status:503,json:{error:'fixture outage'}}]});
  try {
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-rail [data-app-view="source:reddit"]').click();
    const list=app.page.locator('#app-list-body');
    assert(await waitFor(async()=>/Reddit is unavailable right now.*Showing saved articles/.test(await list.innerText()),10000));
    assert(await list.locator('.browse-title-link',{hasText:'Saved Reddit article'}).count(),'saved articles remain');
    assert.deepEqual(app.errors,[]);
  } finally {await app.browser.close()}
});

for (const mode of ['sources','topics']) {
  test(`Sync asks Reddit again after an access failure held its Front Page (${mode})`, {timeout:30000}, async()=>{
    const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,reddit:true},frontPageMode:mode,frontPageTopics:['technology'],updateCheck:false},
      values:{'HNewhere:reddit_tier':{tier:'archive',timestamp:Date.now()}},responses:[{match:redditListing,status:200,json:freshReddit}]});
    try {
      await app.page.goto('https://backchnnl.app/');
      await app.page.locator('#app-list-body .browse-row').first().waitFor({timeout:10000});
      assert.equal(app.requests.filter(({url})=>redditListing(url)).length,0,'background loads respect the held access tier');
      await app.page.locator('#app-list-sync').click();
      assert(await waitFor(()=>app.requests.some(({url})=>redditListing(url)),6000),'Sync asks Reddit again');
      assert(await waitFor(()=>app.store.get('HNewhere:reddit_tier')?.tier==='loid',6000),'a successful answer restores access');
      assert.deepEqual(app.errors,[]);
    } finally {await app.browser.close()}
  });
}
