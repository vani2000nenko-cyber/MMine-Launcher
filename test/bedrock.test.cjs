const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createBedrockService, FAMILY, APP_ID} = require('../electron/bedrock.cjs');
test('only supports Windows and does not invoke system commands elsewhere', async()=>{
  const service=createBedrockService({platform:'linux',execute:()=>{throw Error('unexpected')}});
  assert.deepEqual(await service.status(),{supported:false,installed:false});
  await assert.rejects(service.launch(),/только в Windows/);
});
test('checks installed package and opens exact official app id', async()=>{
  let command,launch;
  const service=createBedrockService({platform:'win32', execute:async(file,args,opts)=>{command={file,args,opts};return {stdout:FAMILY+'\r\n'}}, spawn:(file,args,opts)=>{launch={file,args,opts};const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;}});
  assert.deepEqual(await service.status(),{supported:true,installed:true});
  assert.equal(await service.launch(),true);
  assert.equal(command.file,'powershell.exe');
  assert.match(command.args.join(' '),/Microsoft\.MinecraftUWP/);
  assert.equal(launch.file,'explorer.exe');
  assert.deepEqual(launch.args,[`shell:AppsFolder\\${APP_ID}`]);
});
test('does not launch when package is missing or check fails', async()=>{
  const missing=createBedrockService({platform:'win32',execute:async()=>({stdout:''}),spawn:()=>{throw Error('unexpected')}});
  assert.deepEqual(await missing.status(),{supported:true,installed:false});
  await assert.rejects(missing.launch(),/не найден/);
  const failure=createBedrockService({platform:'win32',execute:async()=>{throw Error('failed')}});
  await assert.rejects(failure.status(),/Не удалось проверить/);
});
