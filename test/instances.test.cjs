const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Zip = require('adm-zip');
const {instancePath, listWorlds, importWorld, launchTarget} = require('../electron/instances.cjs');

test('isolates versions and loaders and rejects unsafe identifiers', () => {
  const root = {directory:'/game',loader:'forge',version:'1.20.1'};
  assert.equal(instancePath(root),path.join('/game','instances','forge','1.20.1'));
  assert.notEqual(instancePath(root),instancePath({...root,loader:'vanilla'}));
  assert.notEqual(instancePath(root),instancePath({...root,version:'1.21'}));
  assert.throws(()=>instancePath({...root,version:'../../foo'}));
});
test('imports a folder and zip into the selected instance without overwriting', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'mmine-world-')); t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const opts={directory:path.join(dir,'game'),loader:'vanilla',version:'1.20.1'};
  const source=path.join(dir,'World'); await fs.mkdir(source); await fs.writeFile(path.join(source,'level.dat'),'level');
  assert.equal(await importWorld(opts,source,'folder'),'World');
  assert.deepEqual(await listWorlds(opts),['World']);
  assert.deepEqual(await listWorlds({...opts,loader:'forge'}),[]);
  await assert.rejects(importWorld(opts,source,'folder'),/уже существует/);
  const zip=new Zip();zip.addFile('Inside/level.dat',Buffer.from('level'));zip.addFile('Inside/region/r.0.0.mca',Buffer.from('region'));
  const zipPath=path.join(dir,'Imported.zip');await fs.writeFile(zipPath,zip.toBuffer());
  assert.equal(await importWorld(opts,zipPath,'zip'),'Imported');
  assert.equal(await fs.readFile(path.join(instancePath(opts),'saves','Imported','region','r.0.0.mca'),'utf8'),'region');
});
test('validates quick play targets', () => {
  assert.deepEqual(launchTarget({server:'play.example.com:25565'}),{type:'legacy',identifier:'play.example.com:25565'});
  assert.deepEqual(launchTarget({world:'My World',version:'1.20.1'}),{type:'singleplayer',identifier:'My World'});
  assert.throws(()=>launchTarget({world:'My World',version:'1.16.5'}),/1.20/);
  assert.throws(()=>launchTarget({world:'My World',server:'example.com'}));
  assert.throws(()=>launchTarget({world:'../bad',version:'1.20.1'}));
});
