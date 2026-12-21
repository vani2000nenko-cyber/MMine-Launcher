const { app, BrowserWindow, ipcMain, dialog, shell, Menu, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { prepareForge } = require('./forge.cjs');
const { instancePath, listWorlds, importWorld, launchTarget } = require('./instances.cjs');
const { getCatalog, isCatalogUrl } = require('./catalogs.cjs');
const fileManager = require('./file-manager.cjs');
const {createLoaderService} = require('./loaders.cjs');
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
ipcMain.handle('assistant-info', () => getAssistant().info());
ipcMain.handle('assistant-save', (_event, input) => getAssistant().save(input));
ipcMain.handle('assistant-clear', () => getAssistant().clear());
ipcMain.handle('assistant-chat', (_event, input) => getAssistant().chat(input));
ipcMain.handle('choose-directory', async () => { const r = await dialog.showOpenDialog(win, {properties:['openDirectory','createDirectory']}); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('choose-skin', async () => { const r = await dialog.showOpenDialog(win, {properties:['openFile'], filters:[{name:'PNG',extensions:['png']}]}); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('launch', async (_event, o) => {
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(o.username || '')) throw new Error('Ник должен содержать от 3 до 16 латинских букв, цифр или символов _.');
  if (!o.directory || !o.version || !['vanilla', 'forge', 'fabric', 'neoforge'].includes(o.loader)) throw new Error('Для запуска выберите папку, версию и поддерживаемый загрузчик.');
  const root = instancePath(o);
  const quickPlay = launchTarget(o);
  await fs.mkdir(root, {recursive:true});
  if (o.world && !(await listWorlds(o)).includes(o.world)) throw new Error('Выбранный мир не найден в папке этой сборки.');
  if (o.loader === 'fabric' || o.loader === 'neoforge') {
    const progress = message => { if (win && !win.isDestroyed()) win.webContents.send('launch-progress', message); };
    const game = await moddedLauncher.start({root,minecraftVersion:o.version,loader:o.loader,username:o.username,memory:o.memory,quickPlay,progress});
    await new Promise((resolve,reject)=>{game.once('error',reject);game.once('spawn',resolve);});
    let errorTail = '';
    game.stdout?.on('data', () => {});
    game.stderr?.on('data', chunk => { errorTail = (errorTail + chunk.toString()).slice(-600); });
    game.once('close', code => progress(`Игра завершена (код ${code})${code && errorTail ? ': ' + errorTail : ''}`));
    progress('Игра запущена.');
    return true;
  }
  const forge = o.loader === 'forge' ? await prepareForge({directory: root, minecraftVersion: o.version, progress: message => win.webContents.send('launch-progress', message)}) : undefined;
  const launcher = new Client();
  launcher.on('debug', message => win.webContents.send('launch-progress', String(message)));
  launcher.on('progress', p => win.webContents.send('launch-progress', `Загрузка: ${p.task || ''} ${p.total ? Math.round(p.current / p.total * 100) + '%' : ''}`));
  launcher.on('close', code => win.webContents.send('launch-progress', `Игра завершена (код ${code})`));
  launcher.on('error', error => win.webContents.send('launch-progress', `Ошибка: ${error.message}`));
  const process = await launcher.launch({ forge, quickPlay, authorization: Authenticator.getAuth(o.username), root, version: { number: o.version, type: 'release' }, memory: { max: `${Number(o.memory) || 4}G`, min: '1G' } });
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
ipcMain.handle('install-mod', async (_event, {directory, loader, version, url, filename}) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !(u.hostname === 'cdn.modrinth.com' || u.hostname.endsWith('.cdn.modrinth.com'))) throw new Error('Недопустимый адрес файла.');
  if (!directory || path.basename(filename) !== filename || !filename.endsWith('.jar')) throw new Error('Недопустимое имя файла или папка.');
  const response = await fetch(u); if (!response.ok) throw new Error('Не удалось скачать мод.');
  const dir = path.join(instancePath({directory, loader, version}), 'mods'); await fs.mkdir(dir, {recursive:true});
  try { await fs.writeFile(path.join(dir, filename), Buffer.from(await response.arrayBuffer()), {flag:'wx'}); } catch(e) { if(e.code === 'EEXIST') throw new Error('Файл мода уже существует. Он не был перезаписан.'); throw e; } return true;
});
