const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron');
const path=require('path');
const fs=require('fs/promises');
const os=require('os');
const {promisify}=require('util');
const {execFile}=require('child_process');
const {launchSettings,discoverJava,probeJava}=require('./performance.cjs');
const {inspectMods}=require('./preflight.cjs');
const {diagnoseCrash,disableMod}=require('./crash-diagnostics.cjs');
const mods=require('./lite-mods.cjs');
const maintenance=require('./lite-maintenance.cjs');
const {checkCore}=require('./lite-integrity.cjs');
const {clean}=require('./lite-share.cjs');
const {validName,rootFor}=require('./instance-safety.cjs');
const {isLiteVersion,LITE_FALLBACK_VERSIONS,needsMemoryWarning}=require('./lite-versions.cjs');
const {instancePath,listWorlds,importWorld,launchTarget}=require('./instances.cjs');
const {createPluginService,defaultPluginsDirectory}=require('./plugins.cjs');
const {createUpdateChecker}=require('./update-check.cjs');
app.setName('MMine Launcher Lite');
app.setPath('userData',path.join(app.getPath('appData'),'MMine Launcher Lite'));
let win;
const progress=message=>{if(win&&!win.isDestroyed())win.webContents.send('lite-progress',String(message));};
// Lite never checks for updates on its own: the manual button in settings is
// the only network request Lite makes, and only when the user presses it.
let updater=null;
function getUpdater(){return updater ||= createUpdateChecker({currentVersion:app.getVersion(),cacheFile:path.join(app.getPath('userData'),'update-check.json')});}
let plugins=null;
function getPlugins(){
  return plugins ||= createPluginService({
    configDirectory:app.getPath('userData'),
    defaultDirectory:defaultPluginsDirectory({isPackaged:app.isPackaged,execPath:process.execPath,projectRoot:path.join(__dirname,'..'),configDirectory:app.getPath('userData')}),
    notify:({title,text})=>progress(`Плагин: ${title}: ${text}`),
    onLog:(id,message)=>console.log(`[plugin:${id}] ${message}`)
  });
}
function validate(o){
  if(!o||!isLiteVersion(o.version))throw Error('Lite поддерживает только релизы Minecraft 1.7 и новее.');
  if(!['vanilla','forge','fabric','neoforge'].includes(o.loader))throw Error('Этот загрузчик не поддерживается.');
  if(!/^[a-zA-Z0-9_]{3,16}$/.test(o.username||''))throw Error('Ник: от 3 до 16 латинских букв, цифр или символов _.');
  if(!Number.isInteger(Number(o.memory))||Number(o.memory)<1||Number(o.memory)>8)throw Error('Выберите от 1 до 8 ГБ памяти.');
  return instancePath(o);
}
app.whenReady().then(async()=>{
  // Window first: plugin loading must never delay or prevent the Lite
  // window from appearing (same failure mode the full edition had).
  win=new BrowserWindow({width:950,height:700,minWidth:720,minHeight:500,backgroundColor:'#151914',show:false,paintWhenInitiallyHidden:false,webPreferences:{preload:path.join(__dirname,'lite-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false}});
  const showOnce=()=>{if(win&&!win.isDestroyed()&&!win.isVisible())win.show();};
  win.once('ready-to-show',showOnce);
  win.webContents.once('did-finish-load',showOnce);
  setTimeout(showOnce,3000).unref?.();
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.loadFile(path.join(__dirname,'../dist-lite/lite.html')).catch(e=>console.log(`[window] load failed: ${e.message}`));
  await getPlugins().init().catch(e=>console.log(`[plugins] ${e.message}`));
  await getPlugins().emit('app:ready',{edition:'lite',pluginsDir:getPlugins().status().directory}).catch(()=>{});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
// Fully offline: the bundled list is combined with versions already
// installed locally, if any. No manifest requests are made.
ipcMain.handle('lite-versions',async()=>{
  const local=new Set(LITE_FALLBACK_VERSIONS);
  try{
    const base=path.join(app.getPath('appData'),'.mminelauncher','versions');
    for(const name of await fs.readdir(base).catch(()=>[]))if(isLiteVersion(name))local.add(name);
  }catch{}
  return [...local].filter(isLiteVersion);
});
ipcMain.handle('lite-system-memory',()=>os.totalmem());
ipcMain.handle('lite-default-directory',()=>path.join(app.getPath('appData'),'.mminelauncher'));
ipcMain.handle('lite-directory',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-check-update',async()=>getUpdater().checkNow());
ipcMain.handle('lite-open-external',async(_e,rawUrl)=>{let url;try{url=new URL(String(rawUrl||''))}catch{throw Error('Некорректная ссылка.')}if(url.protocol!=='https:'||!(url.hostname==='github.com'||url.hostname.endsWith('.github.com')))throw Error('Открывать можно только ссылки на github.com.');await shell.openExternal(url.href);return true});
ipcMain.handle('lite-plugins-list',async()=>{await getPlugins().init();return getPlugins().status();});
ipcMain.handle('lite-plugins-reload',async()=>getPlugins().reload());
ipcMain.handle('lite-plugins-set-directory',async()=>{
  await getPlugins().init();
  const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory'],defaultPath:getPlugins().status().directory,title:'Папка с плагинами'});
  if(r.canceled)return{cancelled:true,...getPlugins().status()};
  return{cancelled:false,...(await getPlugins().setDirectory(r.filePaths[0]))};
});
ipcMain.handle('lite-plugins-open-directory',async()=>{await getPlugins().init();const dir=getPlugins().status().directory;await fs.mkdir(dir,{recursive:true});const err=await shell.openPath(dir);if(err)throw Error(err);return true});
ipcMain.handle('lite-skin',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PNG',extensions:['png']}]});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-java-scan',()=>discoverJava());
ipcMain.handle('lite-java-choose',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:process.platform==='win32'?[{name:'Java',extensions:['exe']}]:[{name:'Все файлы',extensions:['*']}]});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-open-instance',async(_e,o)=>{const root=validate(o);await fs.mkdir(root,{recursive:true});const safe=await rootFor(o);const err=await shell.openPath(safe);if(err)throw Error(err);return true});
ipcMain.handle('lite-mod-list',async(_e,o)=>{validate(o);await fs.mkdir(o.directory,{recursive:true});return mods.list(o)});
ipcMain.handle('lite-mod-import',async(_e,o)=>{validate(o);const r=await dialog.showOpenDialog(win,{properties:['openFile','multiSelections'],filters:[{name:'Java моды',extensions:['jar']}]});if(r.canceled)return null;const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Импортировать'],defaultId:0,cancelId:0,title:'Импорт модов',message:'Импортировать выбранные JAR?',detail:'Моды содержат исполняемый код. Используйте только доверенные файлы.'});if(c.response!==1)return null;await fs.mkdir(o.directory,{recursive:true});return mods.importMods(o,r.filePaths)});
ipcMain.handle('lite-mod-toggle',async(_e,{options,name})=>{validate(options);await mods.toggle(options,name);return true});
ipcMain.handle('lite-mod-delete',async(_e,{options,name})=>{validate(options);if(!mods.validMod(name))throw Error('Недопустимое имя мода.');const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Удалить'],defaultId:0,cancelId:0,title:'Удаление мода',message:`Удалить ${name}?`,detail:'Удаление необратимо.'});if(c.response!==1)return false;await mods.remove(options,name);return true});
ipcMain.handle('lite-maintenance-stats',async(_e,o)=>{validate(o);await fs.mkdir(o.directory,{recursive:true});return maintenance.stats(o)});
ipcMain.handle('lite-maintenance-clear',async(_e,{options,kind})=>{validate(options);if(!['libraries','logs','crashes'].includes(kind))throw Error('Неизвестная категория.');const c=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Удалить'],defaultId:0,cancelId:0,title:'Очистка',message:`Очистить ${kind}?`,detail:'Lite работает полностью офлайн: удалённые библиотеки придётся восстановить из полной версии. Журналы и отчёты удалить нельзя отменить. Не очищайте во время игры.'});if(c.response!==1)return null;return maintenance.clear(options,kind)});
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
  const launchContext={edition:'lite',version:o.version,loader:o.loader,username:o.username,memory:Number(o.memory),server:o.server||undefined,world:o.world||undefined};
  await getPlugins().emit('launch:before',launchContext);
  const onCrash=code=>{if(code&&win&&!win.isDestroyed())diagnoseCrash(root,started).then(d=>{if(win&&!win.isDestroyed())win.webContents.send('lite-crash',{...d,options})}).catch(()=>{})};
  const afterSpawn=()=>{if(!win||win.isDestroyed())return;if(config.afterLaunch==='minimize')win.minimize();else if(config.afterLaunch==='close')app.quit()};
  if(o.world && !(await listWorlds(o)).includes(o.world))throw Error('Выбранный мир не найден в этой сборке.');
  if(['fabric','neoforge'].includes(o.loader)){
    const service=require('./loaders.cjs').createLoaderService();
    let game;
    try{
      game=await service.start({root,minecraftVersion:o.version,loader:o.loader,username:o.username,memory:o.memory,quickPlay,launchConfig:config,progress,offline:true});
      await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve)});
    }catch(e){await getPlugins().emit('launch:after',{...launchContext,ok:false,error:String(e?.message||e)});throw e;}
    let tail='';game.stdout?.on('data',d=>progress(String(d).slice(-1200)));game.stderr?.on('data',d=>{tail=(tail+d.toString()).slice(-600);progress(String(d).slice(-1200))});
    game.once('close',code=>{onCrash(code);progress(`Игра завершена (код ${code})${code&&tail?': '+tail:''}`)});progress('Игра запущена.');afterSpawn();await getPlugins().emit('launch:after',{...launchContext,ok:true});return true;
  }
  const versionDir=path.join(root,'versions',o.version);
  const installed=await Promise.all([fs.stat(path.join(versionDir,`${o.version}.json`)),fs.stat(path.join(versionDir,`${o.version}.jar`))]).then(()=>true).catch(()=>false);
  if(!installed)throw Error('Версия игры не установлена локально. Lite работает полностью офлайн: установите версию один раз в полной версии, затем запускайте офлайн.');
  const {Client}=require('minecraft-launcher-core');
  const {offlineAuthorization}=require('./offline-auth.cjs');
  const forge=o.loader==='forge'?await require('./forge.cjs').prepareForge({directory:root,minecraftVersion:o.version,progress,offline:true}):undefined;
  const launcher=new Client();
  launcher.on('debug',msg=>{if(!String(msg).includes('Launching with arguments'))progress(msg)});
  launcher.on('data',msg=>progress(String(msg).slice(-1200)));
  launcher.on('progress',p=>progress(`Загрузка ${p.task||''} ${p.total?Math.round(p.current/p.total*100)+'%':''}`));
  launcher.on('close',code=>{onCrash(code);progress(`Игра завершена (код ${code})`)});
  launcher.on('error',error=>progress(`Ошибка: ${error.message}`));
  let game;
  try{
    game=await launcher.launch({forge,quickPlay,authorization:offlineAuthorization(o.username),root,javaPath:config.javaPath,customArgs:config.jvmArgs,customLaunchArgs:config.gameArgs,window:{width:config.width,height:config.height,fullscreen:config.fullscreen},version:{number:o.version,type:'release'},memory:{max:`${Number(o.memory)}G`,min:'512M'}});
    if(!game)throw Error('Не удалось запустить игру. Проверьте Java и сообщение о запуске.');
    await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve)});
  }catch(e){await getPlugins().emit('launch:after',{...launchContext,ok:false,error:String(e?.message||e)});throw e;}
  progress('Игра запущена.');afterSpawn();await getPlugins().emit('launch:after',{...launchContext,ok:true});return true;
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
