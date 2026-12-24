import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchApp,waitFor,STORIES} from './harness.mjs';

const manualFeeds = {
  settings: {sources: {hn: true, reddit: true}, frontPageMode: 'sources', sourceRefreshMinutes: 0, updateCheck: false},
  values: {
    'HNewhere:reddit_read_window_notice': 2,
    'HNewhere:frontpage_feed:/hn/front/': {timestamp: Date.now(), status: 'ok', stories: [{...STORIES[0], source: 'hn'}]},
  },
};

for(const timing of ['during','after','shared']) test(`a completed Reddit feed refresh supersedes an older failure ${timing==='shared'?'after reusing another view’s success':'reported '+timing+' the new Sync'}`,{timeout:20000},async()=>{
  const original=await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8');
  const source=original.replace('const TOAST_BRIEF_MS = 1800;','const TOAST_BRIEF_MS = 150;')
    .replace('async function readBridgePayload(nonce) {',`async function readBridgePayload(nonce) {
      if(nonce==='fixture-old'&&!window.__oldFailureWaiting){window.__oldFailureWaiting=true;await new Promise(resolve=>window.__releaseOldFailure=resolve)}
    `)
    .replace('init().catch(console.error);',`window.__finishOldRedditFailure=()=>finishRedditReadBatch({nonce:'fixture-old',sequence:0,unresponsive:true,feedOnly:true,actionId:redditReadActionId,created:Date.now(),startedSyncRun:syncRunId}).then(()=>{window.__oldFailureFinished=true});init().catch(console.error);`);
  const app=await launchApp({source,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],...manualFeeds});
  const opened=[];app.context.on('page',page=>opened.push(page));
  let releaseFeed;
  let requestedFeed=false;
  const feedReady=new Promise(resolve=>{releaseFeed=resolve});
  const title='A newly synced Reddit article';
  const post={id:'fresh123',url:'https://framed.example.com/fresh-reddit',title,author:'fixture',subreddit:'news',permalink:'/r/news/comments/fresh123/article/',num_comments:12,created_utc:Math.floor(Date.now()/1000)-60,score:17};
  await app.context.route('https://www.reddit.com/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    const feed=path==='/r/popular.json';
    if(feed){requestedFeed=true;await feedReady}
    const body=path==='/'?'<title>Reddit fixture</title>':path==='/api/me.json'?JSON.stringify({data:{name:'fixture'}}):JSON.stringify({data:{children:feed?[{kind:'t3',data:post}]:[]}});
    await route.fulfill({status:200,contentType:path==='/'?'text/html':'application/json',body}).catch(()=>{});
  });
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    const warning=app.page.locator('#settings-toggle[data-source-warning]');
    await warning.waitFor({timeout:3000});
    await app.page.evaluate(()=>{window.__finishOldRedditFailure()});
    await app.page.waitForFunction(()=>window.__releaseOldFailure);
    if(timing==='shared'){
      const other=await app.context.newPage();await other.goto('https://backchnnl.app/');
      await other.locator('#app-list-body .browse-title-link').first().waitFor();
      await other.locator('#app-list-sync').click();
      assert(await waitFor(()=>requestedFeed,5000));releaseFeed();
      await other.locator('#app-list-body .browse-title-link',{hasText:title}).waitFor();
      assert(await waitFor(async()=>await other.locator('#app-list-sync').getAttribute('aria-busy')!=='true',5000));
      await app.page.bringToFront();
    }
    await app.page.locator('#app-list-sync').click();
    assert(await waitFor(()=>requestedFeed,5000),'the new refresh is fetching Reddit');
    assert(await waitFor(()=>app.store.get('HNewhere:source_account:reddit')==='signed-in',3000));
    await warning.waitFor({state:'detached',timeout:3000});
    if(timing==='during'){
      await app.page.evaluate(()=>window.__releaseOldFailure());
      await app.page.waitForFunction(()=>window.__oldFailureFinished);
      assert.match(await app.page.locator('#toast').textContent(),/Syncing/,'the old error does not replace current progress');
    }
    releaseFeed();
    await app.page.locator('#app-list-body .browse-title-link',{hasText:title}).waitFor();
    assert(await waitFor(async()=>await app.page.locator('#app-list-sync').getAttribute('aria-busy')!=='true',5000));
    if(timing!=='during'){
      await app.page.evaluate(()=>window.__releaseOldFailure());
      await app.page.waitForFunction(()=>window.__oldFailureFinished);
    }
    assert.doesNotMatch(await app.page.locator('#toast').textContent(),/Partial sync/i,'fresh Reddit data must not be followed by a superseded partial result');
    await new Promise(resolve=>setTimeout(resolve,250));
    assert.equal(await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),false,'no obsolete persistent warning survives the success toast');
    if(timing==='shared')assert.equal(opened.filter(page=>page.url().includes('#backchannel_read=1')).length,1,'the current view reuses the other view’s successful Reddit refresh');
    assert.deepEqual(app.errors,[]);
  }finally{releaseFeed();await app.browser.close()}
});


for(const unrelatedToast of [false,true]) test(`a successful Reddit discussion check ${unrelatedToast?'preserves unrelated feedback':'clears its older transport failure'} without a full Sync`,{timeout:20000},async()=>{
  const source=(await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8'))
    .replace('init().catch(console.error);',`window.__oldRedditFailure=()=>finishRedditReadBatch({nonce:'fixture-old',sequence:0,unresponsive:true,actionId:redditReadActionId,created:Date.now(),startedSyncRun:syncRunId});window.__unrelatedFeedback=()=>showToast('A different user action completed.',{persist:true});init().catch(console.error);`);
  const app=await launchApp({source,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],...manualFeeds});
  const post={id:'fresh123',url:STORIES[0].url,title:STORIES[0].title,author:'fixture',subreddit:'news',permalink:'/r/news/comments/fresh123/article/',num_comments:1,created_utc:Math.floor(Date.now()/1000)-60,score:17};
  const opened=[];app.context.on('page',page=>opened.push(page));
  let releaseQueries;
  let queried=false;
  const ready=new Promise(resolve=>{releaseQueries=resolve});
  await app.context.route('https://www.reddit.com/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    let body;
    if(path==='/')body='<title>Reddit fixture</title>';
    else if(path==='/api/me.json')body=JSON.stringify({data:{name:'fixture'}});
    else if(path.includes('/comments/'))body=JSON.stringify([{data:{children:[{kind:'t3',data:post}]}},{data:{children:[{kind:'t1',data:{id:'freshcomment',body:'A freshly loaded Reddit comment',author:'fixture',parent_id:'t3_fresh123',link_id:'t3_fresh123',created_utc:post.created_utc,replies:''}}]}}]);
    else {queried=true;await ready;body=JSON.stringify({data:{children:[{kind:'t3',data:post}]}})}
    await route.fulfill({status:200,contentType:path==='/'?'text/html':'application/json',body}).catch(()=>{});
  });
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>window.__oldRedditFailure());
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    assert(await waitFor(()=>queried,5000));
    if(unrelatedToast)await app.page.evaluate(()=>window.__unrelatedFeedback());
    releaseQueries();
    await app.page.locator('#comments-content').getByText('A freshly loaded Reddit comment',{exact:true}).waitFor();
    assert(await waitFor(()=>opened.length>0&&opened.every(page=>page.isClosed()),5000),'the successful discussion finishes and closes its helper');
    assert.equal(await app.page.locator('#app-list-sync').getAttribute('data-issue'),null);
    if(unrelatedToast){
      assert.equal(await app.page.locator('#toast').textContent(),'A different user action completed.');
      assert.equal(await app.page.locator('#toast.is-showing').count(),1);
    }else{
      assert(await waitFor(async()=>!await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),3000),'newly loaded Reddit comments resolve the old visible transport error');
    }
    assert.deepEqual(app.errors,[]);
  }finally{releaseQueries();await app.browser.close()}
});

for(const sourceName of ['Reddit','article','X']) test(`an old transport failure preserves the current ${sourceName} partial result`,{timeout:15000},async()=>{
  const source=(await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8')).replace('init().catch(console.error);',`window.__independentCleanup=()=>${sourceName==='X'?"(xHelpersAwaitingClose.add('fixture-x'),showXCleanupNotice())":sourceName==='article'?"(pendingReadHelpers.add('fixture-article'),showReadHelperCleanupNotice())":"window.__reportReadFailure(2,'cleanup')"};window.__reportReadFailure=(actionId,kind)=>reportRedditReadNotice({nonce:'fixture-'+actionId,actionId,startedSyncRun:syncRunId},kind);init().catch(console.error);`);
  const app=await launchApp({source,settings:{sources:{hn:true},updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>{window.__independentCleanup();window.__reportReadFailure(1,'unresponsive')});
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    assert.equal(await app.page.locator('#toast .toast-action').count(),0,'another attempt uses the standard Sync control');
    assert.equal(await app.page.locator('#toast.is-showing').count(),0);
    assert.equal(await app.page.locator('#app-list-sync').getAttribute('data-issue'),'');
  }finally{await app.browser.close()}
});

test('a genuine timeout after a successful Reddit refresh badges Refresh without a toast',{timeout:20000},async()=>{
  const source=(await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8'))
    .replace('const REDDIT_READ_CONNECT_TIMEOUT_MS = 10000;','const REDDIT_READ_CONNECT_TIMEOUT_MS = 2500;')
    .replace('const REDDIT_READ_ALIVE_TIMEOUT_MS = 30000;','const REDDIT_READ_ALIVE_TIMEOUT_MS = 1000;');
  const app=await launchApp({source,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],...manualFeeds});
  let unavailable=false;
  let releaseIdentity;
  const identityGate=new Promise(resolve=>{releaseIdentity=resolve});
  const title='A saved Reddit article after a real later timeout';
  const post={id:'fresh123',url:'https://framed.example.com/reddit-saved',title,author:'fixture',subreddit:'news',permalink:'/r/news/comments/fresh123/article/',num_comments:1,created_utc:Math.floor(Date.now()/1000)-60,score:17};
  await app.context.route('https://www.reddit.com/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/me.json'&&unavailable)await identityGate;
    const body=path==='/'?'<title>Reddit fixture</title>':path==='/api/me.json'?JSON.stringify({data:{name:'fixture'}}):JSON.stringify({data:{children:[{kind:'t3',data:post}]}});
    await route.fulfill({status:200,contentType:path==='/'?'text/html':'application/json',body}).catch(()=>{});
  });
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.locator('#app-list-sync').click();
    await app.page.locator('#app-list-body .browse-title-link',{hasText:title}).waitFor();
    assert(await waitFor(async()=>await app.page.locator('#app-list-sync').getAttribute('aria-busy')!=='true',5000));
    unavailable=true;
    await app.page.locator('#app-list-sync').click();
    assert(await waitFor(async()=>await app.page.locator('#app-list-sync').getAttribute('aria-busy')!=='true',7000));
    assert.equal(await app.page.locator('#app-list-body .browse-title-link',{hasText:title}).count(),1,'saved data survives a genuine newer failure');
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    assert.equal(await app.page.locator('#toast.is-showing').count(),0);
    assert.equal(await app.page.locator('#app-list-sync').getAttribute('data-issue'),'','a prior success must not clear a newer failure');
    assert.deepEqual(app.errors,[]);
  }finally{releaseIdentity();await app.browser.close()}
});


for(const newerStatus of ['transport','article-cleanup','X-cleanup']) test(`an older Sync success cannot hide a newer ${newerStatus} failure`,{timeout:15000},async()=>{
  const source=(await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8'))
    .replace('async function readBridgePayload(nonce) {',`async function readBridgePayload(nonce) {if(nonce==='fixture-success'&&!window.__successHeld){window.__successHeld=true;await new Promise(resolve=>window.__releaseSuccess=resolve)}`)
    .replace('init().catch(console.error);',`window.__olderSuccess=()=>finishRedditReadBatch({nonce:'fixture-success',actionId:++redditReadActionId,created:Date.now(),sequence:0,reads:1,connected:true,closeAcknowledged:true,synced:true,syncRun:syncRunId,startedSyncRun:syncRunId}).then(()=>{window.__successFinished=true});window.__newerFailure=()=>${newerStatus==='article-cleanup'?"(pendingReadHelpers.add('fixture-article'),showReadHelperCleanupNotice())":newerStatus==='X-cleanup'?"(xHelpersAwaitingClose.add('fixture-x'),showXCleanupNotice())":"reportRedditReadNotice({nonce:'fixture-new',actionId:++redditReadActionId,startedSyncRun:syncRunId},'unresponsive')"};init().catch(console.error);`);
  const app=await launchApp({source,settings:{sources:{hn:true},updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>{window.__olderSuccess()});
    await app.page.waitForFunction(()=>window.__releaseSuccess);
    await app.page.evaluate(()=>window.__newerFailure());
    const warning=await app.page.locator('#toast').textContent();
    assert.equal(warning,'Partial sync');
    await app.page.evaluate(()=>window.__releaseSuccess());
    await app.page.waitForFunction(()=>window.__successFinished);
    assert.equal(await app.page.locator('#toast').textContent(),warning,'an older completion does not acknowledge a newer unresolved error');
    assert.equal(await app.page.locator('#toast.is-showing').count(),0);
    assert.equal(await app.page.locator('#app-list-sync').getAttribute('data-issue'),'');
    assert.equal(await app.page.locator('#toast .toast-action').count(),0);
  }finally{await app.browser.close()}
});

test('a successful archive recovery resolves an older Reddit transport error',{timeout:15000},async()=>{
  const post={id:'fresh123',url:STORIES[0].url,title:'Fresh archive metadata',author:'fixture',subreddit:'news',permalink:'/r/news/comments/fresh123/article/',num_comments:17,created_utc:Math.floor(Date.now()/1000)-60,score:17};
  const source=(await readFile(process.env.BC_SCRIPT||new URL('../../HNewhere.user.js',import.meta.url),'utf8'))
    .replace('init().catch(console.error);',`window.__oldReadError=()=>finishRedditReadBatch({nonce:'fixture-old',actionId:redditReadActionId,created:Date.now(),sequence:0,unresponsive:true,startedSyncRun:syncRunId});window.__recoverArchivedRead=()=>runRedditReadAction(async()=>{window.__recoveredRows=await recoverAppRowThreads([{source:'reddit',id:'fresh123',url:${JSON.stringify(STORIES[0].url)}}],[])});init().catch(console.error);`);
  const app=await launchApp({source,sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],...manualFeeds,responses:[{match:url=>url.includes('/api/posts/ids?ids=fresh123'),json:{data:[post]}}]});
  await app.context.route('https://www.reddit.com/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const info=path==='/api/info.json';
    const body=path==='/'?'<title>Reddit fixture</title>':path==='/api/me.json'?JSON.stringify({data:{name:'fixture'}}):JSON.stringify({data:{children:info?[{kind:'t3',data:{...post,title:'a'.repeat(2_000_001)}}]:[]}});
    return route.fulfill({status:200,contentType:path==='/'?'text/html':'application/json',body}).catch(()=>{});
  });
  try{
    await app.page.goto('https://backchnnl.app/');await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>window.__oldReadError());
    assert.equal(await app.page.locator('#toast').textContent(),'Partial sync');
    await app.page.evaluate(()=>window.__recoverArchivedRead());
    const rows=await app.page.evaluate(()=>window.__recoveredRows);
    assert.equal(rows[0]?.key,'reddit:fresh123');assert.equal(rows[0]?.commentCount,17,'the archive returned actual fresh metadata');
    assert.equal(await app.page.locator('#toast').evaluate(node=>node.classList.contains('is-showing')),false,'successful fallback data also retires the obsolete transport warning');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('Refresh is not badged for Reddit lookups that trying again cannot fix',{timeout:40000},async t=>{
  const now=Math.floor(Date.now()/1000);
  const story=(item,source,more={})=>({id:String(item.id),source,url:item.url,title:item.title,by:'fixture',score:17,time:now-3600,descendants:item.comments,...more});
  const post={id:'known1',url:STORIES[8].url,title:STORIES[8].title,author:'fixture',subreddit:'news',permalink:'/r/news/comments/known1/article/',num_comments:1,created_utc:now-3600,score:17};
  const app=await launchApp({sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],settings:manualFeeds.settings,values:{
    ...manualFeeds.values,
    'HNewhere:frontpage_feed:/hn/front/':{timestamp:Date.now(),status:'ok',stories:STORIES.slice(9,20).map(item=>story(item,'hn'))},
    'HNewhere:frontpage_feed:/reddit/front/':{timestamp:Date.now(),status:'ok',stories:[story({...STORIES[8],id:post.id,comments:1},'reddit',{site:'r/news',permalink:'https://www.reddit.com'+post.permalink})]},
  }});
  t.after(()=>app.browser.close());
  const lookups=[];
  await app.context.route('https://www.reddit.com/**',route=>{
    const {pathname}=new URL(route.request().url());
    const html=body=>({contentType:'text/html',body});
    if(pathname==='/')return route.fulfill(html('<title>Reddit fixture</title>')).catch(()=>{});
    if(pathname==='/api/me.json')return route.fulfill({json:{data:{name:'fixture'}}}).catch(()=>{});
    if(pathname==='/r/popular.json')return route.fulfill({json:{data:{children:[{kind:'t3',data:post}]}}}).catch(()=>{});
    if(pathname.includes('/comments/'))return route.fulfill({json:[{data:{children:[{kind:'t3',data:post}]}},{data:{children:[{kind:'t1',data:{id:'reply1',body:'A readable Reddit reply',author:'fixture',parent_id:'t3_known1',link_id:'t3_known1',created_utc:now,replies:''}}]}}]}).catch(()=>{});
    lookups.push(pathname);
    return route.fulfill({status:403,...html('<body>Blocked by network security</body>')}).catch(()=>{});
  });
  const {page}=app;
  const button=page.locator('#app-list-sync');
  const open=async item=>{
    await page.locator('#app-list-body .browse-title-link',{hasText:item.title}).first().click();
    await page.locator('#app-discussion-meta .page-header-disclosure').waitFor();
    assert(await waitFor(()=>app.store.get('HNewhere:reddit_shared_refresh')?.state==='done',9000));
  };
  const refresh=async()=>{
    await button.click();
    assert(await waitFor(async()=>await button.getAttribute('aria-description')==='Synced'&&await button.getAttribute('aria-busy')!=='true',12000),'the refresh reports success');
    assert.equal(await button.getAttribute('data-issue'),null);
  };
  const unchecked=page.locator('#app-discussion-meta .source-menu .source-unchecked');
  await page.goto('https://backchnnl.app/');
  await open(STORIES[8]);
  await refresh();
  assert(await waitFor(async()=>await page.locator('#comments-content [data-comment-id="reddit:reply1"]').count()===1,8000),'the known Reddit thread is on screen');
  await page.locator('#app-discussion-meta .page-header-disclosure').click();
  assert.equal(await unchecked.count(),0,'a source with comments on screen is not also listed as unchecked');
  await page.keyboard.press('Escape');
  await open(STORIES[9]);
  await refresh();
  await page.locator('#app-discussion-meta .page-header-disclosure').click();
  assert.match(await unchecked.innerText(),/Couldn’t Check\s+Reddit/i);
  assert(lookups.length<=3,'blocked lookups are not repeated: '+lookups);
  assert.deepEqual(app.errors,[]);
});

const resultPage=(...ids)=>`<!doctype html><title>Search</title><script>window.sources=['search-error-message','search-sdui-post']</script><main id="main-content">${ids.length?ids.map(id=>`<search-telemetry-tracker data-testid="search-sdui-post" data-thingid="t3_${id}"><a data-testid="post-title" href="/r/news/comments/${id}/article/">Result</a></search-telemetry-tracker>`).join(''):'<div data-testid="search-error-message">No results</div>'}</main>`;
const challengePage=`<!doctype html><title>Reddit</title><script>window.sources=['search-error-message','search-sdui-post']</script><p>Checking your browser</p>`;
const searchedPost=(id,article,more={})=>({id,url:article,title:'Found through search',author:'fixture',subreddit:'news',permalink:`/r/news/comments/${id}/article/`,num_comments:1,created_utc:Math.floor(Date.now()/1000)-3600,score:17,...more});
const searchedThread=(id,post)=>[{data:{children:[{kind:'t3',data:post}]}},{data:{children:[{kind:'t1',data:{id:'reply_'+id,body:'A reply from '+id,author:'fixture',parent_id:'t3_'+id,link_id:'t3_'+id,created_utc:Math.floor(Date.now()/1000),replies:''}}]}}];

for(const challenged of [false,true]) test(challenged?'a Reddit challenge page is reported as unchecked, not as no discussion':'an article found elsewhere loads its Reddit comments through the search page',{timeout:40000},async t=>{
  const now=Math.floor(Date.now()/1000);
  const app=await launchApp({sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],settings:manualFeeds.settings,values:{
    ...manualFeeds.values,
    'HNewhere:frontpage_feed:/hn/front/':{timestamp:Date.now(),status:'ok',stories:STORIES.slice(8,20).map(item=>({id:String(item.id),source:'hn',url:item.url,title:item.title,by:'fixture',score:17,time:now-3600,descendants:item.comments}))},
  }});
  t.after(()=>app.browser.close());
  const {page}=app,paths=[],posts={one1:searchedPost('one1',STORIES[8].url),two2:searchedPost('two2',STORIES[8].url,{subreddit:'science',permalink:'/r/science/comments/two2/article/'})};
  await app.context.route('https://www.reddit.com/**',route=>{
    const {pathname,search}=new URL(route.request().url());
    const html=(body,status=200)=>route.fulfill({status,contentType:'text/html; charset=UTF-8',body}).catch(()=>{});
    const json=body=>route.fulfill({json:body}).catch(()=>{});
    if(pathname==='/')return html('<title>Reddit fixture</title>');
    if(pathname==='/api/me.json')return json({data:{name:'fixture'}});
    if(pathname==='/r/popular.json')return json({data:{children:[]}});
    paths.push(pathname);
    if(pathname==='/search/')return html(challenged?challengePage:decodeURIComponent(search).includes(new URL(STORIES[8].url).pathname)?resultPage('one1'):resultPage());
    if(pathname==='/duplicates/one1.json')return json([{data:{children:[{kind:'t3',data:posts.one1}]}},{data:{children:[{kind:'t3',data:posts.two2}]}}]);
    const id=/\/comments\/([a-z0-9]+)/.exec(pathname)?.[1];
    return id?json(searchedThread(id,posts[id])):html('<body>Blocked by network security</body>',403);
  });
  const settled=()=>waitFor(()=>app.store.get('HNewhere:reddit_shared_refresh')?.state==='done',9000);
  const open=async item=>{
    await page.locator('#app-list-body .browse-title-link',{hasText:item.title}).first().click();
    await page.locator('#app-discussion-meta .page-header-disclosure').waitFor();
    assert(await settled());
  };
  const unchecked=page.locator('#app-discussion-meta .source-menu .source-unchecked');
  await page.goto('https://backchnnl.app/');
  await open(STORIES[8]);
  if(challenged){
    assert(paths.includes('/search/'));
    await page.locator('#app-discussion-meta .page-header-disclosure').click();
    assert.match(await unchecked.innerText(),/Couldn’t Check\s+Reddit/i);
  }else{
    for(const id of ['one1','two2'])assert(await waitFor(async()=>await page.locator(`#comments-content [data-comment-id="reddit:reply_${id}"]`).count()===1,8000),id+' is on screen: '+paths);
    await page.locator('#app-discussion-meta .page-header-disclosure').click();
    assert.equal(await unchecked.count(),0);
    await page.keyboard.press('Escape');
    paths.length=0;
    await open(STORIES[9]);
    assert(await waitFor(()=>paths.includes('/search/'),8000));
    await page.locator('#app-discussion-meta .page-header-disclosure').click();
    assert.equal(await unchecked.count(),0,'an article Reddit has no thread for was still checked');
    assert.deepEqual(paths,['/search/'],'one request answers for an article with no Reddit thread');
  }
  await page.keyboard.press('Escape');
  const button=page.locator('#app-list-sync');
  await button.click();
  assert(await waitFor(async()=>await button.getAttribute('aria-description')==='Synced'&&await button.getAttribute('aria-busy')!=='true',12000),'the refresh reports success');
  assert.deepEqual(app.errors,[]);
});

test('Reddit comments load and Refresh succeeds while stored values are slow',{timeout:60000},async t=>{
  const now=Math.floor(Date.now()/1000),article=STORIES[8];
  const app=await launchApp({sharedStore:true,handler:'Userscripts',tabs:true,topHosts:['www.reddit.com'],settings:manualFeeds.settings,values:{
    ...manualFeeds.values,
    'HNewhere:frontpage_feed:/hn/front/':{timestamp:Date.now(),status:'ok',stories:STORIES.slice(8,20).map(item=>({id:String(item.id),source:'hn',url:item.url,title:item.title,by:'fixture',score:17,time:now-3600,descendants:item.comments}))},
  }});
  t.after(()=>app.browser.close());
  await app.context.addInitScript(()=>{
    const store=window.__gmStore;
    window.__gmStore=async(...args)=>{await new Promise(resolve=>setTimeout(resolve,150));return store(...args)};
  });
  const {page}=app,paths=[],post=searchedPost('one1',article.url);
  await app.context.route('https://www.reddit.com/**',route=>{
    const {pathname}=new URL(route.request().url());
    const html=(body,status=200)=>route.fulfill({status,contentType:'text/html; charset=UTF-8',body}).catch(()=>{});
    const json=body=>route.fulfill({json:body}).catch(()=>{});
    if(pathname==='/')return html('<title>Reddit fixture</title>');
    if(pathname==='/api/me.json')return json({data:{name:'fixture'}});
    if(pathname==='/r/popular.json')return json({data:{children:[]}});
    paths.push(pathname);
    if(pathname==='/search/')return html(resultPage('one1'));
    if(pathname==='/duplicates/one1.json')return json([{data:{children:[{kind:'t3',data:post}]}},{data:{children:[]}}]);
    return pathname.includes('/comments/one1')?json(searchedThread('one1',post)):html('<body>Blocked by network security</body>',403);
  });
  await page.goto('https://backchnnl.app/');
  const row=page.locator('#app-list-body .browse-title-link',{hasText:article.title}).first(),refresh=page.locator('#app-list-sync');
  await row.waitFor();
  await page.waitForTimeout(1000);
  await row.click();
  await refresh.click();
  assert(await waitFor(async()=>await page.locator('#comments-content [data-comment-id="reddit:reply_one1"]').count()===1,14000),'the Reddit reply is on screen: '+paths);
  assert(await waitFor(async()=>await refresh.getAttribute('aria-busy')!=='true',25000),'the refresh finishes');
  assert.equal(await refresh.getAttribute('data-issue'),null,'a refresh that reuses a finished read is not badged');
  assert.equal(paths.filter(path=>path==='/search/').length,1,'the finished read is reused: '+paths);
  assert(!JSON.stringify(app.store.get('HNewhere:reddit_shared_refresh')).includes(post.title),'the record that survives Clear Cache holds no thread details');
  assert.deepEqual(app.errors,[]);
});

test('other script managers read the Reddit search page directly',{timeout:20000},async t=>{
  const article=STORIES[0].url,post=searchedPost('one1',article);
  const on=path=>url=>new URL(url).hostname==='www.reddit.com'&&new URL(url).pathname.startsWith(path);
  const app=await launchApp({appHost:new URL(article).hostname,handler:'Tampermonkey',settings:{sources:{hn:false,reddit:true},updateCheck:false},responses:[
    {match:on('/search/'),headers:'content-type: text/html; charset=UTF-8',text:resultPage('one1')},
    {match:on('/duplicates/one1.json'),json:[{data:{children:[{kind:'t3',data:post}]}},{data:{children:[]}}]},
    {match:on('/comments/one1'),json:searchedThread('one1',post)},
    {match:on('/r/news/comments/one1'),json:searchedThread('one1',post)},
    {match:on('/'),status:403,headers:'content-type: text/html',text:'<body>Blocked by network security</body>'},
  ]});
  t.after(()=>app.browser.close());
  await app.page.goto(article);
  await app.page.locator('#hn-restore-button, #hn-collapse-button').click({timeout:10000});
  assert(await waitFor(async()=>await app.page.locator('#comments-content [data-comment-id="reddit:reply_one1"]').count()===1,10000));
  assert.deepEqual(app.errors,[]);
});

for(const blocked of [true,false]) test(`a page with no discussions says ${blocked?'when Reddit could not be checked':'only that none were found'}`,{timeout:20000},async t=>{
  const app=await launchApp({appHost:new URL(STORIES[0].url).hostname,handler:'Tampermonkey',settings:{sources:{hn:false,reddit:true},updateCheck:false},responses:[
    {match:url=>new URL(url).hostname==='www.reddit.com',...(blocked?{status:403,headers:'content-type: text/html',text:'<body>Blocked by network security</body>'}:{json:{data:{children:[]}}})},
  ]});
  t.after(()=>app.browser.close());
  await app.page.goto(STORIES[0].url);
  await app.page.locator('#hn-submit-button').click({timeout:10000});
  const empty=app.page.locator('#comments-content .no-discussion');
  await empty.waitFor({timeout:10000});
  const wanted=blocked?/No discussion found for this page yet\. Reddit couldn't be checked\.$/:/^No discussion found for this page yet\.$/;
  assert(await waitFor(async()=>wanted.test((await empty.textContent()).trim()),6000),await empty.textContent());
});
