const {instancePath,launchTarget}=require('./instances.cjs');
const {launchSettings}=require('./performance.cjs');
function clean(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Некорректный шаблон.');
 const {name,loader,version,server=''}=input;
 if(typeof name!=='string'||!name.trim()||name.length>100||/[\x00-\x1f]/.test(name))throw Error('Некорректное название.');
 instancePath({directory:'_',loader,version});if(!['vanilla','fabric','forge','neoforge'].includes(loader))throw Error('Неизвестный загрузчик.');if(typeof server!=='string'||server.length>253)throw Error('Некорректный сервер.');if(server)launchTarget({version,server});
 const memory=input.memoryOverride==null?null:Number(input.memoryOverride);if(memory!==null&&(!Number.isInteger(memory)||memory<1||memory>8))throw Error('Некорректная память.');
 const args=input.launchOverrides?.jvmArgs;if(args!==undefined&&args!==''){if(typeof args!=='string'||args.length>4000)throw Error('Слишком длинные параметры.');launchSettings({jvmArgs:args});}
 return {name:name.trim(),loader,version,server,memoryOverride:memory,...(args?{launchOverrides:{jvmArgs:args}}:{})};
}
module.exports={clean};
