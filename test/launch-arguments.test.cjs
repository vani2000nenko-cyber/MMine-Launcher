const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),child=require('node:child_process');
const {EventEmitter}=require('node:events');
const {Client}=require('minecraft-launcher-core');
const Handler=require('minecraft-launcher-core/components/handler');
const core=require('@xmcl/core');
const {offlineAuthorization}=require('../electron/offline-auth.cjs');
test('Minecraft offline identity is deterministic and token fields are separate',()=>{
 const steve=offlineAuthorization('Steve'),alex=offlineAuthorization('Alex');
 assert.equal(steve.uuid,'5627dd98e6be3c21b8a8e92344183641');
 assert.equal(alex.uuid,'36532b5ec4423dbba24cc7e55d0f979a');
 assert.equal(offlineAuthorization('Steve').uuid,steve.uuid);assert.notEqual(offlineAuthorization('Steve').client_token,steve.client_token);
 assert.match(steve.client_token,/^[a-f0-9]{32}$/);assert.equal(steve.access_token,'0');assert.equal(steve.meta.xuid,'0');assert.equal(steve.meta.clientId,'0');assert.equal(steve.meta.type,'legacy');assert.deepEqual(JSON.parse(steve.user_properties),{});
});
test('MCLC substitutes offline credentials and passes spaced paths as individual spawn arguments',async()=>{
 const root=path.join(os.tmpdir(),'MMine launcher','instances','vanilla','26.2');const auth=offlineAuthorization('Steve');
 const client=new Client();client.options={root,version:{number:'26.2',type:'release'},authorization:auth,overrides:{},features:[]};
 const handler=new Handler(client);handler.version={assets:'modern',arguments:{game:['--username','${auth_player_name}','--uuid','${auth_uuid}','--accessToken','${auth_access_token}','--clientId','${clientid}','--xuid','${auth_xuid}','--userType','${user_type}','--gameDir','${game_directory}','--assetsDir','${assets_root}']}};
 const args=await handler.getLaunchOptions();const value=k=>args[args.indexOf(k)+1];
 assert.equal(value('--uuid'),auth.uuid);assert.equal(value('--accessToken'),'0');assert.equal(value('--clientId'),'0');assert.equal(value('--xuid'),'0');assert.equal(value('--userType'),'legacy');assert.equal(value('--gameDir'),root);assert.equal(value('--assetsDir'),path.join(root,'assets'));
 const input=[`-Djava.library.path=${root}/natives`,'-cp',`${root}/libraries/a.jar`,...args];let captured;
 const old=child.spawn;child.spawn=(exe,argv,options)=>{captured={exe,argv,options};const proc=new EventEmitter();proc.stdout=new EventEmitter();proc.stderr=new EventEmitter();return proc};
 try{client.startMinecraft(input)}finally{child.spawn=old}
 assert.deepEqual(captured.argv,input);assert.equal(captured.options.shell,undefined);assert.equal(captured.argv[0],`-Djava.library.path=${root}/natives`);assert.equal(captured.argv[2],`${root}/libraries/a.jar`);
});
test('XMCL Fabric argument generation preserves paths and substitutes modern auth placeholders',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'MMine launcher '));t.after(()=>fs.rm(root,{recursive:true,force:true}));const profile=offlineAuthorization('Steve');let captured;
 const version={id:'26.2-fabric0.18.0',minecraftVersion:'26.2',mainClass:'net.fabricmc.loader.impl.launch.knot.KnotClient',type:'release',assets:'26',libraries:[],arguments:{jvm:['-Djava.library.path=${natives_directory}','-cp','${classpath}'],game:['--uuid','${auth_uuid}','--accessToken','${auth_access_token}','--clientId','${clientid}','--xuid','${auth_xuid}','--gameDir','${game_directory}','--assetsDir','${assets_root}','--userType','${user_type}']}};
 const opts={gamePath:root,resourcePath:root,javaPath:'java',version,gameProfile:{name:profile.name,id:profile.uuid},accessToken:profile.access_token,userType:'legacy',features:{mmineAuth:{auth_xuid:'0',clientid:'0'}},prechecks:[],spawn:(exe,args,options)=>{captured={exe,args,options};return {pid:1}}};
 await core.launch(opts);const args=captured.args,value=k=>args[args.indexOf(k)+1];assert.equal(value('--clientId'),'0');assert.equal(value('--xuid'),'0');assert.equal(value('--accessToken'),'0');assert.equal(value('--gameDir'),root);assert.equal(value('--assetsDir'),path.join(root,'assets'));assert.ok(args.some(a=>a.startsWith('-Djava.library.path=')&&a.includes(root)));assert.ok(value('-cp').includes(root));assert.ok(args.includes(version.mainClass));assert.equal(captured.options.shell,undefined);
});
test('real XMCL resolves Fabric profile inheritance instead of vanilla main class',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'MMine versions '));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 async function put(id,json){const dir=path.join(root,'versions',id);await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,id+'.json'),JSON.stringify(json));}
 const args={game:[],jvm:[]};await put('26.2',{id:'26.2',mainClass:'net.minecraft.client.main.Main',type:'release',assets:'26',libraries:[],arguments:args});
 await put('26.2-fabric0.18.0',{id:'26.2-fabric0.18.0',inheritsFrom:'26.2',mainClass:'net.fabricmc.loader.impl.launch.knot.KnotClient',type:'release',libraries:[],arguments:args});
 const resolved=await core.Version.parse(root,'26.2-fabric0.18.0');assert.equal(resolved.id,'26.2-fabric0.18.0');assert.equal(resolved.minecraftVersion,'26.2');assert.equal(resolved.mainClass,'net.fabricmc.loader.impl.launch.knot.KnotClient');
});
