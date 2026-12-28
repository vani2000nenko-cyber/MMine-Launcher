const test = require('node:test');
const assert = require('node:assert/strict');
const {createLoaderService,selectNeoForge,javaMajor}=require('../electron/loaders.cjs');

test('NeoForge release mapping handles 1.20.1, modern releases and year-based versions',()=>{
  assert.deepEqual(selectNeoForge('1.20.1','<version>1.20.1-47.1.9</version><version>1.20.1-47.1.106</version>'),{project:'forge',version:'1.20.1-47.1.106'});
  assert.deepEqual(selectNeoForge('1.21.1','<version>21.1.9</version><version>21.1.268</version><version>21.1.999-beta</version><version>21.10.1</version>'),{project:'neoforge',version:'21.1.268'});
  assert.deepEqual(selectNeoForge('26.1','<version>26.1.0.3</version><version>26.1.1.8</version>'),{project:'neoforge',version:'26.1.0.3'});
  assert.deepEqual(selectNeoForge('26.1.2','<version>26.1.2.17</version>'),{project:'neoforge',version:'26.1.2.17'});
  assert.throws(()=>selectNeoForge('1.19.4',''),/1.20.1/);
  assert.throws(()=>selectNeoForge('1.21.2','<version>21.1.3</version>'),/не найдена/);
  assert.throws(()=>selectNeoForge('../../file',''),/не поддерживается/);
});
test('parses Java versions',()=>{assert.equal(javaMajor('java version "1.8.0_451"'),8);assert.equal(javaMajor('openjdk version "21.0.6"'),21);assert.equal(javaMajor('invalid'),null)});
function fixture({loader='fabric',java=21,version='1.20.1',wrongFabric=false}={}) {
  const calls=[], output={};
  const installer={installVersion:async(meta,root)=>{calls.push(['vanilla',meta,root]);return {javaVersion:{majorVersion:17}}},installFabric:async(options)=>{calls.push(['fabric',options]);return 'fabric-id'},installNeoForged:async(...args)=>{calls.push(['neo',...args]);return 'neo-id'},installDependencies:async(version)=>{calls.push(['dependencies',version])}};
  const core={Version:{parse:async(root,id)=>{calls.push(['parse',root,id]);return {id,mainClass:id==='fabric-id'?(wrongFabric?'net.minecraft.client.main.Main':'net.fabricmc.loader.impl.launch.knot.KnotClient'):'net.neoforged.Main'}}},launch:async(options)=>{output.options=options;return {pid:123}}};
  const fetchImpl=async(url)=>{calls.push(['fetch',url]);if(url.includes('version_manifest'))return {ok:true,json:async()=>({versions:[{id:version,type:'release',url:'https://piston-meta.mojang.com/version.json'}]})};if(url.includes('fabricmc.net'))return {ok:true,json:async()=>[{loader:{version:'0.17.1',stable:false}},{loader:{version:'0.16.9',stable:true}}]};return {ok:true,text:async()=>'<version>1.20.1-47.1.106</version>'}};
  const execute=async()=>({stderr:`openjdk version "${java}.0.0"`});
  const service=createLoaderService({installer,core,fetchImpl,execute,auth:{getAuth:async name=>({name,uuid:'1234-5678',access_token:'token'})}});
  return {service,calls,output,options:{root:'/game',minecraftVersion:version,loader,username:'Steve',memory:4,quickPlay:{type:'legacy',identifier:'play.example.com:25566'}}};
}
test('Fabric installs the selected stable loader and launches the isolated instance',async()=>{
  const {service,calls,output,options}=fixture();
  assert.equal((await service.start(options)).pid,123);
  assert.deepEqual(calls.find(c=>c[0]==='fabric')[1],{minecraftVersion:'1.20.1',version:'0.16.9',minecraft:'/game',side:'client'});
  assert.equal(output.options.gamePath,'/game');assert.equal(output.options.version.id,'fabric-id');
  assert.deepEqual(output.options.server,{ip:'play.example.com',port:25566});
  assert.equal(output.options.gameProfile.id,'5627dd98e6be3c21b8a8e92344183641');assert.equal(output.options.accessToken,'0');assert.equal(output.options.userType,'legacy');assert.equal(output.options.version.mainClass,'net.fabricmc.loader.impl.launch.knot.KnotClient');assert.equal(output.options.maxMemory,4096);
  assert.ok(calls.find(c=>c[0]==='dependencies'));
});
test('NeoForge uses its legacy artifact for 1.20.1 and passes a selected world',async()=>{
  const {service,calls,output,options}=fixture({loader:'neoforge'});options.quickPlay={type:'singleplayer',identifier:'My world'};
  await service.start(options);
  assert.deepEqual(calls.find(c=>c[0]==='neo').slice(1),['forge','1.20.1-47.1.106','/game',{side:'client',java:'java'}]);
  assert.deepEqual(output.options.extraMCArgs,['--quickPlaySingleplayer','My world']);
});
test('rejects insufficient Java before loader installation',async()=>{
  const {service,calls,options}=fixture({java:8});
  await assert.rejects(service.start(options),/нужна Java 17/);
  assert.ok(!calls.find(c=>c[0]==='fabric'));
});

test('one gigabyte heap is available for the Lite launcher',async()=>{const {service,output,options}=fixture();options.memory=1;await service.start(options);assert.equal(output.options.minMemory,512);assert.equal(output.options.maxMemory,1024)});

test('Fabric 26.2 retains selected profile and rejects vanilla fallback',async()=>{
 const good=fixture({version:'26.2'});good.options.root='/MMine launcher/instances/fabric/26.2';await good.service.start(good.options);
 assert.equal(good.output.options.version.id,'fabric-id');assert.equal(good.output.options.version.mainClass,'net.fabricmc.loader.impl.launch.knot.KnotClient');assert.equal(good.output.options.gamePath,good.options.root);
 const bad=fixture({version:'26.2',wrongFabric:true});await assert.rejects(bad.service.start(bad.options),/KnotClient/);assert.equal(bad.output.options,undefined);
});

test('Microsoft credentials remain unchanged when launching Fabric',async()=>{
 const f=fixture();f.options.authorization={name:'Steve',uuid:'0123456789abcdef0123456789abcdef',access_token:'real-token',client_token:'actual-client',meta:{type:'msa',xuid:'12345'}};await f.service.start(f.options);
 assert.equal(f.output.options.accessToken,'real-token');assert.equal(f.output.options.userType,'msa');assert.equal(f.output.options.features.mmineAuth.auth_xuid,'12345');assert.equal(f.output.options.features.mmineAuth.clientid,'actual-client');
});
test('custom Java, window and JVM/game flags reach the Fabric launcher',async()=>{
 const f=fixture();f.options.launchConfig={javaPath:'/opt/My Java/bin/java',jvmArgs:['-XX:+UseG1GC','-Dfoo=hello world'],gameArgs:['--demo'],width:1280,height:720,fullscreen:true};await f.service.start(f.options);const o=f.output.options;assert.equal(o.javaPath,'/opt/My Java/bin/java');assert.deepEqual(o.extraJVMArgs,['-XX:+UseG1GC','-Dfoo=hello world']);assert.deepEqual(o.extraMCArgs,['--demo']);assert.deepEqual(o.resolution,{width:1280,height:720,fullscreen:true});
});
