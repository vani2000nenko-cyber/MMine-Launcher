const path=require('path'),fs=require('fs/promises'),{constants}=require('fs');
const {rootFor,validName}=require('./instance-safety.cjs');
function validMod(name){return validName(name)&&/\.jar(?:\.disabled)?$/i.test(name);}
async function dirFor(options){const root=await rootFor(options),dir=path.join(root,'mods');try{await fs.mkdir(dir)}catch(e){if(e.code!=='EEXIST')throw e}const stat=await fs.lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Папка mods должна быть обычным каталогом.');return dir;}
async function list(options){const dir=await dirFor(options);return (await fs.readdir(dir,{withFileTypes:true})).filter(e=>e.isFile()&&validMod(e.name)).map(e=>({name:e.name,enabled:/\.jar$/i.test(e.name)})).sort((a,b)=>a.name.localeCompare(b.name));}
async function importOne(dir,source){
 const name=path.basename(source);
 if(!validMod(name)||!/\.jar$/i.test(name))return 'skipped';
 const stat=await fs.lstat(source);
 if(!stat.isFile()||stat.isSymbolicLink())return 'skipped';
 try{await fs.copyFile(source,path.join(dir,name),constants.COPYFILE_EXCL);return 'imported';}
 catch(e){if(e.code==='EEXIST')return 'skipped';throw e;}
}
async function importMods(options,files){
 const dir=await dirFor(options);let imported=0,skipped=0;
 for(let i=0;i<files.length;i+=4){
  const batch=files.slice(i,i+4);
  const settled=await Promise.allSettled(batch.map(source=>importOne(dir,source)));
  for(const outcome of settled){
   if(outcome.status==='fulfilled'){if(outcome.value==='imported')imported++;else skipped++;}
   else throw outcome.reason;
  }
 }
 return {imported,skipped};
}
async function selected(options,name){if(!validMod(name))throw Error('Недопустимое имя мода.');const dir=await dirFor(options),file=path.join(dir,name),stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Файл мода недоступен.');return file;}
async function toggle(options,name){const file=await selected(options,name),target=/\.disabled$/i.test(file)?file.slice(0,-9):file+'.disabled';await fs.link(file,target);try{await fs.unlink(file)}catch(e){await fs.unlink(target).catch(()=>{});throw e}}
async function remove(options,name){await fs.unlink(await selected(options,name));}
module.exports={list,importMods,toggle,remove,validMod};
