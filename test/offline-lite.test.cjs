const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const Zip = require('adm-zip');
const {mapLimit, mapSettledLimit} = require('../electron/concurrency.cjs');
const {prepareForge} = require('../electron/forge.cjs');
const {createLoaderService} = require('../electron/loaders.cjs');
const {LITE_FALLBACK_VERSIONS, isLiteVersion} = require('../electron/lite-versions.cjs');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('mapLimit preserves order and respects the concurrency limit', async () => {
  let active = 0, maxActive = 0;
  const out = await mapLimit([0,1,2,3,4,5], 2, async i => {
    active++; maxActive = Math.max(maxActive, active);
    await delay(12 - i * 2);
    active--;
    return i * 10;
  });
  assert.deepEqual(out, [0,10,20,30,40,50]);
  assert.equal(maxActive, 2);
});

test('mapSettledLimit stops scheduling after a failure and waits for in-flight work', async () => {
  const started = [];
  await assert.rejects(mapSettledLimit([0,1,2,3,4,5], 2, async i => {
    started.push(i);
    if (i === 1) { await delay(1); throw new Error('boom'); }
    await delay(8);
    return i;
  }), /boom/);
  assert.deepEqual(started, [0,1]);
});

test('bundled Lite fallback versions all pass the Lite version filter', () => {
  assert.ok(LITE_FALLBACK_VERSIONS.length >= 5);
  for (const version of LITE_FALLBACK_VERSIONS) assert.equal(isLiteVersion(version), true, version);
});

test('Forge offline mode reuses the newest cached installer without network', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-forge-offline-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const dir = path.join(directory, 'mmine', 'forge');
  await fs.mkdir(dir, {recursive:true});
  const zip = new Zip(); zip.addFile('version.json', Buffer.from('{}')); zip.addFile('install_profile.json', Buffer.from('{}'));
  for (const version of ['47.2.0','47.3.0']) await fs.writeFile(path.join(dir, `forge-1.20.1-${version}-installer.jar`), zip.toBuffer());
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('network must not be used'); };
  const result = await prepareForge({directory, minecraftVersion:'1.20.1', fetchImpl, offline:true});
  assert.match(result, /forge-1\.20\.1-47\.3\.0-installer\.jar$/);
  assert.equal(calls, 0);
});

test('Forge offline mode fails clearly when no installer is cached', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-forge-offline-empty-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('network must not be used'); };
  await assert.rejects(prepareForge({directory, minecraftVersion:'1.20.1', fetchImpl, offline:true}), /офлайн/);
  assert.equal(calls, 0);
});

function offlineLoaderFixture(root, {libraries = [], withState = true} = {}) {
  const state = {calls:0, fetches:0, installs:0, launches:0};
  const installer = {
    installVersion: async () => { state.installs++; throw new Error('install must not run offline'); },
    installFabric: async () => { state.installs++; throw new Error('install must not run offline'); },
    installNeoForged: async () => { state.installs++; throw new Error('install must not run offline'); },
    installDependencies: async () => { state.installs++; throw new Error('install must not run offline'); }
  };
  const core = {
    Version: {parse: async () => ({id:'fabric-id', mainClass:'net.fabricmc.loader.impl.launch.knot.KnotClient', libraries})},
    launch: async () => { state.launches++; return {pid:777}; }
  };
  const fetchImpl = async () => { state.fetches++; throw new Error('network must not be used'); };
  const execute = async () => ({stderr:'openjdk version "21.0.0"'});
  const service = createLoaderService({installer, core, fetchImpl, execute});
  return {service, state, withState};
}

test('loader offline mode launches an installed profile without any network', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-loader-offline-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  await fs.writeFile(path.join(root, '.mmine-loader.json'), JSON.stringify({
    loader:'fabric', mcVersion:'1.20.1', profileId:'fabric-id', loaderVersion:'0.16.9', requiredJava:17, checkedAt:Date.now()
  }));
  const {service, state} = offlineLoaderFixture(root);
  const game = await service.start({root, minecraftVersion:'1.20.1', loader:'fabric', username:'Steve', memory:4, offline:true});
  assert.equal(game.pid, 777);
  assert.equal(state.fetches, 0);
  assert.equal(state.installs, 0);
  assert.equal(state.launches, 1);
});

test('loader offline mode refuses missing libraries instead of downloading them', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-loader-offline-libs-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  await fs.writeFile(path.join(root, '.mmine-loader.json'), JSON.stringify({
    loader:'fabric', mcVersion:'1.20.1', profileId:'fabric-id', loaderVersion:'0.16.9', requiredJava:17, checkedAt:Date.now()
  }));
  const {service, state} = offlineLoaderFixture(root, {libraries:[{downloads:{artifact:{path:'missing.jar'}}}]});
  await assert.rejects(service.start({root, minecraftVersion:'1.20.1', loader:'fabric', username:'Steve', memory:4, offline:true}), /офлайн/);
  assert.equal(state.fetches, 0);
  assert.equal(state.installs, 0);
  assert.equal(state.launches, 0);
});
