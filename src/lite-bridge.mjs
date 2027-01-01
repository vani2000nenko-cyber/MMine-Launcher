// Electron is the existing implementation. Android must provide a trusted,
// local-only WebView bridge; this adapter is not a substitute for that backend.
export function createLiteBridge(host) {
  const native=host.AndroidBridge;
  if (!native) return host.mmineLite || null;
  const unsupported=async()=>{throw new Error('Эта функция ещё не подключена в MMine Mobile.');};
  const call=(name,...args)=>{if(typeof native[name]!=='function')throw new Error(`Android: функция ${name} не подключена.`);return native[name](...args)};
  const json=(name,...args)=>{const value=call(name,...args);try{return JSON.parse(value)}catch{throw new Error(`Android: некорректный ответ ${name}.`)}};
  const success=(name,...args)=>{if(call(name,...args)!==true)throw new Error(`Android: не удалось выполнить ${name}.`);return true;};
  const listeners=new Map();
  const old=host.onNativeEvent;
  const dispatch=raw=>{let event=raw;if(typeof raw==='string'){try{event=JSON.parse(raw)}catch{return}}if(!event||typeof event!=='object')return;for(const cb of listeners.get(event.type)||[])cb(event);};
  host.onNativeEvent=raw=>{dispatch(raw);if(typeof old==='function')old(raw)};
  const subscribe=(name,cb)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(cb);return ()=>listeners.get(name)?.delete(cb)};
  const ram=()=>{const mb=Number(call('getDeviceRamMb'));if(!Number.isFinite(mb)||mb<=0)throw new Error('Android: объём памяти неизвестен.');return mb;};
  return {
    platform:'android',
    systemMemory:async()=>ram()*1024**2,
    scanJava:async()=>({java:[],totalMemory:ram()/1024}),
    defaultDirectory:async()=>'android:app-storage',
    versions:async()=>{const v=json('getInstalledVersions');if(!Array.isArray(v))throw Error('Android: список версий недоступен.');return v.map(x=>typeof x==='string'?x:x?.version).filter(x=>typeof x==='string');},
    listMods:async o=>{const value=json('getInstanceMods',o.loader,o.version);if(!Array.isArray(value))throw Error('Android: список модов недоступен.');return value.map(x=>typeof x==='string'?{name:x,enabled:!x.endsWith('.disabled')}:x);},
    toggleMod:async(o,name)=>success('toggleMod',o.loader,o.version,name),
    deleteMod:async(o,name)=>{if(!host.confirm(`Удалить ${name}? Это действие необратимо.`))return false;return success('deleteMod',o.loader,o.version,name);},
    importMods:async o=>{call('importFile','mod',o.loader,o.version);return null;},
    importWorld:async(o,type)=>{if(type!=='zip')throw Error('Android: импорт мира доступен только из ZIP.');call('importFile','world',o.loader,o.version);return null;},
    launch:async o=>{const mb=Number(o.memory)*1024;if(!Number.isFinite(mb)||mb<=0||mb>ram()*.75)throw Error('Память игры превышает 75% физической памяти устройства.');call('launchGame',JSON.stringify({...o,memoryMb:mb}));return true;},
    onProgress:cb=>subscribe('DOWNLOAD_PROGRESS',e=>cb([e.stage,Number.isFinite(e.percent)?`${e.percent}%`:null].filter(Boolean).join(' · '))),
    onCrash:cb=>subscribe('GAME_CRASHED',e=>cb({summary:`Игра завершилась с кодом ${e.exitCode??'?'}`,excerpt:String(e.log||'')})),
    onFileImported:cb=>subscribe('FILE_IMPORTED',cb),
    chooseDirectory:unsupported,chooseSkin:unsupported,chooseJava:unsupported,openInstance:unsupported,
    serverStatus:unsupported,maintenanceStats:unsupported,maintenanceClear:unsupported,exportTemplate:unsupported,importTemplate:unsupported,
    optipackList:async()=>[],installOptiPack:unsupported,optiPackStatus:unsupported,removeOptiPack:unsupported,
    openLog:unsupported,disableCrashMod:unsupported,listWorlds:unsupported,sync:unsupported,
  };
}
