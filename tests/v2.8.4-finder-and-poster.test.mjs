import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { isDistinctMediaIdentity, evaluateCandidateEvidence } from '../server/finder-relevance.js';
import { BROWSER_POSTER_SNAPSHOT, appendLivePosterHints } from '../server/browser-poster-hints.js';

function result(overlap, extra = {}) {
  return evaluateCandidateEvidence({
    sourceTitle: 'Cloud Forest Walk in Winter', candidateTitle: 'A completely different documentary',
    titleVerified: true, overlap, sourceDuration: 310, candidateDuration: 720,
    sourceHost: 'one.example', candidateHost: 'two.example', ...extra
  });
}
test('common CDN paths do not assert video identity or an unrelated longer version', () => {
  for (const value of ['master', 'manifest', 'stream', 'playlist', 'index', '720p', '1080p', 'segment-00012', 'chunk_444', 'video_1080p']) {
    assert.equal(isDistinctMediaIdentity(value), false, value);
  }
  const r = result({ matchedIds: ['master', 'segment-001', 'stream'], matchedFilenames: ['index'] });
  assert.equal(r.related, false);
  assert.match(r.relation, /Weak lead/);
  assert.ok(r.relevanceReasons.some((reason) => /generic/.test(reason)));
});
test('distinctive IDs and filenames remain valid evidence on unfamiliar hosts', () => {
  for (const value of ['8c2eA92f7d', 'particular-movie-6294', '100200334455']) {
    assert.equal(isDistinctMediaIdentity(value), true, value);
  }
  assert.equal(result({ matchedIds: ['8c2eA92f7d'] }).relation, 'Likely longer');
  assert.equal(result({ matchedFilenames: ['particular-movie-6294'] }).related, true);
});
test('verified longer titles can match when all meaningful source words are retained', () => {
  const r = result({}, {
    sourceTitle: 'Cloud Forest Walk in Winter',
    candidateTitle: 'Extended Director Cut 2024 Cloud Forest Walk in Winter behind the scenes film',
    sourceDuration: 100, candidateDuration: 500
  });
  assert.equal(r.related, true);
  assert.equal(r.strongTitleMatch, true);
  assert.equal(r.relation, 'Possible longer');
});
test('web search titles alone never become verified matches even with strong agreement', () => {
  const r = result({}, {
    candidateTitle: 'Cloud Forest Walk in Winter long version',
    titleVerified: false, searchSupport: {engineCount: 5, queryCount: 14}
  });
  assert.equal(r.related, false);
});
function snapshot(img) {
  const document = {
    title: '', documentElement: { outerHTML: '<html><body></body></html>' },
    querySelectorAll(selector) {
      if (selector === 'img') return [img];
      return [];
    }
  };
  return vm.runInNewContext(BROWSER_POSTER_SNAPSHOT, {
    document, URL, location: { href: 'https://test.example/watch' },
    getComputedStyle: () => ({ backgroundImage: 'none' })
  });
}
function fakeImage(attrs = {}, extra = {}) {
  return {
    id: '', className: 'video-player-cover', alt: '', complete: false, naturalWidth: 0,
    currentSrc: '', src: '',
    closest: () => ({ className: 'player', id: '' }),
    getBoundingClientRect: () => ({ width: 600, height: 360 }),
    getAttribute(key) { return attrs[key] || null; }, ...extra
  };
}
test('public poster URL is recoverable before image loaded under low-bandwidth browser mode', () => {
  const found = snapshot(fakeImage({}, { currentSrc: 'https://cdn.test.example/poster.jpg' }));
  assert.deepEqual([...found.posterHints], ['https://cdn.test.example/poster.jpg']);
  assert.match(appendLivePosterHints(found.html, found.posterHints), /poster\.jpg/);
});
test('lazy image poster takes precedence over unloaded placeholder', () => {
  const found = snapshot(fakeImage({ 'data-poster': 'https://cdn.test.example/real.webp' },
    { currentSrc: 'https://cdn.test.example/placeholder.gif' }));
  assert.deepEqual([...found.posterHints], ['https://cdn.test.example/real.webp']);
});
test('unrelated unloaded images are not promoted to player posters', () => {
  const found = snapshot(fakeImage({}, {
    className: 'sidebar', currentSrc: 'https://cdn.test.example/random-article.jpg',
    closest: () => ({ className: 'sidebar', id: '' })
  }));
  assert.deepEqual([...found.posterHints], []);
});
test('CDP navigation deadline is not treated as proof the target page failed', () => {
  const src = fs.readFileSync(new URL('../server/edge-headless-cdp.js', import.meta.url), 'utf8');
  assert.match(src, /Page\.navigate[\s\S]*?catch\(\(error\)/);
  assert.match(src, /i < 12/);
});
