const {app,BrowserWindow,ipcMain,dialog,shell,safeStorage}=require('electron');
const path=require('path');
const fs=require('fs/promises');
const os=require('os');
const {promisify}=require('util');
const {execFile}=require('child_process');
const {launchSettings,discoverJava}=require('./performance.cjs');
const {inspectMods}=require('./preflight.cjs');
const {diagnoseCrash,disableMod}=require('./crash-diagnostics.cjs');
const mods=require('./lite-mods.cjs');
const maintenance=require('./lite-maintenance.cjs');
const {checkCore}=require('./lite-integrity.cjs');
const {serverStatus}=require('./server-status.cjs');
const {clean}=require('./lite-share.cjs');
const {validName,rootFor}=require('./instance-safety.cjs');
const {isLiteVersion,filterLiteReleases,needsMemoryWarning}=require('./lite-versions.cjs');
const {instancePath,listWorlds,importWorld,launchTarget}=require('./instances.cjs');
app.setName('MMine Launcher Lite');
app.setPath('userData',path.join(app.getPath('appData'),'MMine Launcher Lite'));
let win;
const progress=message=>{if(win&&!win.isDestroyed())win.webContents.send('lite-progress',String(message));};
function validate(o){
  if(!o||!isLiteVersion(o.version))throw Error('Lite поддерживает только релизы Minecraft 1.7 и новее.');
  if(!['vanilla','forge','fabric','neoforge'].includes(o.loader))throw Error('Этот загрузчик не поддерживается.');
  if(!/^[a-zA-Z0-9_]{3,16}$/.test(o.username||''))throw Error('Ник: от 3 до 16 латинских букв, цифр или символов _.');
  if(!Number.isInteger(Number(o.memory))||Number(o.memory)<1||Number(o.memory)>8)throw Error('Выберите от 1 до 8 ГБ памяти.');
  return instancePath(o);
}
app.whenReady().then(()=>{
  win=new BrowserWindow({width:950,height:700,minWidth:720,minHeight:500,backgroundColor:'#151914',show:false,paintWhenInitiallyHidden:false,webPreferences:{preload:path.join(__dirname,'lite-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false}});
  win.once('ready-to-show',()=>win.show());
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.loadFile(path.join(__dirname,'../dist-lite/lite.html'));
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
let liteVersionsCache=null;
ipcMain.handle('lite-versions',async()=>{
  if(liteVersionsCache&&Date.now()-liteVersionsCache.at<3600e3)return liteVersionsCache.list;
  try{
    const response=await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',{signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('Не удалось загрузить список версий Minecraft.');
    const list=filterLiteReleases((await response.json()).versions);
    liteVersionsCache={at:Date.now(),list};
    return list;
  }catch(error){if(liteVersionsCache)return liteVersionsCache.list;throw error}
});
ipcMain.handle('lite-system-memory',()=>os.totalmem());
ipcMain.handle('lite-default-directory',()=>path.join(app.getPath('appData'),'.mminelauncher'));
ipcMain.handle('lite-directory',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-skin',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PNG',extensions:['png']}]});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-java-scan',()=>discoverJava());
ipcMain.handle('lite-java-choose',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:process.platform==='win32'?[{name:'Java',extensions:['exe']}]:[{name:'Все файлы',extensions:['*']}]});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-open-instance',async(_e,o)=>{const root=validate(o);await fs.mkdir(root,{recursive:true});const safe=await rootFor(o);const err=await shell.openPath(safe);if(err)throw Error(err);return true});
ipcMain.handle('lite-mod-list',async(_e,o)=>{validate(o);await fs.mkdir(o.directory,{recursive:true});return mods.list(o)});
ipcMain.handle('lite-mod-import',async(_e,o)=>{validate(o);const r=await dialog.showOpenDialog(win,{properties:['openFile','multiSelections'],filters:[{name:'Java моды',extensions:['jar']}]});if(r.canceled)return null;const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Импортировать'],defaultId:0,cancelId:0,title:'Импорт модов',message:'Импортировать выбранные JAR?',detail:'Моды содержат исполняемый код. Используйте только доверенные файлы.'});if(c.response!==1)return null;await fs.mkdir(o.directory,{recursive:true});return mods.importMods(o,r.filePaths)});
ipcMain.handle('lite-mod-toggle',async(_e,{options,name})=>{validate(options);await mods.toggle(options,name);return true});
ipcMain.handle('lite-mod-delete',async(_e,{options,name})=>{validate(options);if(!mods.validMod(name))throw Error('Недопустимое имя мода.');const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Удалить'],defaultId:0,cancelId:0,title:'Удаление мода',message:`Удалить ${name}?`,detail:'Удаление необратимо.'});if(c.response!==1)return false;await mods.remove(options,name);return true});
ipcMain.handle('lite-server-status',(_e,address)=>serverStatus(address));
async function litePackRoot(o){validate(o);if(!['fabric','forge','neoforge'].includes(o.loader))throw Error('Пакеты доступны для загрузчиков Fabric, Forge и NeoForge.');return rootFor(o);}
ipcMain.handle('lite-optipack-list',(_e,loader)=>liteOptipacks.listPacks(loader));
ipcMain.handle('lite-optipack-install',async(_e,{options,packId})=>{
  const root=await litePackRoot(options);
  if(litePackInstalls.has(root))throw Error('Установка пакета в эту сборку уже выполняется.');
  const titles={optimization:'готовый оптимизационный',server:'серверный (e4mc + OfflineLAN)'};
  if(!titles[packId])throw Error('Неизвестный пакет.');
  const c=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Установить'],defaultId:0,cancelId:0,title:'Готовый пакет',message:`Установить ${titles[packId]} пакет в ${options.loader} ${options.version}?`,detail:'Файлы скачиваются с Modrinth и проверяются по SHA-512. Существующие отличающиеся файлы не перезаписываются; моды без совместимой сборки для этой версии пропускаются.'});
  if(c.response!==1)return {cancelled:true,results:[]};
  litePackInstalls.add(root);
  try{return {cancelled:false,...(await liteOptipacks.installPack({root,packId,loader:options.loader,version:options.version,progress}))};}finally{litePackInstalls.delete(root);}
});
ipcMain.handle('lite-optipack-status',async(_e,{options,packId})=>{if(!['optimization','server'].includes(packId))throw Error('Неизвестный пакет.');return liteOptipacks.packStatus({root:await litePackRoot(options),packId});});
ipcMain.handle('lite-optipack-remove',async(_e,{options,packId})=>{
  if(typeof packId!=='string'||!packId)throw Error('Неизвестный пакет.');
  const root=await litePackRoot(options);
  const status=await liteOptipacks.packStatus({root,packId});
  if(!status.entries.length)return {removed:[],missing:[]};
  const files=status.entries.flatMap(e=>e.files);
  const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Удалить файлы пакета'],defaultId:0,cancelId:0,title:'Удаление пакета',message:`Удалить ${files.length} файлов пакета из этой сборки?`,detail:files.join('\n')});
  if(c.response!==1)return {cancelled:true,removed:[],missing:[]};
  return liteOptipacks.removePack({root,packId});
});
ipcMain.handle('lite-maintenance-stats',async(_e,o)=>{validate(o);await fs.mkdir(o.directory,{recursive:true});return maintenance.stats(o)});
ipcMain.handle('lite-maintenance-clear',async(_e,{options,kind})=>{validate(options);if(!['libraries','logs','crashes'].includes(kind))throw Error('Неизвестная категория.');const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Удалить'],defaultId:0,cancelId:0,title:'Очистка',message:`Очистить ${kind}?`,detail:'Библиотеки потребуется скачать заново. Журналы и отчёты удалить нельзя отменить. Не очищайте во время игры.'});if(c.response!==1)return null;return maintenance.clear(options,kind)});
ipcMain.handle('lite-export',async(_e,t)=>{const template=clean(t);const r=await dialog.showSaveDialog(win,{defaultPath:'mmine-lite-template.json',filters:[{name:'JSON',extensions:['json']}]});if(r.canceled||!r.filePath)return false;await fs.writeFile(r.filePath,JSON.stringify({format:'mmine-lite-template',version:1,template},null,2));return true});
ipcMain.handle('lite-import',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});if(r.canceled)return null;const stat=await fs.stat(r.filePaths[0]);if(stat.size>256*1024)throw Error('Файл шаблона слишком большой.');const j=JSON.parse(await fs.readFile(r.filePaths[0],'utf8'));if(j.format!=='mmine-lite-template'||j.version!==1)throw Error('Неподдерживаемый формат.');const t=clean(j.template);if(t.launchOverrides?.jvmArgs){const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Без JVM','Импортировать'],defaultId:0,cancelId:0,title:'Параметры Java',message:'Пользовательские JVM-аргументы могут запустить сторонний код.',detail:t.launchOverrides.jvmArgs});if(c.response===0)return null;if(c.response===1)delete t.launchOverrides;}return t});
ipcMain.handle('lite-open-log',async(_e,{options,source})=>{validate(options);if(!validName(source)||!(source==='latest.log'||/^crash-.*\.txt$/.test(source)))throw Error('Недопустимый журнал.');const root=await rootFor(options),dir=path.join(root,source==='latest.log'?'logs':'crash-reports'),d=await fs.lstat(dir);if(!d.isDirectory()||d.isSymbolicLink())throw Error('Недопустимый каталог.');const file=path.join(dir,source),st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink())throw Error('Журнал недоступен.');const result=await shell.openPath(file);if(result)throw Error(result);return true});
ipcMain.handle('lite-disable-crash-mod',async(_e,{options,name})=>{validate(options);if(!mods.validMod(name)||!/\.jar$/i.test(name))throw Error('Недопустимый мод.');const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Отключить'],defaultId:0,cancelId:0,title:'Отключить мод?',message:`Отключить ${name}?`,detail:'Причина вылета определяется приблизительно.'});if(c.response!==1)return false;await disableMod(options,name);return true});
ipcMain.handle('lite-worlds',(_e,o)=>{validate(o);return listWorlds(o)});
ipcMain.handle('lite-import-world',async(_e,o,type)=>{
  validate(o);if(!['folder','zip'].includes(type))throw Error('Неподдерживаемый формат мира.');
  const r=await dialog.showOpenDialog(win,type==='folder'?{properties:['openDirectory']}:{properties:['openFile'],filters:[{name:'ZIP',extensions:['zip']}]});
  return r.canceled?null:importWorld(o,r.filePaths[0],type);
});
ipcMain.handle('lite-launch',async(_e,o)=>{
  validate(o);const quickPlay=launchTarget(o),config=launchSettings(o.launchSettings);
  progress('Проверка файлов сборки…');
  if(needsMemoryWarning(o.version,o.memory)){const result=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Запустить'],defaultId:0,cancelId:0,title:'Недостаточно памяти',message:`Для Minecraft ${o.version} выбрано менее 2 ГБ.`,detail:'Современным версиям игры обычно требуется не менее 2 ГБ для Java. Убедитесь, что у компьютера достаточно свободной памяти, или продолжите на свой риск.'});if(result.response!==1)return false;}
  await fs.mkdir(o.directory,{recursive:true});
  const root=await rootFor(o);
  const preflight=await inspectMods(o);
  if(o.launchSettings?.verifyCore!==false){const result=await checkCore(root,o.version);if(result.status==='mismatch')preflight.warnings.push('Контрольная сумма установленного ядра не совпадает с локальными метаданными. Сделайте резервную копию и переустановите версию.');else if(result.status==='ok')progress('Ядро игры: локальная контрольная сумма совпадает.');else progress('Ядро ещё не установлено или метаданные не содержат контрольной суммы.');}
  const foundJava=await probeJava(config.javaPath);
  const parts=o.version.split('.').map(Number);const required=parts[0]>=26?25:parts[0]===1&&parts[1]>=20&&(parts[1]>20||(parts[2]||0)>=5)?21:parts[0]===1&&parts[1]>=17?17:8;
  if(foundJava===null)preflight.warnings.push('Не удалось проверить Java. Установите подходящую версию или выберите её в настройках.');
  else if(foundJava<required)preflight.warnings.push(`Найдена Java ${foundJava}, ориентировочно требуется Java ${required} или новее. Точные требования зависят от игры и загрузчика.`);
  if(preflight.warnings.length){const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['Исправить','Всё равно запустить'],defaultId:0,cancelId:0,title:'Проверка модов',message:'Обнаружены возможные проблемы',detail:preflight.warnings.slice(0,20).join('\n')+'\n\nПроверка приблизительная.'});if(answer.response!==1)return false;}
  const started=Date.now();
  const options={directory:o.directory,loader:o.loader,version:o.version,username:o.username,memory:o.memory};
  const onCrash=code=>{if(code&&win&&!win.isDestroyed())diagnoseCrash(root,started).then(d=>{if(win&&!win.isDestroyed())win.webContents.send('lite-crash',{...d,options})}).catch(()=>{})};
  const afterSpawn=()=>{if(!win||win.isDestroyed())return;if(config.afterLaunch==='minimize')win.minimize();else if(config.afterLaunch==='close')app.quit()};
  if(o.world && !(await listWorlds(o)).includes(o.world))throw Error('Выбранный мир не найден в этой сборке.');
  if(['fabric','neoforge'].includes(o.loader)){
    const service=require('./loaders.cjs').createLoaderService();
    const game=await service.start({root,minecraftVersion:o.version,loader:o.loader,username:o.username,memory:o.memory,quickPlay,launchConfig:config,progress});
    await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve)});
    let tail='';game.stdout?.on('data',d=>progress(String(d).slice(-1200)));game.stderr?.on('data',d=>{tail=(tail+d.toString()).slice(-600);progress(String(d).slice(-1200))});
    game.once('close',code=>{onCrash(code);progress(`Игра завершена (код ${code})${code&&tail?': '+tail:''}`)});progress('Игра запущена.');afterSpawn();return true;
  }
  const {Client}=require('minecraft-launcher-core');
  const {offlineAuthorization}=require('./offline-auth.cjs');
  const forge=o.loader==='forge'?await require('./forge.cjs').prepareForge({directory:root,minecraftVersion:o.version,progress}):undefined;
  const launcher=new Client();
  launcher.on('debug',msg=>{if(!String(msg).includes('Launching with arguments'))progress(msg)});
  launcher.on('data',msg=>progress(String(msg).slice(-1200)));
  launcher.on('progress',p=>progress(`Загрузка ${p.task||''} ${p.total?Math.round(p.current/p.total*100)+'%':''}`));
  launcher.on('close',code=>{onCrash(code);progress(`Игра завершена (код ${code})`)});
  launcher.on('error',error=>progress(`Ошибка: ${error.message}`));
  const game=await launcher.launch({forge,quickPlay,authorization:offlineAuthorization(o.username),root,javaPath:config.javaPath,customArgs:config.jvmArgs,customLaunchArgs:config.gameArgs,window:{width:config.width,height:config.height,fullscreen:config.fullscreen},version:{number:o.version,type:'release'},memory:{max:`${Number(o.memory)}G`,min:'512M'}});
  if(!game)throw Error('Не удалось запустить игру. Проверьте Java и сообщение о запуске.');await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve)});progress('Игра запущена.');afterSpawn();return true;
});
ipcMain.handle('lite-sync',async(_e,{source,destination,items,loader,version,username,memory})=>{
  const from=path.resolve(validate({directory:source,loader,version,username,memory}));
  if(typeof destination!=='string'||!destination||!Array.isArray(items))throw Error('Выберите папку назначения.');
  const to=path.resolve(destination);
  if(from===to||to.startsWith(from+path.sep)||from.startsWith(to+path.sep))throw Error('Выберите отдельную папку назначения.');
  const confirm=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Копировать'],defaultId:0,cancelId:0,title:'Перенос данных',message:'Скопировать выбранные данные в указанную папку?',detail:'Файлы в папке назначения могут быть перезаписаны. Перед продолжением сделайте резервную копию.'});
  if(confirm.response!==1)return false;
  for(const name of ['options.txt','servers.dat','saves'].filter(x=>items.includes(x))){try{await fs.cp(path.join(from,name),path.join(to,name),{recursive:true,force:true})}catch(e){if(e.code!=='ENOENT')throw e}}
  return true;
});
let liteCurseforge=null;
function getLiteCurseForge(){return liteCurseforge ||= require('./curseforge.cjs').createCurseForgeService({directory:app.getPath('userData'),safeStorage});}
ipcMain.handle('lite-curseforge-status',()=>getLiteCurseForge().status());
ipcMain.handle('lite-curseforge-save-key',(_e,key)=>getLiteCurseForge().saveKey(key));
ipcMain.handle('lite-curseforge-clear-key',()=>getLiteCurseForge().clearKey());
ipcMain.handle('lite-curseforge-search',(_e,query)=>getLiteCurseForge().search(query||{}));
ipcMain.handle('lite-curseforge-files',(_e,modId)=>getLiteCurseForge().files(modId));
ipcMain.handle('lite-curseforge-install',async(_e,{options,kind,modId,fileId,name})=>{
  validate(options);
  const root=await rootFor(options);
  const titles={mods:'мод',resourcepacks:'ресурспак',shaders:'шейдер',worlds:'мир',modpacks:'сборку модов'};
  if(!titles[kind])throw Error('Неизвестный тип контента CurseForge.');
  const guard=`cf:${root}|${modId}|${fileId}`;
  if(litePackInstalls.has(guard))throw Error('Установка этого файла уже выполняется.');
  const c=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Установить'],defaultId:0,cancelId:0,title:'CurseForge',message:`Установить ${titles[kind]} в ${options.loader} ${options.version}?`,detail:`${String(name||modId).slice(0,120)}\n\nФайл скачивается с CurseForge и проверяется по контрольной сумме.`});
  if(c.response!==1)return{cancelled:true};
  litePackInstalls.add(guard);
  try{return await getLiteCurseForge().install({root,kind,loader:options.loader,modId,fileId,progress});}finally{litePackInstalls.delete(guard);}
});
