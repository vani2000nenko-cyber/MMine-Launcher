const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mmine', {
  assistantInfo: () => ipcRenderer.invoke('assistant-info'),
  assistantSave: (options) => ipcRenderer.invoke('assistant-save', options),
  assistantClear: () => ipcRenderer.invoke('assistant-clear'),
  assistantChat: (options) => ipcRenderer.invoke('assistant-chat', options),
  openCatalog: (id) => ipcRenderer.invoke('open-catalog', id),
  chooseDirectory: () => ipcRenderer.invoke('choose-directory'),
  chooseSkin: () => ipcRenderer.invoke('choose-skin'),
  launch: (options) => ipcRenderer.invoke('launch', options),
  listFiles: (options, relative) => ipcRenderer.invoke('files-list', options, relative),
  makeFolder: (options, relative, name) => ipcRenderer.invoke('files-mkdir', options, relative, name),
  importFiles: (options, relative) => ipcRenderer.invoke('files-import', options, relative),
  deleteEntry: (options, relative) => ipcRenderer.invoke('files-delete', options, relative),
  readText: (options, relative) => ipcRenderer.invoke('files-read', options, relative),
  listWorlds: (options) => ipcRenderer.invoke('list-worlds', options),
  importWorld: (options, type) => ipcRenderer.invoke('import-world', options, type),
  sync: (options) => ipcRenderer.invoke('sync', options),
  installMod: (options) => ipcRenderer.invoke('install-mod', options),
  onProgress: (callback) => { const listener = (_event, value) => callback(value); ipcRenderer.on('launch-progress', listener); return () => ipcRenderer.removeListener('launch-progress', listener); }
});
