const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("edithSettingsDesktop", {
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch) => ipcRenderer.invoke("settings:update", patch),
  getAccessibilityStatus: () => ipcRenderer.invoke("accessibility:status"),
  requestAccessibilityPermission: () => ipcRenderer.invoke("accessibility:request"),
  wakeApi: () => ipcRenderer.invoke("orb:wakeApi"),
});
