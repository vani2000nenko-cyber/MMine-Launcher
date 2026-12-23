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

test('browser accepts public HTTPS and converts searches without unsafe schemes',()=>{
 const {browserUrl,TEMPLATES}=require('../electron/browser.cjs');
 assert.equal(browserUrl('modrinth.com/mods'),TEMPLATES.modrinth);
 assert.equal(browserUrl('fabric mods'), 'https://duckduckgo.com/?q=fabric%20mods');
 for(const url of ['http://example.com','javascript:alert(1)','file:///etc/passwd','https://evil.com@modrinth.com','https://localhost','https://127.0.0.1','https://example.com:444','https://router.local'])assert.throws(()=>browserUrl(url));
});
