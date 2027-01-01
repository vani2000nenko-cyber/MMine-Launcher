const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const {createUpdateChecker, compareVersions, normalizeVersion} = require('../electron/update-check.cjs');

function mockFetch(reply) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({url, options});
    return typeof reply === 'function' ? reply(url, options) : reply;
  };
  return {fetchImpl, calls};
}

test('compares versions numerically and strips the v prefix', () => {
  assert.equal(compareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(compareVersions('1.1.0', '1.2.0'), -1);
  assert.equal(compareVersions('v1.1.0', '1.1.0'), 0);
  assert.equal(compareVersions('1.10', '1.9'), 1);
  assert.equal(normalizeVersion('v2.0.1'), '2.0.1');
  assert.equal(normalizeVersion('not-a-version'), null);
});

test('reports an available update from the latest GitHub release', async () => {
  const {fetchImpl, calls} = mockFetch({ok: true, status: 200, json: async () => ({tag_name: 'v1.2.0', name: 'Release 1.2.0', html_url: 'https://github.com/vani2000nenko-cyber/MMine-Launcher/releases/tag/v1.2.0'})});
  const checker = createUpdateChecker({currentVersion: '1.1.0', fetchImpl});
  const result = await checker.checkNow();
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.github\.com\/repos\/vani2000nenko-cyber\/MMine-Launcher\/releases\/latest$/);
  assert.equal(result.latestVersion, '1.2.0');
  assert.equal(result.updateAvailable, true);
  assert.equal(result.currentVersion, '1.1.0');
  assert.match(result.url, /github\.com\/.*\/releases\/tag\/v1\.2\.0$/);
});

test('same or older release means no update', async () => {
  for (const tag of ['v1.1.0', 'v1.0.9']) {
    const {fetchImpl} = mockFetch({ok: true, status: 200, json: async () => ({tag_name: tag, html_url: 'https://github.com/x/y'})});
    const checker = createUpdateChecker({currentVersion: '1.1.0', fetchImpl});
    const result = await checker.checkNow();
    assert.equal(result.updateAvailable, false, tag);
  }
});

test('missing releases (404) is a calm no-update result', async () => {
  const {fetchImpl} = mockFetch({ok: false, status: 404, json: async () => ({})});
  const checker = createUpdateChecker({currentVersion: '1.1.0', fetchImpl});
  const result = await checker.checkNow();
  assert.equal(result.latestVersion, null);
  assert.equal(result.updateAvailable, false);
  assert.match(result.error, /Релизы/);
});

test('automatic check is throttled by the cache, manual check always fetches', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-updates-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const cacheFile = path.join(dir, 'update-check.json');
  let now = 1700000000000;
  const {fetchImpl, calls} = mockFetch({ok: true, status: 200, json: async () => ({tag_name: 'v1.1.0', html_url: 'https://github.com/x/y'})});
  const checker = createUpdateChecker({currentVersion: '1.1.0', fetchImpl, cacheFile, now: () => now, autoIntervalMs: 60000});
  assert.equal(await checker.getStatus(), null);
  await checker.checkAuto();
  assert.equal(calls.length, 1);
  const cached = await checker.checkAuto();
  assert.equal(calls.length, 1);
  assert.equal(cached.latestVersion, '1.1.0');
  assert.equal((await checker.getStatus()).latestVersion, '1.1.0');
  now += 120000; // cache becomes stale
  await checker.checkAuto();
  assert.equal(calls.length, 2);
  await checker.checkNow();
  assert.equal(calls.length, 3);
});
