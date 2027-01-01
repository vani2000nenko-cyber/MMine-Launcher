const fs=require('fs/promises'),path=require('path');const {rootFor}=require('./instance-safety.cjs');const {mapLimit}=require('./concurrency.cjs');
const names={libraries:'libraries',logs:'logs',crashes:'crash-reports'};
async function size(dir){
 const entries=await fs.readdir(dir,{withFileTypes:true});
 const parts=await mapLimit(entries,16,async e=>{
  const file=path.join(dir,e.name),s=await fs.lstat(file);
  if(s.isSymbolicLink())return 0;
  if(s.isDirectory())return size(file);
  return s.isFile()?s.size:0;
 });
 return parts.reduce((n,v)=>n+v,0);
}
async function entries(o,kind){
 if(!Object.hasOwn(names,kind))throw Error('Недопустимая категория.');
 const root=await rootFor(o),dir=path.join(root,names[kind]);let st;
 try{st=await fs.lstat(dir)}catch(e){if(e.code==='ENOENT')return [];throw e}
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('Некорректная папка.');
 if(kind==='libraries')return [{path:dir,size:await size(dir)}];
 const list=await fs.readdir(dir,{withFileTypes:true});
 const found=await mapLimit(list,16,async e=>{
  if(!e.isFile()||e.name==='latest.log')return null;
  if(kind==='logs'&&!/\.(log|gz|txt)$/i.test(e.name))return null;
  if(kind==='crashes'&&!/^crash-.*\.txt$/i.test(e.name))return null;
  const file=path.join(dir,e.name),s=await fs.lstat(file);
  return s.isFile()&&!s.isSymbolicLink()&&(kind==='crashes'||s.mtimeMs<Date.now()-7*86400000)?{path:file,size:s.size}:null;
 });
 return found.filter(Boolean);
}
async function stats(o){
 const kinds=Object.keys(names);
 const lists=await mapLimit(kinds,3,kind=>entries(o,kind));
 return Object.fromEntries(kinds.map((kind,i)=>[kind,lists[i].reduce((n,e)=>n+e.size,0)]));
}
async function clear(o,kind){
 const list=await entries(o,kind);
 await mapLimit(list,8,e=>fs.rm(e.path,{recursive:kind==='libraries',force:true}));
 return list.reduce((n,e)=>n+e.size,0);
}
module.exports={stats,clear};
