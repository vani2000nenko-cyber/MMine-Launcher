const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {launchSettings} = require('../electron/performance.cjs');
const {createLoaderService} = require('../electron/loaders.cjs');

test('presets select tuned GC strategies and scale flags with memory', async () => {
  const {presetOptions} = await import('../src/performance-settings.mjs');
  const weak = presetOptions('weak', 3, 4);
  assert.equal(weak.memory, 2);
  assert.equal(weak.gc, 'g1');
  assert.match(weak.jvmArgs, /ParallelRefProcEnabled/);
  const balanced = presetOptions('balanced', 4, 16);
  assert.equal(balanced.memory, 4);
  assert.equal(balanced.gc, 'aikar');
  assert.equal(balanced.jvmArgs, '[]');
  const fps = presetOptions('fps', 6, 16);
  assert.equal(fps.memory, 6);
  assert.equal(fps.gc, 'aikar');
  assert.match(fps.jvmArgs, /MaxGCPauseMillis=100/);
  assert.match(fps.jvmArgs, /G1HeapRegionSize=32M/);
  const fpsSmall = presetOptions('fps', 6, null);
  assert.equal(fpsSmall.memory, 2);
  assert.doesNotMatch(fpsSmall.jvmArgs, /G1HeapRegionSize/);
  const ultra = presetOptions('ultra', 8, 32);
  assert.equal(ultra.memory, 8);
  assert.equal(ultra.gc, 'aikar');
  assert.match(ultra.jvmArgs, /MaxGCPauseMillis=50/);
  assert.match(ultra.jvmArgs, /G1MixedGCCountTarget=2/);
});

test('aikar GC expands to the tuned G1 flag set without allowing duplicates', () => {
  const settings = launchSettings({gc: 'aikar'});
  assert.equal(settings.jvmArgs[0], '-XX:+UseG1GC');
  assert.ok(settings.jvmArgs.includes('-XX:+ParallelRefProcEnabled'));
  assert.ok(settings.jvmArgs.includes('-XX:+DisableExplicitGC'));
  assert.ok(settings.jvmArgs.includes('-XX:MaxGCPauseMillis=200'));
  assert.throws(() => launchSettings({gc: 'aikar', jvmArgs: '["-XX:+UseG1GC"]'}), /дублирования/);
  assert.deepEqual(launchSettings({gc: 'g1'}).jvmArgs, ['-XX:+UseG1GC']);
});

test('Fabric repeat launches skip network and reinstall while the state is fresh', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'MMine fast launch '));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const calls = {vanilla: 0, fabric: 0, deps: 0, fetch: 0};
  const installer = {
    installVersion: async (meta, dir) => {
      calls.vanilla++;
      await fs.mkdir(path.join(dir, 'versions', meta.id), {recursive: true});
      await fs.writeFile(path.join(dir, 'versions', meta.id, meta.id + '.json'), '{}');
      await fs.writeFile(path.join(dir, 'versions', meta.id, meta.id + '.jar'), 'jar');
      return {javaVersion: {majorVersion: 21}};
    },
    installFabric: async () => { calls.fabric++; return 'fabric-id'; },
    installNeoForged: async () => 'neo-id',
    installDependencies: async () => { calls.deps++; }
  };
  const core = {
    Version: {parse: async (dir, id) => ({id, mainClass: id === 'fabric-id' ? 'net.fabricmc.loader.impl.launch.knot.KnotClient' : 'net.minecraft.client.main.Main', libraries: []})},
    launch: async options => ({pid: 42, options})
  };
  const execute = async () => ({stderr: 'openjdk version "21.0.5"'});
  const makeService = fetchImpl => createLoaderService({installer, core, execute, fetchImpl});
  const options = {root, minecraftVersion: '1.21.1', loader: 'fabric', username: 'Steve', memory: 4};

  const fetchOk = async url => {
    calls.fetch++;
    if (url.includes('version_manifest')) return {ok: true, json: async () => ({versions: [{id: '1.21.1', type: 'release', url: 'https://piston-meta.mojang.com/v.json'}]})};
    return {ok: true, json: async () => [{loader: {version: '0.16.9', stable: true}}]};
  };
  const first = await makeService(fetchOk).start(options);
  assert.equal(first.pid, 42);
  assert.equal(calls.fabric, 1);
  assert.equal(calls.vanilla, 1);
  const state = JSON.parse(await fs.readFile(path.join(root, '.mmine-loader.json'), 'utf8'));
  assert.equal(state.loaderVersion, '0.16.9');
  assert.equal(state.profileId, 'fabric-id');

  // Second launch with a fresh service and broken network: the remembered
  // profile is reused without any fetches or reinstalls.
  const fetchBroken = async () => { calls.fetch++; throw new Error('network is down'); };
  const second = await makeService(fetchBroken).start(options);
  assert.equal(second.pid, 42);
  assert.equal(calls.fabric, 1);
  assert.equal(calls.vanilla, 1);
  const fetchesAfterSecond = calls.fetch;

  // Once the state is stale, metadata is checked again (one round of fetches)
  // but the matching loader version is not reinstalled.
  const stale = {...state, checkedAt: Date.now() - 25 * 3600 * 1000};
  await fs.writeFile(path.join(root, '.mmine-loader.json'), JSON.stringify(stale));
  const third = await makeService(fetchOk).start(options);
  assert.equal(third.pid, 42);
  assert.ok(calls.fetch > fetchesAfterSecond, 'stale state must re-check metadata');
  assert.equal(calls.fabric, 1);
});

test('missing libraries still trigger the full dependency installation', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'MMine deps '));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  let deps = 0;
  const installer = {
    installVersion: async () => ({javaVersion: {majorVersion: 21}}),
    installFabric: async () => 'fabric-id',
    installNeoForged: async () => 'neo-id',
    installDependencies: async () => { deps++; }
  };
  const core = {
    Version: {parse: async (dir, id) => ({id, mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient', libraries: [{downloads: {artifact: {path: 'missing/lib.jar'}}}]})},
    launch: async () => ({pid: 7})
  };
  const fetchImpl = async url => url.includes('version_manifest')
    ? {ok: true, json: async () => ({versions: [{id: '1.21.1', type: 'release', url: 'https://piston-meta.mojang.com/v.json'}]})}
    : {ok: true, json: async () => [{loader: {version: '0.16.9', stable: true}}]};
  const execute = async () => ({stderr: 'openjdk version "21.0.5"'});
  const service = createLoaderService({installer, core, execute, fetchImpl});
  await service.start({root, minecraftVersion: '1.21.1', loader: 'fabric', username: 'Steve', memory: 4});
  assert.equal(deps, 1);
});
