const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const Zip = require('adm-zip');
const {prepareForge} = require('../electron/forge.cjs');

test('downloads recommended installer and reuses valid cache', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mmine-forge-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const zip = new Zip(); zip.addFile('version.json', Buffer.from('{}')); zip.addFile('install_profile.json', Buffer.from('{}'));
  let calls = [];
  const fetchImpl = async url => {calls.push(url); return url.includes('promotions_slim') ? {ok:true,json:async()=>({promos:{'1.20.1-recommended':'47.3.0','1.20.1-latest':'47.4.0'}})} : {ok:true,arrayBuffer:async()=>zip.toBuffer()};};
  const options = {directory,minecraftVersion:'1.20.1',fetchImpl};
  const result = await prepareForge(options);
  assert.match(result, /forge-1\.20\.1-47\.3\.0-installer\.jar$/);
  assert.equal(calls.length,2);
  // Repeat launch reuses the remembered Forge version and the valid cached
  // installer, so it needs no network requests at all.
  await prepareForge(options);
  assert.equal(calls.length,2);
});
test('reports unsupported and unavailable versions', async () => {
  await assert.rejects(prepareForge({directory:'x',minecraftVersion:'1.12.2'}), /1.13/);
  await assert.rejects(prepareForge({directory:'x',minecraftVersion:'1.20.1',fetchImpl:async()=>({ok:true,json:async()=>({promos:{}})})}), /не найдена/);
});
