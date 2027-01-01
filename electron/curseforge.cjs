const path = require('path');
const fs = require('fs/promises');
const {createHash} = require('crypto');
const {createReadStream} = require('fs');
const Zip = require('adm-zip');
const {mapLimit, mapSettledLimit} = require('./concurrency.cjs');

// CurseForge for Studios REST API (Minecraft, gameId 432).
// https://docs.curseforge.com/rest-api/
// Every request needs an API key from https://console.curseforge.com/ in the
// x-api-key header. Content classes are resolved at runtime from
// /v1/categories (class ids changed over time: mods were 6 in the legacy
// sections and are 9137 in the current API), with static fallbacks below.
const API = 'https://api.curseforge.com/v1';
const GAME_ID = 432;
const KINDS = {
  mods: {label: 'Моды', fallbackClassId: 9137, dir: 'mods', extensions: /\.jar$/i},
  modpacks: {label: 'Сборки модов', fallbackClassId: 4471, dir: null, extensions: /\.zip$/i},
  resourcepacks: {label: 'Ресурспаки', fallbackClassId: 12, dir: 'resourcepacks', extensions: /\.(?:zip|jar)$/i},
  worlds: {label: 'Миры', fallbackClassId: 17, dir: null, extensions: /\.zip$/i},
  shaders: {label: 'Шейдеры', fallbackClassId: 6552, dir: 'shaderpacks', extensions: /\.(?:zip|jar)$/i}
};
const LOADERS = {forge: 1, fabric: 4, quilt: 5, neoforge: 6};
const LOADER_LABELS = {forge: 'Forge', fabric: 'Fabric', quilt: 'Quilt', neoforge: 'NeoForge'};
const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const MAX_PACK_BYTES = 3 * 1024 * 1024 * 1024;

function safeFileName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 200 && name !== '.' && name !== '..'
    && !/[/\\\x00-\x1f<>:"|?*]/.test(name) && !/[. ]$/.test(name)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
function cfId(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) throw new Error(`Некорректный ${label} CurseForge.`);
  return n;
}
function shortReason(message) {
  const text = String(message || 'неизвестная ошибка').replace(/\s+/g, ' ').trim();
  return text.length > 180 ? text.slice(0, 177) + '…' : text;
}
function mapMod(m) {
  if (!m || typeof m !== 'object') return null;
  const id = Number(m.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return {
    id,
    name: typeof m.name === 'string' ? m.name.slice(0, 120) : String(id),
    slug: typeof m.slug === 'string' ? m.slug.slice(0, 120) : '',
    summary: typeof m.summary === 'string' ? m.summary.slice(0, 400) : '',
    downloads: Number(m.downloadCount) > 0 ? Number(m.downloadCount) : 0,
    authors: (Array.isArray(m.authors) ? m.authors : []).map(a => typeof a?.name === 'string' ? a.name.slice(0, 60) : '').filter(Boolean).slice(0, 5),
    websiteUrl: typeof m.links?.websiteUrl === 'string' ? m.links.websiteUrl : (typeof m.websiteUrl === 'string' ? m.websiteUrl : ''),
    logo: typeof m.logo?.url === 'string' ? m.logo.url : ''
  };
}
function mapFile(f) {
  if (!f || typeof f !== 'object') return null;
  const id = cfId(f.id, 'ID файла');
  return {
    id,
    modId: Number(f.modId) > 0 ? Number(f.modId) : 0,
    fileName: typeof f.fileName === 'string' ? f.fileName.slice(0, 200) : '',
    displayName: typeof f.displayName === 'string' ? f.displayName.slice(0, 200) : '',
    downloadUrl: typeof f.downloadUrl === 'string' && f.downloadUrl ? f.downloadUrl : null,
    size: Number(f.fileLength) > 0 ? Number(f.fileLength) : 0,
    releaseType: Number(f.releaseType) || 0,
    gameVersions: (Array.isArray(f.gameVersions) ? f.gameVersions : []).filter(v => typeof v === 'string').slice(0, 30),
    hashes: (Array.isArray(f.hashes) ? f.hashes : []).filter(h => h && (h.algo === 1 || h.algo === 2) && /^[a-fA-F0-9]{32,128}$/.test(h.value || '')).map(h => ({algo: h.algo, value: h.value.toLowerCase()})),
    dateReleased: typeof f.dateReleased === 'string' ? f.dateReleased : '',
    dependencies: (Array.isArray(f.dependencies) ? f.dependencies : []).slice(0, 20).map(d => ({modId: Number(d.modId) || 0, fileId: Number(d.fileId) || 0, relationType: Number(d.relationType) || 0}))
  };
}

function createCurseForgeService({fetchImpl = fetch, directory, safeStorage: storage} = {}) {
  if (typeof directory !== 'string' || !directory) throw new Error('Не указана папка настроек CurseForge.');
  const keyFile = path.join(directory, 'curseforge-key.json');
  let key = null, loaded = false, classesCache = null;
  const encryptedAvailable = () => {
    try { return !!storage?.isEncryptionAvailable() && !(process.platform === 'linux' && storage.getSelectedStorageBackend?.() === 'basic_text'); }
    catch { return false; }
  };
  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const stored = JSON.parse(await fs.readFile(keyFile, 'utf8'));
      if (stored && typeof stored.encryptedKey === 'string' && encryptedAvailable()) {
        try { key = storage.decryptString(Buffer.from(stored.encryptedKey, 'base64')) || null; } catch { key = null; }
      }
    } catch {}
  }
  async function status() { await load(); return {configured: !!key, encrypted: encryptedAvailable()}; }
  async function saveKey(raw) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!/^[!-~]{16,512}$/.test(value)) throw new Error('Некорректный API-ключ CurseForge. Вставьте ключ целиком, без пробелов.');
    key = value; loaded = true;
    let stored = false;
    if (encryptedAvailable()) {
      await fs.mkdir(directory, {recursive: true});
      await fs.writeFile(keyFile, JSON.stringify({encryptedKey: storage.encryptString(value).toString('base64')}), {mode: 0o600});
      stored = true;
    }
    return {configured: true, encrypted: stored};
  }
  async function clearKey() {
    key = null; loaded = true;
    await fs.rm(keyFile, {force: true});
    return status();
  }
  async function apiKey() {
    await load();
    if (!key) throw new Error('Сначала укажите API-ключ CurseForge (console.curseforge.com) в настройках этого раздела.');
    return key;
  }
  async function request(pathname, params = {}) {
    const k = await apiKey();
    const url = new URL(API + pathname);
    for (const [name, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
    let response;
    try { response = await fetchImpl(url.href, {headers: {'x-api-key': k, 'Accept': 'application/json'}, signal: AbortSignal.timeout(30000)}); }
    catch { throw new Error('CurseForge недоступен. Проверьте подключение к интернету.'); }
    let body = null;
    try { body = await response.json(); } catch {}
    if (!response.ok) {
      const message = body?.message || body?.error || `HTTP ${response.status}`;
      if (response.status === 401 || response.status === 403) throw new Error(`CurseForge отклонил API-ключ (HTTP ${response.status}): ${message}`);
      throw new Error(`CurseForge: ${message}`);
    }
    return body;
  }
  async function classIds() {
    if (classesCache && Date.now() - classesCache.at < classesCache.ttl) return classesCache.map;
    const map = {};
    for (const [name, def] of Object.entries(KINDS)) map[name] = def.fallbackClassId;
    let ttl = 60 * 1000;
    try {
      const body = await request('/categories', {gameId: GAME_ID, classesOnly: true});
      const data = Array.isArray(body?.data) ? body.data : [];
      for (const c of data) {
        const id = Number(c?.classId);
        if (!Number.isInteger(id) || id <= 0) continue;
        const name = String(c.name || '').toLowerCase(), slug = String(c.slug || '').toLowerCase();
        if (/modpack/.test(name) || /modpack/.test(slug)) map.modpacks = id;
        else if (/resource.?pack/.test(name) || /resource.?pack/.test(slug)) map.resourcepacks = id;
        else if (name === 'world' || name === 'worlds' || slug === 'worlds' || slug === 'mc-worlds') map.worlds = id;
        else if (/shader/.test(name) || /shader/.test(slug)) map.shaders = id;
        else if (name === 'mod' || name === 'mods' || slug === 'mods' || slug === 'mc-mods') map.mods = id;
      }
      if (data.length) ttl = 3600 * 1000;
    } catch {}
    classesCache = {at: Date.now(), ttl, map};
    return map;
  }
  function kindDef(kind) {
    const def = KINDS[kind];
    if (!def) throw new Error('Неизвестный тип контента CurseForge.');
    return def;
  }
  async function search({kind = 'mods', query = '', loader = '', gameVersion = '', page = 0, pageSize = 20} = {}) {
    kindDef(kind);
    const q = typeof query === 'string' ? query.trim().slice(0, 120) : '';
    if (/[\x00-\x1f\x7f]/.test(q)) throw new Error('Некорректный поисковый запрос.');
    const version = typeof gameVersion === 'string' ? gameVersion.trim() : '';
    if (version && !/^[\w.-]{1,32}$/.test(version)) throw new Error('Некорректная версия Minecraft.');
    const loaderName = typeof loader === 'string' ? loader : '';
    if (loaderName && !LOADERS[loaderName]) throw new Error('Неподдерживаемый загрузчик для CurseForge.');
    const pageNum = Number(page), size = Math.max(1, Math.min(50, Number(pageSize) || 20));
    if (!Number.isInteger(pageNum) || pageNum < 0 || pageNum > 10000) throw new Error('Некорректная страница поиска.');
    const ids = await classIds();
    // The API only applies a loader filter together with a game version.
    const loaderApplied = !!loaderName && !!version && (kind === 'mods' || kind === 'modpacks');
    async function run(classId) {
      const body = await request('/mods/search', {
        gameId: GAME_ID, classId, searchFilter: q || undefined,
        sortField: q ? 1 : 2, sortOrder: 'desc',
        modLoaderType: loaderApplied ? LOADERS[loaderName] : undefined,
        gameVersion: version || undefined,
        pageSize: size, index: pageNum * size
      });
      if (!Array.isArray(body?.data)) throw new Error('CurseForge вернул некорректный список результатов.');
      return {items: body.data.map(mapMod).filter(Boolean), total: Number(body.pagination?.totalCount) || 0, classId};
    }
    let result = await run(ids[kind]);
    // Legacy builds used classId 6 for mods while the current API uses 9137;
    // an empty unfiltered first page is retried once with the alternate id.
    if (kind === 'mods' && !q && result.total === 0) {
      const alt = ids.mods === 9137 ? 6 : 9137;
      try { const second = await run(alt); if (second.total > 0) result = second; } catch {}
    }
    return {kind, classId: result.classId, loaderApplied, items: result.items, total: result.total, page: pageNum, pageSize: size};
  }
  async function getMod(modId) {
    const body = await request(`/mods/${cfId(modId, 'ID мода')}`);
    const mod = mapMod(body?.data);
    if (!mod) throw new Error('CurseForge вернул некорректные данные проекта.');
    return mod;
  }
  async function getFile(modId, fileId) {
    const body = await request(`/mods/${cfId(modId, 'ID мода')}/files/${cfId(fileId, 'ID файла')}`);
    let file;
    try { file = mapFile(body?.data); } catch { throw new Error('CurseForge вернул некорректные данные файла.'); }
    if (!file) throw new Error('CurseForge вернул некорректные данные файла.');
    return file;
  }
  async function files(modId, {pageSize = 25, index = 0} = {}) {
    const body = await request(`/mods/${cfId(modId, 'ID мода')}/files`, {
      pageSize: Math.max(1, Math.min(50, Number(pageSize) || 25)),
      index: Math.max(0, Number(index) || 0)
    });
    if (!Array.isArray(body?.data)) throw new Error('CurseForge вернул некорректный список файлов.');
    const mapped = [];
    for (const entry of body.data) { try { mapped.push(mapFile(entry)); } catch {} }
    return {files: mapped, total: Number(body.pagination?.totalCount) || mapped.length};
  }
  function expectedHash(hashes) {
    const list = Array.isArray(hashes) ? hashes : [];
    const sha1 = list.find(h => h.algo === 2);
    if (sha1) return {algo: 'sha1', value: sha1.value};
    const md5 = list.find(h => h.algo === 1);
    return md5 ? {algo: 'md5', value: md5.value} : null;
  }
  async function digestFile(filePath, algo) {
    const hash = createHash(algo);
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex');
  }
  async function downloadFile({url, fileName, destDir, hashes, size, progress = () => {}, label}) {
    await fs.mkdir(destDir, {recursive: true});
    const dirStat = await fs.lstat(destDir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw new Error('Папка назначения недоступна.');
    const finalPath = path.join(destDir, fileName);
    const expected = expectedHash(hashes);
    try {
      const stat = await fs.lstat(finalPath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Файл ${fileName} уже существует и не является обычным файлом.`);
      const identical = expected ? await digestFile(finalPath, expected.algo) === expected.value : (size > 0 && stat.size === size);
      if (identical) return {fileName, already: true, size: stat.size};
      throw new Error(`Файл ${fileName} уже существует и отличается от версии CurseForge. Он не будет перезаписан.`);
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    progress(`Скачивание ${label || fileName}…`);
    let response;
    try { response = await fetchImpl(url, {headers: {'User-Agent': 'MMine-Launcher/1.1'}, signal: AbortSignal.timeout(600000)}); }
    catch { throw new Error('Не удалось скачать файл с CurseForge. Проверьте подключение к интернету.'); }
    if (!response.ok || !response.body) throw new Error(`Не удалось скачать ${fileName} (HTTP ${response.status}).`);
    const tmpDir = await fs.mkdtemp(path.join(destDir, '.mmine-dl-'));
    const tmpFile = path.join(tmpDir, fileName);
    try {
      const md5 = createHash('md5'), sha1 = createHash('sha1');
      let bytes = 0;
      const handle = await fs.open(tmpFile, 'wx');
      try {
        for await (const chunk of response.body) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buf.length;
          if (bytes > MAX_FILE_BYTES) throw new Error(`Файл ${fileName} слишком большой.`);
          md5.update(buf); sha1.update(buf);
          await handle.write(buf);
        }
      } finally { await handle.close(); }
      if (size > 0 && bytes !== size) throw new Error(`Некорректный размер файла ${fileName}.`);
      if (expected) {
        const actual = expected.algo === 'sha1' ? sha1.digest('hex') : md5.digest('hex');
        if (actual !== expected.value) throw new Error(`Ошибка проверки файла ${fileName} по контрольной сумме CurseForge.`);
      }
      try { await fs.link(tmpFile, finalPath); }
      catch (e) { if (e.code === 'EEXIST') throw new Error(`Файл ${fileName} уже появился в папке назначения. Установка отменена.`); throw e; }
      return {fileName, already: false, size: bytes};
    } finally { await fs.rm(tmpDir, {recursive: true, force: true}); }
  }
  function validateFile(file, kind) {
    const def = kindDef(kind);
    if (!safeFileName(file.fileName)) throw new Error('CurseForge вернул некорректное имя файла.');
    if (!def.extensions.test(file.fileName)) throw new Error(`Файл ${file.fileName} не подходит для типа «${def.label}».`);
    if (file.size > MAX_FILE_BYTES) throw new Error('Файл слишком большой для загрузки через лаунчер.');
  }
  function needsBrowser(mod, file) {
    return {needsBrowser: true, url: mod.websiteUrl || 'https://www.curseforge.com/minecraft', name: mod.name, fileName: file.fileName};
  }
  async function recordPackFile(root, packKey, fileName) {
    try {
      const manifestPath = path.join(root, '.mmine-packs.json');
      let manifest = {version: 1, packs: {}};
      try {
        const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
        if (parsed && parsed.version === 1 && parsed.packs && typeof parsed.packs === 'object') manifest = parsed;
      } catch {}
      const pack = manifest.packs[packKey] && typeof manifest.packs[packKey] === 'object' ? manifest.packs[packKey] : {installedAt: Date.now(), mods: {}};
      if (!pack.mods || typeof pack.mods !== 'object') pack.mods = {};
      const record = pack.mods.pack && typeof pack.mods.pack === 'object' ? pack.mods.pack : {files: [], at: Date.now()};
      record.files = Array.isArray(record.files) ? record.files : [];
      if (!record.files.includes(fileName)) record.files.push(fileName);
      pack.mods.pack = record;
      manifest.packs[packKey] = pack;
      await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    } catch {}
  }
  async function installOne({root, kind, loader, modId, fileId, progress}) {
    const def = kindDef(kind);
    const mod = await getMod(modId);
    const file = await getFile(modId, fileId);
    if (!file.downloadUrl) return needsBrowser(mod, file);
    validateFile(file, kind);
    const downloaded = await downloadFile({url: file.downloadUrl, fileName: file.fileName, destDir: path.join(root, def.dir), hashes: file.hashes, size: file.size, progress, label: file.displayName || file.fileName});
    let warning = '';
    const label = LOADER_LABELS[loader];
    if (kind === 'mods' && label && file.gameVersions.length && !file.gameVersions.some(v => v.toLowerCase() === label.toLowerCase())) {
      warning = `Файл не помечен как ${label}; проверьте совместимость с загрузчиком.`;
    }
    return {installed: true, kind, name: mod.name, fileName: downloaded.fileName, already: downloaded.already, size: downloaded.size, ...(warning ? {warning} : {})};
  }
  function assertSafeEntry(entry) {
    const name = entry.entryName;
    if (name.includes('\\') || name.startsWith('/') || name.split('/').some(p => p === '..' || p === '.')) throw new Error('Архив содержит небезопасный путь.');
    if (((entry.header.attr >>> 16) & 0xf000) === 0xa000) throw new Error('Архив содержит символическую ссылку.');
  }
  async function installWorld({root, modId, fileId, progress}) {
    const mod = await getMod(modId);
    const file = await getFile(modId, fileId);
    if (!file.downloadUrl) return needsBrowser(mod, file);
    validateFile(file, 'worlds');
    const tmpDir = await fs.mkdtemp(path.join(root, '.mmine-cf-world-'));
    let dest = null;
    try {
      const downloaded = await downloadFile({url: file.downloadUrl, fileName: file.fileName, destDir: tmpDir, hashes: file.hashes, size: file.size, progress, label: file.displayName || file.fileName});
      const zipPath = path.join(tmpDir, downloaded.fileName);
      const entries = new Zip(zipPath).getEntries();
      const level = entries.filter(e => !e.isDirectory && /(^|\/)level\.dat$/i.test(e.entryName));
      if (level.length !== 1) throw new Error('В архиве должен быть ровно один мир с level.dat.');
      const prefix = level[0].entryName.slice(0, -'level.dat'.length);
      const validWorldName = name => !!name && name.length <= 150 && !/[/\\\x00-\x1f<>:"|?*]/.test(name) && !/^[. ]|[. ]$/.test(name);
      const innerName = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
      const worldName = validWorldName(innerName) && !innerName.includes('/') ? innerName : downloaded.fileName.replace(/\.zip$/i, '');
      if (!validWorldName(worldName)) throw new Error('Некорректное имя мира в файле CurseForge.');
      const saves = path.join(root, 'saves');
      await fs.mkdir(saves, {recursive: true});
      dest = path.join(saves, worldName);
      try { await fs.mkdir(dest); } catch (e) { if (e.code === 'EEXIST') throw new Error('Мир с таким именем уже существует в папке saves.'); throw e; }
      let total = 0;
      const worldFiles = [];
      for (const entry of entries) {
        assertSafeEntry(entry);
        if (!entry.entryName.startsWith(prefix) || entry.isDirectory) continue;
        const rel = entry.entryName.slice(prefix.length);
        if (!rel) continue;
        total += entry.header.size;
        if (entry.header.size > 256 * 1024 * 1024 || total > 2 * 1024 * 1024 * 1024) throw new Error('Мир слишком большой для установки.');
        const target = path.resolve(dest, rel);
        if (!target.startsWith(path.resolve(dest) + path.sep)) throw new Error('Недопустимый путь в архиве мира.');
        worldFiles.push({entry, target});
      }
      for (const dir of [...new Set(worldFiles.map(x => path.dirname(x.target)))]) await fs.mkdir(dir, {recursive: true});
      await mapSettledLimit(worldFiles, 8, async ({entry, target}) => { await fs.writeFile(target, entry.getData(), {flag: 'wx'}); });
      return {installed: true, kind: 'worlds', name: mod.name, world: worldName, fileName: downloaded.fileName};
    } catch (e) {
      if (dest) await fs.rm(dest, {recursive: true, force: true});
      throw e;
    } finally { await fs.rm(tmpDir, {recursive: true, force: true}); }
  }
  async function copyOverrides(srcDir, root) {
    async function walk(dir, rel) {
      let entries;
      try { entries = await fs.readdir(dir, {withFileTypes: true}); } catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
      const counts = await mapSettledLimit(entries, 8, async entry => {
        if (entry.isSymbolicLink()) return 0;
        const from = path.join(dir, entry.name);
        const to = path.join(root, rel, entry.name);
        if (entry.isDirectory()) { await fs.mkdir(to, {recursive: true}); return walk(from, path.join(rel, entry.name)); }
        if (!entry.isFile()) return 0;
        try { const st = await fs.lstat(to); if (st.isSymbolicLink()) return 0; } catch {}
        await fs.copyFile(from, to);
        return 1;
      });
      return counts.reduce((sum, n) => sum + n, 0);
    }
    return walk(srcDir, '.');
  }
  async function installModpack({root, loader, modId, fileId, progress}) {
    const mod = await getMod(modId);
    const file = await getFile(modId, fileId);
    if (!file.downloadUrl) return needsBrowser(mod, file);
    validateFile(file, 'modpacks');
    const work = await fs.mkdtemp(path.join(root, '.mmine-cf-pack-'));
    try {
      const downloaded = await downloadFile({url: file.downloadUrl, fileName: file.fileName, destDir: work, hashes: file.hashes, size: file.size, progress, label: file.displayName || file.fileName});
      const zipPath = path.join(work, downloaded.fileName);
      const extractDir = path.join(work, 'extracted');
      await fs.mkdir(extractDir, {recursive: true});
      const entries = new Zip(zipPath).getEntries();
      let total = 0;
      const extractFiles = [];
      for (const entry of entries) {
        assertSafeEntry(entry);
        total += entry.header.size;
        if (entry.header.size > MAX_FILE_BYTES || total > MAX_PACK_BYTES) throw new Error('Сборка слишком большая для установки.');
        if (entry.isDirectory) continue;
        const target = path.resolve(extractDir, entry.entryName);
        if (!target.startsWith(path.resolve(extractDir) + path.sep)) throw new Error('Недопустимый путь в архиве сборки.');
        extractFiles.push({entry, target});
      }
      for (const dir of [...new Set(extractFiles.map(x => path.dirname(x.target)))]) await fs.mkdir(dir, {recursive: true});
      await mapSettledLimit(extractFiles, 8, async ({entry, target}) => { await fs.writeFile(target, entry.getData(), {flag: 'wx'}); });
      const manifestEntry = entries.filter(e => !e.isDirectory && /(^|\/)manifest\.json$/i.test(e.entryName)).sort((a, b) => a.entryName.length - b.entryName.length)[0];
      if (!manifestEntry) throw new Error('В архиве сборки не найден manifest.json.');
      const manifestPath = path.join(extractDir, manifestEntry.entryName);
      let manifest;
      try { manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')); } catch { throw new Error('manifest.json сборки повреждён.'); }
      if (!manifest || !Array.isArray(manifest.files)) throw new Error('manifest.json сборки не содержит список файлов.');
      const baseDir = path.dirname(manifestPath);
      const loaders = Array.isArray(manifest.minecraft?.modLoaders) ? manifest.minecraft.modLoaders : [];
      const primary = loaders.find(l => l && l.primary === true) || loaders[0];
      const packLoaderId = primary && typeof primary.id === 'string' ? primary.id.split('-')[0].toLowerCase() : '';
      const packLoader = packLoaderId === 'forge' ? 'forge' : packLoaderId === 'fabric' ? 'fabric' : packLoaderId === 'neoforge' ? 'neoforge' : packLoaderId === 'quilt' ? 'quilt' : '';
      if (loader && packLoader && loader !== packLoader) throw new Error(`Эта сборка сделана для загрузчика ${packLoader}, а выбрана сборка ${loader}. Переключите загрузчик сборки или выберите другой пак.`);
      const usedLoader = packLoader || loader || '';
      const required = manifest.files.filter(f => f && f.required !== false && Number(f.projectID) > 0 && Number(f.fileID) > 0);
      if (required.length > 1000) throw new Error('В сборке слишком много файлов.');
      const outcomes = await mapLimit(required, 6, async (entry, i) => {
        progress(`Сборка: файл ${i + 1}/${required.length}…`);
        try {
          const depFile = await getFile(entry.projectID, entry.fileID);
          if (!depFile.downloadUrl) return {skipped: {projectID: entry.projectID, detail: 'автор запретил прямую загрузку'}};
          if (!safeFileName(depFile.fileName) || !/\.jar$/i.test(depFile.fileName)) return {skipped: {projectID: entry.projectID, detail: `неподходящий файл ${depFile.fileName}`}};
          const dl = await downloadFile({url: depFile.downloadUrl, fileName: depFile.fileName, destDir: path.join(root, 'mods'), hashes: depFile.hashes, size: depFile.size, progress: () => {}, label: depFile.fileName});
          return {installedName: dl.fileName};
        } catch (e) { return {skipped: {projectID: entry.projectID, detail: shortReason(e.message)}}; }
      });
      const skipped = outcomes.filter(x => x.skipped).map(x => x.skipped);
      const installedNames = outcomes.filter(x => x.installedName).map(x => x.installedName);
      const installed = installedNames.length;
      const overridesName = typeof manifest.overrides === 'string' && manifest.overrides && !manifest.overrides.includes('..') ? manifest.overrides : 'overrides';
      const overridesCopied = await copyOverrides(path.join(baseDir, overridesName), root);
      for (const name of installedNames) await recordPackFile(root, `curseforge-${modId}`, name);
      return {
        installed: true, kind: 'modpacks', name: mod.name, fileName: downloaded.fileName,
        loaderUsed: usedLoader, modsInstalled: installed, modsSkipped: skipped.length,
        skippedDetails: skipped.slice(0, 10), overridesCopied
      };
    } finally { await fs.rm(work, {recursive: true, force: true}); }
  }
  async function install({root, kind, loader = '', modId, fileId, progress = () => {}}) {
    if (typeof root !== 'string' || !root) throw new Error('Не указана папка сборки.');
    kindDef(kind);
    if (kind === 'modpacks') return installModpack({root, loader, modId, fileId, progress});
    if (kind === 'worlds') return installWorld({root, modId, fileId, progress});
    return installOne({root, kind, loader, modId, fileId, progress});
  }
  return {status, saveKey, clearKey, search, files, getMod, getFile, install};
}
module.exports = {createCurseForgeService, KINDS, LOADERS, GAME_ID, safeFileName, mapMod, mapFile};
