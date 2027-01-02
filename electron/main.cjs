const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, safeStorage, nativeImage, nativeTheme } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs/promises');
const {edition, isWin11Edition, isWindows11, windowsBuild} = require('./edition.cjs');
const {createOptiPackService} = require('./optipacks.cjs');
const {offlineAuthorization} = require('./offline-auth.cjs');
const {launchSettings,discoverJava} = require('./performance.cjs');
const {inspectMods} = require('./preflight.cjs');
const {diagnoseCrash,disableMod} = require('./crash-diagnostics.cjs');
const share = require('./template-share.cjs');
const {verifyMods} = require('./mod-integrity.cjs');
const {serverStatus} = require('./server-status.cjs');
const cache = require('./cache-maintenance.cjs');
const { prepareForge } = require('./forge.cjs');
const { instancePath, listWorlds, importWorld, launchTarget } = require('./instances.cjs');
const {browserUrl,TEMPLATES} = require('./browser.cjs');
const fileManager = require('./file-manager.cjs');
const {createModrinthService} = require('./modrinth.cjs');
const modrinth = createModrinthService();
const optipacks = createOptiPackService({modrinth});
const modInstalls = new Set();
const packInstalls = new Set();
const {createAssistantService} = require('./assistant.cjs');
const {createPluginService, defaultPluginsDirectory} = require('./plugins.cjs');
const {createUpdateChecker} = require('./update-check.cjs');
// Heavy modules (MSAL, XMCL, Minecraft launcher core) are loaded lazily on
// first use, so the launcher window opens noticeably faster.
let microsoft = null, moddedLauncher = null;
function getMicrosoft() { return microsoft ||= require('./microsoft-auth.cjs').createMicrosoftAuth(); }
function getModdedLauncher() { return moddedLauncher ||= require('./loaders.cjs').createLoaderService(); }
let win;
let assistant;
function getAssistant() { return assistant ||= createAssistantService({directory:app.getPath('userData'),safeStorage}); }
let updater = null;
function getUpdater() {
  return updater ||= createUpdateChecker({currentVersion: app.getVersion(), cacheFile: path.join(app.getPath('userData'), 'update-check.json')});
}
let plugins = null;
function getPlugins() {
  return plugins ||= createPluginService({
    configDirectory: app.getPath('userData'),
    defaultDirectory: defaultPluginsDirectory({isPackaged: app.isPackaged, execPath: process.execPath, projectRoot: path.join(__dirname, '..'), configDirectory: app.getPath('userData')}),
    notify: ({title, text}) => { if (win && !win.isDestroyed()) win.webContents.send('plugin-notify', {title, text}); },
    onLog: (id, message) => console.log(`[plugin:${id}] ${message}`)
  });
}
function createWindow() {
  const win11 = isWin11Edition() && process.platform === 'win32';
  const dark = nativeTheme.shouldUseDarkColors;
  const options = { width: 1440, height: 900, minWidth: 1000, minHeight: 700, backgroundColor: win11 && !dark ? '#eef1ea' : '#101210', show: false, paintWhenInitiallyHidden: false, autoHideMenuBar: win11, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false } };
  if (win11) {
    // Windows 11 styling: transparent Mica/Acrylic title bar with overlay
    // caption buttons. Falls back gracefully on older Windows builds.
    options.titleBarStyle = 'hidden';
    options.titleBarOverlay = { color: '#00000000', symbolColor: dark ? '#e9eee9' : '#1c2b1c', height: 40 };
    const build = windowsBuild();
    // Mica exists only on real Windows 11. Acrylic on Windows 10 could make
    // the window invisible in some Electron/driver combinations, so the
    // Win11 edition on Windows 10 just uses the hidden title bar styling.
    if (build >= 22000) options.backgroundMaterial = 'mica';
  }
  try {
    win = new BrowserWindow(options);
  } catch (e) {
    console.log(`[window] styled window failed (${e.message}), retrying plain`);
    const plain = { width: 1440, height: 900, minWidth: 1000, minHeight: 700, backgroundColor: '#101210', show: false, paintWhenInitiallyHidden: false, webPreferences: options.webPreferences };
    win = new BrowserWindow(plain);
  }
  const showOnce = () => { if (win && !win.isDestroyed() && !win.isVisible()) win.show(); };
  win.once('ready-to-show', showOnce);
  win.webContents.once('did-finish-load', showOnce);
  setTimeout(showOnce, 3000).unref?.();
  if (win11) {
    const syncOverlay = () => { try { win.setTitleBarOverlay({color:'#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e9eee9' : '#1c2b1c', height: 40}); } catch {} };
    nativeTheme.on('updated', syncOverlay);
    win.on('closed', () => nativeTheme.removeListener('updated', syncOverlay));
  }
  win.loadFile(path.join(__dirname, '../dist/index.html')).catch(e => console.log(`[window] load failed: ${e.message}`));
  win.webContents.setWindowOpenHandler(({url}) => { if (url.startsWith('https://modrinth.com/')) shell.openExternal(url); return {action:'deny'}; });
}
let singleInstanceBlocked = false;
if (isWin11Edition()) {
  if (!app.requestSingleInstanceLock()) { singleInstanceBlocked = true; app.quit(); }
  else app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); if (!win.isVisible()) win.show(); win.focus(); } });
}
app.whenReady().then(async () => {
  if (singleInstanceBlocked) return;
  // Window first: plugin loading (or a misbehaving plugin) must never be
  // able to delay or prevent the launcher window from appearing.
  createWindow();
  await getPlugins().init().catch(e => console.log(`[plugins] ${e.message}`));
  await getPlugins().emit('app:ready', {edition: 'full', pluginsDir: getPlugins().status().directory}).catch(() => {});
  // Automatic update check on startup (cached for a day). The banner is
  // driven by getUpdateStatus() on the renderer side, so no event race.
  getUpdater().checkAuto().then(result => {
    if (result?.updateAvailable && win && !win.isDestroyed()) win.webContents.send('update-available', result);
  }).catch(() => {});
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// Remote pages have their own sandbox and never receive the launcher preload or IPC.
let browserView;
function browserState(extra={}) {
  if(!win||win.isDestroyed()||!browserView||browserView.webContents.isDestroyed())return;
  const wc=browserView.webContents;
  win.webContents.send('browser-state',{url:wc.getURL(),loading:wc.isLoading(),canBack:wc.navigationHistory.canGoBack(),canForward:wc.navigationHistory.canGoForward(),...extra});
}
function createBrowserView(){
  if(browserView&&!browserView.webContents.isDestroyed())return browserView;
  const view=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'mmine-browser'}});
  browserView=view;win.contentView.addChildView(view);const wc=view.webContents;
  wc.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
  wc.session.setPermissionCheckHandler(()=>false);
  wc.session.on('will-download',(event)=>{event.preventDefault();browserState({error:'Скачивание во встроенном браузере отключено. Используйте обычный браузер и импортируйте файл вручную.'});});
  const allow=(event,url)=>{try{browserUrl(url)}catch{event.preventDefault();browserState({error:'Переход на этот адрес заблокирован.'})}};
  wc.on('will-navigate',allow);wc.on('will-redirect',allow);
  wc.setWindowOpenHandler(({url})=>{try{const safe=browserUrl(url);wc.loadURL(safe).catch(()=>{});}catch{browserState({error:'Переход на этот адрес заблокирован.'});}return {action:'deny'};});
  for(const event of ['did-start-loading','did-stop-loading','did-navigate','did-navigate-in-page'])wc.on(event,()=>browserState());
  wc.on('did-fail-load',(_e,code,description,_url,isMainFrame)=>{if(isMainFrame&&code!==-3)browserState({error:`Страница не загрузилась: ${description}`});});
  wc.loadURL(TEMPLATES.modrinth).catch(()=>{});return view;
}
ipcMain.handle('browser-show',()=>{createBrowserView();browserState();return true;});
ipcMain.handle('browser-hide',()=>{if(browserView&&!browserView.webContents.isDestroyed())browserView.setBounds({x:0,y:0,width:0,height:0});});
ipcMain.handle('browser-bounds',(_event,b)=>{if(!browserView||!b||!['x','y','width','height'].every(k=>Number.isFinite(b[k])))return;const size=win.getContentBounds();const x=Math.max(0,Math.round(b.x)),y=Math.max(0,Math.round(b.y));browserView.setBounds({x,y,width:Math.max(0,Math.min(Math.round(b.width),size.width-x)),height:Math.max(0,Math.min(Math.round(b.height),size.height-y))});});
ipcMain.handle('browser-navigate',async(_event,input)=>{const url=browserUrl(input);await createBrowserView().webContents.loadURL(url);});
ipcMain.handle('browser-command',(_event,cmd)=>{if(!browserView)return;const wc=browserView.webContents;if(cmd==='back'&&wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();else if(cmd==='forward'&&wc.navigationHistory.canGoForward())wc.navigationHistory.goForward();else if(cmd==='reload')wc.reload();});
// Import files deliberately selected by the user; catalog windows remain sandboxed.
ipcMain.handle('import-catalog-mod', async (_event, options) => {
  if(!['forge','fabric','neoforge'].includes(options.loader))throw Error('Выберите совместимый загрузчик.');
  const root=await fileManager.rootFor(options);const mods=path.join(root,'mods');
  try{await fs.mkdir(mods)}catch(e){if(e.code!=='EEXIST')throw e;}
  const stat=await fs.lstat(mods);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Папка mods должна быть обычным каталогом.');
  const selection=await dialog.showOpenDialog(win,{properties:['openFile','multiSelections'],filters:[{name:'Minecraft моды',extensions:['jar']}]});
  if(selection.canceled)return null;
  if(selection.filePaths.some(f=>path.extname(f).toLowerCase()!=='.jar'))throw Error('Разрешены только JAR-файлы модов.');
  const warning=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Импортировать'],defaultId:0,cancelId:0,title:'Импорт модов',message:`Добавить ${selection.filePaths.length} файлов в ${options.loader} ${options.version}?`,detail:'Скачанные JAR-файлы могут содержать исполняемый код. Используйте только доверенные источники. Совместимость и зависимости не проверяются.'});
  if(warning.response!==1)return null;return fileManager.importFiles(options,'mods',selection.filePaths);
});
ipcMain.handle('assistant-info', () => getAssistant().info());
ipcMain.handle('assistant-save', (_event, input) => getAssistant().save(input));
ipcMain.handle('assistant-clear', () => getAssistant().clear());
ipcMain.handle('assistant-chat', (_event, input) => getAssistant().chat(input));
ipcMain.handle('microsoft-status', () => getMicrosoft().status());
ipcMain.handle('microsoft-login', async (_event, clientId) => getMicrosoft().login(clientId, (data, cancel) => {
  if (!/^[A-Z0-9-]{4,20}$/i.test(data.userCode || '')) return;
  dialog.showMessageBox(win,{type:'info',buttons:['Отмена','Открыть Microsoft'],defaultId:1,cancelId:0,title:'Вход Microsoft',message:'Подтвердите вход на сайте Microsoft',detail:`Код устройства: ${data.userCode}\n\nНажмите «Открыть Microsoft» и введите код на официальной странице. Пароль вводится только на сайте Microsoft.`}).then(result=>{if(result.response===1)shell.openExternal('https://microsoft.com/devicelogin');else cancel();}).catch(()=>{});
}));
ipcMain.handle('microsoft-logout', () => {getMicrosoft().signOut();return true;});
ipcMain.handle('microsoft-skin', async (_event, username) => {
  await getMicrosoft().credentials(username);
  const choice=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Классическая','Тонкие руки'],defaultId:0,cancelId:0,title:'Скин Minecraft',message:'Выберите модель скина',detail:'Скин будет загружен в ваш профиль Minecraft и изменится на серверах.'});
  if(choice.response===0)return false;
  const selected=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PNG',extensions:['png']}]});if(selected.canceled)return false;
  const file=selected.filePaths[0],stat=await fs.stat(file);if(!stat.isFile()||stat.size>1024*1024)throw Error('Выберите PNG размером не более 1 МБ.');
  const bytes=await fs.readFile(file);if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('Выберите корректный PNG-файл.');
  const image=nativeImage.createFromBuffer(bytes);const size=image.getSize();if(image.isEmpty()||size.width!==64||![32,64].includes(size.height))throw Error('Размер скина должен быть 64×64 или 64×32 пикселя.');
  const confirm=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Загрузить'],defaultId:0,cancelId:0,title:'Подтверждение скина',message:'Изменить скин учётной записи Minecraft?',detail:'Изменение будет применено к вашему лицензионному профилю и видно другим игрокам.'});
  if(confirm.response!==1)return false;return getMicrosoft().uploadSkin(username,bytes,choice.response===2?'slim':'classic');
});
ipcMain.handle('default-directory', () => path.join(app.getPath('appData'), '.mminelauncher'));
ipcMain.handle('server-status',(_event,address)=>serverStatus(address));
ipcMain.handle('cache-stats',(_event,o)=>cache.cacheStats(o));
ipcMain.handle('cache-clear',async(_event,o)=>{const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Очистить'],defaultId:0,cancelId:0,title:'Очистка сборки',message:'Удалить кэш и старые журналы этой сборки?',detail:'Будут удалены кэш и файлы журналов старше 7 дней; latest.log сохраняется. Не очищайте во время игры.'});if(answer.response!==1)return false;await cache.clearCache(o);return true;});
ipcMain.handle('verify-mods',async(_event,o)=>{const answer=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Проверить'],defaultId:0,cancelId:0,title:'Проверка модов',message:'Отправить SHA-512 хеши JAR-файлов в Modrinth?',detail:'Файлы не отправляются. Совпадение не гарантирует безопасность; отсутствие совпадения не означает вредоносность.'});return answer.response===1?verifyMods(o):null;});
ipcMain.handle('export-template',async(_event,{template,directory})=>{
  const options={directory,version:template.version,loader:template.loader};
  const mods=await share.getMods(options);let projectIds=[];
  if(mods.length){const choice=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Без ID','Найти ID'],defaultId:0,cancelId:0,title:'Экспорт шаблона',message:'Найти идентификаторы модов в Modrinth?',detail:'Для поиска SHA-512 хеши JAR будут отправлены Modrinth. Файлы не отправляются. Не все моды доступны в Modrinth.'});if(choice.response===0)return false;if(choice.response===2)projectIds=(await verifyMods(options)).map(x=>x.projectId).filter(Boolean);}
  const clean=share.sanitize({...template,mods,projectIds});const r=await dialog.showSaveDialog(win,{title:'Экспорт шаблона',defaultPath:'mmine-template.json',filters:[{name:'JSON',extensions:['json']}]});if(r.canceled||!r.filePath)return false;await fs.writeFile(r.filePath,JSON.stringify({format:'mmine-template',formatVersion:1,template:clean},null,2),'utf8');return {projectCount:clean.projectIds.length,files:mods.length};
});
ipcMain.handle('import-template',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});if(r.canceled)return null;const stat=await fs.stat(r.filePaths[0]);if(stat.size>256*1024)throw Error('Файл шаблона слишком большой.');const json=JSON.parse(await fs.readFile(r.filePaths[0],'utf8'));if(json.format!=='mmine-template'||json.formatVersion!==1)throw Error('Неизвестный формат шаблона.');const template=share.sanitize(json.template);if(template.launchOverrides?.jvmArgs){const choice=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Без JVM','Импортировать JVM'],defaultId:0,cancelId:0,title:'JVM-аргументы шаблона',message:'В файле указаны пользовательские JVM-аргументы.',detail:`Они могут загрузить сторонний код или изменить поведение Java. Импортируйте их только из доверенного источника.\n\n${template.launchOverrides.jvmArgs}`});if(choice.response===0)return null;if(choice.response===1)delete template.launchOverrides;}return template;});
ipcMain.handle('disable-suspect-mod',async(_event,{options,name})=>{const result=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Отключить'],defaultId:0,cancelId:0,title:'Отключение мода',message:`Переименовать ${name} в .jar.disabled?`,detail:'Причина вылета определена приблизительно. Мод можно вернуть, убрав расширение .disabled.'});if(result.response!==1)return false;await disableMod(options,name);return true;});
ipcMain.handle('system-memory',()=>Math.floor(os.totalmem()/1024**3));
ipcMain.handle('java-discover',()=>discoverJava());
ipcMain.handle('java-choose',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:process.platform==='win32'?[{name:'Java',extensions:['exe']}]:[{name:'Все файлы',extensions:['*']}]});return r.canceled?null:r.filePaths[0];});
ipcMain.handle('preflight',(_event,o)=>inspectMods(o));
ipcMain.handle('choose-directory', async () => { const r = await dialog.showOpenDialog(win, {properties:['openDirectory','createDirectory']}); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('plugins-list', async () => { await getPlugins().init(); return getPlugins().status(); });
ipcMain.handle('plugins-reload', async () => getPlugins().reload());
ipcMain.handle('plugins-set-directory', async () => {
  await getPlugins().init();
  const current = getPlugins().status().directory;
  const r = await dialog.showOpenDialog(win, {properties:['openDirectory','createDirectory'], defaultPath: current, title:'Папка с плагинами'});
  if (r.canceled) return {cancelled:true, ...getPlugins().status()};
  return {cancelled:false, ...(await getPlugins().setDirectory(r.filePaths[0]))};
});
ipcMain.handle('updates-get', async () => getUpdater().getStatus());
ipcMain.handle('updates-check', async () => {
  const result = await getUpdater().checkNow();
  if (result?.updateAvailable && win && !win.isDestroyed()) win.webContents.send('update-available', result);
  return result;
});
ipcMain.handle('open-external', async (_event, rawUrl) => {
  let url; try { url = new URL(String(rawUrl || '')); } catch { throw new Error('Некорректная ссылка.'); }
  if (url.protocol !== 'https:' || !(url.hostname === 'github.com' || url.hostname.endsWith('.github.com'))) throw new Error('Открывать можно только ссылки на github.com.');
  await shell.openExternal(url.href);
  return true;
});
ipcMain.handle('plugins-open-directory', async () => {
  await getPlugins().init();
  const dir = getPlugins().status().directory;
  await fs.mkdir(dir, {recursive:true});
  const err = await shell.openPath(dir);
  if (err) throw new Error(err);
  return true;
});
ipcMain.handle('choose-skin', async () => { const r = await dialog.showOpenDialog(win, {properties:['openFile'], filters:[{name:'PNG',extensions:['png']}]}); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('launch', async (_event, o) => {
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(o.username || '')) throw new Error('Ник должен содержать от 3 до 16 латинских букв, цифр или символов _.');
  if (!o.directory || !o.version || !['vanilla', 'forge', 'fabric', 'neoforge'].includes(o.loader)) throw new Error('Для запуска выберите папку, версию и поддерживаемый загрузчик.');
  if (!['offline','microsoft'].includes(o.accountMode || 'offline')) throw Error('Некорректный тип профиля.');
  const authorization = o.accountMode === 'microsoft' ? await getMicrosoft().credentials(o.username) : offlineAuthorization(o.username);
  const memory=Number(o.memory);if(!Number.isInteger(memory)||memory<1||memory>16)throw Error('Выберите от 1 до 16 ГБ памяти.');
  const config=launchSettings(o.launchSettings);
  const root = instancePath(o);
  const quickPlay = launchTarget(o);
  const launchContext = {edition:'full', version:o.version, loader:o.loader, username:o.username, memory:Number(o.memory), accountMode:o.accountMode || 'offline', server:o.server || undefined, world:o.world || undefined};
  await getPlugins().emit('launch:before', launchContext);
  await fs.mkdir(root, {recursive:true});
  const report=await inspectMods(o);
  if(report.warnings.length){const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Запустить'],defaultId:0,cancelId:0,title:'Проверка сборки',message:'Обнаружены возможные проблемы с модами',detail:report.warnings.slice(0,20).join('\n')+'\n\nПроверка приблизительная и не выявляет все конфликты.'});if(answer.response!==1)return false;}
  const started=Date.now();
  const afterSpawn=()=>{if(!win||win.isDestroyed())return;if(config.afterLaunch==='minimize')win.minimize();else if(config.afterLaunch==='close')app.quit();};
  const onCrash=code=>{if(code&&win&&!win.isDestroyed())diagnoseCrash(root,started).then(result=>{if(win&&!win.isDestroyed())win.webContents.send('crash-diagnostic',{...result,options:{directory:o.directory,loader:o.loader,version:o.version}})}).catch(()=>{});};
  if (o.world && !(await listWorlds(o)).includes(o.world)) throw new Error('Выбранный мир не найден в папке этой сборки.');
  if (o.loader === 'fabric' || o.loader === 'neoforge') {
    const progress = message => { if (win && !win.isDestroyed()) win.webContents.send('launch-progress', message); };
    let game;
    try {
      game = await getModdedLauncher().start({root,minecraftVersion:o.version,loader:o.loader,username:o.username,memory:o.memory,quickPlay,authorization,launchConfig:config,progress});
      await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve);});
    } catch (e) { await getPlugins().emit('launch:after', {...launchContext, ok:false, error:String(e?.message || e)}); throw e; }
    let errorTail = '';
    game.stdout?.on('data', () => {});
    game.stderr?.on('data', chunk => { errorTail = (errorTail + chunk.toString()).slice(-600); });
    game.once('close', code => {onCrash(code);const safe=authorization.meta.type==='msa'?errorTail.split(authorization.access_token).join('[скрыто]'):errorTail;progress(`Игра завершена (код ${code})${code && safe ? ': ' + safe : ''}`);});
    progress('Игра запущена.');afterSpawn();
    await getPlugins().emit('launch:after', {...launchContext, ok:true});
    return true;
  }
  const forge = o.loader === 'forge' ? await prepareForge({directory: root, minecraftVersion: o.version, progress: message => win.webContents.send('launch-progress', message)}) : undefined;
  const {Client} = require('minecraft-launcher-core');const launcher = new Client();
  launcher.on('debug', message => { const text=String(message);if(text.includes('Launching with arguments'))return; win.webContents.send('launch-progress', authorization.meta.type==='msa' ? text.split(authorization.access_token).join('[скрыто]') : text); });
  launcher.on('progress', p => win.webContents.send('launch-progress', `Загрузка: ${p.task || ''} ${p.total ? Math.round(p.current / p.total * 100) + '%' : ''}`));
  launcher.on('close', code => {onCrash(code);win.webContents.send('launch-progress', `Игра завершена (код ${code})`);});
  launcher.on('error', error => {const text=String(error.message);win.webContents.send('launch-progress', `Ошибка: ${authorization.meta.type==='msa'?text.split(authorization.access_token).join('[скрыто]'):text}`);});
  let process;
  try {
    process = await launcher.launch({ forge, quickPlay, authorization, root, javaPath:config.javaPath, customArgs:config.jvmArgs, customLaunchArgs:config.gameArgs, window:{width:config.width,height:config.height,fullscreen:config.fullscreen}, version: { number: o.version, type: 'release' }, memory: { max: `${Number(o.memory) || 4}G`, min: '1G' } });
  } catch (e) { await getPlugins().emit('launch:after', {...launchContext, ok:false, error:String(e?.message || e)}); throw e; }
  if (!process) { const err = new Error('Не удалось запустить игру. Проверьте Java и журнал запуска.'); await getPlugins().emit('launch:after', {...launchContext, ok:false, error:err.message}); throw err; }
  process.once('spawn',afterSpawn);
  await getPlugins().emit('launch:after', {...launchContext, ok:true});
  return true;
});
ipcMain.handle('files-list', (_event, options, relative) => fileManager.listFiles(options, relative));
ipcMain.handle('files-mkdir', (_event, options, relative, name) => fileManager.makeFolder(options, relative, name));
ipcMain.handle('files-read', (_event, options, relative) => fileManager.readText(options, relative));
ipcMain.handle('files-import', async (_event, options, relative) => {
  const result = await dialog.showOpenDialog(win, {properties:['openFile','multiSelections']});
  if (result.canceled) return null;
  return fileManager.importFiles(options, relative, result.filePaths);
});
ipcMain.handle('files-delete', async (_event, options, relative) => {
  if (!relative || typeof relative !== 'string') throw new Error('Корневую папку сборки удалить нельзя.');
  const result = await dialog.showMessageBox(win, {type:'warning', buttons:['Отмена','Удалить'], defaultId:0, cancelId:0, title:'Удаление файла', message:`Удалить «${relative.split('/').pop()}»?`, detail:'Папки удаляются вместе со всем содержимым. Отменить удаление нельзя.'});
  if (result.response !== 1) return false;
  await fileManager.deleteEntry(options, relative);
  return true;
});
ipcMain.handle('list-worlds', (_event, options) => listWorlds(options));
ipcMain.handle('import-world', async (_event, options, type) => {
  if (!['folder','zip'].includes(type)) throw new Error('Неподдерживаемый формат мира.');
  const result = await dialog.showOpenDialog(win, type === 'folder' ? {properties:['openDirectory']} : {properties:['openFile'], filters:[{name:'ZIP', extensions:['zip']}]});
  if (result.canceled) return null;
  return importWorld(options, result.filePaths[0], type);
});
ipcMain.handle('sync', async (_event, {source, destination, items, loader, version}) => {
  if (source) source = instancePath({directory:source, loader, version});
  if (!source || !destination || path.resolve(source) === path.resolve(destination)) throw new Error('Выберите две разные папки.');
  const from = path.resolve(source), to = path.resolve(destination);
  if (to.startsWith(from + path.sep) || from.startsWith(to + path.sep)) throw new Error('Папки не должны находиться одна внутри другой.');
  const allowed = ['options.txt','servers.dat','saves'];
  for (const name of allowed.filter(x => items.includes(x))) {
    try { await fs.cp(path.join(from,name), path.join(to,name), {recursive:true, force:true}); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return true;
});
ipcMain.handle('install-mod-project', async (_event, options) => {
  const root=await fileManager.rootFor(options);
  if(modInstalls.has(root))throw Error('Установка модов в эту сборку уже выполняется.');
  modInstalls.add(root);
  try {
    const plan=await modrinth.plan({project:options.project,loader:options.loader,version:options.version});
    const summary=plan.files.map((v,i)=>`${i===0?'Мод':'Зависимость'}: ${v.title} (${v.versionNumber})`).join('\n');
    const result=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Установить'],defaultId:0,cancelId:0,title:'Установка мода и зависимостей',message:`Установить в ${options.loader} ${options.version}?`,detail:`${summary}\n\nНеобязательные зависимости не устанавливаются. Совместимость с уже установленными модами не проверяется. Существующие разные файлы не перезаписываются.`});
    if(result.response!==1)return {cancelled:true};
    const installed=await modrinth.install(plan,root,message=>{if(win&&!win.isDestroyed())win.webContents.send('launch-progress',message)});
    if (installed.installed > 0) await getPlugins().emit('mod:installed', {fileName: plan.files[0]?.file?.filename || '', source: 'modrinth'});
    return {cancelled:false,...installed,projects:plan.files.map(f=>f.title)};
  } finally {modInstalls.delete(root);}
});
ipcMain.handle('app-info', () => ({edition, isWindows11: isWindows11(), windowsBuild: windowsBuild()}));
async function packRoot(options) {
  if(!options||!options.directory||!['fabric','forge','neoforge'].includes(options.loader))throw Error('Пакеты доступны для загрузчиков Fabric, Forge и NeoForge в выбранной папке игры.');
  return fileManager.rootFor(options);
}
ipcMain.handle('optipack-list', (_event, loader) => optipacks.listPacks(loader));
ipcMain.handle('optipack-install', async (_event, {options, packId}) => {
  const root = await packRoot(options);
  if(packInstalls.has(root))throw Error('Установка пакета в эту сборку уже выполняется.');
  const titles = {optimization:'готовый оптимизационный', server:'серверный (e4mc + OfflineLAN)'};
  if(!titles[packId])throw Error('Неизвестный пакет.');
  const answer = await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Установить'],defaultId:0,cancelId:0,title:'Готовый пакет',message:`Установить ${titles[packId]} пакет в ${options.loader} ${options.version}?`,detail:'Файлы скачиваются с Modrinth и проверяются по SHA-512. Существующие отличающиеся файлы не перезаписываются; моды без совместимой сборки для этой версии пропускаются.'});
  if(answer.response!==1)return {cancelled:true,results:[]};
  packInstalls.add(root);
  try{
    const progress = message => { if(win && !win.isDestroyed()) win.webContents.send('launch-progress', message); };
    return {cancelled:false, ...(await optipacks.installPack({root, packId, loader:options.loader, version:options.version, progress}))};
  } finally {packInstalls.delete(root);}
});
ipcMain.handle('optipack-status', async (_event, {options, packId}) => {
  if(!['optimization','server'].includes(packId))throw Error('Неизвестный пакет.');
  return optipacks.packStatus({root: await packRoot(options), packId});
});
ipcMain.handle('optipack-remove', async (_event, {options, packId}) => {
  if(typeof packId !== 'string' || !packId)throw Error('Неизвестный пакет.');
  const root = await packRoot(options);
  const status = await optipacks.packStatus({root, packId});
  if(!status.entries.length)return {removed:[], missing:[]};
  const files = status.entries.flatMap(entry => entry.files);
  const answer = await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Удалить файлы пакета'],defaultId:0,cancelId:0,title:'Удаление пакета',message:`Удалить ${files.length} файлов пакета из этой сборки?`,detail:files.join('\n')});
  if(answer.response!==1)return {cancelled:true, removed:[], missing:[]};
  return optipacks.removePack({root, packId});
});
let curseforge = null;
function getCurseForge() { return curseforge ||= require('./curseforge.cjs').createCurseForgeService({directory: app.getPath('userData'), safeStorage}); }
ipcMain.handle('curseforge-status', () => getCurseForge().status());
ipcMain.handle('curseforge-save-key', (_event, key) => getCurseForge().saveKey(key));
ipcMain.handle('curseforge-clear-key', () => getCurseForge().clearKey());
ipcMain.handle('curseforge-search', (_event, query) => getCurseForge().search(query || {}));
ipcMain.handle('curseforge-files', (_event, modId) => getCurseForge().files(modId));
async function curseRoot(options) {
  if (!options || !options.directory || !options.loader || !options.version) throw Error('Выберите папку игры, версию и загрузчик в настройках.');
  return fileManager.rootFor(options);
}
ipcMain.handle('curseforge-install', async (_event, {options, kind, modId, fileId, name}) => {
  const root = await curseRoot(options);
  const titles = {mods: 'мод', resourcepacks: 'ресурспак', shaders: 'шейдер', worlds: 'мир', modpacks: 'сборку модов'};
  if (!titles[kind]) throw Error('Неизвестный тип контента CurseForge.');
  const guard = `cf:${root}|${modId}|${fileId}`;
  if (packInstalls.has(guard)) throw Error('Установка этого файла уже выполняется.');
  const answer = await dialog.showMessageBox(win, {type: 'question', buttons: ['Отмена', 'Установить'], defaultId: 0, cancelId: 0, title: 'CurseForge', message: `Установить ${titles[kind]} «${String(name || modId).slice(0, 120)}» в ${options.loader} ${options.version}?`, detail: 'Файл скачивается с CurseForge и проверяется по контрольной сумме. Если автор запретил прямую загрузку через API, откроется страница проекта во встроенном браузере.'});
  if (answer.response !== 1) return {cancelled: true};
  packInstalls.add(guard);
  try {
    const progress = message => { if (win && !win.isDestroyed()) win.webContents.send('launch-progress', message); };
    return await getCurseForge().install({root, kind, loader: options.loader, modId, fileId, progress});
  } finally { packInstalls.delete(guard); }
});
