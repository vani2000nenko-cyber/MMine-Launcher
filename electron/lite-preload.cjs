const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('mmineLite',{
  systemMemory:()=>ipcRenderer.invoke('lite-system-memory'),
  versions:()=>ipcRenderer.invoke('lite-versions'),
  defaultDirectory:()=>ipcRenderer.invoke('lite-default-directory'),
  chooseDirectory:()=>ipcRenderer.invoke('lite-directory'),
  chooseSkin:()=>ipcRenderer.invoke('lite-skin'),
  launch:options=>ipcRenderer.invoke('lite-launch',options),
  listWorlds:options=>ipcRenderer.invoke('lite-worlds',options),
  importWorld:(options,type)=>ipcRenderer.invoke('lite-import-world',options,type),
  sync:options=>ipcRenderer.invoke('lite-sync',options),
  onProgress:callback=>{const listener=(_event,value)=>callback(value);ipcRenderer.on('lite-progress',listener);return ()=>ipcRenderer.removeListener('lite-progress',listener)}
});
