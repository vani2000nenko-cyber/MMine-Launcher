// Plugin loader shared by the full and Lite editions.
//
// A plugin is a folder inside the configured plugins directory containing
// manifest.json ({id, name, version, entry}) and an entry file written in
// JavaScript or TypeScript. Entries are loaded with jiti, so authors can
// ship plain .ts sources without a build step; compiled .js works too.
//
// Plugins are trusted local code: they run in the main process like mods run
// inside the game. The host only gives them a small API surface (events,
// logging, notifications); everything else (fs, child_process, network) is
// the plugin author's responsibility and must be treated as fully trusted.
const fs = require('fs/promises');
const path = require('path');

const API_VERSION = 1;
const ID_PATTERN = /^[a-z0-9][a-z0-9-_]{0,63}$/i;
const ENTRY_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts']);

function shortText(value, max) {
  const text = String(value ?? '');
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function resolveHooks(mod) {
  if (!mod) return {};
  if (typeof mod === 'function') return {activate: mod};
  const fallback = (mod.default && typeof mod.default === 'object') ? mod.default : {};
  const activate = typeof mod.activate === 'function' ? mod.activate
    : typeof fallback.activate === 'function' ? fallback.activate
    : typeof mod.default === 'function' ? mod.default : null;
  const deactivate = typeof mod.deactivate === 'function' ? mod.deactivate
    : typeof fallback.deactivate === 'function' ? fallback.deactivate : null;
  return {activate, deactivate};
}

function createPluginService({configDirectory, defaultDirectory, notify = () => {}, onLog = () => {}} = {}) {
  if (!configDirectory) throw new Error('Укажите папку конфигурации плагинов.');
  const configFile = path.join(configDirectory, 'plugins-config.json');
  let directory = null;
  let initialized = false;
  let initializing = null;
  let records = [];
  const loaded = new Map(); // id -> {manifest, api, deactivate}
  const handlers = new Map(); // event -> Map<pluginId, Function>

  function subscribe(pluginId, event, handler) {
    if (typeof event !== 'string' || !event || typeof handler !== 'function') throw new Error('api.on(event, handler): нужны событие и функция-обработчик.');
    if (!handlers.has(event)) handlers.set(event, new Map());
    handlers.get(event).set(pluginId, handler);
  }

  function unsubscribe(pluginId, event) {
    handlers.get(event)?.delete(pluginId);
  }

  function apiFor(manifest, folder) {
    const id = manifest.id;
    return Object.freeze({
      manifest: Object.freeze({...manifest}),
      apiVersion: API_VERSION,
      directory: folder,
      pluginsDir: directory,
      log: (...args) => onLog(id, args.map(v => shortText(v, 500)).join(' ')),
      notify: (title, text) => notify({pluginId: id, title: shortText(title, 120), text: shortText(text, 500)}),
      on: (event, handler) => subscribe(id, event, handler),
      off: event => unsubscribe(id, event)
    });
  }

  async function ensureDirectory() {
    try {
      await fs.mkdir(directory, {recursive: true});
      const stat = await fs.lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('link');
      return directory;
    } catch {
      const fallback = path.join(configDirectory, 'plugins');
      await fs.mkdir(fallback, {recursive: true});
      directory = fallback;
      return directory;
    }
  }

  async function loadAll() {
    records = [];
    let entries = [];
    try { entries = await fs.readdir(directory, {withFileTypes: true}); } catch { return; }
    const folders = entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of folders) {
      const folderPath = path.join(directory, folder.name);
      let manifest = null;
      try {
        const raw = JSON.parse(await fs.readFile(path.join(folderPath, 'manifest.json'), 'utf8'));
        if (!raw || typeof raw !== 'object') throw new Error('manifest.json должен содержать JSON-объект.');
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        if (!ID_PATTERN.test(id)) throw new Error('В manifest.json некорректный id (нужны латиница, цифры, дефис и подчёркивание).');
        const entry = typeof raw.entry === 'string' && raw.entry ? raw.entry : 'index.js';
        if (path.basename(entry) !== entry || !ENTRY_EXTENSIONS.has(path.extname(entry).toLowerCase())) throw new Error('Поле entry в manifest.json должно быть именем файла .js/.mjs/.cjs/.ts в папке плагина.');
        manifest = {
          id,
          name: shortText(typeof raw.name === 'string' && raw.name.trim() ? raw.name : id, 100),
          version: shortText(typeof raw.version === 'string' && raw.version.trim() ? raw.version : '0.0.0', 40),
          description: shortText(typeof raw.description === 'string' ? raw.description : '', 300),
          author: shortText(typeof raw.author === 'string' ? raw.author : '', 100),
          entry
        };
        if (loaded.has(id)) throw new Error('Плагин с таким id уже загружен.');
        // Purge any previously loaded copy of this plugin (and its local
        // requires) so reload picks up edited files instead of the cache.
        for (const cached of Object.keys(require.cache)) if (cached.startsWith(folderPath + path.sep)) delete require.cache[cached];
        const {createJiti} = require('jiti');
        const jiti = createJiti(__filename, {cache: false});
        const mod = jiti(path.join(folderPath, entry));
        const {activate, deactivate} = resolveHooks(mod);
        if (!activate) throw new Error('Плагин не экспортирует activate(api).');
        const api = apiFor(manifest, folderPath);
        await activate(api);
        loaded.set(id, {manifest, api, deactivate});
        records.push({...manifest, directory: folderPath, error: null});
      } catch (e) {
        records.push({
          id: manifest?.id || folder.name,
          name: manifest?.name || folder.name,
          version: manifest?.version || '',
          description: manifest?.description || '',
          author: manifest?.author || '',
          entry: manifest?.entry || '',
          directory: folderPath,
          error: shortText(e?.message || e, 300)
        });
        onLog(manifest?.id || folder.name, `Ошибка загрузки: ${shortText(e?.message || e, 300)}`);
      }
    }
  }

  async function unloadAll() {
    for (const {api, deactivate} of loaded.values()) {
      try { if (deactivate) await deactivate(api); } catch (e) { onLog(api.manifest.id, `Ошибка остановки: ${shortText(e?.message || e, 300)}`); }
    }
    loaded.clear();
    handlers.clear();
  }

  function status() {
    return {directory, apiVersion: API_VERSION, plugins: records.map(r => ({...r}))};
  }

  async function readConfiguredDirectory() {
    try {
      const saved = JSON.parse(await fs.readFile(configFile, 'utf8'));
      if (saved && typeof saved.directory === 'string' && saved.directory.trim()) return path.resolve(saved.directory);
    } catch {}
    return defaultDirectory ? path.resolve(defaultDirectory) : path.join(configDirectory, 'plugins');
  }

  async function init() {
    if (initialized) return status();
    if (initializing) { await initializing; return status(); }
    initializing = (async () => {
      directory = await readConfiguredDirectory();
      await ensureDirectory();
      await loadAll();
      initialized = true;
    })();
    try { await initializing; } finally { initializing = null; }
    return status();
  }

  async function setDirectory(next) {
    if (typeof next !== 'string' || !next.trim()) throw new Error('Укажите папку с плагинами.');
    await init();
    await unloadAll();
    directory = path.resolve(next);
    await ensureDirectory();
    await fs.mkdir(configDirectory, {recursive: true});
    await fs.writeFile(configFile, JSON.stringify({directory}, null, 2));
    await loadAll();
    return status();
  }

  async function reload() {
    await init();
    await unloadAll();
    await loadAll();
    return status();
  }

  async function emit(event, payload) {
    const list = [...(handlers.get(event)?.entries() || [])];
    for (const [pluginId, handler] of list) {
      try { await handler(payload); }
      catch (e) { onLog(pluginId, `Ошибка в обработчике ${event}: ${shortText(e?.message || e, 300)}`); }
    }
  }

  async function shutdown() {
    await unloadAll();
    initialized = false;
  }

  return {init, status, setDirectory, reload, emit, shutdown};
}

function defaultPluginsDirectory({isPackaged, execPath, projectRoot, configDirectory}) {
  if (isPackaged && execPath) {
    const besideApp = path.join(path.dirname(execPath), 'plugins');
    return besideApp;
  }
  if (projectRoot) return path.join(projectRoot, 'plugins');
  return path.join(configDirectory, 'plugins');
}

module.exports = {createPluginService, defaultPluginsDirectory, API_VERSION};
