const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("laborApi", {
  schema: () => ipcRenderer.invoke("schema"),
  list: () => ipcRenderer.invoke("data:list"),
  summarizeWorkHours: (year, month, mode) => ipcRenderer.invoke("work:summarize", year, month, mode),
  save: (type, record, key, expected, mode) => ipcRenderer.invoke("data:save", type, record, key, expected, mode),
  remove: (type, key, expected, mode) => ipcRenderer.invoke("data:remove", type, key, expected, mode),
  importCsv: (type, mode) => ipcRenderer.invoke("data:import", type, mode),
  template: type => ipcRenderer.invoke("data:template", type),
  calculate: (year, month, type) => ipcRenderer.invoke("report:calculate", year, month, type),
  exportExcel: (year, month, type, revision) => ipcRenderer.invoke("report:export", year, month, type, revision),
  getPeriod: () => ipcRenderer.invoke("period:get"),
  setPeriod: (year, month) => ipcRenderer.invoke("period:set", year, month),
  onPeriodChanged: callback => ipcRenderer.on("period:changed", (event, period) => callback(period)),
  onDataChanged: callback => ipcRenderer.on("data:changed", (event, snapshot) => callback(snapshot))
});
