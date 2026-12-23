const { app, BrowserWindow, ipcMain, dialog, shell, Menu, safeStorage, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { prepareForge } = require('./forge.cjs');
const { instancePath, listWorlds, importWorld, launchTarget } = require('./instances.cjs');
const { getCatalog, isCatalogUrl } = require('./catalogs.cjs');
const fileManager = require('./file-manager.cjs');
const {createLoaderService} = require('./loaders.cjs');
const {createModrinthService} = require('./modrinth.cjs');
const {createMicrosoftAuth} = require('./microsoft-auth.cjs');
const microsoft = createMicrosoftAuth();
const modrinth = createModrinthService();
const modInstalls = new Set();
const {createAssistantService} = require('./assistant.cjs');
const moddedLauncher = createLoaderService();
let win;
let assistant;
function getAssistant() { return assistant ||= createAssistantService({directory:app.getPath('userData'),safeStorage}); }
function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 1000, minHeight: 700, backgroundColor: '#101210', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  win.loadFile(path.join(__dirname, '../dist/index.html'));
  win.webContents.setWindowOpenHandler(({url}) => { if (url.startsWith('https://modrinth.com/')) shell.openExternal(url); return {action:'deny'}; });
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// Remote websites run in their own sandbox without the launcher's preload or IPC.
ipcMain.handle('open-catalog', async (_event, id) => {
  const catalog = getCatalog(id);
  const browser = new BrowserWindow({
    parent: win, title: catalog.title, width: 1200, height: 800, minWidth: 750, minHeight: 500,
    backgroundColor: '#101210',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: `mmine-catalog-${id}` }
  });
  const contents = browser.webContents;
  contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  const restrictNavigation = (event, url) => { if (!isCatalogUrl(url, catalog)) event.preventDefault(); };
  contents.on('will-navigate', restrictNavigation);
  contents.on('will-redirect', restrictNavigation);
  contents.setWindowOpenHandler(({url}) => {
    if (isCatalogUrl(url, catalog)) contents.loadURL(url).catch(() => {});
    return {action:'deny'};
  });
  browser.setMenu(Menu.buildFromTemplate([
    {label:'Навигация', submenu:[
      {label:'Назад', accelerator:'Alt+Left', click: () => { if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack(); }},
      {label:'Вперёд', accelerator:'Alt+Right', click: () => { if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward(); }},
      {label:'Обновить', accelerator:'CmdOrCtrl+R', click: () => contents.reload()},
      {label:'На главную', click: () => contents.loadURL(catalog.url).catch(() => {})},
      {type:'separator'}, {role:'close', label:'Закрыть'}
    ]}
  ]));
  try { await browser.loadURL(catalog.url); }
  catch (error) { if (!browser.isDestroyed()) browser.close(); throw new Error(`Не удалось открыть ${catalog.title}. Проверьте подключение к интернету.`); }
  return true;
});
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
ipcMain.handle('microsoft-status', () => microsoft.status());
ipcMain.handle('microsoft-login', async (_event, clientId) => microsoft.login(clientId, (data, cancel) => {
  if (!/^[A-Z0-9-]{4,20}$/i.test(data.userCode || '')) return;
  dialog.showMessageBox(win,{type:'info',buttons:['Отмена','Открыть Microsoft'],defaultId:1,cancelId:0,title:'Вход Microsoft',message:'Подтвердите вход на сайте Microsoft',detail:`Код устройства: ${data.userCode}\n\nНажмите «Открыть Microsoft» и введите код на официальной странице. Пароль вводится только на сайте Microsoft.`}).then(result=>{if(result.response===1)shell.openExternal('https://microsoft.com/devicelogin');else cancel();}).catch(()=>{});
}));
ipcMain.handle('microsoft-logout', () => {microsoft.signOut();return true;});
ipcMain.handle('microsoft-skin', async (_event, username) => {
  await microsoft.credentials(username);
  const choice=await dialog.showMessageBox(win,{type:'question',buttons:['Отмена','Классическая','Тонкие руки'],defaultId:0,cancelId:0,title:'Скин Minecraft',message:'Выберите модель скина',detail:'Скин будет загружен в ваш профиль Minecraft и изменится на серверах.'});
  if(choice.response===0)return false;
  const selected=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PNG',extensions:['png']}]});if(selected.canceled)return false;
  const file=selected.filePaths[0],stat=await fs.stat(file);if(!stat.isFile()||stat.size>1024*1024)throw Error('Выберите PNG размером не более 1 МБ.');
  const bytes=await fs.readFile(file);if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('Выберите корректный PNG-файл.');
  const image=nativeImage.createFromBuffer(bytes);const size=image.getSize();if(image.isEmpty()||size.width!==64||![32,64].includes(size.height))throw Error('Размер скина должен быть 64×64 или 64×32 пикселя.');
  const confirm=await dialog.showMessageBox(win,{type:'warning',buttons:['Отмена','Загрузить'],defaultId:0,cancelId:0,title:'Подтверждение скина',message:'Изменить скин учётной записи Minecraft?',detail:'Изменение будет применено к вашему лицензионному профилю и видно другим игрокам.'});
  if(confirm.response!==1)return false;return microsoft.uploadSkin(username,bytes,choice.response===2?'slim':'classic');
});
ipcMain.handle('choose-directory', async () => { const r = await dialog.showOpenDialog(win, {properties:['openDirectory','createDirectory']}); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('choose-skin', async () => { const r = await dialog.showOpenDialog(win, {properties:['openFile'], filters:[{name:'PNG',extensions:['png']}]}); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('launch', async (_event, o) => {
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(o.username || '')) throw new Error('Ник должен содержать от 3 до 16 латинских букв, цифр или символов _.');
  if (!o.directory || !o.version || !['vanilla', 'forge', 'fabric', 'neoforge'].includes(o.loader)) throw new Error('Для запуска выберите папку, версию и поддерживаемый загрузчик.');
  if (!['offline','microsoft'].includes(o.accountMode || 'offline')) throw Error('Некорректный тип профиля.');
  const authorization = o.accountMode === 'microsoft' ? await microsoft.credentials(o.username) : undefined;
  const root = instancePath(o);
  const quickPlay = launchTarget(o);
  await fs.mkdir(root, {recursive:true});
  if (o.world && !(await listWorlds(o)).includes(o.world)) throw new Error('Выбранный мир не найден в папке этой сборки.');
  if (o.loader === 'fabric' || o.loader === 'neoforge') {
    const progress = message => { if (win && !win.isDestroyed()) win.webContents.send('launch-progress', message); };
    const game = await moddedLauncher.start({root,minecraftVersion:o.version,loader:o.loader,username:o.username,memory:o.memory,quickPlay,authorization,progress});
    await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve);});
    let errorTail = '';
    game.stdout?.on('data', () => {});
    game.stderr?.on('data', chunk => { errorTail = (errorTail + chunk.toString()).slice(-600); });
    game.once('close', code => {const safe=authorization?.access_token?errorTail.split(authorization.access_token).join('[скрыто]'):errorTail;progress(`Игра завершена (код ${code})${code && safe ? ': ' + safe : ''}`);});
    progress('Игра запущена.');
    return true;
  }
  const forge = o.loader === 'forge' ? await prepareForge({directory: root, minecraftVersion: o.version, progress: message => win.webContents.send('launch-progress', message)}) : undefined;
  const launcher = new Client();
  launcher.on('debug', message => { const text=String(message); win.webContents.send('launch-progress', authorization?.access_token ? text.split(authorization.access_token).join('[скрыто]') : text); });
  launcher.on('progress', p => win.webContents.send('launch-progress', `Загрузка: ${p.task || ''} ${p.total ? Math.round(p.current / p.total * 100) + '%' : ''}`));
  launcher.on('close', code => win.webContents.send('launch-progress', `Игра завершена (код ${code})`));
  launcher.on('error', error => {const text=String(error.message);win.webContents.send('launch-progress', `Ошибка: ${authorization?.access_token?text.split(authorization.access_token).join('[скрыто]'):text}`);});
  const process = await launcher.launch({ forge, quickPlay, authorization: authorization || Authenticator.getAuth(o.username), root, version: { number: o.version, type: 'release' }, memory: { max: `${Number(o.memory) || 4}G`, min: '1G' } });
  if (!process) throw new Error('Не удалось запустить игру. Проверьте Java и журнал запуска.');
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
    return {cancelled:false,...installed,projects:plan.files.map(f=>f.title)};
  } finally {modInstalls.delete(root);}
});
