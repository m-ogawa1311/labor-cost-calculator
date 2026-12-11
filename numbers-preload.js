const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("numbersApi", {
  get: () => ipcRenderer.invoke("numbers:get"),
  getDepartments: () => ipcRenderer.invoke("numbers:getDepartments"),
  add: (period, field, value, department) => ipcRenderer.invoke("numbers:add", period, field, value, department),
  remove: (period, field, value, department) => ipcRenderer.invoke("numbers:remove", period, field, value, department),
  migrateSupport: period => ipcRenderer.invoke("numbers:migrateSupport", period),
  copyPreviousSupport: period => ipcRenderer.invoke("numbers:copyPreviousSupport", period),
  getPeriod: () => ipcRenderer.invoke("period:get"),
  setPeriod: (year, month) => ipcRenderer.invoke("period:set", year, month),
  onPeriodChanged: callback => ipcRenderer.on("period:changed", (event, period) => callback(period))
});
