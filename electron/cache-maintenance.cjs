const fs=require('fs/promises'),path=require('path');const {rootFor}=require('./instance-safety.cjs');
const MAX_AGE=7*24*60*60*1000;
async function sizes(dir){let size=0;for(const e of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name),s=await fs.lstat(file);if(s.isSymbolicLink())continue;if(s.isDirectory())size+=await sizes(file);else if(s.isFile())size+=s.size;}return size;}
async function oldLogs(dir,now=Date.now()){
 const out=[];for(const e of await fs.readdir(dir,{withFileTypes:true})){if(!e.isFile()||e.name==='latest.log'||!(/\.(?:log|gz|txt)$/i.test(e.name)))continue;const file=path.join(dir,e.name),stat=await fs.lstat(file);if(stat.isFile()&&!stat.isSymbolicLink()&&stat.mtimeMs<now-MAX_AGE)out.push({file,bytes:stat.size});}return out;
}
async function cacheStats(o){const root=await rootFor(o),items=[];for(const name of ['cache','logs']){const target=path.join(root,name);try{const st=await fs.lstat(target);if(st.isSymbolicLink()||!st.isDirectory())throw Error(`Папка ${name} должна быть обычным каталогом.`);const bytes=name==='logs'?(await oldLogs(target)).reduce((sum,f)=>sum+f.bytes,0):await sizes(target);items.push({name,bytes})}catch(e){if(e.code!=='ENOENT')throw e;items.push({name,bytes:0})}}return items;}
async function clearCache(o){const root=await rootFor(o);await cacheStats(o);await fs.rm(path.join(root,'cache'),{recursive:true,force:true});const dir=path.join(root,'logs');try{for(const entry of await oldLogs(dir))await fs.unlink(entry.file)}catch(e){if(e.code!=='ENOENT')throw e;}}
module.exports={cacheStats,clearCache};
