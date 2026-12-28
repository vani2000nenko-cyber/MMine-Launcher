const fs=require('fs/promises'),path=require('path');
const {validName,rootFor}=require('./instance-safety.cjs');
async function diagnoseCrash(root,since){
 const candidates=[];for(const dir of ['crash-reports','logs']){try{const base=path.join(root,dir),st=await fs.lstat(base);if(!st.isDirectory()||st.isSymbolicLink())continue;for(const ent of await fs.readdir(base,{withFileTypes:true})){if(!ent.isFile()||!validName(ent.name)||!(dir==='logs'?ent.name==='latest.log':/^crash-.*\.txt$/.test(ent.name)))continue;const file=path.join(base,ent.name),stat=await fs.lstat(file);if(stat.isFile()&&!stat.isSymbolicLink()&&stat.mtimeMs>=since-2000)candidates.push({file,mtime:stat.mtimeMs,size:stat.size,isCrash:dir==='crash-reports'});}}catch{}}
 candidates.sort((a,b)=>Number(b.isCrash)-Number(a.isCrash)||b.mtime-a.mtime);if(!candidates.length)return {summary:'Свежий отчёт о вылете не найден. Проверьте журнал игры вручную.'};
 const f=candidates[0],handle=await fs.open(f.file,'r');let text;try{const length=Math.min(f.size,65536),buffer=Buffer.alloc(length);const read=await handle.read(buffer,0,length,Math.max(0,f.size-length));text=buffer.subarray(0,read.bytesRead).toString('utf8');}finally{await handle.close()}
 let summary='Причина не определена автоматически. Проверьте crash-report или latest.log вручную.';
 if(/UnsupportedClassVersionError|class file version/i.test(text))summary='Возможно, версия Java слишком старая для игры или мода. Проверьте требования к Java.';
 else if(/OutOfMemoryError|Java heap space/i.test(text))summary='Похоже, игре не хватило памяти Java. Проверьте выделение ОЗУ и доступную память компьютера.';
 else if(/Mixin apply failed|MixinTransformerError/i.test(text))summary='Возможен конфликт модов или несовместимая версия загрузчика. Проверьте crash-report.';
 const names=[...text.matchAll(/(?:[A-Za-z0-9_. -]+\.jar)/g)].map(m=>m[0].trim()).filter(validName);const unique=[...new Set(names)];let candidate=null;
 // A single exact installed filename is only a hint, not proof of causation.
 if(unique.length===1){try{const target=path.join(root,'mods',unique[0]),stat=await fs.lstat(target);if(stat.isFile()&&!stat.isSymbolicLink())candidate=unique[0]}catch{}}
 const excerpt=text.split(/\r?\n/).slice(-100).join('\n').slice(-16000).replace(/(bearer\s+)[^\s,;]+/gi,'$1[скрыто]').replace(/(--(?:accessToken|clientId|xuid|password|token)\s+)[^\s]+/gi,'$1[скрыто]').replace(/((?:access[_-]?token|client[_-]?token|password|authorization)\s*[:=]\s*["']?)[^\s"',;]+/gi,'$1[скрыто]').replace(/\b[A-Za-z0-9_-]{32,}\b/g,'[скрыто]');
 return {summary,candidate,source:path.basename(f.file),excerpt};
}
async function disableMod(options,name){
 if(!validName(name)||!name.endsWith('.jar'))throw Error('Некорректное имя мода.');const root=await rootFor(options),dir=path.join(root,'mods'),ds=await fs.lstat(dir);if(!ds.isDirectory()||ds.isSymbolicLink())throw Error('Некорректная папка mods.');const file=path.join(dir,name),stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Файл мода недоступен.');await fs.link(file,file+'.disabled');try{await fs.unlink(file)}catch(e){await fs.unlink(file+'.disabled').catch(()=>{});throw e;}
}
module.exports={diagnoseCrash,disableMod};
