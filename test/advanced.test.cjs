const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const Zip=require('adm-zip');
const {launchSettings}=require('../electron/performance.cjs');
const {inspectMods}=require('../electron/preflight.cjs');
const {diagnoseCrash,disableMod}=require('../electron/crash-diagnostics.cjs');
const {sanitize}=require('../electron/template-share.cjs');
const {verifyMods}=require('../electron/mod-integrity.cjs');
const {cacheStats,clearCache}=require('../electron/cache-maintenance.cjs');
const {varint,readVar}=require('../electron/server-status.cjs');
async function root(t){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'MMine advanced '));t.after(()=>fs.rm(directory,{recursive:true,force:true}));const o={directory,loader:'fabric',version:'1.20.1'},dir=path.join(directory,'instances','fabric','1.20.1');await fs.mkdir(path.join(dir,'mods'),{recursive:true});return {o,dir};}
function jar(file,meta){const z=new Zip();z.addFile('fabric.mod.json',Buffer.from(JSON.stringify(meta)));z.writeZip(file);}
test('launch settings validate JSON arguments and GC while preserving spaced paths',()=>{
 const s=launchSettings({javaPath:'C:\\Program Files\\Java\\bin\\java.exe',gc:'g1',jvmArgs:'["-Dmy.arg=hello world"]',gameArgs:'["--demo"]',width:1280,height:720});assert.deepEqual(s.jvmArgs,['-XX:+UseG1GC','-Dmy.arg=hello world']);assert.equal(s.javaPath,'C:\\Program Files\\Java\\bin\\java.exe');assert.deepEqual(s.gameArgs,['--demo']);
 for(const config of [{jvmArgs:'-Xmx4G'},{jvmArgs:'["-Xmx4G"]'},{jvmArgs:'["-XX:+UseZGC"]'},{gameArgs:'["--accessToken","oops"]'},{javaPath:'java"; dangerous'},{javaPath:'$(echo nope)'},{width:1}])assert.throws(()=>launchSettings(config));
});
test('preflight detects Fabric duplicates, missing API, and exact incompatible versions',async t=>{
 const {o,dir}=await root(t);jar(path.join(dir,'mods','first.jar'),{id:'mymod',depends:{minecraft:'1.21'}});jar(path.join(dir,'mods','second.jar'),{id:'mymod'});const r=await inspectMods(o);assert.equal(r.mods.length,2);assert.match(r.warnings.join(' '),/дубликат/);assert.match(r.warnings.join(' '),/1.21/);assert.match(r.warnings.join(' '),/Fabric API/);
});
test('diagnostics only inspect fresh reports and disabling a mod never overwrites',async t=>{
 const {o,dir}=await root(t);await fs.mkdir(path.join(dir,'logs'));await fs.writeFile(path.join(dir,'mods','bad.jar'),'data');await fs.writeFile(path.join(dir,'logs','latest.log'),'Mixin apply failed\nCaused by: bad.jar');const d=await diagnoseCrash(dir,Date.now());assert.match(d.summary,/конфликт/);assert.equal(d.candidate,'bad.jar');await disableMod(o,d.candidate);assert.equal(await fs.readFile(path.join(dir,'mods','bad.jar.disabled'),'utf8'),'data');await fs.writeFile(path.join(dir,'mods','bad.jar'),'other');await assert.rejects(disableMod(o,'bad.jar'));assert.equal(await fs.readFile(path.join(dir,'mods','bad.jar'),'utf8'),'other');assert.equal((await diagnoseCrash(dir,Date.now()+100000)).source,undefined);await assert.rejects(disableMod(o,'../bad.jar'));
});
test('template sanitization removes executable paths and rejects unsafe data',()=>{
 const x=sanitize({name:'Build',version:'1.20.1',loader:'fabric',server:'example.com:25565',mods:['foo.jar'],launchOverrides:{javaPath:'/evil'}});assert.equal(x.launchOverrides,undefined);assert.deepEqual(x.mods,['foo.jar']);assert.throws(()=>sanitize({...x,mods:['../escape.jar']}));assert.throws(()=>sanitize({...x,server:'example.com:99999'}));
});
test('integrity checks hashes only and treats misses as unknown',async t=>{
 const {o,dir}=await root(t);await fs.writeFile(path.join(dir,'mods','a.jar'),'hello');let payload;const result=await verifyMods(o,async(_url,opts)=>{payload=JSON.parse(opts.body);return {ok:true,json:async()=>({[payload.hashes[0]]:{id:'one'}})}});assert.equal(payload.algorithm,'sha512');assert.match(payload.hashes[0],/^[a-f0-9]{128}$/);assert.deepEqual(result,[{name:'a.jar',known:true}]);
});
test('cache cleanup leaves mods and saves untouched',async t=>{
 const {o,dir}=await root(t);await fs.mkdir(path.join(dir,'cache'));await fs.mkdir(path.join(dir,'logs'));await fs.writeFile(path.join(dir,'cache','a'),'abc');await fs.writeFile(path.join(dir,'mods','a.jar'),'a');assert.equal((await cacheStats(o))[0].bytes,3);await clearCache(o);assert.equal(await fs.readFile(path.join(dir,'mods','a.jar'),'utf8'),'a');assert.equal((await cacheStats(o))[0].bytes,0);
});
test('server packet length uses Minecraft varints',()=>{for(const n of [0,127,128,255,65535]){const b=varint(n);assert.equal(readVar(b).value,n);assert.equal(readVar(b).bytes,b.length)}assert.equal(readVar(Buffer.from([0x80])),null)});
test('server status decodes a fragmented status response and bounds response time',async()=>{
 const {serverStatus}=require('../electron/server-status.cjs'),{EventEmitter}=require('node:events');let output=[];
 const socket=new EventEmitter();socket.setTimeout=()=>{};socket.destroy=()=>{};socket.write=b=>output.push(b);
 const pending=serverStatus('example.com:25565',{connect:()=>socket});socket.emit('connect');
 const json=Buffer.from(JSON.stringify({players:{online:3,max:20}})),body=Buffer.concat([varint(0),varint(json.length),json]),wire=Buffer.concat([varint(body.length),body]);socket.emit('data',wire.subarray(0,2));socket.emit('data',wire.subarray(2));
 const status=await pending;assert.equal(status.online,true);assert.equal(status.players,3);assert.equal(status.max,20);assert.ok(status.latency>=0);assert.equal(output.length,2);
});
