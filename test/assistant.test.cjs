const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createAssistantService,endpointFor,parseAction,cleanContext}=require('../electron/assistant.cjs');
function call(name,args){return {type:'function',function:{name,arguments:JSON.stringify(args)}}}
test('validates API endpoints and prevents unexpected protocols or credentials',()=>{
 assert.equal(endpointFor('openai','https://bad.example'),'https://api.openai.com/v1/chat/completions');
 assert.equal(endpointFor('compatible','https://example.com/v1/'),'https://example.com/v1/chat/completions');
 assert.equal(endpointFor('custom','http://localhost:1234/v1/chat/completions'),'http://localhost:1234/v1/chat/completions');
 assert.throws(()=>endpointFor('custom','http://example.com/v1/chat/completions'));
 assert.throws(()=>endpointFor('custom','https://user:pass@example.com/api'));
 assert.throws(()=>endpointFor('compatible','https://example.com/v1?key=secret'));
});
test('allows only validated actions with expected arguments',()=>{
 assert.deepEqual(parseAction(call('change_settings',{version:'1.20.1',loader:'fabric'})),{name:'change_settings',args:{version:'1.20.1',loader:'fabric'}});
 assert.deepEqual(parseAction(call('install_mod',{project:'sodium'})),{name:'install_mod',args:{project:'sodium'}});
 assert.deepEqual(parseAction(call('import_world',{type:'zip'})),{name:'import_world',args:{type:'zip'}});
 assert.deepEqual(parseAction(call('create_profile',{username:'Steve'})),{name:'create_profile',args:{username:'Steve'}});
 assert.deepEqual(parseAction(call('change_interface',{theme:'light',accent:'blue'})),{name:'change_interface',args:{theme:'light',accent:'blue'}});
 for(const c of [call('exec',{cmd:'rm'}),call('install_mod',{project:'../evil'}),call('change_settings',{loader:'quilt'}),call('launch_game',{command:'bad'}),call('open_section',{section:'assistant'}),call('search_mods',{query:''}),call('import_world',{type:'../foo'}),call('change_interface',{theme:'bad'})])assert.equal(parseAction(c),null);
 assert.equal(parseAction({type:'function',function:{name:'launch_game',arguments:'bad json'}}),null);
});
test('strips private context and does not forward local directory or API key in messages',()=>{
 assert.deepEqual(cleanContext({version:'1.20.1',loader:'fabric',username:'Steve',memory:4,profiles:['Steve','../oops'],directory:'C:\\secret',key:'secret'}),{version:'1.20.1',loader:'fabric',username:'Steve',memory:4,profiles:['Steve']});
});
test('stores encrypted keys when available and never returns key to renderer',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mmine-ai-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const safe={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',encryptString:()=>Buffer.from([1,2,3]),decryptString:()=> 'secret-key'};
 let request;const fetchImpl=async(url,opts)=>{request={url,opts};return new Response(JSON.stringify({choices:[{message:{content:'Найду мод.',tool_calls:[call('search_mods',{query:'map'})]}}]}),{status:200})};
 const service=createAssistantService({directory:dir,safeStorage:safe,fetchImpl});
 const info=await service.save({provider:'openai',model:'gpt-4o-mini',key:'secret-key'});
 assert.equal(info.hasKey,true);assert.equal(info.key,undefined);
 const contents=await fs.readFile(path.join(dir,'assistant-config.json'),'utf8');assert.ok(!contents.includes('secret-key'));
 const result=await service.chat({messages:[{role:'user',content:'найди карту'}],context:{directory:'PRIVATE',username:'Steve'}});
 assert.deepEqual(result.action,{name:'search_mods',args:{query:'map'}});
 assert.equal(request.opts.headers.Authorization,'Bearer secret-key');assert.ok(!request.opts.body.includes('secret-key'));assert.ok(!request.opts.body.includes('PRIVATE'));assert.equal(request.opts.redirect,'error');
 const reloaded=createAssistantService({directory:dir,safeStorage:safe,fetchImpl});assert.equal((await reloaded.info()).hasKey,true);
 await assert.rejects(reloaded.save({provider:'compatible',endpoint:'https://other.example/v1',model:'x',key:''}),/заново введите ключ/);
 await reloaded.clear();assert.equal((await reloaded.info()).hasKey,false);
});
test('when encryption unavailable key exists only for the session',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mmine-ai-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const safe={isEncryptionAvailable:()=>false};const service=createAssistantService({directory:dir,safeStorage:safe});
 assert.equal((await service.save({provider:'openai',model:'test',key:'my-secret'})).hasKey,true);
 assert.ok(!(await fs.readFile(path.join(dir,'assistant-config.json'),'utf8')).includes('my-secret'));
 assert.equal((await createAssistantService({directory:dir,safeStorage:safe}).info()).hasKey,false);
});
test('rejects multiple tool calls rather than executing them',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mmine-ai-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const service=createAssistantService({directory:dir,safeStorage:{isEncryptionAvailable:()=>false},fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:'',tool_calls:[call('launch_game',{}),call('choose_skin',{})]}}]}),{status:200})});
 await service.save({provider:'openai',model:'test',key:'secret'});
 const result=await service.chat({messages:[{role:'user',content:'hi'}],context:{}});assert.equal(result.action,null);
});
