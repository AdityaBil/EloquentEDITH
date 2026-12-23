const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  screen,
  clipboard,
  nativeImage,
  shell,
} = require("electron");
const { SettingsStore, contract } = require("./settingsStore");
const {
  captureSelection,
  replaceSelection,
  getAccessibilityStatus,
  requestAccessibilityPermission,
} = require("./osBridge");

const ORB_COLLAPSED_SIZE = 72; // 52px orb + halo glow padding
const MINI_BAR_WIDTH = contract.desktop.miniBarWidthPx || 440;
const MINI_BAR_HEIGHT = 430;
const EDGE_MARGIN = 14;

let settingsStore = null;
let grammarClient = null;
let orbWindow = null;
let studioWindow = null;
let settingsWindow = null;
let tray = null;
let isExpanded = false;
let isQuitting = false;
let activeHotkey = null;
let activeAbortController = null;
let lastClipboardBackup = null;

async function loadGrammarClient(apiBaseUrl) {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "shared", "edith-orb-client.mjs") : "",
    path.resolve(__dirname, "../../../shared/edith-orb-client.mjs"),
    path.resolve(__dirname, "../../shared/edith-orb-client.mjs"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate).href);
      return new mod.EdithGrammarClient({ apiBaseUrl });
    }
  }
  throw new Error("Could not locate shared/edith-orb-client.mjs");
}

function createTrayIcon() {
  const iconCandidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "assets", "icon.png") : "",
    path.resolve(__dirname, "../../assets/icon.png"),
  ].filter(Boolean);
  for (const assetIcon of iconCandidates) {
    if (fs.existsSync(assetIcon)) {
      const img = nativeImage.createFromPath(assetIcon);
      if (!img.isEmpty()) {
        return img.resize({ width: 18, height: 18 });
      }
    }
  }
  // Crisp SVG fallback icon (18x18 obsidian badge with lime EE accent)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="14" fill="#101316" stroke="#d4e57a" stroke-width="2.5"/>
    <text x="16" y="21" text-anchor="middle" font-family="Georgia, serif" font-weight="700" font-size="13" fill="#f1eee8">EE</text>
  </svg>`;
  return nativeImage
    .createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`)
    .resize({ width: 18, height: 18 });
}

function getWorkAreaForPoint(x, y) {
  const display =
    typeof x === "number" && typeof y === "number"
      ? screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) })
      : screen.getPrimaryDisplay();
  return display.workArea;
}

function computeCollapsedBounds(settings) {
  const wa = screen.getPrimaryDisplay().workArea;
  const x =
    settings.orbEdge === "left"
      ? wa.x + EDGE_MARGIN
      : wa.x + wa.width - ORB_COLLAPSED_SIZE - EDGE_MARGIN;
  const rawY = wa.y + Math.round(wa.height * settings.orbYRatio - ORB_COLLAPSED_SIZE / 2);
  const y = Math.max(wa.y + EDGE_MARGIN, Math.min(wa.y + wa.height - ORB_COLLAPSED_SIZE - EDGE_MARGIN, rawY));
  return { x, y, width: ORB_COLLAPSED_SIZE, height: ORB_COLLAPSED_SIZE };
}

function computeExpandedBounds() {
  if (!orbWindow) {
    const wa = screen.getPrimaryDisplay().workArea;
    return {
      x: wa.x + wa.width - MINI_BAR_WIDTH - EDGE_MARGIN,
      y: wa.y + Math.max(EDGE_MARGIN, Math.round((wa.height - MINI_BAR_HEIGHT) / 2)),
      width: MINI_BAR_WIDTH,
      height: MINI_BAR_HEIGHT,
    };
  }
  const cur = orbWindow.getBounds();
  const wa = getWorkAreaForPoint(cur.x + cur.width / 2, cur.y + cur.height / 2);
  const onLeft = cur.x + cur.width / 2 < wa.x + wa.width / 2;
  const x = onLeft
    ? Math.max(wa.x + EDGE_MARGIN, cur.x)
    : Math.max(wa.x + EDGE_MARGIN, Math.min(wa.x + wa.width - MINI_BAR_WIDTH - EDGE_MARGIN, cur.x + cur.width - MINI_BAR_WIDTH));
  const y = Math.max(
    wa.y + EDGE_MARGIN,
    Math.min(wa.y + wa.height - MINI_BAR_HEIGHT - EDGE_MARGIN, cur.y - 24),
  );
  return { x: Math.round(x), y: Math.round(y), width: MINI_BAR_WIDTH, height: MINI_BAR_HEIGHT };
}

function setOrbExpanded(nextExpanded, { focus = false } = {}) {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  isExpanded = Boolean(nextExpanded);
  const settings = settingsStore.get();

  if (isExpanded) {
    const bounds = computeExpandedBounds();
    orbWindow.setFocusable(true);
    orbWindow.setBounds(bounds, true);
    if (!orbWindow.isVisible()) orbWindow.showInactive();
    if (focus) orbWindow.focus();
  } else {
    const bounds = computeCollapsedBounds(settings);
    orbWindow.blur();
    orbWindow.setFocusable(false);
    orbWindow.setBounds(bounds, true);
    if (settings.orbVisible && !orbWindow.isVisible()) {
      orbWindow.showInactive();
    }
  }
  orbWindow.webContents.send("orb:expandedChanged", { expanded: isExpanded });
}

function snapOrbToNearestEdge(windowX, windowY) {
  if (!orbWindow || orbWindow.isDestroyed() || isExpanded) return;
  const wa = getWorkAreaForPoint(windowX + ORB_COLLAPSED_SIZE / 2, windowY + ORB_COLLAPSED_SIZE / 2);
  const centerX = windowX + ORB_COLLAPSED_SIZE / 2;
  const edge = centerX < wa.x + wa.width / 2 ? "left" : "right";
  const clampedY = Math.max(
    wa.y + EDGE_MARGIN,
    Math.min(wa.y + wa.height - ORB_COLLAPSED_SIZE - EDGE_MARGIN, windowY),
  );
  const targetX = edge === "left" ? wa.x + EDGE_MARGIN : wa.x + wa.width - ORB_COLLAPSED_SIZE - EDGE_MARGIN;
  const yRatio = Math.max(0.08, Math.min(0.92, (clampedY - wa.y + ORB_COLLAPSED_SIZE / 2) / wa.height));

  orbWindow.setBounds(
    { x: Math.round(targetX), y: Math.round(clampedY), width: ORB_COLLAPSED_SIZE, height: ORB_COLLAPSED_SIZE },
    true,
  );
  settingsStore.update({ orbEdge: edge, orbYRatio: Number(yRatio.toFixed(4)) });
}

function createOrbWindow() {
  const settings = settingsStore.get();
  const initialBounds = computeCollapsedBounds(settings);

  orbWindow = new BrowserWindow({
    ...initialBounds,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "../preload/orbPreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform === "darwin") {
    orbWindow.setAlwaysOnTop(true, "screen-saver", 1);
    orbWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } else {
    orbWindow.setAlwaysOnTop(true, "pop-up-menu");
  }

  orbWindow.loadFile(path.join(__dirname, "../renderer/orb.html"));

  orbWindow.once("ready-to-show", () => {
    if (settingsStore.get().orbVisible) {
      orbWindow.showInactive();
    }
    orbWindow.webContents.send("settings:changed", settingsStore.get());
  });

  orbWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      setOrbVisible(false);
    }
  });
}

function setOrbVisible(visible) {
  const next = settingsStore.update({ orbVisible: Boolean(visible) });
  if (orbWindow && !orbWindow.isDestroyed()) {
    if (next.orbVisible) {
      setOrbExpanded(false);
      orbWindow.showInactive();
    } else {
      isExpanded = false;
      orbWindow.hide();
    }
  }
  broadcastSettings(next);
  rebuildTrayMenu();
  return { visible: next.orbVisible };
}

function openStudioWindow() {
  const settings = settingsStore.get();
  if (studioWindow && !studioWindow.isDestroyed()) {
    if (studioWindow.isMinimized()) studioWindow.restore();
    studioWindow.show();
    studioWindow.focus();
    return;
  }

  studioWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 820,
    minHeight: 600,
    backgroundColor: contract.theme.bg,
    title: "Eloquent Edith Studio",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/studioPreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  studioWindow.loadURL(settings.webAppUrl).catch(() => {
    // Fallback if offline
  });

  studioWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });

  studioWindow.on("closed", () => {
    studioWindow = null;
  });
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 540,
    height: 680,
    resizable: false,
    backgroundColor: contract.theme.bg,
    title: "Eloquent Edith — Desktop Settings",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/settingsPreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  settingsWindow.loadFile(path.join(__dirname, "../renderer/settings.html"));
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
}

function broadcastSettings(settings) {
  for (const win of [orbWindow, studioWindow, settingsWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send("settings:changed", settings);
    }
  }
}

function applyLaunchAtLogin(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: true,
    });
  } catch {
    // Ignore on unsupported Linux/dev setups
  }
}

function registerGlobalHotkey(hotkey) {
  if (activeHotkey) {
    try {
      globalShortcut.unregister(activeHotkey);
    } catch {
      // ignore
    }
    activeHotkey = null;
  }
  if (!hotkey) return false;
  try {
    const ok = globalShortcut.register(hotkey, () => {
      handleSelectAndFix();
    });
    if (ok) activeHotkey = hotkey;
    return ok;
  } catch {
    return false;
  }
}

async function handleSelectAndFix() {
  const settings = settingsStore.get();
  const capture = await captureSelection({
    excludedApps: settings.excludedApps,
    useUiaFirst: settings.accessibilityLiveMode,
  });

  lastClipboardBackup = capture.backup;

  if (!settings.orbVisible) {
    setOrbVisible(true);
  }
  setOrbExpanded(true, { focus: true });

  if (orbWindow && !orbWindow.isDestroyed()) {
    orbWindow.webContents.send("orb:capturedText", {
      text: capture.text,
      blocked: capture.blocked,
      reason: capture.reason,
      appName: capture.appName,
      autoCheck: Boolean(capture.text && !capture.blocked),
    });
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const settings = settingsStore.get();
  const menu = Menu.buildFromTemplate([
    {
      label: settings.orbVisible ? "Hide Floating Orb" : "Show Floating Orb",
      click: () => setOrbVisible(!settings.orbVisible),
    },
    {
      label: `Quick Grammar (${settings.hotkey})`,
      click: () => handleSelectAndFix(),
    },
    { type: "separator" },
    {
      label: "Open Full Studio",
      click: () => openStudioWindow(),
    },
    {
      label: "Launch at Login",
      type: "checkbox",
      checked: settings.launchAtLogin,
      click: (item) => {
        const next = settingsStore.update({ launchAtLogin: item.checked });
        applyLaunchAtLogin(next.launchAtLogin);
        broadcastSettings(next);
      },
    },
    {
      label: "API Endpoint & Settings…",
      click: () => openSettingsWindow(),
    },
    { type: "separator" },
    {
      label: "Quit Eloquent Edith",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip("Eloquent Edith — Quick Grammar Orb");
  tray.on("click", () => {
    const settings = settingsStore.get();
    if (!settings.orbVisible) {
      setOrbVisible(true);
    } else {
      setOrbExpanded(!isExpanded, { focus: !isExpanded });
    }
  });
  rebuildTrayMenu();
}

function wireIpcHandlers() {
  ipcMain.handle("settings:get", () => settingsStore.get());

  ipcMain.handle("settings:update", (_event, patch) => {
    const prev = settingsStore.get();
    const next = settingsStore.update(patch);

    if (next.apiBaseUrl !== prev.apiBaseUrl && grammarClient) {
      grammarClient.setApiBaseUrl(next.apiBaseUrl);
      grammarClient.wake().catch(() => {});
    }
    if (next.hotkey !== prev.hotkey) {
      registerGlobalHotkey(next.hotkey);
    }
    if (next.launchAtLogin !== prev.launchAtLogin) {
      applyLaunchAtLogin(next.launchAtLogin);
    }
    if (next.orbVisible !== prev.orbVisible) {
      setOrbVisible(next.orbVisible);
    }

    broadcastSettings(next);
    rebuildTrayMenu();
    return next;
  });

  ipcMain.handle("orb:toggle", () => {
    const current = settingsStore.get();
    return setOrbVisible(!current.orbVisible);
  });

  ipcMain.handle("orb:setVisible", (_event, visible) => setOrbVisible(Boolean(visible)));

  ipcMain.handle("orb:setExpanded", (_event, payload) => {
    const expanded = Boolean(payload?.expanded);
    const focus = Boolean(payload?.focus);
    setOrbExpanded(expanded, { focus });
    return { expanded: isExpanded };
  });

  ipcMain.handle("orb:setFocusable", (_event, focusable) => {
    if (orbWindow && !orbWindow.isDestroyed()) {
      orbWindow.setFocusable(Boolean(focusable));
      if (focusable) orbWindow.focus();
    }
    return { focusable: Boolean(focusable) };
  });

  ipcMain.handle("orb:dragMove", (_event, { x, y }) => {
    if (orbWindow && !orbWindow.isDestroyed() && !isExpanded) {
      orbWindow.setPosition(Math.round(x), Math.round(y));
    }
  });

  ipcMain.handle("orb:dragEnd", (_event, { x, y }) => {
    snapOrbToNearestEdge(Math.round(x), Math.round(y));
    return settingsStore.get();
  });

  ipcMain.handle("orb:captureAndExpand", async () => {
    await handleSelectAndFix();
    return { ok: true };
  });

  ipcMain.handle("orb:checkGrammar", async (_event, params) => {
    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;

    try {
      const result = await grammarClient.checkGrammar(params, {
        signal,
        onStatus: (status) => {
          if (orbWindow && !orbWindow.isDestroyed()) {
            orbWindow.webContents.send("orb:statusChanged", { status });
          }
        },
      });
      return { ok: true, data: result };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || "Grammar check failed.",
        status: err?.status || 0,
        retryAfterSeconds: err?.retryAfterSeconds || 0,
        code: err?.code || "ERROR",
      };
    }
  });

  ipcMain.handle("orb:applyReplace", async (_event, { text }) => {
    if (!text) return { ok: false };
    // Collapse & unfocus first so OS restores focus to the target app
    setOrbExpanded(false);
    if (process.platform === "darwin") {
      app.hide();
    }
    const res = await replaceSelection(text, lastClipboardBackup);
    lastClipboardBackup = null;
    if (process.platform === "darwin" && settingsStore.get().orbVisible && orbWindow && !orbWindow.isDestroyed()) {
      setTimeout(() => {
        if (orbWindow && !orbWindow.isDestroyed()) orbWindow.showInactive();
      }, 260);
    }
    return res;
  });

  ipcMain.handle("orb:copyText", (_event, { text }) => {
    clipboard.writeText(String(text || ""));
    return { ok: true };
  });

  ipcMain.handle("orb:openStudio", () => {
    openStudioWindow();
    return { ok: true };
  });

  ipcMain.handle("orb:openSettings", () => {
    openSettingsWindow();
    return { ok: true };
  });

  ipcMain.handle("orb:wakeApi", async () => {
    if (!grammarClient) return { status: "cold" };
    return grammarClient.wake();
  });

  ipcMain.handle("accessibility:status", () => getAccessibilityStatus());
  ipcMain.handle("accessibility:request", () => requestAccessibilityPermission());
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    openStudioWindow();
  });

  app.whenReady().then(async () => {
    if (process.platform === "darwin" && app.dock) {
      app.dock.hide(); // Live unobtrusively in Menu Bar until Studio is opened
    }

    settingsStore = new SettingsStore(app.getPath("userData"), process.platform);
    const settings = settingsStore.get();
    grammarClient = await loadGrammarClient(settings.apiBaseUrl);

    wireIpcHandlers();
    createOrbWindow();
    createTray();
    registerGlobalHotkey(settings.hotkey);
    applyLaunchAtLogin(settings.launchAtLogin);

    // Non-blocking cold-start wake ping on startup
    grammarClient.wake().catch(() => {});
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
  });

  app.on("window-all-closed", (event) => {
    // Keep tray & background orb alive
    event.preventDefault();
  });
}
