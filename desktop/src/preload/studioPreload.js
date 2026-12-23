const { contextBridge, ipcRenderer } = require("electron");

/**
 * Exposed to the Full Studio web app as `window.edithDesktop` so the web UI
 * hides its redundant in-DOM `.edith-orb-layer` and wires the top-right EE
 * header button directly to the native system-wide desktop orb.
 */
contextBridge.exposeInMainWorld("edithDesktop", {
  platform: process.platform,
  isDesktop: true,
  getSettings: () => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch) => ipcRenderer.invoke("settings:update", patch),
  toggleOrb: () => ipcRenderer.invoke("orb:toggle"),
  setOrbVisible: (visible) => ipcRenderer.invoke("orb:setVisible", visible),
  openSettings: () => ipcRenderer.invoke("orb:openSettings"),
  getAccessibilityStatus: () => ipcRenderer.invoke("accessibility:status"),
  requestAccessibilityPermission: () => ipcRenderer.invoke("accessibility:request"),
  onSettingsChanged: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on("settings:changed", listener);
    return () => ipcRenderer.removeListener("settings:changed", listener);
  },
});
