const fs=require('fs/promises'),path=require('path'),{createReadStream}=require('fs'),{createHash}=require('crypto');
const {rootFor,validName}=require('./file-manager.cjs');
const {mapLimit}=require('./concurrency.cjs');
async function verifyMods(options,fetchImpl=fetch){
 const root=await rootFor(options),dir=path.join(root,'mods');let entries;try{const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Некорректная папка mods.');entries=await fs.readdir(dir,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return [];throw e}
 const files=entries.filter(e=>e.isFile()&&validName(e.name)&&e.name.toLowerCase().endsWith('.jar'));if(files.length>200)throw Error('Для проверки поддерживается до 200 JAR-файлов.');
 const hashes=await mapLimit(files,6,async f=>{const file=path.join(dir,f.name),st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.size>150*1024*1024)throw Error(`Невозможно проверить ${f.name}.`);const hash=createHash('sha512');for await(const b of createReadStream(file))hash.update(b);return hash.digest('hex');});
 if(!hashes.length)return [];
 const r=await fetchImpl('https://api.modrinth.com/v2/version_files',{method:'POST',headers:{'Content-Type':'application/json','User-Agent':'MMine-Launcher/1.0'},body:JSON.stringify({hashes,algorithm:'sha512'}),signal:AbortSignal.timeout(30000),redirect:'error'});if(!r.ok)throw Error(`Не удалось проверить Modrinth: HTTP ${r.status}`);const result=await r.json();return files.map((f,i)=>{const entry=result[hashes[i]],projectId=entry?.project_id;return {name:f.name,known:!!entry,...(typeof projectId==='string'&&/^[A-Za-z0-9]{8}$/.test(projectId)?{projectId}:{})}});
}
module.exports={verifyMods};
