const path=require('path');
const fs=require('fs/promises');
const {createHash}=require('crypto');
const {createReadStream}=require('fs');
const {mapLimit}=require('./concurrency.cjs');
const API='https://api.modrinth.com/v2';
const ID=/^[A-Za-z0-9_-]{1,64}$/;
const MAX_PROJECTS=50, MAX_BYTES=150*1024*1024;
function safeId(value){if(typeof value!=='string'||!ID.test(value))throw Error('Некорректный идентификатор проекта или версии Modrinth.');return value;}
function compatible(version,loader,minecraft){return Array.isArray(version.loaders)&&version.loaders.includes(loader)&&Array.isArray(version.game_versions)&&version.game_versions.includes(minecraft);}
function safeFile(version){
 const files=Array.isArray(version.files)?version.files:[];const file=files.find(f=>f.primary)||files[0];
 if(!file||typeof file.filename!=='string'||!file.filename.endsWith('.jar')||/[/\\\x00-\x1f<>:"|?*]/.test(file.filename)||/[. ]$/.test(file.filename)||file.filename.length>200)throw Error('У версии мода нет безопасного JAR-файла.');
 let url;try{url=new URL(file.url)}catch{throw Error('Некорректный адрес файла мода.');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||!(url.hostname==='cdn.modrinth.com'||url.hostname.endsWith('.cdn.modrinth.com')))throw Error('Недопустимый адрес файла мода.');
 if(!/^[a-fA-F0-9]{128}$/.test(file.hashes?.sha512||''))throw Error(`У файла ${file.filename} отсутствует контрольная сумма Modrinth.`);
 if(!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_BYTES)throw Error(`Недопустимый размер файла ${file.filename}.`);
 return {filename:file.filename,url:url.href,size:file.size,sha512:file.hashes.sha512.toLowerCase()};
}
function createModrinthService({fetchImpl=fetch}={}){
 async function json(url){const r=await fetchImpl(url,{headers:{'User-Agent':'MMine-Launcher/1.0'},redirect:'error',signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`Modrinth недоступен или проект не найден (HTTP ${r.status}).`);return r.json();}
 async function plan({project,loader,version}){
   safeId(project);if(!['fabric','forge','neoforge','quilt'].includes(loader))throw Error('Для модов выберите совместимый загрузчик.');
   if(typeof version!=='string'||!/^[\w.-]{1,64}$/.test(version)||version.includes('..'))throw Error('Некорректная версия Minecraft.');
   const selected=new Map(),identifiers=new Map(),incompatible=[];
   async function getProject(id){safeId(id);if(identifiers.has(id))return identifiers.get(id);const p=await json(`${API}/project/${encodeURIComponent(id)}`);if(!p||p.project_type!=='mod')throw Error(`Проект ${id} не является модом.`);safeId(p.id);identifiers.set(id,p);identifiers.set(p.id,p);return p;}
   async function visit(id,pinned){
     const projectInfo=await getProject(id);const projectId=projectInfo.id;
     if(pinned)safeId(pinned);
     const prev=selected.get(projectId);if(prev){if(pinned&&prev.versionId!==pinned)throw Error(`Конфликт версий обязательной зависимости ${projectInfo.title||projectId}.`);return;}
     if(selected.size>=MAX_PROJECTS)throw Error('Слишком много зависимостей мода.');
     let v;
     if(pinned)v=await json(`${API}/version/${encodeURIComponent(pinned)}`);
     else {const query=new URLSearchParams({loaders:JSON.stringify([loader]),game_versions:JSON.stringify([version])});const list=await json(`${API}/project/${encodeURIComponent(projectId)}/version?${query}`);if(!Array.isArray(list))throw Error('Modrinth вернул некорректный список версий.');v=list.find(x=>x.version_type==='release'&&compatible(x,loader,version))||list.find(x=>compatible(x,loader,version));}
     if(!v||v.project_id!==projectId||!compatible(v,loader,version))throw Error(`Совместимая версия ${projectInfo.title||projectId} для ${loader} ${version} не найдена.`);
     safeId(v.id);const entry={projectId,title:typeof projectInfo.title==='string'?projectInfo.title.slice(0,100):projectId,versionId:v.id,versionNumber:typeof v.version_number==='string'?v.version_number.slice(0,80):v.id,file:safeFile(v)};
     selected.set(projectId,entry);
     for(const dep of Array.isArray(v.dependencies)?v.dependencies:[]){
       if(dep.dependency_type==='incompatible'){if(dep.project_id)incompatible.push({source:projectId,target:safeId(dep.project_id)});continue;}
       if(dep.dependency_type!=='required')continue;
       let depProject=dep.project_id;if(!depProject&&dep.version_id){const ref=await json(`${API}/version/${encodeURIComponent(safeId(dep.version_id))}`);depProject=ref.project_id;}
       if(!depProject)throw Error(`Обязательная зависимость ${entry.title} не указана как проект Modrinth. Установите её вручную.`);
       await visit(depProject,dep.version_id||undefined);
     }
   }
   await visit(project);
   for(const {source,target} of incompatible)if(selected.has(target))throw Error(`Найдены несовместимые обязательные моды: ${selected.get(source).title} и ${selected.get(target).title}.`);
   const files=[...selected.values()];const names=new Set();for(const f of files){const name=f.file.filename.toLowerCase();if(names.has(name))throw Error('У разных зависимостей совпадают имена файлов.');names.add(name);}
   return {loader,version,files};
 }
 async function existingHash(file){const hash=createHash('sha512');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
 async function install(plan,root,progress=()=>{}){
   const mods=path.join(root,'mods');await fs.mkdir(mods,{recursive:true});
   const modDir=await fs.lstat(mods);if(modDir.isSymbolicLink()||!modDir.isDirectory())throw Error('Папка mods не должна быть символической ссылкой.');
   const checks=await mapLimit(plan.files,8,async entry=>{
     const target=path.join(mods,entry.file.filename);
     try{const stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==entry.file.size||await existingHash(target)!==entry.file.sha512)throw Error(`Файл ${entry.file.filename} уже существует и отличается. Он не будет перезаписан.`);return {entry,present:true};}
     catch(e){if(e.code==='ENOENT')return {entry,present:false};throw e;}
   });
   const needed=checks.filter(x=>!x.present).map(x=>x.entry),already=checks.filter(x=>x.present).map(x=>x.entry);
   if(!needed.length)return {installed:0,already:already.length};
   const temp=await fs.mkdtemp(path.join(mods,'.mmine-download-'));const linked=[];
   try{
     async function downloadOne(entry){
       progress(`Загрузка ${entry.title}…`);
       const r=await fetchImpl(entry.file.url,{headers:{'User-Agent':'MMine-Launcher/1.0'},redirect:'error',signal:AbortSignal.timeout(120000)});if(!r.ok||!r.body)throw Error(`Не удалось скачать ${entry.title} (HTTP ${r.status}).`);
       const target=path.join(temp,entry.file.filename),handle=await fs.open(target,'wx');let bytes=0;const hash=createHash('sha512');
       try{for await(const chunk of r.body){bytes+=chunk.length;if(bytes>entry.file.size||bytes>MAX_BYTES)throw Error(`Некорректный размер ${entry.file.filename}.`);hash.update(chunk);await handle.writeFile(chunk);}}finally{await handle.close();}
       if(bytes!==entry.file.size||hash.digest('hex')!==entry.file.sha512)throw Error(`Ошибка проверки файла ${entry.file.filename}.`);
     }
     for(let i=0;i<needed.length;i+=4){
       const batch=needed.slice(i,i+4);
       const settled=await Promise.allSettled(batch.map(downloadOne));
       const failed=settled.find(x=>x.status==='rejected');
       if(failed)throw failed.reason;
     }
     for(const entry of needed){const target=path.join(mods,entry.file.filename);await fs.link(path.join(temp,entry.file.filename),target);linked.push(target);}
     return {installed:needed.length,already:already.length};
   }catch(e){for(const file of linked)await fs.rm(file,{force:true}).catch(()=>{});if(e.code==='EEXIST')throw Error('Один из файлов уже появился в папке mods. Установка отменена.');throw e;}finally{await fs.rm(temp,{recursive:true,force:true});}
 }
 return {plan,install};
}
module.exports={createModrinthService,safeFile,compatible};
