import test from 'node:test';
import assert from 'node:assert/strict';
import {articleFor, launchApp, STORIES, NOW, waitFor} from './harness.mjs';
import {discussionFixture} from './fixtures.mjs';

const url=STORIES[0].url;
const redditValues={'HNewhere:reddit_tier':{tier:'archive',timestamp:Date.now()}};

async function settled(app){
  assert(await waitFor(async()=>await app.page.locator('#comments-content .comment[data-comment-id]').count()>0&&await app.page.locator('#comments-content .discussion-loading').count()===0&&await app.page.locator('.discussion-progress-strip:not([aria-hidden="true"])').count()===0,15000),'the discussion finishes rendering');
}

test('Sidebar aligns Sort and Sources on the right and uses the Reader Sources menu', {timeout:20000}, async(t)=>{
  const app = await launchApp({topHosts:[new URL(url).hostname], sharedStore:true, settings:{sources:{hn:true},autoOpenSidebar:true,updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page}=app;
  await page.goto(url);
  await settled(app);
  const panel=page.locator('#panel');
  const header=panel.locator(':scope > header');
  const trigger=panel.getByRole('button',{name:'Sources',exact:true});
  assert(await trigger.isVisible(),'even one discussion has a Sources button');
  assert.equal(await header.locator('.wordmark-where').textContent(),'Discussion');
  assert.equal(await page.locator('#comments-content .submission-details, #comments-content .page-header-title').count(),0);
  const [sort, sources, bounds]=await Promise.all([panel.locator('#comment-sort').boundingBox(),trigger.boundingBox(),panel.boundingBox()]);
  assert(Math.abs(sort.y+sort.height/2-sources.y-sources.height/2)<2,'Sort and Sources share a row');
  assert(sources.x>=sort.x+sort.width && bounds.x+bounds.width-sources.x-sources.width<16,'Sources follows Sort at the right edge');
  await trigger.press('Enter');
  const menu=panel.locator('#source-menu');
  assert.equal(await menu.locator('.app-discussion-summary').textContent(),'30 comments');
  assert.equal(await menu.locator('.app-sources-sync').count(),1);
  assert.equal(await menu.locator('+ .app-drop-arrow').count(),1);
  const source=menu.getByRole('link',{name:STORIES[0].title,exact:false});
  assert(await source.isVisible());
  assert.equal(await source.getAttribute('href'),'https://news.ycombinator.com/item?id=9001');
  assert.equal(await menu.locator('[data-discussion-key="hn:9001"] .choice-label').textContent(),'Hacker\u00a0News');
  await page.keyboard.press('Escape');
  assert(await source.isHidden());
  assert(await trigger.evaluate(button=>button.matches(':focus')));
  await trigger.click();
  await header.locator('#browse-toggle .wordmark-root').click();
  await page.locator('#panel.browsing').waitFor();
  assert(await trigger.isHidden());
  assert(await source.isHidden());
  assert.deepEqual(app.errors,[]);
});

test('a narrow phone Sidebar keeps Sources compact and clips the wordmark within the header', {timeout:20000}, async(t)=>{
  const fixture=discussionFixture(url,{rootCount:2,replyRoots:0});
  fixture.posts.splice(2);
  const article=articleFor(url);
  const app=await launchApp({
    topHosts:[new URL(url).hostname],sharedStore:true,handler:'Tampermonkey',
    hasTouch:true,isMobile:true,viewport:{width:393,height:852},
    settings:{sources:{hn:true,reddit:true},autoOpenSidebar:true,updateCheck:false},
    values:redditValues,responses:fixture.responses,
    pages:{[url]:{...article,html:article.html.replace('<head>','<head><meta name="viewport" content="width=device-width, initial-scale=1">')}},
  });
  t.after(()=>app.browser.close());
  const {page}=app;
  await page.goto(url);
  await page.locator('#comments-content [data-comment-id="reddit:root1"]').waitFor();
  await settled(app);

  const handle=await page.locator('#resize-handle').boundingBox();
  const x=handle.x+handle.width/2;
  const y=handle.y+72;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+200,y);
  await page.mouse.up();
  const wordmark=page.locator('#panel > header .wordmark-root');
  assert(await wordmark.evaluate(node=>{
    const button=node.closest('button');
    return node.scrollWidth>node.clientWidth &&
      getComputedStyle(node).textOverflow==='ellipsis' &&
      node.getBoundingClientRect().right<=button.getBoundingClientRect().right;
  }),'Backchannel ellipsizes inside its button at the minimum Sidebar width');

  await page.getByRole('button',{name:'Sources',exact:true}).tap();
  const menu=page.locator('#source-menu');
  const group=menu.getByRole('button',{name:/Reddit discussions/});
  assert((await group.boundingBox()).height<=30,'the source group fits a compact row');
  assert(await waitFor(()=>menu.evaluate(node=>{
    const {left,right}=node.getBoundingClientRect();
    const panel=node.closest('#panel').getBoundingClientRect();
    return left>=panel.left-1 && right<=panel.right+1;
  })),'the menu fits within the resized Sidebar');
  const first=menu.getByRole('checkbox',{name:'r/community0',exact:true});
  assert(await first.isVisible());
  await group.tap();
  assert(await first.isHidden());
  await group.tap();
  await first.uncheck();
  assert(await menu.isVisible());
  await page.keyboard.press('Escape');
  await wordmark.tap();
  await page.locator('#panel.browsing').waitFor();
  await wordmark.tap();
  await page.locator('#sidebar-discussion-tools').waitFor();
  assert.deepEqual(app.errors,[]);
});

test('Sidebar header saves and removes the current page from Collection', {timeout:20000}, async(t)=>{
  const app=await launchApp({topHosts:[new URL(url).hostname],sharedStore:true,settings:{sources:{hn:true},autoOpenSidebar:true,updateCheck:false}});
  t.after(()=>app.browser.close());
  await app.page.goto(url);
  await settled(app);
  const save=app.page.locator('#panel > header').getByRole('button',{name:'Save to Collection',exact:true});
  assert(await save.isVisible());
  assert.equal(await save.getAttribute('aria-pressed'),'false');
  await save.click();
  assert(await waitFor(()=>app.store.get('HNewhere:favorites')?.some(entry=>entry.url===url)));
  const remove=app.page.locator('#panel > header').getByRole('button',{name:'Remove from Collection',exact:true});
  assert.equal(await remove.getAttribute('aria-pressed'),'true');
  await remove.click();
  assert(await waitFor(()=>app.store.get('HNewhere:favorites')?.length===0));
  assert.equal(await save.getAttribute('aria-pressed'),'false');
});

for(const surface of ['Reader','Sidebar'])test(`${surface} names the selected discussions in the comment eyebrow style`,{timeout:20000},async(t)=>{
  const sidebar=surface==='Sidebar';
  const fixture=discussionFixture(url,{rootCount:2,replyRoots:0});
  fixture.posts.splice(3);
  const app=await launchApp({
    topHosts:[new URL(url).hostname],sharedStore:true,handler:'Tampermonkey',
    settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',autoOpenSidebar:sidebar,updateCheck:false},
    values:redditValues,responses:fixture.responses,
  });
  t.after(()=>app.browser.close());
  const {page}=app;
  await page.goto(sidebar?url:'https://backchnnl.app/');
  if(!sidebar)await page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
  await page.locator('#comments-content .comment[data-comment-id="reddit:aux2x0"]').waitFor();
  await settled(app);
  await page.locator(`${sidebar?'#sidebar-discussion-meta':'#app-discussion-meta'} .page-header-disclosure`).click();
  await page.locator('#source-menu [data-discussion-key="hn:9001"] input').uncheck();
  const byline=page.locator('#filter-banner .app-discussion-byline');
  assert.equal(await byline.textContent(),'Only showing 3 discussions: r/community0, r/community1, & r/community2');
  const links=byline.getByRole('link');
  assert.equal(await links.count(),3);
  assert.equal(await links.first().getAttribute('href'),'https://www.reddit.com'+fixture.posts[0].permalink);
  const style=node=>node.evaluate(element=>{
    const {fontFamily,fontSize,fontWeight,color}=getComputedStyle(element);
    return {fontFamily,fontSize,fontWeight,color};
  });
  const eyebrow=page.locator('#comments-content .comment-attribution .comment-source').first();
  assert.deepEqual(await style(links.first()),await style(eyebrow));
  assert.equal(await links.first().evaluate(link=>getComputedStyle(link).textDecorationStyle),'dotted');
  assert.deepEqual(app.errors,[]);
});

test('Reader keeps the unfiltered byline hidden as sources arrive',{timeout:30000},async()=>{
  const fixture=discussionFixture(url,{rootCount:2,replyRoots:0});
  const app=await launchApp({sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',updateCheck:false},values:redditValues,responses:fixture.responses});
  try{
    app.page.setDefaultTimeout(6000);
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
    await app.page.evaluate(()=>{
      const request=window.__gmXHR;
      window.__gmXHR=async options=>{
        if(options.url.includes('/api/posts/search')&&!window.__releaseRedditDiscovery)await new Promise(resolve=>window.__releaseRedditDiscovery=resolve);
        return request(options);
      };
    });
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]').first().waitFor();
    const byline = app.page.locator('#filter-banner');
    assert(await byline.isHidden(),'the unfiltered single discussion starts with comments');
    await app.page.locator('#app-discussion-meta .page-header-disclosure').click();
    assert.equal(await app.page.locator('#app-discussion-meta .source-menu').isVisible(),true);
    const menu = app.page.locator('#app-discussion-meta .source-menu');
    assert.equal(await menu.getByRole('link',{name:STORIES[0].title,exact:true}).getAttribute('href'),'https://news.ycombinator.com/item?id=9001');
    assert.equal(await menu.locator('.app-discussion-summary').textContent(),'30 comments');
    const hnDiscussions = menu.locator('[data-discussion-key="hn:9001"] input');
    assert(await hnDiscussions.isVisible(),'the Hacker News filter is visible directly in Sources');
    assert.equal(await menu.getByRole('button',{name:/Hacker\sNews discussions/i}).count(),0);
    await hnDiscussions.focus();
    await app.page.waitForFunction(()=>window.__releaseRedditDiscovery);
    await app.page.evaluate(()=>window.__releaseRedditDiscovery());
    await app.page.locator('#comments-content .comment[data-comment-id="reddit:root0"]').waitFor();
    await settled(app);
    assert.equal(await app.page.locator('#app-discussion-meta [data-select-all] input').isChecked(),true,'newly discovered sources are included');
    assert(await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]:not(.comment-filter-hidden)').count()>0);
    assert.equal(await app.page.locator('#filter-banner:not(.hidden)').count(),0,'an unfiltered discussion with multiple sources has no focus banner');
    assert(await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]').count()>0);
    assert.equal(await app.page.locator('#app-discussion-meta .source-menu').isVisible(),true,'the open Sources menu stays open when the discussion choices update');
    assert(await hnDiscussions.isChecked(),'the selected source remains checked as the source list grows');
    assert(await hnDiscussions.evaluate(input=>input.matches(':focus')),'keyboard focus stays on the source checkbox during discovery');
    const all = menu.getByRole('checkbox', {name:'All sources',exact:true});
    await all.uncheck();
    const empty = app.page.locator('#comments-content .app-discussion-empty').getByText('No discussions selected.', {exact:true});
    assert(await empty.isVisible(), 'unchecking all sources shows the discussion empty state');
    assert.equal(await app.page.locator('#filter-banner').isVisible(), false);
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id]:not(.comment-filter-hidden)').count(), 0);
    assert.equal(await empty.evaluate(node => getComputedStyle(node).justifyContent), 'center');
    const first = menu.locator('[data-discussion-key="reddit:fixture0"] input');
    await menu.getByRole('button',{name:/Reddit discussions/i}).click();
    await first.check();
    assert.equal(await empty.isVisible(), false);
    assert(await waitFor(async()=>await app.page.locator('#filter-banner:not(.hidden)').count()===1,3000),'choosing a discussion deliberately still shows focus');
    const source = byline.getByRole('link',{name:'r/community0',exact:true});
    const clear = byline.getByRole('button',{name:'Show all discussions',exact:true});
    assert.equal(await source.getAttribute('href'),'https://www.reddit.com' + fixture.posts[0].permalink);
    assert(await clear.isVisible());
    assert.equal(await clear.textContent(),'','the clear button has no visible text');
    assert.equal(await clear.locator('svg').count(),1,'the clear button displays the close icon');
    const [titleBox, clearBox, sourceBox, checkboxBox] = await Promise.all([
      app.page.locator('#panel .header-static-title').boundingBox(),
      clear.boundingBox(), source.boundingBox(), first.boundingBox(),
    ]);
    assert.equal(clearBox.width,checkboxBox.width,'the close button is as wide as a Sources checkbox');
    assert.equal(clearBox.height,checkboxBox.height,'the close button is as tall as a Sources checkbox');
    assert(Math.abs(clearBox.x - titleBox.x) < 1,'the filtered byline starts at the Discussion title inset');
    assert(clearBox.x + clearBox.width <= sourceBox.x,'the close icon precedes the source');
    assert(clearBox.y + clearBox.height > sourceBox.y && sourceBox.y + sourceBox.height > clearBox.y,'the source and close icon are on the same line');
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]:not(.comment-filter-hidden)').count(),0,'a focused discussion actually filters the other source');
    const group = menu.locator('.choice-sub').filter({has:app.page.locator('[data-discussion-key="reddit:fixture0"]')}).locator('[data-source-group] input');
    assert(await all.evaluate(input=>input.indeterminate),'All sources marks a partial selection');
    assert(await group.evaluate(input=>input.indeterminate),'the Reddit group marks a partial selection');
    await group.click();
    assert(await group.isChecked(),'checking a group selects its discussions');
    assert.equal(await byline.getByRole('link').count(),fixture.posts.length,'each selected discussion has its own source link');
    assert.equal(await byline.getByRole('link',{name:'r/community1',exact:true}).getAttribute('href'),'https://www.reddit.com' + fixture.posts[1].permalink);
    assert(await app.page.locator('#comments-content .comment[data-comment-id="reddit:root1"]').isVisible());
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id^="hn:"]:not(.comment-filter-hidden)').count(),0,'checking a group leaves other sources excluded');
    assert(await menu.isVisible(),'checkbox changes leave the menu open');
    await app.page.locator('#app-discussion-meta .page-header-disclosure').click();
    await clear.click();
    assert(await waitFor(async()=>await app.page.locator('#filter-banner:not(.hidden)').count()===0,3000),'the close icon clears the discussion filter');
    await app.page.locator('#app-discussion-meta .page-header-disclosure').click();
    assert(await all.isChecked());
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('the phone Reader opens a single discussion from Sources',{timeout:20000},async()=>{
  const app=await launchApp({
    sharedStore:true, hasTouch:true, viewport:{width:390,height:844},
    settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false},
  });
  try{
    const {page}=app;
    page.setDefaultTimeout(5000);
    await page.goto('https://backchnnl.app/');
    await page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
    await page.locator('#app-bar-discussion').click();
    await settled(app);
    assert(await page.locator('#filter-banner').isHidden());
    await page.locator('#app-discussion-meta .page-header-disclosure').click();
    const source=page.locator('#source-menu').getByRole('link',{name:STORIES[0].title,exact:true});
    const permalink='https://news.ycombinator.com/item?id='+STORIES[0].id;
    assert(await source.isVisible());
    assert.equal(await source.getAttribute('href'),permalink);
    assert.equal(await source.getAttribute('target'),'_blank');
    const [tab]=await Promise.all([app.context.waitForEvent('page',{timeout:5000}),source.click()]);
    await tab.waitForURL(permalink);
    assert.equal(await page.locator('#app[data-stage="discussion"]').count(),1);
    assert.equal(await page.locator('#app-article-open').getAttribute('href'),STORIES[0].url);
    await tab.close();
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

for (const sidebar of [true, false]) {
  test(`the ${sidebar ? 'Sidebar keeps the focused byline above the comments' : 'phone Reader gives the focused quote room above its divider'}`, {timeout:20000}, async(t)=>{
    const app = await launchApp({
      topHosts: [new URL(url).hostname],
      ...(sidebar ? {} : {hasTouch: true, viewport: {width: 390, height: 844}}),
      settings: {autoOpenSidebar: true, sources: {hn: true}, updateCheck: false},
    });
    t.after(()=>app.browser.close());
    const {page} = app;
    page.setDefaultTimeout(6000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(sidebar ? url : 'https://backchnnl.app/');
    if (!sidebar) {
      await page.locator('#app-list-body .browse-title-link').first().click();
      await page.locator('#app-bar-discussion').click();
    }
    await settled(app);
    const banner = page.locator('#filter-banner');
    const focus = page.locator(`#comments-content .comment[data-comment-id="hn:${sidebar ? 900119 : 900100}"] .focus-link`);
    if (sidebar) {
      await focus.scrollIntoViewIfNeeded();
      assert(await page.locator('#comments').evaluate(node => node.scrollTop > 0), 'the focused comment starts below the title');
    }
    await focus.press('Enter');
    const close = banner.getByRole('button', {name: 'Show all comments', exact: true});
    await close.waitFor();
    const source = banner.getByRole('link', {name: 'Hacker News', exact: true});
    assert.equal(await source.count(), 1, 'the discussion source is linked in the byline');
    assert.equal(await source.getAttribute('target'), '_blank');
    assert(await banner.getByText('Focused comment', {exact: true}).isVisible());
    const layout = await banner.evaluate(node=>{
      const comments = node.closest('#comments');
      const {left, right, top, bottom} = node.getBoundingClientRect();
      const frame = comments.getBoundingClientRect();
      const list = comments.querySelector('.top-level-comments').getBoundingClientRect();
      const quote = node.querySelector('.filter-banner-quote').getBoundingClientRect();
      return {
        start: left-frame.left-comments.clientLeft,
        end: frame.left+comments.clientLeft+comments.clientWidth-right,
        top: top-frame.top+comments.scrollTop,
        beforeComments: bottom <= list.top + 1,
        quoteGap: bottom - quote.bottom - parseFloat(getComputedStyle(node).borderBottomWidth),
        border: getComputedStyle(node).borderBottomWidth,
      };
    });
    assert.equal(layout.border, '1px');
    assert(Math.abs(layout.start)<1 && Math.abs(layout.end)<1, 'the divider spans the discussion pane');
    if (sidebar) {
      assert.equal(await page.locator('#comments-content .submission-details').count(),0);
      assert(layout.beforeComments, 'the byline sits above the focused discussion');
      assert(await waitFor(()=>page.locator('#comments').evaluate(node=>node.scrollTop <= 1)), 'focusing a lower comment reveals the byline');
    } else {
      assert(Math.abs(layout.top-12)<1, 'the byline uses the same top inset even when the story details are visible');
      assert(layout.quoteGap >= 12, 'the quote has bottom padding before the horizontal rule');
    }
    await close.click();
    await banner.waitFor({state: 'hidden'});
    assert(await focus.isVisible());
    assert.deepEqual(app.errors, []);
  });
}

test('an open Reader Sources menu keeps keyboard focus when the first comments finish loading', {timeout:25000}, async(t)=>{
  const app = await launchApp({sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  t.after(()=>app.browser.close());
  const {page} = app;
  await page.goto('https://backchnnl.app/');
  const article = page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first();
  await article.waitFor();
  await page.evaluate(()=>{
    const request = window.__gmXHR;
    const gate = new Promise(release=>{ window.__releaseSourceThread = release; });
    window.__gmXHR = async options=>{
      if (options.url.endsWith('/v0/item/9001.json')) await gate;
      return request(options);
    };
  });
  await article.click();
  const trigger = page.locator('#app-discussion-meta .page-header-disclosure');
  await trigger.press('Enter');
  const menu = page.getByRole('group',{name:'Filter discussions by source'});
  const choice = menu.locator('[data-discussion-key="hn:9001"] input');
  await choice.focus();
  await page.evaluate(()=>window.__releaseSourceThread());
  await settled(app);
  assert(await menu.isVisible(),'loading the first comments keeps the Source menu open');
  assert(await choice.isChecked());
  assert(await choice.evaluate(input=>input.matches(':focus')));
  assert.deepEqual(app.errors,[]);
});

test('Reader source groups can fold and reopen independently of their selection', {timeout:30000}, async(t)=>{
  const fixture = discussionFixture(url,{rootCount:2,replyRoots:0});
  const app = await launchApp({sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:true,reddit:true},frontPageMode:'sources',updateCheck:false},values:redditValues,responses:fixture.responses});
  t.after(()=>app.browser.close());
  const {page} = app;
  await page.goto('https://backchnnl.app/');
  await page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
  await page.locator('#comments-content .comment[data-comment-id="reddit:root0"]').waitFor();
  await settled(app);
  const trigger = page.locator('#app-discussion-meta .page-header-disclosure');
  await trigger.press('Enter');
  const menu = page.getByRole('group',{name:'Filter discussions by source'});
  const thread = menu.locator('[data-discussion-key="reddit:fixture0"] input');
  const platform = menu.getByRole('checkbox',{name:'Reddit',exact:true});
  const all = menu.getByRole('checkbox',{name:'All sources',exact:true});
  const toggle = menu.getByRole('button',{name:/Reddit discussions/i});
  assert(await thread.isHidden(),'large source lists open at their platform headings');
  assert(await platform.isChecked());
  await platform.uncheck();
  assert(await thread.isHidden(),'selecting a platform does not expand it');
  assert(await all.evaluate(box=>box.indeterminate));
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  assert(await thread.isVisible());
  assert(!(await thread.isChecked()));
  await thread.check();
  await toggle.press('Space');
  assert(await thread.isHidden());
  assert(await thread.isChecked());
  assert(await platform.evaluate(box=>box.indeterminate),'a folded platform still communicates its partial selection');
  await toggle.press('Escape');
  assert(await trigger.evaluate(button=>button.matches(':focus')));
  await trigger.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert(await toggle.evaluate(button=>button.matches(':focus')),'keyboard reopening returns to the last platform');
  await all.check();
  assert(await platform.isChecked(),'All includes hidden discussions');
  assert(await thread.isHidden());
  await toggle.click();
  await page.keyboard.press('Escape');
  assert(await trigger.evaluate(button=>button.matches(':focus')),'a pointer disclosure still accepts Escape');
  assert.deepEqual(app.errors,[]);
});

for(const pendingFocus of [false,true])test(`Reader clears ${pendingFocus?'a pending comment focus':'the previous focus banner'} as soon as another article is selected`,{timeout:25000},async()=>{
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true},frontPageMode:'sources',updateCheck:false}});
  try{
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    await settled(app);
    const focus=app.page.locator('#comments-content .focus-link').first();
    if (!pendingFocus) {
      await focus.click();
      await app.page.locator('#filter-banner').getByText('Focused comment',{exact:true}).waitFor();
    }
    await app.page.evaluate(()=>{
      const request=window.__gmXHR;
      window.__gmXHR=async options=>{
        await new Promise(resolve=>{(window.__releaseNextRequests||=[]).push(resolve)});
        return request(options);
      };
    });
    if(pendingFocus){
      await focus.evaluate((element,title)=>{
        element.click();
        [...element.getRootNode().querySelectorAll('#app-list-body .browse-title-link')].find(link=>link.textContent.trim()===title).click();
      },STORIES[1].title);
    }else await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[1].title}).first().click();
    await app.page.waitForFunction(()=>window.__releaseNextRequests?.length>0);
    assert.equal(await app.page.locator('#filter-banner:not(.hidden)').count(),0,'the previous banner cannot return in the provisional header while the next story loads');
    assert.equal(await app.page.locator('#filter-banner-quote').textContent(),'','old attribution is reset with the article');
    if(pendingFocus){
      await new Promise(resolve=>setTimeout(resolve,250));
      assert.equal(await app.page.locator('#filter-banner:not(.hidden)').count(),0,'the previous article’s queued animation cannot repaint its focus banner');
      assert.equal(await app.page.locator('#filter-banner-quote').textContent(),'');
      assert.equal(await app.page.locator('#comments-content').evaluate(node=>node.classList.contains('comments-transitioning')),false);
    }
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

for(const mode of ['Sidebar','Reader'])test(`${mode} Sources shows a single reported count without partial-refresh diagnostics`,{timeout:30000},async()=>{
  const fixture=discussionFixture(url,{rootCount:2,replyRoots:0});
  const title='A long source post title with enough detail to wrap across several lines in the menu. '.repeat(4).trim();
  fixture.posts[0].title=title;
  const tree=fixture.responses.find(response=>response.match('https://fixture/api/comments/tree?link_id=t3_fixture0'));
  const sidebar=mode==='Sidebar';
  const app=await launchApp({...(sidebar?{appHost:new URL(url).hostname}:{}),sharedStore:true,handler:'Tampermonkey',settings:{sources:{hn:!sidebar,reddit:true},autoOpenSidebar:sidebar,frontPageMode:'sources',updateCheck:false},values:redditValues,responses:fixture.responses});
  try{
    await app.page.goto(sidebar?url:'https://backchnnl.app/');
    if(!sidebar)await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    await app.page.locator('#comments-content .comment[data-comment-id="reddit:root0"]').waitFor();
    await settled(app);
    const disclosure=app.page.locator(sidebar?'#sidebar-discussion-meta .page-header-disclosure':'#app-discussion-meta .page-header-disclosure');
    await disclosure.click();
    const menu=app.page.locator('#source-menu');
    await menu.getByRole('button',{name:/Reddit discussions/i}).click();
    const entry=menu.locator('.source-menu-entry').filter({has:app.page.locator('[data-discussion-key="reddit:fixture0"]')});
    assert.match(await menu.locator('.app-discussion-summary').textContent(),/^\d+ comments across \d+ discussions$/);
    assert.equal(await app.page.locator('#comments-content .page-header-meta').count(),0);
    const link=entry.locator('.discussion-thread-link');
    assert.equal(await link.textContent(),title);
    const size=await link.evaluate(element=>({height:element.getBoundingClientRect().height,line:parseFloat(getComputedStyle(element).lineHeight),clamp:getComputedStyle(element).webkitLineClamp}));
    assert.equal(size.clamp,'2');
    assert(Math.abs(size.height-2*size.line)<1,'long titles are clipped to two lines');
    assert.equal(await entry.locator('.source-menu-row .source-menu-count').textContent(),'2156','the count is on the same row as the community');
    assert.doesNotMatch(await entry.innerText(),/\b2156 comments\b/);
    assert.equal(await menu.locator('.discussion-source-status').count(),0,'partial load diagnostics are not displayed');
    await disclosure.click();
    tree.json={data:fixture.trees.get('fixture0').slice(0,1)};
    await app.page.locator(sidebar?'#browse-home-sync':'#app-list-sync').click();
    assert(await waitFor(async()=>await app.page.locator(sidebar?'#browse-home-sync':'#app-list-sync').getAttribute('aria-busy')!=='true',15000));
    await settled(app);
    assert.equal(await app.page.locator('#comments-content .comment[data-comment-id="reddit:root1"]').count(),1,'comments omitted by the partial refresh stay available');
    await disclosure.click();
    assert.equal(await menu.locator('.discussion-source-status').count(),0,'retaining saved comments does not add a partial-refresh announcement');
    assert.doesNotMatch(await menu.innerText(),/loaded|refresh|retry/i);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

for(const commentsAvailable of [false,true])test(`Sources ${commentsAvailable?'keeps real comments despite a zero metadata count':'omits a discussion with no comments'}`,{timeout:20000},async()=>{
  const now=new Date().toISOString();
  const post={post:{id:71,name:'A matching article',url,published:now,creator_id:4},creator:{name:'reader',actor_id:'https://lemmy.world/u/reader'},community:{name:'empty',actor_id:'https://lemmy.world/c/empty'},counts:{comments:0,score:1}};
  const comments=commentsAvailable?[{comment:{id:72,post_id:71,creator_id:4,content:'A real comment despite stale counts',published:now,path:'0.72'},creator:post.creator,counts:{score:1}}]:[];
  const app=await launchApp({sharedStore:true,settings:{sources:{hn:true,lemmy:true},frontPageMode:'sources',updateCheck:false},responses:[
    {match:path=>path.includes('lemmy.world/api/v3/search'),json:{posts:[post]}},
    {match:path=>path.includes('lemmy.world/api/v3/comment/list'),json:{comments}},
  ]});
  try{
    await app.page.goto('https://backchnnl.app/');
    await app.page.locator('#app-list-body .browse-title-link',{hasText:STORIES[0].title}).first().click();
    await settled(app);
    await app.page.locator('#app-discussion-meta .page-header-disclosure').click();
    const entry=app.page.locator('#app-discussion-meta .source-menu-entry').filter({has:app.page.locator('[data-discussion-key="lemmy:71"]')});
    assert.equal(await entry.count(),commentsAvailable?1:0,'only a discussion that can contribute comments is selectable');
    if(commentsAvailable){
      assert.equal(await app.page.locator('#comments-content .comment[data-comment-id="lemmy:72"]').count(),1);
      assert.equal((await entry.locator('.source-menu-hint').innerText()).trim(),'A matching article');
      assert.equal(await entry.locator('.source-menu-count').textContent(),'1');
      await app.page.locator('#app-discussion-meta [data-select-all] input').uncheck();
      await entry.locator('input').check();
      assert(await waitFor(async()=>await app.page.locator('#filter-banner:not(.hidden)').count()===1,3000));
      assert.match(await app.page.locator('#filter-banner .app-discussion-byline').textContent(),/^Only showing 1 discussion: /);
    }else{
      assert(await app.page.locator('#filter-banner').isHidden());
      const source = app.page.locator('#source-menu').getByRole('link',{name:STORIES[0].title,exact:true});
      assert.equal(await source.isVisible(),true,'the single remaining discussion can still be opened at its source');
      assert.equal(await source.getAttribute('href'),'https://news.ycombinator.com/item?id=9001');
    }
    assert.doesNotMatch(await app.page.locator('#app-discussion-meta .source-menu').innerText(),/\b0 comments\b/);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('Sidebar shows comments and the Sources link when an empty source is omitted',{timeout:20000},async()=>{
  const post={post:{id:71,name:'An empty match',url,published:new Date().toISOString()},creator:{name:'reader'},community:{name:'empty'},counts:{comments:0}};
  const app=await launchApp({appHost:new URL(url).hostname,sharedStore:true,settings:{sources:{hn:true,lemmy:true},autoOpenSidebar:true,updateCheck:false},responses:[
    {match:path=>path.includes('lemmy.world/api/v3/search'),json:{posts:[post]}},
    {match:path=>path.includes('lemmy.world/api/v3/comment/list'),json:{comments:[]}},
  ]});
  try{
    await app.page.goto(url);
    await settled(app);
    assert.equal(await app.page.locator('#comments-content .submission-details').count(),0);
    assert(await app.page.locator('#comments-content .comment[data-story-id="9001"]').first().isVisible());
    await app.page.getByRole('button',{name:'Sources',exact:true}).click();
    const source=app.page.locator('#source-menu').getByRole('link',{name:STORIES[0].title,exact:true});
    assert(await source.isVisible());
    assert.equal(await source.getAttribute('href'),'https://news.ycombinator.com/item?id=9001');
    assert.equal(await app.page.locator('#source-menu [data-discussion-key="lemmy:71"]').count(),0);
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

test('correcting a stale source count preserves the unread sorting control',{timeout:20000},async()=>{
  const now=new Date().toISOString();
  const creator={name:'reader',actor_id:'https://lemmy.world/u/reader'};
  const post={post:{id:71,name:'A matching article',url,published:now},creator,community:{name:'stale'},counts:{comments:0}};
  const app=await launchApp({appHost:new URL(url).hostname,sharedStore:true,settings:{sources:{hn:true,lemmy:true},autoOpenSidebar:true,newCommentsFirst:true,updateCheck:false},values:{'HNewhere:seen_comments':{'hn:9001':NOW-3600,'lemmy:71':NOW-3600}},responses:[
    {match:path=>path.includes('lemmy.world/api/v3/search'),json:{posts:[post]}},
    {match:path=>path.includes('lemmy.world/api/v3/comment/list'),json:{comments:[{comment:{id:72,post_id:71,content:'A new comment',published:now,path:'0.72'},creator,counts:{score:1}}]}},
  ]});
  try{
    await app.page.goto(url);
    await app.page.locator('#comments-content .comment[data-comment-id="lemmy:72"]').waitFor();
    await settled(app);
    const sort=app.page.locator('#comment-sort');
    const menu=app.page.locator('#comment-sort-options');
    const unread=menu.getByRole('menuitemcheckbox',{name:'Prioritize unread comments',exact:true});
    assert.equal(await app.page.locator('#sort-new-first').isVisible(),false,'the unread control is inside the dropdown');
    await sort.click();
    assert.equal(await menu.getByRole('menuitemradio',{name:'Best',exact:true}).getAttribute('aria-checked'),'true');
    assert.equal(await menu.locator('[role="separator"] + [role="menuitemcheckbox"]').count(),1,'a divider separates the toggle from the sort choices');
    assert.equal(await unread.getAttribute('aria-checked'),'true','count reconciliation preserves the unread preference');
    await app.page.keyboard.press('End');
    assert(await unread.evaluate(node=>node.matches(':focus')),'the unread toggle is reachable from the keyboard');
    await app.page.keyboard.press('Space');
    assert(await waitFor(()=>app.store.get('HNewhere:settings')?.newCommentsFirst===false),'the toggle saves the preference');
    await app.page.reload();
    await app.page.locator('#comments-content .comment[data-comment-id="lemmy:72"]').waitFor();
    await settled(app);
    await sort.click();
    assert.equal(await menu.getByRole('menuitemradio',{name:'Best',exact:true}).getAttribute('aria-checked'),'true','toggling unread keeps the selected sort order');
    assert.equal(await unread.getAttribute('aria-checked'),'false','the unread preference persists');
    assert.deepEqual(app.errors,[]);
  }finally{await app.browser.close()}
});

const GRADES_URL='https://topics.backchnnl.app/api/topics/comment-grades';

function gradedThread(){
  const page='https://graded.example.com/2026/12/post';
  const story={id:9300,title:'Graded post',url:page,comments:4};
  const kids=[930001,930002,930003,930004];
  const texts={
    930001:'This is absolutely incredible and I am so happy to see it. What a wonderful, wonderful day for everyone who has followed this story from the very start, and for everyone who kept believing it would finally happen one day.',
    930002:'This is absolutely incredible and I am so happy to see it, truly a wonderful day for everyone involved here.',
    930003:'The second chart double-counts the March shipments, which is why the year-on-year jump looks twice as large as the filings show.',
    930004:'+1',
  };
  const responses=[
    {match:(u)=>u==='https://hacker-news.firebaseio.com/v0/item/9300.json',json:{id:9300,type:'story',by:'poster',title:story.title,url:page,score:50,time:NOW-3600,descendants:4,kids}},
    ...kids.map((id,k)=>({match:(u)=>u===`https://hacker-news.firebaseio.com/v0/item/${id}.json`,json:{id,type:'comment',by:'reader'+k,text:texts[id],time:NOW-600*(k+1),parent:9300,kids:[]}})),
  ];
  return {page,story,responses,grades:{version:1,generatedAt:new Date(NOW).toISOString(),threads:[[9300,[930001,930002],[930003,930004]]]}};
}

test('Best sinks short comments graded as reactions, never long ones, and keeps today\'s rule for the rest', {timeout:30000}, async(t)=>{
  const {page,story,responses,grades}=gradedThread();
  const app=await launchApp({topHosts:[new URL(page).hostname],sharedStore:true,extraStories:[story],settings:{sources:{hn:true},autoOpenSidebar:true,updateCheck:false},
    responses:[...responses,{match:(u)=>u===GRADES_URL,json:grades}]});
  t.after(()=>app.browser.close());
  await app.page.goto(page);
  const roots=app.page.locator('#comments-content .top-level-comments > .comment[data-comment-id]');
  assert(await waitFor(async()=>await roots.count()===4,15000));
  assert.deepEqual(await roots.evaluateAll((nodes)=>nodes.map((node)=>node.dataset.commentId)),['hn:930001','hn:930003','hn:930002','hn:930004'],
    'a long graded reaction stays up, a shorter one sinks, and a +1 graded as an addition still sinks under today\'s rule');
  assert.deepEqual(app.errors,[]);
});

test('the comment grades file is fetched once and reused on the next page load', {timeout:40000}, async(t)=>{
  const {page,story,responses,grades}=gradedThread();
  let fetched=0;
  const app=await launchApp({topHosts:[new URL(page).hostname],sharedStore:true,extraStories:[story],settings:{sources:{hn:true},autoOpenSidebar:true,updateCheck:false},
    responses:[...responses,{match:(u)=>u===GRADES_URL&&++fetched>0,json:grades}]});
  t.after(()=>app.browser.close());
  const roots=app.page.locator('#comments-content .top-level-comments > .comment[data-comment-id]');
  for(let visit=0;visit<2;visit++){
    await app.page.goto(page);
    assert(await waitFor(async()=>await roots.count()===4,15000));
    assert.equal(await roots.first().getAttribute('data-comment-id'),'hn:930001');
  }
  assert.equal(fetched,1);
  assert.deepEqual(app.errors,[]);
});

test('Best lets substantive comments lead over low-content ones near the top', {timeout:30000}, async(t)=>{
  const page='https://ranked.example.com/2026/12/post';
  const story={id:9200,title:'Ranked post',url:page,comments:4};
  const kids=[920001,920002,920003,920004];
  const texts={
    920001:'Great post!',
    920002:'The figures in the second chart double-count the March shipments, which is why the year-on-year jump looks twice as large as the filings show.',
    920003:'+1',
    920004:'See the original filing for the full numbers: <a href="https://filings.example.org/q3">filings.example.org/q3</a>',
  };
  const app=await launchApp({topHosts:[new URL(page).hostname],sharedStore:true,extraStories:[story],settings:{sources:{hn:true},autoOpenSidebar:true,updateCheck:false},
    responses:[
      {match:(u)=>u==='https://hacker-news.firebaseio.com/v0/item/9200.json',json:{id:9200,type:'story',by:'poster',title:story.title,url:page,score:50,time:NOW-3600,descendants:4,kids}},
      ...kids.map((id,k)=>({match:(u)=>u===`https://hacker-news.firebaseio.com/v0/item/${id}.json`,json:{id,type:'comment',by:'reader'+k,text:texts[id],time:NOW-600*(k+1),parent:9200,kids:[]}})),
    ]});
  t.after(()=>app.browser.close());
  await app.page.goto(page);
  const roots=app.page.locator('#comments-content .top-level-comments > .comment[data-comment-id]');
  assert(await waitFor(async()=>await roots.count()===4,15000));
  assert.deepEqual(await roots.evaluateAll((nodes)=>nodes.map((node)=>node.dataset.commentId)),['hn:920002','hn:920004','hn:920001','hn:920003']);
  assert.deepEqual(app.errors,[]);
});
