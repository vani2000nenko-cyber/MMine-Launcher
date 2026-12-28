const fs=require('fs/promises'),path=require('path');
const Zip=require('adm-zip');
const TOML=require('@iarna/toml');
const {rootFor,validName}=require('./instance-safety.cjs');
const MOD_ID=/^[a-z0-9_-]{1,64}$/;
function fallbackName(filename){
 const stem=filename.replace(/\.jar$/i,'').toLowerCase();
 // A version suffix is needed to avoid labelling unrelated names as duplicates.
 const match=/^(.{3,}?)[-_](?:v)?\d+(?:[.\-_]\d+)+(?:[-_.][a-z0-9.]+)*$/i.exec(stem);
 return match&&match[1];
}
function metadata(zip,loader,filename,warnings,version){
 const fabric=zip.getEntry('fabric.mod.json');
 if(fabric){
  if(fabric.header.size>262144)throw Error('Метаданные слишком велики.');
  const meta=JSON.parse(fabric.getData().toString('utf8'));
  if(loader!=='fabric'&&loader!=='quilt')warnings.push(`Мод ${filename} содержит метаданные Fabric, а выбран ${loader}.`);
  const mc=meta.depends?.minecraft, constraints=Array.isArray(mc)?mc:[mc];
  if(constraints.length&&constraints.every(v=>typeof v==='string'&&/^\d+\.\d+(?:\.\d+)?$/.test(v))&&!constraints.includes(version))warnings.push(`Мод ${filename} указывает Minecraft ${constraints.join(' или ')}, выбрана ${version}.`);
  return [meta.id].filter(id=>typeof id==='string'&&MOD_ID.test(id));
 }
 const forge=zip.getEntry('META-INF/mods.toml')||zip.getEntry('META-INF/neoforge.mods.toml');
 if(forge){
  if(forge.header.size>262144)throw Error('Метаданные слишком велики.');
  if(loader==='fabric')warnings.push(`Мод ${filename} содержит метаданные Forge/NeoForge, а выбран Fabric.`);
  const meta=TOML.parse(forge.getData().toString('utf8'));
  return Array.isArray(meta.mods)?meta.mods.map(m=>m.modId).filter(id=>typeof id==='string'&&MOD_ID.test(id)):[];
 }
 return [];
}
async function inspectMods(options){
 const root=await rootFor(options),folder=path.join(root,'mods');let entries;
 try{const st=await fs.lstat(folder);if(st.isSymbolicLink()||!st.isDirectory())throw Error('Папка mods должна быть обычным каталогом.');entries=await fs.readdir(folder,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return {warnings:options.loader==='fabric'?['Fabric API не обнаружен. Он нужен не всем модам; проверьте зависимости.']:[],mods:[]};throw e;}
 const mods=[],warnings=[],ids=new Map(),names=new Map();
 for(const e of entries.slice(0,500)){
  if(!e.isFile()||!e.name.toLowerCase().endsWith('.jar')||!validName(e.name))continue;
  const fallback=fallbackName(e.name);if(fallback){if(names.has(fallback))warnings.push(`Возможный дубликат по имени: ${names.get(fallback)} и ${e.name}.`);else names.set(fallback,e.name);}
  try{
   const stat=await fs.lstat(path.join(folder,e.name));if(!stat.isFile()||stat.isSymbolicLink())continue;
   if(stat.size>150*1024*1024){warnings.push(`Файл ${e.name} слишком большой для проверки метаданных.`);continue;}
   for(const id of metadata(new Zip(path.join(folder,e.name)),options.loader,e.name,warnings,options.version)){
    mods.push({file:e.name,id});if(ids.has(id))warnings.push(`Возможный дубликат ${id}: ${ids.get(id)} и ${e.name}.`);else ids.set(id,e.name);
   }
  }catch{warnings.push(`Не удалось прочитать метаданные ${e.name}.`);}
 }
 if(options.loader==='fabric'&&!ids.has('fabric-api'))warnings.push('Fabric API не обнаружен. Он нужен не всем модам; проверьте зависимости.');
 if(entries.length>500)warnings.push('Проверены только первые 500 записей папки mods.');
 return {warnings,mods};
}
module.exports={inspectMods,fallbackName};
