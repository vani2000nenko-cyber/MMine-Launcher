const path = require('path');
const fs = require('fs/promises');
const Zip = require('adm-zip');
const {mapLimit, mapSettledLimit} = require('./concurrency.cjs');
const LOADERS = ['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'];
function instancePath({directory, loader, version}) {
  if (typeof directory !== 'string' || !directory || !LOADERS.includes(loader) || typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version) || version.includes('..')) throw new Error('Выберите корректную папку, загрузчик и версию игры.');
  return path.join(directory, 'instances', loader, version);
}
function worldName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 150 && name !== '.' && name !== '..' && !/[\\/\x00-\x1f<>:"|?*]/.test(name) && !/[. ]$/.test(name);
}
async function listWorlds(options) {
  const saves = path.join(instancePath(options), 'saves');
  let entries; try { entries = await fs.readdir(saves, {withFileTypes:true}); } catch (e) {if (e.code === 'ENOENT') return []; throw e;}
  const candidates = entries.filter(entry => entry.isDirectory() && worldName(entry.name));
  const found = await mapLimit(candidates, 16, async entry => {
    try { return (await fs.stat(path.join(saves, entry.name, 'level.dat'))).isFile() ? entry.name : null; }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  });
  return found.filter(Boolean).sort((a,b) => a.localeCompare(b));
}
async function checkNoLinks(dir) {
  const entries = await fs.readdir(dir, {withFileTypes:true});
  await mapSettledLimit(entries, 8, async entry => {
    if (entry.isSymbolicLink()) throw new Error('Папка мира содержит символическую ссылку; импорт отменён.');
    if (entry.isDirectory()) await checkNoLinks(path.join(dir, entry.name));
    else if (!entry.isFile()) throw new Error('Папка мира содержит неподдерживаемый файл.');
  });
}
async function importWorld(options, source, type) {
  const root = instancePath(options), saves = path.join(root, 'saves');
  const name = path.basename(source).replace(type === 'zip' ? /\.zip$/i : /$^/, '');
  if (!worldName(name)) throw new Error('Некорректное имя мира.');
  await fs.mkdir(saves, {recursive:true});
  const dest = path.join(saves, name);
  try { await fs.mkdir(dest); } catch (e) {if (e.code === 'EEXIST') throw new Error('Мир с таким именем уже существует. Переименуйте исходный мир.'); throw e;}
  try {
    if (type === 'folder') {
      const resolved = await fs.realpath(source);
      if (path.resolve(dest).startsWith(resolved + path.sep) || path.resolve(dest) === resolved) throw new Error('Нельзя импортировать папку внутрь неё самой.');
      await checkNoLinks(resolved);
      if (!(await fs.stat(path.join(resolved, 'level.dat'))).isFile()) throw new Error('В папке мира не найден level.dat.');
      const topEntries = await fs.readdir(resolved);
      await mapSettledLimit(topEntries, 4, async entry => { await fs.cp(path.join(resolved, entry), path.join(dest, entry), {recursive:true, force:false, errorOnExist:true}); });
    } else if (type === 'zip') {
      const stat = await fs.stat(source); if (stat.size > 1024 * 1024 * 1024) throw new Error('Архив слишком большой (максимум 1 ГБ).');
      const entries = new Zip(source).getEntries();
      const level = entries.filter(e => !e.isDirectory && /(^|\/)level\.dat$/i.test(e.entryName));
      if (level.length !== 1) throw new Error('В архиве должен быть ровно один мир с level.dat.');
      const prefix = level[0].entryName.slice(0, -'level.dat'.length);
      let total = 0;
      const worldFiles = [];
      for (const e of entries) {
        const name = e.entryName;
        if (name.includes('\\') || name.startsWith('/') || name.split('/').some(p=>p==='..' || p==='.') || ((e.header.attr >>> 16) & 0xf000) === 0xa000) throw new Error('Архив содержит небезопасный путь или ссылку.');
        if (!name.startsWith(prefix) || e.isDirectory) continue;
        const rel = name.slice(prefix.length); if (!rel) continue;
        const size = e.header.size; total += size;
        if (size > 256 * 1024 * 1024 || total > 2 * 1024 * 1024 * 1024) throw new Error('Мир слишком большой для импорта.');
        const target = path.resolve(dest, rel);
        if (!target.startsWith(path.resolve(dest) + path.sep)) throw new Error('Недопустимый путь в архиве.');
        worldFiles.push({entry:e, target});
      }
      for (const dir of [...new Set(worldFiles.map(x => path.dirname(x.target)))]) await fs.mkdir(dir, {recursive:true});
      await mapSettledLimit(worldFiles, 8, async ({entry, target}) => { await fs.writeFile(target, entry.getData(), {flag:'wx'}); });
    } else throw new Error('Неподдерживаемый формат мира.');
    return name;
  } catch (e) { await fs.rm(dest, {recursive:true, force:true}); throw e; }
}
function launchTarget({server, world, version}) {
  if (server && world) throw new Error('Выберите сервер или одиночный мир, но не оба сразу.');
  if (server) {
    if (!/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(server) || (server.includes(':') && (+server.split(':')[1] < 1 || +server.split(':')[1] > 65535))) throw new Error('Введите корректный адрес сервера, например play.example.com:25565.');
    return {type:'legacy', identifier:server};
  }
  if (world) {
    if (!worldName(world)) throw new Error('Некорректное имя мира.');
    const match = /^1\.(\d+)(?:\.(\d+))?$/.exec(version);
    if ((!match || Number(match[1]) < 20) && !/^(?:2[6-9]|[3-9]\d)(?:\.\d+){1,2}$/.test(version)) throw new Error('Быстрый запуск мира поддерживается только в Minecraft 1.20 и новее. Для этой версии откройте мир в меню игры.');
    return {type:'singleplayer', identifier:world};
  }
  return undefined;
}
module.exports = {instancePath, listWorlds, importWorld, launchTarget};
