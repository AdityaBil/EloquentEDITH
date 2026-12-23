const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("edithOrbDesktop", {
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch) => ipcRenderer.invoke("settings:update", patch),
  setExpanded: (expanded, focus = false) =>
    ipcRenderer.invoke("orb:setExpanded", { expanded, focus }),
  setFocusable: (focusable) => ipcRenderer.invoke("orb:setFocusable", focusable),
  dragMove: (x, y) => ipcRenderer.invoke("orb:dragMove", { x, y }),
  dragEnd: (x, y) => ipcRenderer.invoke("orb:dragEnd", { x, y }),
  captureAndExpand: () => ipcRenderer.invoke("orb:captureAndExpand"),
  checkGrammar: (params) => ipcRenderer.invoke("orb:checkGrammar", params),
  applyReplace: (text) => ipcRenderer.invoke("orb:applyReplace", { text }),
  copyText: (text) => ipcRenderer.invoke("orb:copyText", { text }),
  openStudio: () => ipcRenderer.invoke("orb:openStudio"),
  openSettings: () => ipcRenderer.invoke("orb:openSettings"),
  wakeApi: () => ipcRenderer.invoke("orb:wakeApi"),
  hideOrb: () => ipcRenderer.invoke("orb:setVisible", false),
  onSettingsChanged: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on("settings:changed", listener);
    return () => ipcRenderer.removeListener("settings:changed", listener);
  },
  onExpandedChanged: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on("orb:expandedChanged", listener);
    return () => ipcRenderer.removeListener("orb:expandedChanged", listener);
  },
  onCapturedText: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on("orb:capturedText", listener);
    return () => ipcRenderer.removeListener("orb:capturedText", listener);
  },
  onStatusChanged: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on("orb:statusChanged", listener);
    return () => ipcRenderer.removeListener("orb:statusChanged", listener);
  },
});
