const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const {createPluginService} = require('../electron/plugins.cjs');

async function tempRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-plugins-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  return root;
}

async function writePlugin(pluginsDir, folder, manifest, files) {
  const dir = path.join(pluginsDir, folder);
  await fs.mkdir(dir, {recursive: true});
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(dir, name), content);
  return dir;
}

function jsPlugin(marker) {
  return `module.exports = {activate(api) {
    globalThis.__mminePluginEvents = globalThis.__mminePluginEvents || [];
    api.log('loaded ${marker}');
    api.on('launch:before', ctx => { globalThis.__mminePluginEvents.push('${marker}:' + ctx.version); });
  }}`;
}

test('loads a JavaScript plugin, exposes status and delivers events', async t => {
  const root = await tempRoot(t);
  const configDirectory = path.join(root, 'userData');
  const pluginsDir = path.join(root, 'plugins');
  await writePlugin(pluginsDir, 'hello', {id: 'hello', name: 'Hello', version: '1.2.3', entry: 'index.js'}, {'index.js': jsPlugin('js')});
  const logs = [];
  const service = createPluginService({configDirectory, defaultDirectory: pluginsDir, onLog: (id, msg) => logs.push(`${id}: ${msg}`)});
  const status = await service.init();
  assert.equal(status.directory, pluginsDir);
  assert.equal(status.plugins.length, 1);
  assert.equal(status.plugins[0].id, 'hello');
  assert.equal(status.plugins[0].name, 'Hello');
  assert.equal(status.plugins[0].version, '1.2.3');
  assert.equal(status.plugins[0].error, null);
  assert.ok(logs.some(line => line.includes('loaded js')));
  await service.emit('launch:before', {version: '1.21.4'});
  assert.deepEqual(globalThis.__mminePluginEvents, ['js:1.21.4']);
  delete globalThis.__mminePluginEvents;
});

test('loads a TypeScript plugin without a build step', async t => {
  const root = await tempRoot(t);
  const configDirectory = path.join(root, 'userData');
  const pluginsDir = path.join(root, 'plugins');
  const sdkPath = path.join(__dirname, '..', 'sdk', 'mmine-plugin');
  const rel = path.relative(path.join(pluginsDir, 'tsplug'), sdkPath).split(path.sep).join('/');
  const source = `import type { MmimPluginModule } from '${rel.startsWith('.') ? rel : './' + rel}';
const plugin: MmimPluginModule = {activate(api) { globalThis.__mmineTsPlugin = api.manifest.id; }};
export default plugin;`;
  await writePlugin(pluginsDir, 'tsplug', {id: 'tsplug', name: 'TS', version: '0.1.0', entry: 'index.ts'}, {'index.ts': source});
  const service = createPluginService({configDirectory, defaultDirectory: pluginsDir});
  const status = await service.init();
  assert.equal(status.plugins[0].error, null);
  assert.equal(globalThis.__mmineTsPlugin, 'tsplug');
  delete globalThis.__mmineTsPlugin;
});

test('a broken plugin is reported but does not stop other plugins', async t => {
  const root = await tempRoot(t);
  const configDirectory = path.join(root, 'userData');
  const pluginsDir = path.join(root, 'plugins');
  await writePlugin(pluginsDir, 'broken', {id: 'broken', name: 'Broken', version: '1.0.0', entry: 'index.js'}, {'index.js': `module.exports = {activate() { throw new Error('boom from plugin'); }}`});
  await writePlugin(pluginsDir, 'good', {id: 'good', name: 'Good', version: '1.0.0', entry: 'index.js'}, {'index.js': jsPlugin('good')});
  const service = createPluginService({configDirectory, defaultDirectory: pluginsDir});
  const status = await service.init();
  const broken = status.plugins.find(p => p.id === 'broken');
  const good = status.plugins.find(p => p.id === 'good');
  assert.match(broken.error, /boom from plugin/);
  assert.equal(good.error, null);
  await service.emit('launch:before', {version: '1.20.1'});
  assert.deepEqual(globalThis.__mminePluginEvents, ['good:1.20.1']);
  delete globalThis.__mminePluginEvents;
});

test('reload picks up edited plugin code', async t => {
  const root = await tempRoot(t);
  const configDirectory = path.join(root, 'userData');
  const pluginsDir = path.join(root, 'plugins');
  const dir = await writePlugin(pluginsDir, 'editme', {id: 'editme', name: 'Edit', version: '1.0.0', entry: 'index.js'}, {'index.js': jsPlugin('v1')});
  const service = createPluginService({configDirectory, defaultDirectory: pluginsDir});
  await service.init();
  await fs.writeFile(path.join(dir, 'index.js'), jsPlugin('v2'));
  await service.reload();
  await service.emit('launch:before', {version: '1.19.4'});
  assert.deepEqual(globalThis.__mminePluginEvents, ['v2:1.19.4']);
  delete globalThis.__mminePluginEvents;
});

test('setDirectory persists the plugins folder across restarts', async t => {
  const root = await tempRoot(t);
  const configDirectory = path.join(root, 'userData');
  const first = path.join(root, 'first');
  const second = path.join(root, 'second');
  await writePlugin(first, 'one', {id: 'one', name: 'One', version: '1.0.0'}, {'index.js': jsPlugin('one')});
  await writePlugin(second, 'two', {id: 'two', name: 'Two', version: '1.0.0'}, {'index.js': jsPlugin('two')});
  const service = createPluginService({configDirectory, defaultDirectory: first});
  await service.init();
  const changed = await service.setDirectory(second);
  assert.equal(changed.directory, second);
  assert.deepEqual(changed.plugins.map(p => p.id), ['two']);
  const restarted = createPluginService({configDirectory, defaultDirectory: first});
  const status = await restarted.init();
  assert.equal(status.directory, second);
  assert.deepEqual(status.plugins.map(p => p.id), ['two']);
  delete globalThis.__mminePluginEvents;
});

test('manifests with unsafe entry paths are rejected', async t => {
  const root = await tempRoot(t);
  const configDirectory = path.join(root, 'userData');
  const pluginsDir = path.join(root, 'plugins');
  await writePlugin(pluginsDir, 'evil', {id: 'evil', name: 'Evil', version: '1.0.0', entry: '../outside.js'}, {'index.js': jsPlugin('evil')});
  const service = createPluginService({configDirectory, defaultDirectory: pluginsDir});
  const status = await service.init();
  assert.equal(status.plugins.length, 1);
  assert.match(status.plugins[0].error, /entry/);
});
