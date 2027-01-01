const fs=require('fs/promises'),path=require('path');const {rootFor}=require('./instance-safety.cjs');const {mapLimit}=require('./concurrency.cjs');
const MAX_AGE=7*24*60*60*1000;
async function sizes(dir){
 const entries=await fs.readdir(dir,{withFileTypes:true});
 const parts=await mapLimit(entries,16,async e=>{
  const file=path.join(dir,e.name),s=await fs.lstat(file);
  if(s.isSymbolicLink())return 0;
  if(s.isDirectory())return sizes(file);
  return s.isFile()?s.size:0;
 });
 return parts.reduce((sum,n)=>sum+n,0);
}
async function oldLogs(dir,now=Date.now()){
 const entries=await fs.readdir(dir,{withFileTypes:true});
 const found=await mapLimit(entries,16,async e=>{
  if(!e.isFile()||e.name==='latest.log'||!(/\.(?:log|gz|txt)$/i.test(e.name)))return null;
  const file=path.join(dir,e.name),stat=await fs.lstat(file);
  return stat.isFile()&&!stat.isSymbolicLink()&&stat.mtimeMs<now-MAX_AGE?{file,bytes:stat.size}:null;
 });
 return found.filter(Boolean);
}
async function cacheStats(o){
 const root=await rootFor(o);
 const items=await mapLimit(['cache','logs'],2,async name=>{
  const target=path.join(root,name);
  try{
   const st=await fs.lstat(target);
   if(st.isSymbolicLink()||!st.isDirectory())throw Error(`Папка ${name} должна быть обычным каталогом.`);
   const bytes=name==='logs'?(await oldLogs(target)).reduce((sum,f)=>sum+f.bytes,0):await sizes(target);
   return {name,bytes};
  }catch(e){if(e.code!=='ENOENT')throw e;return {name,bytes:0};}
 });
 return items;
}
async function clearCache(o){
 const root=await rootFor(o);await cacheStats(o);
 await fs.rm(path.join(root,'cache'),{recursive:true,force:true});
 const dir=path.join(root,'logs');
 try{await mapLimit(await oldLogs(dir),16,f=>fs.unlink(f.file));}catch(e){if(e.code!=='ENOENT')throw e;}
}
module.exports={cacheStats,clearCache};
