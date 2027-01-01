// Update checker against GitHub Releases.
//
// The full edition runs it automatically on startup (throttled by a cached
// timestamp); Lite only runs it when the user presses the manual-check
// button — that single request is the only network access Lite ever makes.
const fs = require('fs/promises');
const path = require('path');

const DEFAULT_REPO = 'vani2000nenko-cyber/MMine-Launcher';
const DEFAULT_AUTO_INTERVAL_MS = 24 * 60 * 60 * 1000;

function versionParts(value) {
  const clean = String(value || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  return clean.split('.').map(part => {
    const n = Number(part);
    return Number.isInteger(n) && n >= 0 ? n : 0;
  });
}

function compareVersions(a, b) {
  const aa = versionParts(a), bb = versionParts(b);
  const len = Math.max(aa.length, bb.length);
  for (let i = 0; i < len; i++) {
    const d = (aa[i] || 0) - (bb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function normalizeVersion(tag) {
  const clean = String(tag || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  return /^\d+(?:\.\d+)*$/.test(clean) ? clean : null;
}

function createUpdateChecker({currentVersion = '0.0.0', fetchImpl = fetch, repo = DEFAULT_REPO, cacheFile = null, autoIntervalMs = DEFAULT_AUTO_INTERVAL_MS, now = () => Date.now()} = {}) {
  async function fetchLatest() {
    const url = `https://api.github.com/repos/${repo}/releases/latest`;
    const response = await fetchImpl(url, {
      headers: {'Accept': 'application/vnd.github+json', 'User-Agent': `MMine-Launcher/${currentVersion}`},
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
    if (response.status === 404) {
      return {currentVersion, latestVersion: null, updateAvailable: false, url: `https://github.com/${repo}/releases`, name: '', error: 'Релизы ещё не опубликованы'};
    }
    if (!response.ok) throw new Error(`GitHub вернул HTTP ${response.status} при проверке обновлений.`);
    const release = await response.json();
    const latestVersion = normalizeVersion(release?.tag_name);
    if (!latestVersion) throw new Error('GitHub вернул ответ без версии релиза.');
    let releaseUrl = `https://github.com/${repo}/releases`;
    try {
      const parsed = new URL(release?.html_url || '');
      if (parsed.protocol === 'https:' && (parsed.hostname === 'github.com' || parsed.hostname.endsWith('.github.com'))) releaseUrl = parsed.href;
    } catch {}
    return {
      currentVersion,
      latestVersion,
      updateAvailable: compareVersions(latestVersion, currentVersion) > 0,
      url: releaseUrl,
      name: typeof release?.name === 'string' ? release.name.slice(0, 160) : ''
    };
  }

  async function readCache() {
    if (!cacheFile) return null;
    try {
      const data = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
      if (data && Number.isFinite(data.checkedAt) && data.result && typeof data.result === 'object') return data;
    } catch {}
    return null;
  }

  async function writeCache(result) {
    if (!cacheFile) return;
    try {
      await fs.mkdir(path.dirname(cacheFile), {recursive: true});
      await fs.writeFile(cacheFile, JSON.stringify({checkedAt: now(), result}));
    } catch {}
  }

  async function refresh() {
    const result = await fetchLatest();
    await writeCache(result);
    return {...result, checkedAt: now()};
  }

  // Last known state without touching the network (used by the full edition
  // banner on startup).
  async function getStatus() {
    const cached = await readCache();
    return cached ? {...cached.result, checkedAt: cached.checkedAt} : null;
  }

  // Automatic check: fetch only when the cached check is stale.
  async function checkAuto() {
    const cached = await readCache();
    if (cached && now() - cached.checkedAt < autoIntervalMs) return {...cached.result, checkedAt: cached.checkedAt};
    return refresh();
  }

  // Manual check: always fetch (Lite button and full-edition manual check).
  async function checkNow() {
    return refresh();
  }

  return {checkAuto, checkNow, getStatus, fetchLatest};
}

module.exports = {createUpdateChecker, compareVersions, normalizeVersion, DEFAULT_REPO};
