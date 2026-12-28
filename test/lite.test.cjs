const test=require('node:test');
const assert=require('node:assert/strict');
const {isLiteVersion,filterLiteReleases}=require('../electron/lite-versions.cjs');
const config=require('../electron-builder.lite.cjs');
test('Lite includes only numeric release versions from 1.7 onward',()=>{
  for(const v of ['1.7','1.7.2','1.7.10','1.8','1.16.5','1.21.1','26.1','26.1.2'])assert.equal(isLiteVersion(v),true,v);
  for(const v of ['1.6.4','1.6.99','1.0','0.30','1.7-pre1','24w01a','../1.20.1','1.7.10/../../etc',''])assert.equal(isLiteVersion(v),false,v);
  assert.deepEqual(filterLiteReleases([{id:'1.6.4',type:'release'},{id:'1.7.10',type:'release'},{id:'1.8',type:'snapshot'},{id:'26.1',type:'release'}]),['1.7.10','26.1']);
});
test('Lite packages only its own entry points, not the full application',()=>{
  assert.equal(config.extraMetadata.main,'electron/lite-main.cjs');
  for(const omitted of ['electron/main.cjs','electron/preload.cjs','electron/assistant.cjs','electron/catalogs.cjs','electron/file-manager.cjs'])assert.equal(config.files.includes(omitted),false);
  assert.ok(config.files.includes('electron/lite-main.cjs'));
});
test('fresh Lite defaults use Player and preserve existing profiles, templates, and selected settings',async()=>{
 const {readLiteSettings,applyStartup}=await import('../src/lite-defaults.mjs');
 const fresh=readLiteSettings(null);assert.equal(fresh.isNew,true);assert.equal(fresh.data.username,'Player');assert.deepEqual(fresh.data.profiles,['Player']);assert.notEqual(fresh.data.version,'1.7.10');
 const saved={directory:'C:\\Custom Folder',version:'1.16.5',memory:1,username:'Alex',profiles:['Alex','Steve'],templates:[{name:'Old',version:'1.7.10'}],other:'kept'};
 const existing=readLiteSettings(JSON.stringify(saved));assert.equal(existing.isNew,false);assert.deepEqual({...existing.data,...saved},existing.data);
 assert.deepEqual(applyStartup(existing.data,{directory:'default',bytes:8*1024**3,latest:'26.2',isNew:false}),existing.data);
 const noProfiles=readLiteSettings(JSON.stringify({username:'Alex'}));assert.equal(noProfiles.data.username,'Player');assert.deepEqual(noProfiles.data.profiles,['Player']);
 const missing=readLiteSettings(JSON.stringify({...saved,directory:'',profiles:[]}));assert.equal(missing.data.username,'Player');assert.deepEqual(missing.data.profiles,['Player']);const filled=applyStartup(missing.data,{directory:'default',isNew:false,latest:'26.2',bytes:8*1024**3});assert.equal(filled.directory,'default');assert.equal(filled.version,'1.16.5');assert.equal(filled.memory,1);assert.deepEqual(filled.templates,saved.templates);
});
test('startup applies latest release and RAM only to untouched new-install preferences',async()=>{
 const {readLiteSettings,applyStartup,safeMemory}=await import('../src/lite-defaults.mjs');const d=readLiteSettings(null).data;
 assert.equal(safeMemory(8*1024**3),4);assert.equal(safeMemory(4*1024**3),2);assert.equal(safeMemory(2*1024**3),1);assert.equal(safeMemory(0),2);
 assert.equal(applyStartup(d,{bytes:8*1024**3,isNew:true}).memory,4);assert.equal(applyStartup(d,{latest:'26.2',isNew:true}).version,'26.2');
 assert.equal(applyStartup({...d,memory:1},{bytes:8*1024**3,isNew:true,memoryTouched:true}).memory,1);
 assert.equal(applyStartup({...d,version:'1.8.9'},{latest:'26.2',isNew:true,versionTouched:true}).version,'1.8.9');
 assert.equal(applyStartup({...d,directory:'manual'},{directory:'default'}).directory,'manual');
 assert.equal(applyStartup(d,{latest:'26.2-snapshot',isNew:true}).version,d.version);
});
test('low-memory warning applies to modern releases in both UI and launch handler',async()=>{
 const ui=await import('../src/lite-defaults.mjs');const backend=require('../electron/lite-versions.cjs');
 for(const [version,ram,expected] of [['1.17.1',1,false],['1.18',1,true],['1.21.4',1,true],['26.2',1,true],['26.2',2,false],['invalid',1,false]]){
  assert.equal(ui.needsMemoryWarning(version,ram),expected,version);assert.equal(backend.needsMemoryWarning(version,ram),expected,version);
 }
});
