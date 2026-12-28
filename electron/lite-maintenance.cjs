const fs=require('fs/promises'),path=require('path');const {rootFor}=require('./instance-safety.cjs');
const names={libraries:'libraries',logs:'logs',crashes:'crash-reports'};
async function entries(o,kind){
 if(!Object.hasOwn(names,kind))throw Error('Недопустимая категория.');const root=await rootFor(o),dir=path.join(root,names[kind]);let st;try{st=await fs.lstat(dir)}catch(e){if(e.code==='ENOENT')return [];throw e}if(!st.isDirectory()||st.isSymbolicLink())throw Error('Некорректная папка.');
 if(kind==='libraries')return [{path:dir,size:await size(dir)}];
 const out=[];for(const e of await fs.readdir(dir,{withFileTypes:true})){if(!e.isFile()||e.name==='latest.log')continue;if(kind==='logs'&&!/\.(log|gz|txt)$/i.test(e.name))continue;if(kind==='crashes'&&!/^crash-.*\.txt$/i.test(e.name))continue;const file=path.join(dir,e.name),s=await fs.lstat(file);if(s.isFile()&&!s.isSymbolicLink()&&(kind==='crashes'||s.mtimeMs<Date.now()-7*86400000))out.push({path:file,size:s.size})}return out;
}
async function size(dir){let total=0;for(const e of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name),s=await fs.lstat(file);if(s.isSymbolicLink())continue;if(s.isDirectory())total+=await size(file);else if(s.isFile())total+=s.size}return total}
async function stats(o){const out={};for(const kind of Object.keys(names))out[kind]=(await entries(o,kind)).reduce((n,e)=>n+e.size,0);return out;}
async function clear(o,kind){const list=await entries(o,kind);for(const e of list)await fs.rm(e.path,{recursive:kind==='libraries',force:true});return list.reduce((n,e)=>n+e.size,0)}
module.exports={stats,clear};
