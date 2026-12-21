import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function example(name) {
  return JSON.parse(readFileSync(new URL('../contracts/v1/' + name + '.json', import.meta.url)));
}

test('Account status distinguishes unavailable, passkey and email capabilities', () => {
  const { unavailable, passkeys, email } = example('account');
  assert.deepEqual(unavailable, { available: false });
  assert.equal(passkeys.available, true);
  assert.equal(passkeys.deviceStepUp, true);
  assert.ok(!passkeys.emailAvailable);
  assert.equal(email.available && email.emailAvailable && email.emailContinuation, true);
});

test('Sidebar editor responds with an empty document and a restrictive policy', () => {
  const { status, headers, body } = example('composer');
  assert.equal(status, 200);
  assert.equal(headers['referrer-policy'], 'no-referrer');
  assert.match(headers['content-security-policy'], /default-src 'none'/);
  assert.match(body, /<body><\/body>/);
});

test('Discussion lookups resolve source-specific threads and parent IDs', () => {
  const cases = example('discussions');
  for (const source of ['reddit', 'x']) {
    const { listing, detail } = cases[source];
    assert.deepEqual(listing.threads, [detail.thread]);
    assert.equal(detail.thread.source, source);
    assert.equal(detail.thread.articleUrl, 'https://journal.example.org/native-merge');
    const ids = new Set([detail.thread.id]);
    assert.ok(detail.comments.length >= 2);
    for (const comment of detail.comments) {
      assert.equal(comment.source, source);
      assert.equal(comment.threadId, detail.thread.id);
      assert.ok(comment.parentId === null || ids.has(comment.parentId));
      assert.ok(!ids.has(comment.id));
      ids.add(comment.id);
    }
    assert.equal(detail.nextCursor, null);
  }
});
