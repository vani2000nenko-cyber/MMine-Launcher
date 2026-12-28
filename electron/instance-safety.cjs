const path = require('path');
const fs = require('fs/promises');
const {instancePath} = require('./instances.cjs');
function validName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 200 && name !== '.' && name !== '..' && !/[\\/\x00-\x1f<>:"|?*]/.test(name) && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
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
module.exports={validName,rootFor};
