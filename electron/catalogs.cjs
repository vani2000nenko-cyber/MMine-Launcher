const catalogs = Object.freeze({
  curseforge: Object.freeze({title:'CurseForge', url:'https://www.curseforge.com/minecraft', domain:'curseforge.com'}),
  planetminecraft: Object.freeze({title:'Planet Minecraft', url:'https://www.planetminecraft.com/', domain:'planetminecraft.com'})
});
function getCatalog(id) {
  if (typeof id !== 'string' || !Object.hasOwn(catalogs, id)) throw new Error('Неизвестный каталог.');
  return catalogs[id];
}
function isCatalogUrl(url, catalog) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && (!parsed.port || parsed.port === '443') && (parsed.hostname === catalog.domain || parsed.hostname.endsWith('.' + catalog.domain));
  } catch { return false; }
}
module.exports = { getCatalog, isCatalogUrl };
