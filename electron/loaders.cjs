const {promisify} = require('util');
const {execFile} = require('child_process');
const officialInstaller = require('@xmcl/installer');
const coreLib = require('@xmcl/core');
const {offlineAuthorization} = require('./offline-auth.cjs');
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FABRIC = 'https://meta.fabricmc.net/v2/versions/loader/';
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged';
const MC_VERSION = /^(?:1\.\d{1,2}(?:\.\d{1,2})?|2\d\.\d{1,2}(?:\.\d{1,2})?)$/;
const LOADER_VERSION = /^[0-9]+(?:\.[0-9]+)*$/;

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
  async function json(url, label) {
    const r=await fetchImpl(url,{signal:AbortSignal.timeout(30000)});
    if (!r.ok) throw new Error(`${label}: HTTP ${r.status}.`);
    return r.json();
  }
  async function start({root,minecraftVersion,loader,username,memory,quickPlay,authorization,launchConfig,progress=()=>{}}) {
    if (!['fabric','neoforge'].includes(loader) || !MC_VERSION.test(minecraftVersion)) throw new Error('Загрузчик или версия Minecraft не поддерживаются.');
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username||'')) throw new Error('Некорректный ник.');
    const ram=Number(memory);if(!Number.isFinite(ram)||ram<1||ram>16) throw new Error('Выберите от 1 до 16 ГБ памяти.');
    const config=launchConfig||{javaPath:'java',jvmArgs:[],gameArgs:[],width:854,height:480,fullscreen:false};
    progress('Проверка Java и выбор загрузчика…');
    let output;try{const result=await execute(config.javaPath,['-version'],{timeout:15000,windowsHide:true});output=(result.stderr||'')+' '+(result.stdout||'')}catch(e){throw new Error('Java не найдена. Установите подходящую версию Java и добавьте её в PATH.');}
    const major=javaMajor(output);if(!major)throw new Error('Не удалось определить версию Java.');
    const manifest=await json(MANIFEST,'Не удалось получить список версий Minecraft');
    const mc=Array.isArray(manifest.versions) && manifest.versions.find(v=>v.id===minecraftVersion && v.type==='release');
    if(!mc)throw new Error(`Релиз Minecraft ${minecraftVersion} не найден.`);
    let url;try{url=new URL(mc.url)}catch{throw new Error('Некорректная ссылка в каталоге Minecraft.');}
    if(url.protocol!=='https:' || !['piston-meta.mojang.com','launchermeta.mojang.com'].includes(url.hostname)) throw new Error('Недопустимый адрес версии Minecraft.');
    let selected;
    if(loader==='fabric'){
      const versions=await json(FABRIC+encodeURIComponent(minecraftVersion),'Не удалось получить версии Fabric');
      const available=Array.isArray(versions) ? versions.filter(x=>x?.loader?.version && LOADER_VERSION.test(x.loader.version)) : [];
      selected=available.find(x=>x.loader.stable===true)||available[0];
      if(!selected)throw new Error(`Fabric для Minecraft ${minecraftVersion} не найден.`);
      selected={version:selected.loader.version};
    }else{
      const project=minecraftVersion==='1.20.1'?'forge':'neoforge';
      const response=await fetchImpl(`${NEO_MAVEN}/${project}/maven-metadata.xml`,{signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw new Error(`Не удалось получить версии NeoForge: HTTP ${response.status}.`);
      selected=selectNeoForge(minecraftVersion,await response.text());
    }
    progress(`Загрузка Minecraft ${minecraftVersion}…`);
    const base=await installer.installVersion({id:mc.id,url:mc.url},root);
    const required=base.javaVersion?.majorVersion;
    if(required && major<required)throw new Error(`Для Minecraft ${minecraftVersion} нужна Java ${required} или новее. Найдена Java ${major}.`);
    progress(`Установка ${loader==='fabric'?'Fabric':'NeoForge'} ${selected.version}…`);
    const id=loader==='fabric'
      ? await installer.installFabric({minecraftVersion,version:selected.version,minecraft:root,side:'client'})
      : await installer.installNeoForged(selected.project,selected.version,root,{side:'client',java:config.javaPath});
    progress('Загрузка библиотек и ресурсов игры…');
    const resolved=await core.Version.parse(root,id);
    if(loader==='fabric' && (!resolved || resolved.id!==id || !/^net\.fabricmc\.loader\.(?:impl\.)?launch\.knot\.KnotClient$/.test(resolved.mainClass||'')))throw Error('Профиль Fabric повреждён или не содержит точку входа KnotClient. Запуск Vanilla отменён.');
    await installer.installDependencies(resolved);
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
