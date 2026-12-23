const path = require('path');
const fs = require('fs/promises');
const { constants } = require('fs');
const {instancePath} = require('./instances.cjs');
const MAX_TEXT = 1024 * 1024;

function validName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 200 && name !== '.' && name !== '..' && !/[\\/\x00-\x1f<>:"|?*]/.test(name) && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
function parts(relative) {
  if (typeof relative !== 'string') throw new Error('Некорректный путь.');
  if (relative === '') return [];
  const result = relative.split('/');
  if (!result.every(validName)) throw new Error('Недопустимый путь.');
  return result;
}
async function rootFor(options) {
  // Validate loader/version first, then use the real base directory so no part
  // of the instance hierarchy can escape via a junction or symbolic link.
  instancePath(options);
  const base = await fs.realpath(options.directory);
  let current = base;
  for (const segment of ['instances', options.loader, options.version]) {
    current = path.join(current, segment);
    try { await fs.mkdir(current); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Папка сборки содержит ссылку или некорректный каталог.');
  }
  return current;
}
async function resolveExisting(options, relative) {
  const root = await rootFor(options);
  let current = root;
  for (const part of parts(relative)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error('Символические ссылки не поддерживаются файловым менеджером.');
  }
  return current;
}
async function listFiles(options, relative = '') {
  const folder = await resolveExisting(options, relative);
  const entries = await fs.readdir(folder, {withFileTypes:true});
  const result = [];
  for (const e of entries) {
    const stat = await fs.lstat(path.join(folder,e.name));
    const isLink = stat.isSymbolicLink();
    result.push({name:e.name, kind:isLink?'link':stat.isDirectory()?'directory':stat.isFile()?'file':'other', size:stat.size, modified:stat.mtimeMs, accessible:validName(e.name)});
  }
  return result.sort((a,b)=>(a.kind==='directory'?0:1)-(b.kind==='directory'?0:1)||a.name.localeCompare(b.name, 'ru'));
}
async function makeFolder(options, relative, name) {
  if (!validName(name)) throw new Error('Некорректное имя папки.');
  const parent = await resolveExisting(options, relative);
  await fs.mkdir(path.join(parent,name));
}
async function importFiles(options, relative, sources) {
  const parent = await resolveExisting(options, relative);
  const imported = [], skipped = [];
  for (const source of sources) {
    const name = path.basename(source);
    if (!validName(name)) { skipped.push(name); continue; }
    try {
      const stat = await fs.lstat(source);
      if (!stat.isFile() || stat.isSymbolicLink()) { skipped.push(name); continue; }
      await fs.copyFile(source, path.join(parent,name), constants.COPYFILE_EXCL);
      imported.push(name);
    } catch (e) { if (e.code === 'EEXIST') skipped.push(name); else throw new Error(`Импортировано: ${imported.length}. Ошибка файла «${name}»: ${e.message}`); }
  }
  return {imported, skipped};
}
async function deleteEntry(options, relative) {
  if (!parts(relative).length) throw new Error('Корневую папку сборки удалить нельзя.');
  const target = await resolveExisting(options, relative);
  await fs.rm(target, {recursive:true, force:false});
}
async function readText(options, relative) {
  const target = await resolveExisting(options, relative);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > MAX_TEXT) throw new Error('Можно просматривать только файлы размером до 1 МБ.');
  const content = await fs.readFile(target);
  if (content.includes(0)) throw new Error('Этот файл не является текстовым.');
  const text = new TextDecoder('utf-8', {fatal:true}).decode(content);
  return text;
}
module.exports = {validName, rootFor, listFiles, makeFolder, importFiles, deleteEntry, readText};
