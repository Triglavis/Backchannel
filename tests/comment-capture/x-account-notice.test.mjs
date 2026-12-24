import test from 'node:test';
import assert from 'node:assert/strict';
import {launchApp, STORIES, waitFor} from './harness.mjs';

const NOTICE = 'HNewhere:x_account_notice';
const ACCOUNT = 'HNewhere:source_account:x';
const PUBLISHER = new URL(STORIES[0].url).hostname;

async function start(t, {surface = 'Reader', values = {}, sources = {}, ready: shown = surface === 'Reader' ? '#app-list-body .browse-title-link' : '#panel', ...options} = {}) {
  const app = await launchApp({sharedStore: true, tabs: true, handler: 'Tampermonkey', values: {[NOTICE]: false, ...values},
    settings: {sources: {hn: true, x: true, ...sources}, autoOpenSidebar: true, frontPageMode: 'sources', updateCheck: false},
    ...(surface === 'Reader' ? {} : {appHost: PUBLISHER}), topHosts: ['x.com', 'www.reddit.com'], ...options});
  t.after(() => app.browser.close());
  const {page} = app;
  page.setDefaultTimeout(6000);
  const notice = page.getByRole('dialog', {name: 'X could suspend your account', exact: true});
  const ready = () => page.locator(shown).first().waitFor();
  await page.goto(surface === 'Reader' ? 'https://backchnnl.app/' : STORIES[0].url);
  await ready();
  return {...app, notice, async reopen() { await page.reload(); await ready(); await page.waitForTimeout(700); }};
}

for (const surface of ['Reader', 'Sidebar']) test(`${surface} warns once that X could suspend a signed-in account and can keep searching`, {timeout: 30000}, async t => {
  const app = await start(t, {surface});
  await app.notice.waitFor();
  const words = await app.notice.innerText();
  assert(words.includes('searches X in a background tab using your account') && words.includes('sometimes permanently'), words);
  assert.deepEqual(await app.notice.getByRole('button').allTextContents(), ['Stop searching X', 'Keep searching']);
  await app.notice.getByRole('button', {name: 'Keep searching', exact: true}).click();
  await app.notice.waitFor({state: 'detached'});
  assert(await waitFor(() => app.store.get(NOTICE) === true));
  assert.equal(app.store.get(ACCOUNT), 'signed-in');
  await app.reopen();
  assert.equal(await app.notice.count(), 0, 'it shows once');
  assert.deepEqual(app.errors, []);
});

test('the X warning can stop searches without turning X off', {timeout: 30000}, async t => {
  const app = await start(t);
  await app.notice.getByRole('button', {name: 'Stop searching X', exact: true}).click();
  assert(await waitFor(() => app.store.get(ACCOUNT) === 'signed-out' && app.store.get(NOTICE) === true));
  assert.equal(app.store.get('HNewhere:settings').sources.x, true);
  await app.reopen();
  assert.equal(await app.notice.count(), 0);
  assert.deepEqual(app.errors, []);
});

test('closing the X warning changes nothing and counts as read', {timeout: 30000}, async t => {
  const app = await start(t);
  await app.notice.waitFor();
  await app.page.keyboard.press('Escape');
  await app.notice.waitFor({state: 'detached'});
  assert(await waitFor(() => app.store.get(NOTICE) === true));
  assert.equal(app.store.get(ACCOUNT), 'signed-in');
  assert.deepEqual(app.errors, []);
});

for (const [name, values, sources] of [
  ['signed out of X', {[ACCOUNT]: 'signed-out'}, {}], ['never signed in to X', {[ACCOUNT]: null}, {}], ['with X turned off', {[ACCOUNT]: 'signed-in'}, {x: false}],
]) test(`a reader ${name} gets no X warning`, {timeout: 30000}, async t => {
  const app = await start(t, {values, sources});
  await app.page.waitForTimeout(700);
  assert.equal(await app.notice.count(), 0);
  assert.equal(app.store.get(NOTICE), false);
  assert.deepEqual(app.errors, []);
});

test('the X warning waits its turn behind the Reddit notice', {timeout: 30000}, async t => {
  const app = await start(t, {handler: 'Userscripts', sources: {reddit: true}});
  const reddit = app.page.getByRole('dialog', {name: 'Reddit is changing how apps connect', exact: true});
  await reddit.waitFor();
  await app.page.waitForTimeout(700);
  assert.equal(await app.notice.count(), 0, 'one notice at a time');
  app.store.set('HNewhere:reddit_read_window_notice', 2);
  await app.reopen();
  await app.notice.waitFor();
  assert.equal(await reddit.count(), 0);
});

test('the X warning does not wait for the front page to load', {timeout: 30000}, async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const app = await start(t, {ready: '#app-rail', responses: [{match: () => true, gate, json: {}}]});
  await app.notice.waitFor({timeout: 3000});
  assert.equal(await app.page.locator('#app-list-body .browse-title-link').count(), 0, 'nothing has loaded yet');
});
