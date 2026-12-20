const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mmine', {
  openCatalog: (id) => ipcRenderer.invoke('open-catalog', id),
  chooseDirectory: () => ipcRenderer.invoke('choose-directory'),
  chooseSkin: () => ipcRenderer.invoke('choose-skin'),
  launch: (options) => ipcRenderer.invoke('launch', options),
  listWorlds: (options) => ipcRenderer.invoke('list-worlds', options),
  importWorld: (options, type) => ipcRenderer.invoke('import-world', options, type),
  sync: (options) => ipcRenderer.invoke('sync', options),
  installMod: (options) => ipcRenderer.invoke('install-mod', options),
  onProgress: (callback) => { const listener = (_event, value) => callback(value); ipcRenderer.on('launch-progress', listener); return () => ipcRenderer.removeListener('launch-progress', listener); }
});
