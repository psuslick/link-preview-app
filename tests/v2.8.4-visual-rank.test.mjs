import test from 'node:test';
import assert from 'node:assert/strict';
import { finderVisibleGroups } from '../client/src/finder-visual-rank.js';
const item = (name, state = null) => ({ name, comparison: state ? { state: 'ready', result: state } : null });
test('confirmed images/videos rank above text-only candidates, while rejected ones rank below', () => {
  const result = finderVisibleGroups({ results: [
    item('ordinary'), item('rejected', { verified: false, possible: false }),
    item('verified', { verified: true }), item('possible', { verified: false, possible: true }),
    item('another ordinary')
  ]});
  assert.deepEqual(result.primary.map((x) => x.name), ['verified','possible','ordinary','another ordinary','rejected']);
});
test('a visually verified renamed lead is promoted but none of the other leads disappear', () => {
  const result = finderVisibleGroups({
    results: [item('main')],
    lowRelevanceResults: [item('other'), item('renamed', {verified:true}), item('mismatch', {verified:false,possible:false})]
  });
  assert.deepEqual(result.primary.map(x => x.name), ['renamed','main']);
  assert.deepEqual(result.secondary.map(x => x.name), ['other','mismatch']);
  assert.equal(result.primary.length + result.secondary.length, 4);
});
