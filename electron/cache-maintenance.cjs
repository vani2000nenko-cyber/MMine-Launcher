const fs=require('fs/promises'),path=require('path');const {rootFor}=require('./file-manager.cjs');
async function sizes(dir){let size=0;for(const e of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name),s=await fs.lstat(file);if(s.isSymbolicLink())continue;if(s.isDirectory())size+=await sizes(file);else if(s.isFile())size+=s.size;}return size;}
async function cacheStats(o){const root=await rootFor(o),items=[];for(const name of ['cache','logs']){const target=path.join(root,name);try{const st=await fs.lstat(target);if(st.isSymbolicLink()||!st.isDirectory())throw Error(`Папка ${name} должна быть обычным каталогом.`);items.push({name,bytes:await sizes(target)})}catch(e){if(e.code!=='ENOENT')throw e;items.push({name,bytes:0})}}return items;}
async function clearCache(o){const root=await rootFor(o);for(const {name} of await cacheStats(o))await fs.rm(path.join(root,name),{recursive:true,force:true});}
module.exports={cacheStats,clearCache};
