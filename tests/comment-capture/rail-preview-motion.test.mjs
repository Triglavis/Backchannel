import test from 'node:test';
import assert from 'node:assert/strict';
import {launchApp, STORIES, waitFor} from './harness.mjs';

const PANES = 'HNewhere:app_panes';
const settings = {sources:{hn:true},frontPageMode:'sources',updateCheck:false};
const key = story => new URL(story.url).hostname + new URL(story.url).pathname;
const entry = {...STORIES[0],key:key(STORIES[0]),source:'hn',permalink:`https://news.ycombinator.com/item?id=${STORIES[0].id}`,addedAt:Date.now()};
const values = {
  [PANES]:{list:false,discussion:true},
  'HNewhere:queue':[entry],
  'HNewhere:favorites':[{...entry,kind:'discussion'}],
};
const rail = (app,view) => app.page.locator(`#app-rail [data-app-view="${view}"]`);
const panelVisible = app => app.page.locator('#app-list').isVisible();
const settled = app => waitFor(()=>app.page.locator('#app').evaluate(node=>!node.classList.contains('list-moving')),1500);

async function ready(app,{collapsed=true}={}){
  app.page.setDefaultTimeout(5000);
  await app.page.goto('https://backchnnl.app/');
  await rail(app,'source:hn').waitFor();
  if(!collapsed)await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
  assert(await waitFor(async()=>(await panelVisible(app))===!collapsed,2000),'initial list preference has loaded');
  assert(await waitFor(async()=>await rail(app,'queue').isEnabled()&&await rail(app,'collection').isEnabled(),2000),'Queue and Collection fixtures enable their real rail controls');
  assert(await settled(app));
}
async function openTimeline(app,view='source:hn',{keyboard=false}={}){
  const control=rail(app,view);
  if(keyboard){await control.focus();await control.press('Enter')}
  else await control.click();
  assert(await waitFor(()=>panelVisible(app),1200),`${view} reveals the collapsed Front Pages panel`);
  assert(await settled(app),'the Timeline entrance settles');
}
async function hoverPanel(app){
  const box=await app.page.locator('#app-list').boundingBox();
  assert(box,'the list is visible to pointer users');
  await app.page.mouse.move(box.x+Math.min(100,box.width/2),box.y+20);
}
async function leavePanel(app){
  const box=await app.page.locator('#app-article-body').boundingBox();
  await app.page.mouse.move(box.x+Math.max(20,box.width-30),box.y+Math.min(200,box.height/2));
}
async function recordToggleFrames(app){
  return app.page.locator('#app').evaluate(root=>new Promise(resolve=>{
    const shadow=root.getRootNode(),list=shadow.querySelector('#app-list');
    const sample=t=>{
      const r=list.getBoundingClientRect();
      return {t,left:r.left,right:r.right,width:r.width,visible:getComputedStyle(list).display!=='none',moving:root.classList.contains('list-moving')};
    };
    const frames=[sample(-1)],start=performance.now();
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'[',code:'BracketLeft',bubbles:true,cancelable:true}));
    frames.push(sample(0));
    function frame(now){
      frames.push(sample(now-start));
      if(now-start<420)requestAnimationFrame(frame);else resolve(frames);
    }
    requestAnimationFrame(frame);
  }));
}

for(const view of ['source:hn','all','queue','collection']){
  test(`Sidebar navigation keeps the Timeline open for ${view}`,{timeout:15000},async()=>{
    const app=await launchApp({sharedStore:true,viewport:{width:1600,height:900},settings,values});
    try{
      await ready(app);
      await openTimeline(app,view,{keyboard:view==='all'});
      assert.equal(await rail(app,view).getAttribute('aria-pressed'),'true');
      await app.page.locator('#app-list-body .browse-title-link').first().waitFor({timeout:3000});
      await hoverPanel(app);
      if(view==='source:hn') await app.page.locator('#app-list-body .browse-title-link').first().click();
      await leavePanel(app);
      await app.page.locator('#app-toggle-sidebar').focus();
      await app.page.keyboard.press('Escape');
      await app.page.waitForTimeout(600);
      assert(await panelVisible(app));
      assert.equal(app.store.get(PANES).list,true);
      await app.page.reload();
      await app.page.locator('#app-list-body .browse-title-link').first().waitFor();
      assert(await panelVisible(app));
      await app.page.keyboard.press('[');
      assert(await waitFor(async()=>!await panelVisible(app),1500));
      assert.equal(app.store.get(PANES).list,false);
      assert.deepEqual(app.errors,[]);
    }finally{await app.browser.close()}
  });
}

for(const {width,saved} of [{width:1600,saved:null},{width:1100,saved:null},{width:701,saved:480}]){
  test(`${width}px list motion stays within its settled border box${saved?' when its saved width is clamped':''}`,{timeout:15000},async()=>{
    const app=await launchApp({sharedStore:true,viewport:{width,height:900},settings,values:{...values,[PANES]:{list:true,discussion:true},...(saved?{'HNewhere:app_list_width':saved}:{})}});
    try{
      await ready(app,{collapsed:false});
      const close=await recordToggleFrames(app),open=await recordToggleFrames(app);
      const initial=close[0],final=open.at(-1),incoming=open.filter(frame=>frame.visible),outgoing=close.filter(frame=>frame.visible);
      assert(final.visible&&!final.moving,'the open panel reaches a settled visible state');
      assert(Math.abs(final.width-initial.width)<=0.75,'opening preserves the actual layout width');
      assert(Math.abs(final.left-initial.left)<=0.75,'opening preserves the actual layout origin');
      assert(incoming.length>=4&&outgoing.length>=4,'real animation frames were sampled in both directions');
      assert(incoming.every(frame=>Math.abs(frame.width-final.width)<=0.75),`incoming border-box width stays ${final.width}px: ${JSON.stringify(incoming)}`);
      assert(outgoing.every(frame=>Math.abs(frame.width-initial.width)<=0.75),`outgoing border-box width stays ${initial.width}px: ${JSON.stringify(outgoing)}`);
      assert(incoming.every(frame=>frame.right<=final.right+0.75),`opening never passes its settled right edge ${final.right}: ${JSON.stringify(incoming)}`);
      for(let index=1;index<incoming.length;index++)assert(incoming[index].right>=incoming[index-1].right-0.75,'the opening panel never snaps backward at settlement');
      if(saved)assert(final.width<saved,'the 701px desktop fixture really exercises the CSS width clamp');
      assert.deepEqual(app.errors,[]);
    }finally{await app.browser.close()}
  });
}
