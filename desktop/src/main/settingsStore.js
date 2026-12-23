const fs = require("fs");
const path = require("path");

function loadContract() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "shared", "edith-orb-contract.json") : "",
    path.resolve(__dirname, "../../../shared/edith-orb-contract.json"),
    path.resolve(__dirname, "../../shared/edith-orb-contract.json"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return JSON.parse(fs.readFileSync(candidate, "utf8"));
    }
  }
  throw new Error("Could not locate shared/edith-orb-contract.json");
}

const contract = loadContract();

function getDefaultExcludedApps(platform = process.platform) {
  if (platform === "darwin") {
    return [...contract.desktop.defaultExcludedApps.darwin];
  }
  return [...contract.desktop.defaultExcludedApps.win32];
}

function getDefaultSettings(platform = process.platform) {
  return {
    apiBaseUrl: contract.urls.defaultApiBaseUrl,
    webAppUrl: contract.urls.defaultWebAppUrl,
    hotkey: contract.desktop.defaultHotkey,
    grammarLevel: contract.quickGrammar.defaultLevel,
    grammarTemperature: contract.quickGrammar.defaultTemperature,
    grammarMaxTokens: contract.quickGrammar.defaultMaxTokens,
    orbVisible: true,
    orbEdge: "right",
    orbYRatio: 0.62,
    launchAtLogin: false,
    accessibilityLiveMode: false,
    excludedApps: getDefaultExcludedApps(platform),
  };
}

function sanitizeSettings(raw, platform = process.platform) {
  const defaults = getDefaultSettings(platform);
  const src = raw && typeof raw === "object" ? raw : {};

  const level = ["minimal", "smooth", "polite"].includes(src.grammarLevel)
    ? src.grammarLevel
    : defaults.grammarLevel;

  const rawTemp = Number(src.grammarTemperature);
  const grammarTemperature = Number.isFinite(rawTemp)
    ? Math.round(Math.max(0, Math.min(1.5, rawTemp)) * 100) / 100
    : defaults.grammarTemperature;

  const rawMaxTokens = Number(src.grammarMaxTokens);
  const grammarMaxTokens = Number.isFinite(rawMaxTokens)
    ? Math.max(128, Math.min(2048, Math.round(rawMaxTokens)))
    : defaults.grammarMaxTokens;

  const orbEdge = src.orbEdge === "left" ? "left" : "right";
  const rawY = Number(src.orbYRatio);
  const orbYRatio = Number.isFinite(rawY) ? Math.max(0.08, Math.min(0.92, rawY)) : defaults.orbYRatio;

  const apiBaseUrl =
    typeof src.apiBaseUrl === "string" && /^https?:\/\//i.test(src.apiBaseUrl.trim())
      ? src.apiBaseUrl.trim().replace(/\/+$/, "")
      : defaults.apiBaseUrl;

  const webAppUrl =
    typeof src.webAppUrl === "string" && /^https?:\/\//i.test(src.webAppUrl.trim())
      ? src.webAppUrl.trim().replace(/\/+$/, "")
      : defaults.webAppUrl;

  const hotkey =
    typeof src.hotkey === "string" && src.hotkey.trim().length > 0
      ? src.hotkey.trim()
      : defaults.hotkey;

  const excludedApps = Array.isArray(src.excludedApps)
    ? Array.from(
        new Set(
          src.excludedApps
            .map((item) => String(item || "").trim().toLowerCase())
            .filter(Boolean),
        ),
      )
    : defaults.excludedApps;

  return {
    apiBaseUrl,
    webAppUrl,
    hotkey,
    grammarLevel: level,
    grammarTemperature,
    grammarMaxTokens,
    orbVisible: typeof src.orbVisible === "boolean" ? src.orbVisible : defaults.orbVisible,
    orbEdge,
    orbYRatio,
    launchAtLogin: Boolean(src.launchAtLogin),
    accessibilityLiveMode: Boolean(src.accessibilityLiveMode),
    excludedApps,
  };
}

class SettingsStore {
  constructor(userDataDir, platform = process.platform) {
    this.platform = platform;
    this.filePath = path.join(userDataDir, "edith-settings.json");
    this.settings = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        return sanitizeSettings(parsed, this.platform);
      }
    } catch {
      // Fall back to defaults on corrupt JSON
    }
    return getDefaultSettings(this.platform);
  }

  get() {
    return { ...this.settings, excludedApps: [...this.settings.excludedApps] };
  }

  update(patch) {
    this.settings = sanitizeSettings({ ...this.settings, ...(patch || {}) }, this.platform);
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), "utf8");
    } catch {
      // Ignore write failures in read-only test contexts
    }
    return this.get();
  }
}

module.exports = {
  contract,
  SettingsStore,
  getDefaultSettings,
  getDefaultExcludedApps,
  sanitizeSettings,
};
