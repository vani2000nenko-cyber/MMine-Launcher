const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const Zip = require('adm-zip');
const {createCurseForgeService} = require('../electron/curseforge.cjs');

const sha1 = buf => createHash('sha1').update(buf).digest('hex');
const streamOf = buf => ({ok: true, status: 200, body: (async function* () { yield buf; })()});
const jsonRes = obj => ({ok: true, status: 200, json: async () => obj});
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: s => Buffer.from('enc:' + s),
  decryptString: b => b.toString().replace(/^enc:/, '')
};

function zipBuffer(files) {
  const zip = new Zip();
  for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
}
function modObject() {
  return {id: 238222, name: 'Just Enough Items (JEI)', slug: 'jei', summary: 'View Items and Recipes', downloadCount: 12345, authors: [{name: 'mezz'}], links: {websiteUrl: 'https://www.curseforge.com/minecraft/mc-mods/jei'}, classId: 9137};
}
function harness(fileByKey = {}) {
  const urls = [];
  const worldZip = zipBuffer({'MyWorld/level.dat': 'level', 'MyWorld/region/r.0.0.mca': 'region'});
  const packZip = zipBuffer({
    'manifest.json': JSON.stringify({minecraft: {version: '1.21.1', modLoaders: [{id: 'fabric-0.16.0', primary: true}]}, manifestType: 'minecraftModpack', manifestVersion: 1, files: [{projectID: 111, fileID: 222, required: true}, {projectID: 333, fileID: 444, required: true}], overrides: 'overrides'}),
    'overrides/config/foo.cfg': 'cfg=1'
  });
  const content = {
    'jei.jar': Buffer.from('jar!'),
    'mod1.jar': Buffer.from('mod1'),
    'rp.zip': Buffer.from('rpzip'),
    'world.zip': worldZip,
    'pack.zip': packZip
  };
  const defaultFiles = {
    '238222/100': {id: 100, modId: 238222, fileName: 'jei.jar', displayName: 'JEI', downloadUrl: 'https://cdn.example/jei.jar', fileLength: 4, releaseType: 1, gameVersions: ['1.21.1', 'Fabric'], hashes: [{algo: 2, value: sha1(Buffer.from('jar!'))}]},
    '900/10': {id: 10, modId: 900, fileName: 'rp.zip', displayName: 'RP', downloadUrl: 'https://cdn.example/rp.zip', fileLength: 5, releaseType: 1, gameVersions: ['1.21.1'], hashes: [{algo: 2, value: sha1(Buffer.from('rpzip'))}]},
    '901/11': {id: 11, modId: 901, fileName: 'world.zip', displayName: 'World', downloadUrl: 'https://cdn.example/world.zip', fileLength: worldZip.length, releaseType: 1, gameVersions: [], hashes: [{algo: 2, value: sha1(worldZip)}]},
    '902/12': {id: 12, modId: 902, fileName: 'pack.zip', displayName: 'Pack', downloadUrl: 'https://cdn.example/pack.zip', fileLength: packZip.length, releaseType: 1, gameVersions: ['1.21.1', 'Fabric'], hashes: [{algo: 2, value: sha1(packZip)}]},
    '111/222': {id: 222, modId: 111, fileName: 'mod1.jar', displayName: 'Mod1', downloadUrl: 'https://cdn.example/mod1.jar', fileLength: 4, releaseType: 1, gameVersions: ['1.21.1', 'Fabric'], hashes: [{algo: 2, value: sha1(Buffer.from('mod1'))}]},
    '333/444': {id: 444, modId: 333, fileName: 'blocked.jar', displayName: 'Blocked', downloadUrl: null, fileLength: 3, releaseType: 1, gameVersions: [], hashes: []}
  };
  const files = {...defaultFiles, ...fileByKey};
  const fetchImpl = async url => {
    urls.push(url);
    if (url.startsWith('https://cdn.example/')) {
      const name = url.split('/').pop();
      return streamOf(content[name]);
    }
    if (url.includes('/v1/categories')) return jsonRes({data: [
      {classId: 9137, name: 'Mods', slug: 'mc-mods'}, {classId: 4471, name: 'Modpacks', slug: 'mc-modpacks'},
      {classId: 12, name: 'Resource Packs', slug: 'resource-packs'}, {classId: 17, name: 'Worlds', slug: 'worlds'},
      {classId: 6552, name: 'Shaders', slug: 'shaders'}
    ]});
    if (url.includes('/v1/mods/search')) return jsonRes({data: [modObject()], pagination: {index: 0, pageSize: 20, resultCount: 1, totalCount: 1}});
    let m = url.match(/\/v1\/mods\/(\d+)\/files\/(\d+)/);
    if (m) return jsonRes({data: files[`${m[1]}/${m[2]}`]});
    m = url.match(/\/v1\/mods\/(\d+)\/files/);
    if (m) return jsonRes({data: [files['238222/100']], pagination: {totalCount: 1}});
    m = url.match(/\/v1\/mods\/(\d+)/);
    if (m) return jsonRes({data: {...modObject(), id: Number(m[1])}});
    throw new Error('unexpected url ' + url);
  };
  return {fetchImpl, urls};
}
async function makeService(t, fileByKey) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-cf-key-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const {fetchImpl, urls} = harness(fileByKey);
  const service = createCurseForgeService({fetchImpl, directory, safeStorage: storage});
  return {service, urls, directory};
}
async function tmpRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-cf-instance-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  return root;
}
const KEY = '$2a$10$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

test('API key is required, validated and stored encrypted', async t => {
  const {service, directory} = await makeService(t);
  await assert.rejects(service.search({kind: 'mods'}), /API-ключ/);
  await assert.rejects(service.saveKey('short'), /Некорректный API-ключ/);
  assert.deepEqual(await service.saveKey(KEY), {configured: true, encrypted: true});
  const raw = await fs.readFile(path.join(directory, 'curseforge-key.json'), 'utf8');
  assert.ok(!raw.includes(KEY), 'plaintext key must not be stored');
  const reloaded = createCurseForgeService({fetchImpl: harness().fetchImpl, directory, safeStorage: storage});
  assert.equal((await reloaded.status()).configured, true);
  await reloaded.clearKey();
  assert.equal((await reloaded.status()).configured, false);
});

test('search resolves class ids from categories and applies loader+version filter', async t => {
  const {service, urls} = await makeService(t);
  await service.saveKey(KEY);
  const result = await service.search({kind: 'mods', query: 'jei', loader: 'fabric', gameVersion: '1.21.1'});
  assert.equal(result.items[0].name, 'Just Enough Items (JEI)');
  assert.deepEqual(result.items[0].authors, ['mezz']);
  assert.equal(result.loaderApplied, true);
  assert.ok(urls.some(u => u.includes('/v1/categories') && u.includes('classesOnly=true')));
  const searchUrl = urls.find(u => u.includes('/v1/mods/search'));
  assert.match(searchUrl, /classId=9137/);
  assert.match(searchUrl, /modLoaderType=4/);
  assert.match(searchUrl, /gameVersion=1\.21\.1/);
  assert.match(searchUrl, /gameId=432/);
  const noVersion = await service.search({kind: 'mods', loader: 'fabric'});
  assert.equal(noVersion.loaderApplied, false);
  await assert.rejects(service.search({kind: 'bogus'}), /тип контента/);
  await assert.rejects(service.search({kind: 'mods', loader: 'rz'}), /загрузчик/);
});

test('installs a mod jar with hash verification and detects repeats', async t => {
  const {service} = await makeService(t);
  await service.saveKey(KEY);
  const root = await tmpRoot(t);
  const listed = await service.files(238222);
  assert.equal(listed.files[0].fileName, 'jei.jar');
  const first = await service.install({root, kind: 'mods', loader: 'fabric', modId: 238222, fileId: 100});
  assert.equal(first.installed, true);
  assert.equal(first.already, false);
  assert.equal(await fs.readFile(path.join(root, 'mods', 'jei.jar'), 'utf8'), 'jar!');
  const second = await service.install({root, kind: 'mods', loader: 'fabric', modId: 238222, fileId: 100});
  assert.equal(second.already, true);
});

test('null downloadUrl falls back to the project page and loader mismatch warns', async t => {
  const blocked = await makeService(t, {'238222/100': {id: 100, modId: 238222, fileName: 'jei.jar', displayName: 'JEI', downloadUrl: null, fileLength: 4, releaseType: 1, gameVersions: [], hashes: []}});
  await blocked.service.saveKey(KEY);
  const root = await tmpRoot(t);
  const result = await blocked.service.install({root, kind: 'mods', loader: 'fabric', modId: 238222, fileId: 100});
  assert.equal(result.needsBrowser, true);
  assert.equal(result.url, 'https://www.curseforge.com/minecraft/mc-mods/jei');
  await assert.rejects(fs.stat(path.join(root, 'mods', 'jei.jar')), /ENOENT/);

  const {service} = await makeService(t);
  await service.saveKey(KEY);
  const root2 = await tmpRoot(t);
  const warned = await service.install({root: root2, kind: 'mods', loader: 'forge', modId: 238222, fileId: 100});
  assert.match(warned.warning, /Forge/);
});

test('hash mismatch aborts the download', async t => {
  const {service} = await makeService(t, {'238222/100': {id: 100, modId: 238222, fileName: 'jei.jar', displayName: 'JEI', downloadUrl: 'https://cdn.example/jei.jar', fileLength: 4, releaseType: 1, gameVersions: [], hashes: [{algo: 2, value: sha1(Buffer.from('other'))}]}});
  await service.saveKey(KEY);
  const root = await tmpRoot(t);
  await assert.rejects(service.install({root, kind: 'mods', loader: 'fabric', modId: 238222, fileId: 100}), /контрольной сумме/);
  await assert.rejects(fs.stat(path.join(root, 'mods', 'jei.jar')), /ENOENT/);
});

test('resource packs and worlds land in their instance folders', async t => {
  const {service} = await makeService(t);
  await service.saveKey(KEY);
  const root = await tmpRoot(t);
  const rp = await service.install({root, kind: 'resourcepacks', loader: 'vanilla', modId: 900, fileId: 10});
  assert.equal(rp.fileName, 'rp.zip');
  assert.equal(await fs.readFile(path.join(root, 'resourcepacks', 'rp.zip'), 'utf8'), 'rpzip');
  const world = await service.install({root, kind: 'worlds', loader: 'vanilla', modId: 901, fileId: 11});
  assert.equal(world.world, 'MyWorld');
  assert.equal(await fs.readFile(path.join(root, 'saves', 'MyWorld', 'level.dat'), 'utf8'), 'level');
  await assert.rejects(service.install({root, kind: 'worlds', loader: 'vanilla', modId: 901, fileId: 11}), /уже существует/);
});

test('modpack install extracts overrides, installs manifest files and skips blocked ones', async t => {
  const {service} = await makeService(t);
  await service.saveKey(KEY);
  const root = await tmpRoot(t);
  const result = await service.install({root, kind: 'modpacks', loader: 'fabric', modId: 902, fileId: 12});
  assert.equal(result.loaderUsed, 'fabric');
  assert.equal(result.modsInstalled, 1);
  assert.equal(result.modsSkipped, 1);
  assert.match(result.skippedDetails[0].detail, /запретил/);
  assert.equal(result.overridesCopied, 1);
  assert.equal(await fs.readFile(path.join(root, 'mods', 'mod1.jar'), 'utf8'), 'mod1');
  assert.equal(await fs.readFile(path.join(root, 'config', 'foo.cfg'), 'utf8'), 'cfg=1');
  const root2 = await tmpRoot(t);
  await assert.rejects(service.install({root: root2, kind: 'modpacks', loader: 'forge', modId: 902, fileId: 12}), /Переключите загрузчик/);
});
