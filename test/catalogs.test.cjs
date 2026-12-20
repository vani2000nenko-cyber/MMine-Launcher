const test = require('node:test');
const assert = require('node:assert/strict');
const {getCatalog,isCatalogUrl} = require('../electron/catalogs.cjs');
test('only opens configured catalogs and their HTTPS subdomains', () => {
  const curse = getCatalog('curseforge');
  assert.equal(isCatalogUrl(curse.url,curse),true);
  assert.equal(isCatalogUrl('https://www.curseforge.com/minecraft/mc-mods',curse),true);
  assert.equal(isCatalogUrl('https://curseforge.com.evil.example/',curse),false);
  assert.equal(isCatalogUrl('https://evilcurseforge.com/',curse),false);
  assert.equal(isCatalogUrl('https://curseforge.com@evil.example/',curse),false);
  assert.equal(isCatalogUrl('http://curseforge.com/',curse),false);
  assert.equal(isCatalogUrl('https://www.planetminecraft.com/',curse),false);
  assert.equal(isCatalogUrl(getCatalog('planetminecraft').url,getCatalog('planetminecraft')),true);
  assert.throws(()=>getCatalog('__proto__'));
});
