const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {listFiles, makeFolder, importFiles, deleteEntry, readText} = require('../electron/file-manager.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'mmine-files-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return {dir, options:{directory:dir,loader:'forge',version:'1.20.1'}};
}
test('manage only the selected instance and do not overwrite imports', async t => {
  const {dir,options}=await fixture(t);
  await makeFolder(options,'','mods');
  assert.deepEqual((await listFiles(options,'')).map(e=>e.name),['mods']);
  const source=path.join(dir,'example.txt');await fs.writeFile(source,'hello');
  assert.deepEqual((await importFiles(options,'mods',[source])).imported,['example.txt']);
  assert.equal(await readText(options,'mods/example.txt'),'hello');
  await fs.writeFile(source,'changed');
  assert.deepEqual((await importFiles(options,'mods',[source])).skipped,['example.txt']);
  assert.equal(await readText(options,'mods/example.txt'),'hello');
  assert.deepEqual(await listFiles({...options,loader:'vanilla'},''),[]);
  await deleteEntry(options,'mods/example.txt');
  assert.deepEqual(await listFiles(options,'mods'),[]);
  await deleteEntry(options,'mods');
});
test('reject paths outside the instance and deletion of its root', async t => {
  const {options}=await fixture(t);
  await assert.rejects(listFiles(options,'../..'),/Недопустимый путь/);
  await assert.rejects(makeFolder(options,'','../escape'),/имя папки/);
  await assert.rejects(deleteEntry(options,''),/Корневую папку/);
  await assert.rejects(makeFolder(options,'','CON'),/имя папки/);
});
test('symbolic links cannot escape instance', {skip:process.platform==='win32'}, async t => {
  const {dir,options}=await fixture(t);
  await listFiles(options,'');
  const root=path.join(dir,'instances','forge','1.20.1');
  await fs.symlink(dir,path.join(root,'outside'));
  assert.equal((await listFiles(options,'')).find(e=>e.name==='outside').kind,'link');
  await assert.rejects(listFiles(options,'outside'),/ссылки/);
  await assert.rejects(deleteEntry(options,'outside'),/ссылки/);
});
