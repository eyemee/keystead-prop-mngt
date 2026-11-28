import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('keystead', {
  call: (method: string, arg: any) => ipcRenderer.invoke('core:call', method, arg),
  info: () => ipcRenderer.invoke('app:info'),
  backup: () => ipcRenderer.invoke('app:backup'),
  restore: () => ipcRenderer.invoke('app:restore'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),
  saveFile: (p: { name: string; data_base64: string }) => ipcRenderer.invoke('app:saveFile', p),
  openFile: (p: { name: string; data_base64: string }) => ipcRenderer.invoke('app:openFile', p),
  pickFiles: () => ipcRenderer.invoke('app:pickFiles'),
  printToPDF: (p: { name: string }) => ipcRenderer.invoke('app:printToPDF', p),
  onMenu: (cb: (channel: string) => void) => {
    const fn = (_: any, ch: string) => cb(ch);
    ipcRenderer.on('menu', fn);
    return () => ipcRenderer.removeListener('menu', fn);
  },
});
