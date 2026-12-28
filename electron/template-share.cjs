const fs=require('fs/promises'),path=require('path');
const {instancePath,launchTarget}=require('./instances.cjs');
const {validName,rootFor}=require('./file-manager.cjs');
const {launchSettings}=require('./performance.cjs');
function sanitize(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Некорректный шаблон.');
 const {name,version,loader,server='',memoryOverride}=input;
 if(typeof name!=='string'||!name.trim()||name.length>100||/[\x00-\x1f]/.test(name))throw Error('Некорректное название шаблона.');
 instancePath({directory:'placeholder',loader,version});if(!['vanilla','fabric','forge','neoforge'].includes(loader))throw Error('Этот загрузчик не поддерживается.');
 if(typeof server!=='string'||server.length>253)throw Error('Некорректный сервер.');if(server)launchTarget({server,version});
 const memory=memoryOverride==null?null:Number(memoryOverride);if(memory!==null&&(!Number.isInteger(memory)||memory<1||memory>16))throw Error('Некорректное значение памяти.');
 const mods=Array.isArray(input.mods)?input.mods:[];if(mods.length>500||mods.some(x=>!validName(x)||!x.toLowerCase().endsWith('.jar')))throw Error('Некорректный список файлов модов.');
 const projectIds=Array.isArray(input.projectIds)?input.projectIds:[];if(projectIds.length>500||projectIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9]{8}$/.test(id)))throw Error('Некорректные идентификаторы Modrinth.');
 const jvmArgs=input.launchOverrides?.jvmArgs;let launchOverrides;
 if(jvmArgs!==undefined&&jvmArgs!==''){if(typeof jvmArgs!=='string'||jvmArgs.length>4000)throw Error('Некорректные JVM-аргументы шаблона.');launchSettings({jvmArgs});launchOverrides={jvmArgs};}
 return {name:name.trim(),version,loader,server,memoryOverride:memory,mods,projectIds:[...new Set(projectIds)],...(launchOverrides?{launchOverrides}:{})};
}
async function getMods(options){const dir=path.join(await rootFor(options),'mods');try{const stat=await fs.lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Некорректная папка mods.');return (await fs.readdir(dir,{withFileTypes:true})).filter(e=>e.isFile()&&validName(e.name)&&e.name.toLowerCase().endsWith('.jar')).slice(0,500).map(e=>e.name)}catch(e){if(e.code==='ENOENT')return [];throw e;}}
module.exports={sanitize,getMods};
