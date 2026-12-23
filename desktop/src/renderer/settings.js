const api = window.edithSettingsDesktop;

const apiUrlInput = document.getElementById("api-url");
const webUrlInput = document.getElementById("web-url");
const hotkeyInput = document.getElementById("hotkey");
const launchLoginInput = document.getElementById("launch-login");
const liveModeInput = document.getElementById("live-mode");
const excludedAppsInput = document.getElementById("excluded-apps");
const axStatusEl = document.getElementById("ax-status");
const btnAxGrant = document.getElementById("btn-ax-grant");
const saveStatusEl = document.getElementById("save-status");

async function refreshAccessibility() {
  const ax = await api.getAccessibilityStatus();
  if (ax.granted) {
    axStatusEl.textContent =
      ax.platform === "darwin"
        ? "macOS Accessibility: Granted"
        : "Windows UI Automation: Ready";
    btnAxGrant.style.display = ax.platform === "darwin" ? "none" : "none";
  } else {
    axStatusEl.textContent =
      "macOS Accessibility not granted — clipboard fallback active. Grant in System Settings → Privacy & Security → Accessibility.";
    btnAxGrant.style.display = "inline-block";
  }
}

async function hydrate() {
  const settings = await api.getSettings();
  apiUrlInput.value = settings.apiBaseUrl || "";
  webUrlInput.value = settings.webAppUrl || "";
  hotkeyInput.value = settings.hotkey || "CommandOrControl+Shift+E";
  launchLoginInput.checked = Boolean(settings.launchAtLogin);
  liveModeInput.checked = Boolean(settings.accessibilityLiveMode);
  excludedAppsInput.value = (settings.excludedApps || []).join("\n");
  await refreshAccessibility();
}

document.getElementById("preset-render").addEventListener("click", () => {
  apiUrlInput.value = "https://eloquentedith.onrender.com";
});

document.getElementById("preset-local").addEventListener("click", () => {
  apiUrlInput.value = "http://127.0.0.1:8000";
});

document.getElementById("btn-test-api").addEventListener("click", async () => {
  saveStatusEl.textContent = "Waking API…";
  const res = await api.wakeApi();
  saveStatusEl.textContent =
    res?.status === "ok" ? `API online (engine: ${res.engine || "ready"})` : "API unreachable or cold-starting.";
});

btnAxGrant.addEventListener("click", async () => {
  await api.requestAccessibilityPermission();
  setTimeout(refreshAccessibility, 1200);
});

document.getElementById("btn-save").addEventListener("click", async () => {
  const excludedApps = excludedAppsInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  await api.updateSettings({
    apiBaseUrl: apiUrlInput.value.trim(),
    webAppUrl: webUrlInput.value.trim(),
    hotkey: hotkeyInput.value.trim(),
    launchAtLogin: launchLoginInput.checked,
    accessibilityLiveMode: liveModeInput.checked,
    excludedApps,
  });

  saveStatusEl.textContent = "Settings saved.";
  setTimeout(() => {
    saveStatusEl.textContent = "";
  }, 2000);
});

hydrate();
