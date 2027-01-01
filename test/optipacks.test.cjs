const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createOptiPackService, listPacks, MODS} = require('../electron/optipacks.cjs');

async function tmpRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-packs '));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  return root;
}
function stubModrinth({failProjects = new Set()} = {}) {
  const installed = [];
  return {
    installed,
    async plan({project, loader, version}) {
      if (failProjects.has(project)) throw new Error(`Совместимая версия ${project} для ${loader} ${version} не найдена.`);
      return {loader, version, files: [{title: project, versionNumber: '1.0', file: {filename: `${project}-${loader}.jar`, url: 'https://cdn.example/x.jar', size: 4, sha512: 'a'.repeat(128)}}]};
    },
    async install(plan, root) {
      await fs.mkdir(path.join(root, 'mods'), {recursive: true});
      for (const entry of plan.files) await fs.writeFile(path.join(root, 'mods', entry.file.filename), 'jar!');
      installed.push(plan);
      return {installed: plan.files.length, already: 0};
    }
  };
}

test('pack catalogs depend on the loader and stay empty for vanilla', () => {
  assert.deepEqual(listPacks('vanilla'), []);
  const fabric = listPacks('fabric');
  assert.deepEqual(fabric.map(p => p.id), ['optimization', 'server']);
  assert.ok(fabric[0].mods.some(m => m.key === 'lithium'));
  assert.ok(fabric[0].mods.some(m => m.key === 'fabricApi'));
  assert.deepEqual(fabric[1].mods.map(m => m.key), ['e4mc', 'offlineLan']);
  const forge = listPacks('forge');
  assert.ok(!forge[0].mods.some(m => m.key === 'lithium'), 'Lithium has no Forge build');
  assert.ok(forge[0].mods.some(m => m.key === 'modernfix'));
  for (const pack of [...fabric, ...forge, ...listPacks('neoforge')]) for (const mod of pack.mods) {
    assert.ok(MODS[mod.key], `unknown pack entry ${mod.key}`);
    assert.match(MODS[mod.key].project, /^[A-Za-z0-9_-]{1,64}$/);
  }
});

test('optimization pack installs available mods and skips unavailable ones', async t => {
  const root = await tmpRoot(t);
  const modrinth = stubModrinth({failProjects: new Set(['lithium', 'lazydfu'])});
  const packs = createOptiPackService({modrinth});
  const summary = await packs.installPack({root, packId: 'optimization', loader: 'fabric', version: '1.21.1'});
  assert.equal(summary.results.length, 10);
  const byKey = Object.fromEntries(summary.results.map(r => [r.key, r]));
  assert.equal(byKey.lithium.status, 'skipped');
  assert.match(byKey.lithium.detail, /не найдена/);
  assert.equal(byKey.lazydfu.status, 'skipped');
  assert.equal(byKey.modernfix.status, 'installed');
  assert.equal(summary.installed, 8);
  assert.equal(summary.skipped, 2);
  const manifest = JSON.parse(await fs.readFile(path.join(root, '.mmine-packs.json'), 'utf8'));
  assert.ok(manifest.packs.optimization.mods.modernfix.files[0].endsWith('.jar'));
  const status = await packs.packStatus({root, packId: 'optimization'});
  assert.equal(status.entries.length, 8);
  assert.ok(status.entries.every(e => e.present));
  await fs.unlink(path.join(root, 'mods', status.entries[0].files[0]));
  const afterDelete = await packs.packStatus({root, packId: 'optimization'});
  assert.equal(afterDelete.entries.find(e => !e.present).key, status.entries[0].key);
});

test('server pack installs e4mc and OfflineLAN for supported loaders', async t => {
  const root = await tmpRoot(t);
  const packs = createOptiPackService({modrinth: stubModrinth()});
  const summary = await packs.installPack({root, packId: 'server', loader: 'neoforge', version: '1.21.1'});
  assert.deepEqual(summary.results.map(r => r.key), ['e4mc', 'offlineLan']);
  assert.equal(summary.installed, 2);
  const removed = await packs.removePack({root, packId: 'server'});
  assert.equal(removed.removed.length, 2);
  assert.deepEqual((await packs.packStatus({root, packId: 'server'})).entries, []);
  await assert.rejects(fs.stat(path.join(root, '.mmine-packs.json')), /ENOENT/);
});

test('packs reject vanilla and unknown pack ids', async t => {
  const root = await tmpRoot(t);
  const packs = createOptiPackService({modrinth: stubModrinth()});
  await assert.rejects(packs.installPack({root, packId: 'optimization', loader: 'vanilla', version: '1.21.1'}), /Fabric, Forge и NeoForge/);
  await assert.rejects(packs.installPack({root, packId: 'unknown', loader: 'fabric', version: '1.21.1'}), /Fabric, Forge и NeoForge/);
});

test('tampered manifests cannot delete files outside the mods folder', async t => {
  const root = await tmpRoot(t);
  const packsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-evil-'));
  t.after(() => fs.rm(packsDir, {recursive:true, force:true}));
  const evil = path.join(packsDir, 'evil.jar');
  await fs.writeFile(evil, 'keep me');
  await fs.mkdir(path.join(root, 'mods'), {recursive: true});
  await fs.writeFile(path.join(root, 'mods', 'pack.jar'), 'jar');
  await fs.writeFile(path.join(root, '.mmine-packs.json'), JSON.stringify({
    version: 1,
    packs: {optimization: {installedAt: 1, mods: {lithium: {files: ['../evil.jar', 'pack.jar', '/etc/passwd', 'noext'], at: 1}}}}
  }));
  const packs = createOptiPackService({modrinth: stubModrinth()});
  const status = await packs.packStatus({root, packId: 'optimization'});
  assert.deepEqual(status.entries[0].files, ['pack.jar']);
  const removed = await packs.removePack({root, packId: 'optimization'});
  assert.deepEqual(removed.removed, ['pack.jar']);
  assert.equal(await fs.readFile(evil, 'utf8'), 'keep me');
});
