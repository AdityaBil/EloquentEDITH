const { execFile } = require("child_process");
const path = require("path");
const fs = require("fs");
const { clipboard, systemPreferences, shell } = require("electron");
const { contract } = require("./settingsStore");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveWinHelperPath() {
  const packaged = path.join(process.resourcesPath || "", "native", "win-uia.ps1");
  if (fs.existsSync(packaged)) return packaged;
  return path.resolve(__dirname, "../native/win-uia.ps1");
}

function runCommand(cmd, args, timeoutMs = 2500) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve({ ok: false, stdout: "", error: err.message });
        return;
      }
      resolve({ ok: true, stdout: String(stdout || "").trim() });
    });
  });
}

function backupClipboard() {
  const formats = clipboard.availableFormats();
  const data = {};
  if (formats.includes("text/plain")) data.text = clipboard.readText();
  if (formats.includes("text/html")) data.html = clipboard.readHTML();
  if (formats.includes("text/rtf")) data.rtf = clipboard.readRTF();
  return data;
}

function restoreClipboard(backup) {
  if (!backup) return;
  try {
    const payload = {};
    if (typeof backup.text === "string" && backup.text.length > 0) payload.text = backup.text;
    if (typeof backup.html === "string" && backup.html.length > 0) payload.html = backup.html;
    if (typeof backup.rtf === "string" && backup.rtf.length > 0) payload.rtf = backup.rtf;
    if (Object.keys(payload).length > 0) {
      clipboard.write(payload);
    } else {
      clipboard.clear();
    }
  } catch {
    // Ignore clipboard restore race
  }
}

async function getForegroundContext() {
  if (process.platform === "win32") {
    const helper = resolveWinHelperPath();
    const res = await runCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      helper,
      "-Action",
      "inspect",
    ]);
    if (res.ok && res.stdout) {
      try {
        const parsed = JSON.parse(res.stdout);
        return {
          appName: String(parsed.appName || "").toLowerCase(),
          isPassword: Boolean(parsed.isPassword),
          selectedText: String(parsed.selectedText || ""),
        };
      } catch {
        // Fallback below
      }
    }
    return { appName: "", isPassword: false, selectedText: "" };
  }

  if (process.platform === "darwin") {
    const script = [
      'tell application "System Events"',
      "  set frontApp to first application process whose frontmost is true",
      "  set bundleId to bundle identifier of frontApp",
      "  set isSecure to false",
      "  try",
      "    set focusedEl to value of attribute \"AXFocusedUIElement\" of frontApp",
      "    if subrole of focusedEl is \"AXSecureTextField\" then set isSecure to true",
      "  end try",
      '  return (bundleId as text) & "|" & (isSecure as text)',
      "end tell",
    ].join("\n");
    const res = await runCommand("osascript", ["-e", script]);
    if (res.ok && res.stdout) {
      const [bundleId = "", secureFlag = "false"] = res.stdout.split("|");
      return {
        appName: bundleId.trim().toLowerCase(),
        isPassword: secureFlag.trim().toLowerCase() === "true",
        selectedText: "",
      };
    }
    return { appName: "", isPassword: false, selectedText: "" };
  }

  return { appName: "", isPassword: false, selectedText: "" };
}

async function triggerCopyKeystroke() {
  if (process.platform === "win32") {
    const helper = resolveWinHelperPath();
    return runCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      helper,
      "-Action",
      "copy",
    ]);
  }
  if (process.platform === "darwin") {
    return runCommand("osascript", [
      "-e",
      'tell application "System Events" to keystroke "c" using {command down}',
    ]);
  }
  return { ok: false };
}

async function triggerPasteKeystroke() {
  if (process.platform === "win32") {
    const helper = resolveWinHelperPath();
    return runCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      helper,
      "-Action",
      "paste",
    ]);
  }
  if (process.platform === "darwin") {
    return runCommand("osascript", [
      "-e",
      'tell application "System Events" to keystroke "v" using {command down}',
    ]);
  }
  return { ok: false };
}

function isAppExcluded(appName, excludedApps = []) {
  if (!appName) return false;
  const lower = appName.toLowerCase();
  return excludedApps.some((item) => {
    const token = String(item || "").trim().toLowerCase();
    return token && (lower === token || lower.includes(token));
  });
}

/**
 * Select & Fix capture flow:
 * 1. Inspect foreground app & password field guardrails.
 * 2. Use UI Automation selection if available (Windows Live Mode), otherwise
 *    back up clipboard, send clean Ctrl+C / Cmd+C, and read selected text.
 */
async function captureSelection({ excludedApps = [], useUiaFirst = false } = {}) {
  const ctx = await getForegroundContext();

  if (ctx.isPassword) {
    return {
      text: "",
      blocked: true,
      reason: "Password or sensitive field detected — auto-capture skipped for privacy.",
      backup: null,
      appName: ctx.appName,
    };
  }

  if (isAppExcluded(ctx.appName, excludedApps)) {
    return {
      text: "",
      blocked: true,
      reason: `Auto-capture paused for excluded app (${ctx.appName}).`,
      backup: null,
      appName: ctx.appName,
    };
  }

  const backup = backupClipboard();

  if (useUiaFirst && ctx.selectedText && ctx.selectedText.trim().length > 0) {
    return {
      text: ctx.selectedText.trim(),
      blocked: false,
      reason: "",
      backup,
      appName: ctx.appName,
    };
  }

  const sentinel = `__EDITH_CAPTURE_${Date.now()}__`;
  clipboard.writeText(sentinel);
  await triggerCopyKeystroke();
  await sleep(140);

  const captured = clipboard.readText();
  if (!captured || captured === sentinel) {
    restoreClipboard(backup);
    return {
      text: "",
      blocked: false,
      reason: "",
      backup: null,
      appName: ctx.appName,
    };
  }

  // Restore original clipboard immediately after reading so user clipboard isn't polluted
  restoreClipboard(backup);

  return {
    text: captured.trim(),
    blocked: false,
    reason: "",
    backup,
    appName: ctx.appName,
  };
}

/**
 * In-place replace flow:
 * Writes refined text to clipboard, triggers Ctrl+V / Cmd+V in the previously
 * focused app, and restores the user's original clipboard after a short delay.
 */
async function replaceSelection(refinedText, backup = null) {
  const activeBackup = backup || backupClipboard();
  clipboard.writeText(String(refinedText || ""));
  await sleep(90);
  const pasted = await triggerPasteKeystroke();
  setTimeout(() => {
    restoreClipboard(activeBackup);
  }, contract.desktop.clipboardRestoreDelayMs);
  return { ok: Boolean(pasted.ok) };
}

function getAccessibilityStatus() {
  if (process.platform === "darwin") {
    return {
      platform: "darwin",
      granted: Boolean(systemPreferences.isTrustedAccessibilityClient(false)),
    };
  }
  if (process.platform === "win32") {
    return {
      platform: "win32",
      granted: true, // Windows UI Automation works without a separate OS privacy toggle
    };
  }
  return { platform: process.platform, granted: false };
}

function requestAccessibilityPermission() {
  if (process.platform === "darwin") {
    const granted = Boolean(systemPreferences.isTrustedAccessibilityClient(true));
    if (!granted) {
      shell
        .openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        .catch(() => {});
    }
    return { granted };
  }
  return { granted: process.platform === "win32" };
}

module.exports = {
  getForegroundContext,
  captureSelection,
  replaceSelection,
  getAccessibilityStatus,
  requestAccessibilityPermission,
  isAppExcluded,
};
