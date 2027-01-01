const path = require('path');
const fs = require('fs/promises');

// Ready-made packs installed through Modrinth. Projects are referenced by
// slug (or stable project ID for OfflineLAN); the exact compatible build for
// the chosen Minecraft version and loader is resolved at install time, and
// entries without a compatible build are skipped instead of failing the pack.
const MODS = {
  fabricApi: {project:'fabric-api', name:'Fabric API', note:'Базовая библиотека для большинства модов Fabric'},
  lithium: {project:'lithium', name:'Lithium', note:'Оптимизация игровых механик, тиков и сущностей'},
  ferriteCore: {project:'ferritecore', name:'FerriteCore', note:'Заметная экономия оперативной памяти'},
  modernfix: {project:'modernfix', name:'ModernFix', note:'Ускорение запуска и снижение расхода памяти'},
  entityCulling: {project:'entity-culling', name:'Entity Culling', note:'Невидимые сущности не отрисовываются'},
  immediatelyFast: {project:'immediatelyfast', name:'ImmediatelyFast', note:'Оптимизация текста, HUD и памяти видеокарты'},
  clumps: {project:'clumps', name:'Clumps', note:'Опыт с мобов собирается одним шаром'},
  alternateCurrent: {project:'alternate-current', name:'Alternate Current', note:'Быстрые вычисления редстоуна'},
  spark: {project:'spark', name:'Spark', note:'Профайлер: показывает, где теряются FPS и TPS'},
  lazydfu: {project:'lazydfu', name:'LazyDFU', note:'Пропуск долгого DataFixer при запуске (старые версии)'},
  e4mc: {project:'e4mc', name:'e4mc', note:'Открывает LAN-мир в интернет: друзья заходят по публичному адресу без проброса портов'},
  offlineLan: {project:'tNe7M4Fa', name:'OfflineLAN (Allow Offline Lan Join)', note:'Разрешает офлайн-профилям заходить на LAN-мир без проверки Mojang'}
};
const OPTIMIZATION_PACKS = {
  fabric: {title:'Оптимизация для Fabric', mods:['fabricApi','lithium','ferriteCore','modernfix','entityCulling','immediatelyFast','clumps','alternateCurrent','spark','lazydfu']},
  forge: {title:'Оптимизация для Forge', mods:['modernfix','ferriteCore','clumps','spark']},
  neoforge: {title:'Оптимизация для NeoForge', mods:['modernfix','ferriteCore','entityCulling','immediatelyFast','clumps','spark']}
};
const SERVER_PACK = {title:'Серверный пак (e4mc + OfflineLAN)', mods:['e4mc','offlineLan']};
const MANIFEST_NAME = '.mmine-packs.json';
const JAR_NAME = /^[^\s\\\\/:*?"<>|]{1,200}\.jar$/i;

function packKeys(packId, loader) {
  if (packId === 'server') return SERVER_PACK.mods;
  if (packId === 'optimization' && OPTIMIZATION_PACKS[loader]) return OPTIMIZATION_PACKS[loader].mods;
  return null;
}
function listPacks(loader) {
  const optimization = OPTIMIZATION_PACKS[loader];
  if (!optimization) return [];
  const describe = keys => keys.map(key => ({key, name: MODS[key].name, note: MODS[key].note}));
  return [
    {id:'optimization', title:optimization.title, mods:describe(optimization.mods)},
    {id:'server', title:SERVER_PACK.title, mods:describe(SERVER_PACK.mods)}
  ];
}
function manifestPath(root) { return path.join(root, MANIFEST_NAME); }
async function readManifest(root) {
  try {
    const manifest = JSON.parse(await fs.readFile(manifestPath(root), 'utf8'));
    if (manifest && manifest.version === 1 && manifest.packs && typeof manifest.packs === 'object' && !Array.isArray(manifest.packs)) return manifest;
  } catch {}
  return {version:1, packs:{}};
}
async function writeManifest(root, manifest) {
  await fs.mkdir(root, {recursive:true});
  await fs.writeFile(manifestPath(root), JSON.stringify(manifest, null, 2));
}
function shortReason(message) {
  const text = String(message || 'неизвестная ошибка').replace(/\s+/g, ' ').trim();
  return text.length > 180 ? text.slice(0, 177) + '…' : text;
}
function createOptiPackService({modrinth} = {}) {
  if (!modrinth || typeof modrinth.plan !== 'function' || typeof modrinth.install !== 'function') throw new Error('Сервис Modrinth не настроен.');
  async function installPack({root, packId, loader, version, progress = () => {}}) {
    const keys = packKeys(packId, loader);
    if (!keys) throw new Error('Пак доступен только для загрузчиков Fabric, Forge и NeoForge.');
    if (typeof version !== 'string' || !/^[\w.-]{1,64}$/.test(version) || version.includes('..')) throw new Error('Некорректная версия Minecraft.');
    const results = [];
    const installedMods = {};
    for (const key of keys) {
      const mod = MODS[key];
      try {
        progress(`Пак: ${mod.name}…`);
        const plan = await modrinth.plan({project: mod.project, loader, version});
        const outcome = await modrinth.install(plan, root, progress);
        const files = plan.files.map(entry => entry.file.filename).filter(name => JAR_NAME.test(name));
        installedMods[key] = {files, at: Date.now()};
        results.push({key, name: mod.name, status: outcome.installed > 0 ? 'installed' : 'already', detail: outcome.installed > 0 ? `установлено файлов: ${outcome.installed}` : 'уже был в сборке'});
      } catch (error) {
        results.push({key, name: mod.name, status: 'skipped', detail: shortReason(error.message)});
      }
    }
    if (Object.keys(installedMods).length) {
      const manifest = await readManifest(root);
      manifest.packs[packId] = {installedAt: Date.now(), mods: {...(manifest.packs[packId]?.mods || {}), ...installedMods}};
      await writeManifest(root, manifest);
    }
    return {
      packId, loader, version, results,
      installed: results.filter(r => r.status === 'installed').length,
      skipped: results.filter(r => r.status === 'skipped').length
    };
  }
  async function packStatus({root, packId}) {
    const manifest = await readManifest(root);
    const pack = manifest.packs[packId];
    if (!pack || typeof pack.mods !== 'object') return {packId, entries: []};
    const entries = [];
    for (const [key, record] of Object.entries(pack.mods)) {
      const files = Array.isArray(record?.files) ? record.files.filter(name => JAR_NAME.test(name)) : [];
      let present = files.length > 0;
      for (const file of files) {
        try { const stat = await fs.lstat(path.join(root, 'mods', file)); if (!stat.isFile() || stat.isSymbolicLink()) present = false; }
        catch { present = false; }
      }
      entries.push({key, name: MODS[key]?.name || key, files, present});
    }
    return {packId, entries};
  }
  async function removePack({root, packId}) {
    const status = await packStatus({root, packId});
    const removed = [], missing = [];
    for (const entry of status.entries) {
      for (const file of entry.files) {
        try {
          const target = path.join(root, 'mods', file);
          const stat = await fs.lstat(target);
          if (!stat.isFile() || stat.isSymbolicLink()) { missing.push(file); continue; }
          await fs.unlink(target);
          removed.push(file);
        } catch (error) { if (error.code === 'ENOENT') missing.push(file); else throw error; }
      }
    }
    const manifest = await readManifest(root);
    delete manifest.packs[packId];
    if (Object.keys(manifest.packs).length) await writeManifest(root, manifest);
    else await fs.rm(manifestPath(root), {force:true});
    return {removed, missing};
  }
  return {listPacks, installPack, packStatus, removePack};
}
module.exports = {createOptiPackService, listPacks, MODS, OPTIMIZATION_PACKS, SERVER_PACK, JAR_NAME};
