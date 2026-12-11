const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dailyReportsApi", {
  getDepartments: () => ipcRenderer.invoke("reports:get-departments"),
  saveSettings: settings => ipcRenderer.invoke("reports:save-settings", settings),
  selectFile: department => ipcRenderer.invoke("reports:select-file", department),
  clearFile: department => ipcRenderer.invoke("reports:clear-file", department),
  loadReports: (period, settings) => ipcRenderer.invoke("reports:load", period, settings),
  saveCsv: (records, period) => ipcRenderer.invoke("reports:save-csv", records, period),
  getPeriod: () => ipcRenderer.invoke("period:get"),
  setPeriod: (year, month) => ipcRenderer.invoke("period:set", year, month),
  onPeriodChanged: callback => ipcRenderer.on("period:changed", (event, period) => callback(period))
});
