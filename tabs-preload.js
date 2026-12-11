const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tabsApi", {
  select: id => ipcRenderer.invoke("tabs:select", id),
  onChanged: callback => ipcRenderer.on("tabs:changed", (_event, id) => callback(id))
});
