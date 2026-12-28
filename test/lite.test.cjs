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
test('Lite auto Java selection and template overrides preserve explicit global settings',async()=>{
 const {pickJava,requiredJava,mergeTemplate}=await import('../src/lite-java.mjs');const java=[{path:'java21',major:21},{path:'java8',major:8},{path:'java17',major:17},{path:'java25',major:25}];
 assert.equal(requiredJava('1.16.5'),8);assert.equal(requiredJava('1.17'),17);assert.equal(requiredJava('1.20.4'),17);assert.equal(requiredJava('1.20.5'),21);assert.equal(requiredJava('26.2'),25);assert.equal(pickJava(java,'1.16.5').path,'java8');assert.equal(pickJava(java,'1.20.4').path,'java17');assert.equal(pickJava(java,'1.20.5').path,'java21');assert.equal(pickJava([], '1.20.1'),null);
 const data={directory:'/old',memory:3,launchSettings:{javaPath:'java17',jvmArgs:'[]',gc:'g1'}};const t={directoryOverride:'/new',memoryOverride:4,launchOverrides:{javaPath:'java21',jvmArgs:'["-Dtest=true"]',afterLaunch:'close'}};const result=mergeTemplate(data,t);assert.equal(result.directory,'/new');assert.equal(result.memory,4);assert.equal(result.launchSettings.javaPath,'java21');assert.equal(result.launchSettings.gc,'g1');assert.equal(result.launchSettings.afterLaunch,undefined);assert.equal(mergeTemplate(data,{}).directory,'/old');assert.equal(data.launchSettings.javaPath,'java17');
});
test('Lite mod manager confines paths, does not overwrite and toggles without loss',async t=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path');const mods=require('../electron/lite-mods.cjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lite-mod-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const o={directory:dir,version:'1.20.1',loader:'fabric'},source=path.join(dir,'mod.jar');await fs.writeFile(source,'test');assert.deepEqual(await mods.importMods(o,[source]),{imported:1,skipped:0});assert.deepEqual(await mods.importMods(o,[source]),{imported:0,skipped:1});assert.deepEqual(await mods.list(o),[{name:'mod.jar',enabled:true}]);await mods.toggle(o,'mod.jar');assert.deepEqual(await mods.list(o),[{name:'mod.jar.disabled',enabled:false}]);await assert.rejects(mods.toggle(o,'../mod.jar'));await fs.writeFile(path.join(dir,'instances/fabric/1.20.1/mods/mod.jar'),'other');await assert.rejects(mods.toggle(o,'mod.jar.disabled'));assert.equal(await fs.readFile(path.join(dir,'instances/fabric/1.20.1/mods/mod.jar'),'utf8'),'other');await mods.remove(o,'mod.jar.disabled');
});
test('Lite core integrity check handles missing, correct, and modified JARs',async t=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path'),{createHash}=require('crypto'),{checkCore}=require('../electron/lite-integrity.cjs');const root=await fs.mkdtemp(path.join(os.tmpdir(),'lite-integrity-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));assert.equal((await checkCore(root,'1.20.1')).status,'missing');const dir=path.join(root,'versions','1.20.1');await fs.mkdir(dir,{recursive:true});const sha=createHash('sha1').update('client').digest('hex');await fs.writeFile(path.join(dir,'1.20.1.json'),JSON.stringify({downloads:{client:{sha1:sha}}}));await fs.writeFile(path.join(dir,'1.20.1.jar'),'client');assert.equal((await checkCore(root,'1.20.1')).status,'ok');await fs.writeFile(path.join(dir,'1.20.1.jar'),'changed');assert.equal((await checkCore(root,'1.20.1')).status,'mismatch');
});
test('Lite template exchange excludes local paths and rejects invalid launch arguments',()=>{
 const {clean}=require('../electron/lite-share.cjs');const input={name:'Build',loader:'fabric',version:'1.20.1',server:'example.com',directoryOverride:'/secret',memoryOverride:3,launchOverrides:{javaPath:'/java',jvmArgs:'["-Dtest=true"]'}};const result=clean(input);assert.equal(result.directoryOverride,undefined);assert.equal(result.launchOverrides.javaPath,undefined);assert.equal(result.launchOverrides.jvmArgs,'["-Dtest=true"]');assert.throws(()=>clean({...input,server:'evil:99999'}));assert.throws(()=>clean({...input,launchOverrides:{jvmArgs:'["-Xmx4G"]'}}));
});
test('Lite maintenance removes only selected libraries and retains recent logs',async t=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path'),m=require('../electron/lite-maintenance.cjs');const base=await fs.mkdtemp(path.join(os.tmpdir(),'lite-maintenance-'));t.after(()=>fs.rm(base,{recursive:true,force:true}));const o={directory:base,loader:'vanilla',version:'1.20.1'},root=path.join(base,'instances/vanilla/1.20.1');await fs.mkdir(path.join(root,'libraries'),{recursive:true});await fs.mkdir(path.join(root,'logs'));await fs.mkdir(path.join(root,'saves'));await fs.writeFile(path.join(root,'libraries','x.jar'),'123');await fs.writeFile(path.join(root,'logs','latest.log'),'new');assert.equal((await m.stats(o)).libraries,3);assert.equal(await m.clear(o,'libraries'),3);assert.equal(await fs.readFile(path.join(root,'logs','latest.log'),'utf8'),'new');assert.ok((await fs.stat(path.join(root,'saves'))).isDirectory());await assert.rejects(m.clear(o,'saves'));
});
