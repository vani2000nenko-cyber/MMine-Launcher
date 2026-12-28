const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const path=require('path');
const fs=require('fs/promises');
const os=require('os');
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
  win=new BrowserWindow({width:950,height:700,minWidth:720,minHeight:500,backgroundColor:'#151914',webPreferences:{preload:path.join(__dirname,'lite-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false}});
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.loadFile(path.join(__dirname,'../dist-lite/lite.html'));
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
ipcMain.handle('lite-versions',async()=>{
  const response=await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('Не удалось загрузить список версий Minecraft.');
  return filterLiteReleases((await response.json()).versions);
});
ipcMain.handle('lite-system-memory',()=>os.totalmem());
ipcMain.handle('lite-default-directory',()=>path.join(app.getPath('appData'),'.mminelauncher'));
ipcMain.handle('lite-directory',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-skin',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PNG',extensions:['png']}]});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('lite-worlds',(_e,o)=>{validate(o);return listWorlds(o)});
ipcMain.handle('lite-import-world',async(_e,o,type)=>{
  validate(o);if(!['folder','zip'].includes(type))throw Error('Неподдерживаемый формат мира.');
  const r=await dialog.showOpenDialog(win,type==='folder'?{properties:['openDirectory']}:{properties:['openFile'],filters:[{name:'ZIP',extensions:['zip']}]});
  return r.canceled?null:importWorld(o,r.filePaths[0],type);
});
ipcMain.handle('lite-launch',async(_e,o)=>{
  const root=validate(o),quickPlay=launchTarget(o);
  if(needsMemoryWarning(o.version,o.memory)){const result=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Запустить'],defaultId:0,cancelId:0,title:'Недостаточно памяти',message:`Для Minecraft ${o.version} выбрано менее 2 ГБ.`,detail:'Современным версиям игры обычно требуется не менее 2 ГБ для Java. Убедитесь, что у компьютера достаточно свободной памяти, или продолжите на свой риск.'});if(result.response!==1)return false;}
  await fs.mkdir(root,{recursive:true});
  if(o.world && !(await listWorlds(o)).includes(o.world))throw Error('Выбранный мир не найден в этой сборке.');
  if(['fabric','neoforge'].includes(o.loader)){
    const service=require('./loaders.cjs').createLoaderService();
    const game=await service.start({root,minecraftVersion:o.version,loader:o.loader,username:o.username,memory:o.memory,quickPlay,progress});
    await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve)});
    let tail='';game.stdout?.on('data',()=>{});game.stderr?.on('data',d=>{tail=(tail+d.toString()).slice(-600)});
    game.once('close',code=>progress(`Игра завершена (код ${code})${code&&tail?': '+tail:''}`));progress('Игра запущена.');return true;
  }
  const {Client}=require('minecraft-launcher-core');
  const {offlineAuthorization}=require('./offline-auth.cjs');
  const forge=o.loader==='forge'?await require('./forge.cjs').prepareForge({directory:root,minecraftVersion:o.version,progress}):undefined;
  const launcher=new Client();
  launcher.on('debug',msg=>{if(!String(msg).includes('Launching with arguments'))progress(msg)});
  launcher.on('progress',p=>progress(`Загрузка ${p.task||''} ${p.total?Math.round(p.current/p.total*100)+'%':''}`));
  launcher.on('close',code=>progress(`Игра завершена (код ${code})`));
  launcher.on('error',error=>progress(`Ошибка: ${error.message}`));
  const game=await launcher.launch({forge,quickPlay,authorization:offlineAuthorization(o.username),root,version:{number:o.version,type:'release'},memory:{max:`${Number(o.memory)}G`,min:'512M'}});
  if(!game)throw Error('Не удалось запустить игру. Проверьте Java и сообщение о запуске.');return true;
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
