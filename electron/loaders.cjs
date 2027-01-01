const {promisify} = require('util');
const {execFile} = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const {existsSync} = require('fs');
const officialInstaller = require('@xmcl/installer');
const coreLib = require('@xmcl/core');
const {offlineAuthorization} = require('./offline-auth.cjs');
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FABRIC = 'https://meta.fabricmc.net/v2/versions/loader/';
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged';
const MC_VERSION = /^(?:1\.\d{1,2}(?:\.\d{1,2})?|2\d\.\d{1,2}(?:\.\d{1,2})?)$/;
const LOADER_VERSION = /^[0-9]+(?:\.[0-9]+)*$/;
const PROFILE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Remote metadata is cached in memory for an hour. A per-instance state file
// remembers the installed loader profile for a day, so repeat launches skip
// network requests and reinstalls entirely while everything is up to date.
const META_TTL_MS = 60 * 60 * 1000;
const STATE_TTL_MS = 24 * 60 * 60 * 1000;
const JAVA_PROBE_TTL_MS = 5 * 60 * 1000;

function selectNeoForge(minecraftVersion, xml) {
  if (!MC_VERSION.test(minecraftVersion)) throw new Error('Для этой версии Minecraft NeoForge не поддерживается.');
  let project='neoforge', prefix;
  if (minecraftVersion === '1.20.1') {project='forge';prefix='1.20.1-';}
  else if (minecraftVersion.startsWith('1.')) {
    const [,minor,patch='0'] = minecraftVersion.split('.');
    if (+minor < 20 || (+minor === 20 && +patch < 2)) throw new Error('NeoForge доступен только для Minecraft 1.20.1 и новее.');
    prefix=`${+minor}.${+patch}.`;
  } else {
    const [year,release,patch='0']=minecraftVersion.split('.');
    prefix=`${year}.${release}.${+patch}.`;
  }
  const candidates=[...xml.matchAll(/<version>\s*([^<\s]+)\s*<\/version>/g)].map(m=>m[1]).filter(v=>v.startsWith(prefix) && LOADER_VERSION.test(v.slice(prefix.length)));
  candidates.sort((a,b)=>{
    const aa=a.slice(prefix.length).split('.').map(Number), bb=b.slice(prefix.length).split('.').map(Number);
    for(let i=0;i<Math.max(aa.length,bb.length);i++){const d=(bb[i]||0)-(aa[i]||0);if(d)return d;} return 0;
  });
  if(!candidates.length) throw new Error(`Стабильная версия NeoForge для Minecraft ${minecraftVersion} не найдена.`);
  return {project,version:candidates[0]};
}
function javaMajor(output) {
  const match=/version\s+"(?:1\.)?(\d+)/i.exec(output);
  return match ? Number(match[1]) : null;
}
function createLoaderService({fetchImpl=fetch, installer=officialInstaller, core=coreLib, execute=promisify(execFile)}={}) {
  const metaCache=new Map(), javaCache=new Map();
  async function json(url, label) {
    const r=await fetchImpl(url,{signal:AbortSignal.timeout(30000)});
    if (!r.ok) throw new Error(`${label}: HTTP ${r.status}.`);
    return r.json();
  }
  async function text(url, label) {
    const r=await fetchImpl(url,{signal:AbortSignal.timeout(30000)});
    if (!r.ok) throw new Error(`${label}: HTTP ${r.status}.`);
    return r.text();
  }
  async function cached(key, load) {
    const hit=metaCache.get(key);
    if (hit && Date.now()-hit.at<META_TTL_MS) return hit.value;
    const value=await load();
    metaCache.set(key,{at:Date.now(),value});
    return value;
  }
  async function probeJava(javaPath) {
    const key=javaPath||'java', hit=javaCache.get(key);
    if (hit && Date.now()-hit.at<JAVA_PROBE_TTL_MS) return hit.major;
    let output;
    try{const result=await execute(key,['-version'],{timeout:15000,windowsHide:true});output=(result.stderr||'')+' '+(result.stdout||'')}catch(e){throw new Error('Java не найдена. Установите подходящую версию Java и добавьте её в PATH.');}
    const major=javaMajor(output);
    if(!major)throw new Error('Не удалось определить версию Java.');
    javaCache.set(key,{at:Date.now(),major});
    return major;
  }
  function stateFile(root){return path.join(root,'.mmine-loader.json');}
  async function readState(root,loader,minecraftVersion) {
    try{
      const state=JSON.parse(await fs.readFile(stateFile(root),'utf8'));
      if(!state||state.loader!==loader||state.mcVersion!==minecraftVersion)return null;
      if(typeof state.profileId!=='string'||!PROFILE_ID.test(state.profileId)||typeof state.loaderVersion!=='string'||!state.loaderVersion)return null;
      return state;
    }catch{return null}
  }
  async function writeState(root,state) {
    try{await fs.mkdir(root,{recursive:true});await fs.writeFile(stateFile(root),JSON.stringify(state));}catch{}
  }
  function librariesPresent(root,resolved) {
    if(!resolved||!Array.isArray(resolved.libraries))return false;
    return resolved.libraries.every(lib=>{
      const artifact=lib?.downloads?.artifact?.path;
      return typeof artifact==='string'&&artifact.length>0&&existsSync(path.join(root,'libraries',artifact));
    });
  }
  function isFabricProfile(resolved,id) {
    return !!resolved&&resolved.id===id&&/^net\.fabricmc\.loader\.(?:impl\.)?launch\.knot\.KnotClient$/.test(resolved.mainClass||'');
  }
  async function start({root,minecraftVersion,loader,username,memory,quickPlay,authorization,launchConfig,progress=()=>{},offline=false}) {
    if (!['fabric','neoforge'].includes(loader) || !MC_VERSION.test(minecraftVersion)) throw new Error('Загрузчик или версия Minecraft не поддерживаются.');
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username||'')) throw new Error('Некорректный ник.');
    const ram=Number(memory);if(!Number.isFinite(ram)||ram<1||ram>16) throw new Error('Выберите от 1 до 16 ГБ памяти.');
    const config=launchConfig||{javaPath:'java',jvmArgs:[],gameArgs:[],width:854,height:480,fullscreen:false};
    progress('Проверка Java и выбор загрузчика…');
    const major=await probeJava(config.javaPath);

    // Fast path: reuse the already installed loader profile while the state
    // file is fresh. Any doubt falls back to the full install below.
    const state=await readState(root,loader,minecraftVersion);
    let resolved=null;
    if(state){
      try{resolved=await core.Version.parse(root,state.profileId);}catch{resolved=null}
      if(resolved&&resolved.id!==state.profileId)resolved=null;
      if(resolved&&loader==='fabric'&&!isFabricProfile(resolved,state.profileId))resolved=null;
    }
    const fresh=!!state&&Number.isFinite(state.checkedAt)&&Date.now()-state.checkedAt<STATE_TTL_MS;
    let selected=null, mc=null;
    if(offline&&!resolved)throw new Error('Сборка загрузчика не установлена локально. Lite работает офлайн: установите Fabric/NeoForge один раз в полной версии, затем запускайте офлайн.');
    if(!offline&&(!resolved||!fresh)){
      progress(resolved?'Проверка обновлений загрузчика…':`Загрузка Minecraft ${minecraftVersion}…`);
      const [manifest,loaderData]=await Promise.all([
        cached('manifest',()=>json(MANIFEST,'Не удалось получить список версий Minecraft')),
        loader==='fabric'
          ? cached(`fabric:${minecraftVersion}`,()=>json(FABRIC+encodeURIComponent(minecraftVersion),'Не удалось получить версии Fabric'))
          : cached(`neoforge:${minecraftVersion}`,()=>text(NEO_MAVEN+'/'+(minecraftVersion==='1.20.1'?'forge':'neoforge')+'/maven-metadata.xml','Не удалось получить версии NeoForge'))
      ]);
      mc=Array.isArray(manifest.versions) && manifest.versions.find(v=>v.id===minecraftVersion && v.type==='release');
      if(!mc)throw new Error(`Релиз Minecraft ${minecraftVersion} не найден.`);
      let url;try{url=new URL(mc.url)}catch{throw new Error('Некорректная ссылка в каталоге Minecraft.');}
      if(url.protocol!=='https:' || !['piston-meta.mojang.com','launchermeta.mojang.com'].includes(url.hostname)) throw new Error('Недопустимый адрес версии Minecraft.');
      if(loader==='fabric'){
        const available=Array.isArray(loaderData) ? loaderData.filter(x=>x?.loader?.version && LOADER_VERSION.test(x.loader.version)) : [];
        const pick=available.find(x=>x.loader.stable===true)||available[0];
        if(!pick)throw new Error(`Fabric для Minecraft ${minecraftVersion} не найден.`);
        selected={version:pick.loader.version};
      }else{
        selected=selectNeoForge(minecraftVersion,loaderData);
      }
    }
    const needsInstall=!resolved||!state||(selected!==null&&selected.version!==state.loaderVersion);
    if(needsInstall){
      if(!selected)throw new Error('Не удалось выбрать загрузчик. Попробуйте запустить ещё раз.');
      progress(`Установка ${loader==='fabric'?'Fabric':'NeoForge'} ${selected.version}…`);
      let requiredJava=state&&Number.isInteger(state.requiredJava)?state.requiredJava:null;
      const baseInstalled=existsSync(path.join(root,'versions',minecraftVersion,`${minecraftVersion}.json`))&&existsSync(path.join(root,'versions',minecraftVersion,`${minecraftVersion}.jar`));
      if(!baseInstalled){
        const base=await installer.installVersion({id:mc.id,url:mc.url},root);
        if(base.javaVersion?.majorVersion)requiredJava=base.javaVersion.majorVersion;
      }
      if(requiredJava && major<requiredJava)throw new Error(`Для Minecraft ${minecraftVersion} нужна Java ${requiredJava} или новее. Найдена Java ${major}.`);
      const id=loader==='fabric'
        ? await installer.installFabric({minecraftVersion,version:selected.version,minecraft:root,side:'client'})
        : await installer.installNeoForged(selected.project,selected.version,root,{side:'client',java:config.javaPath});
      resolved=await core.Version.parse(root,id);
      if(loader==='fabric'&&!isFabricProfile(resolved,id))throw new Error('Профиль Fabric повреждён или не содержит точку входа KnotClient. Запуск Vanilla отменён.');
      await writeState(root,{loader,mcVersion:minecraftVersion,loaderVersion:selected.version,profileId:id,mcUrl:mc.url,requiredJava:requiredJava||null,checkedAt:Date.now()});
    }else{
      if(state.requiredJava&&major<state.requiredJava)throw new Error(`Для Minecraft ${minecraftVersion} нужна Java ${state.requiredJava} или новее. Найдена Java ${major}.`);
      if(selected)await writeState(root,{...state,checkedAt:Date.now()});
    }
    if(!librariesPresent(root,resolved)){
      if(offline)throw new Error('Библиотеки игры отсутствуют локально и не могут быть загружены в офлайн-режиме. Установите версию один раз в полной версии.');
      progress('Загрузка библиотек и ресурсов игры…');
      await installer.installDependencies(resolved);
    }
    const profile=authorization||offlineAuthorization(username);
    const launchOptions={gamePath:root,resourcePath:root,javaPath:config.javaPath,version:resolved,gameProfile:{name:profile.name,id:profile.uuid.replace(/-/g,'')},accessToken:profile.access_token,userType:profile.meta?.type==='msa'?'msa':'legacy',features:{mmineAuth:{auth_xuid:profile.meta?.xuid||'0',clientid:profile.meta?.clientId||(profile.meta?.type==='msa'?profile.client_token:'0')||'0'}},minMemory:512,maxMemory:Math.round(ram*1024)};
        if(config.jvmArgs.length)launchOptions.extraJVMArgs=config.jvmArgs;
    launchOptions.extraMCArgs=[...config.gameArgs];
    launchOptions.resolution={width:config.width,height:config.height,fullscreen:config.fullscreen};
    if(quickPlay?.type==='legacy'){
      const [ip,port]=quickPlay.identifier.split(':');launchOptions.server={ip,port:Number(port||25565)};
    }else if(quickPlay?.type==='singleplayer') launchOptions.extraMCArgs.push('--quickPlaySingleplayer',quickPlay.identifier);
    progress('Запуск игры…');
    return core.launch(launchOptions);
  }
  return {start};
}
module.exports={createLoaderService,selectNeoForge,javaMajor};
