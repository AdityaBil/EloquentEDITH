// Native bridge for Eloquent Edith (Capacitor Android + iOS).
// IMPORTANT: This module must only be imported dynamically when
// `window.Capacitor?.isNativePlatform()` is true, so regular web visitors
// download 0 bytes of it in the initial bundle.
//
// Privacy rule: no draft text, keystrokes, or clipboard history is ever
// persisted here. Only non-sensitive settings (Orb enabled, size, snap edge,
// excluded package list) are stored natively.

import { registerPlugin } from "@capacitor/core";

const EdithOrb = registerPlugin("EdithOrb");
const cap = typeof window !== "undefined" ? window.Capacitor : null;

export const isNative = Boolean(cap?.isNativePlatform?.());
export const platform = isNative ? (cap?.getPlatform?.() === "ios" ? "ios" : "android") : "web";

function safe(promise, fallback) {
  return Promise.resolve(promise).catch(() => fallback);
}

export const DEFAULT_EXCLUDED_APPS = [
  { pkg: "com.google.android.apps.authenticator2", label: "Google Authenticator" },
  { pkg: "com.microsoft.authenticator", label: "Microsoft Authenticator" },
  { pkg: "com.authy.authy", label: "Authy" },
  { pkg: "com.bitwarden.mobile", label: "Bitwarden" },
  { pkg: "com.onepassword.android", label: "1Password" },
  { pkg: "com.lastpass.lpandroid", label: "LastPass" },
  { pkg: "com.dashlane", label: "Dashlane" },
  { pkg: "com.chase.sig.android", label: "Chase" },
  { pkg: "com.bankofamerica.cashpromobile", label: "Bank of America" },
  { pkg: "com.wellsfargomobile", label: "Wells Fargo" },
  { pkg: "com.citi.citimobile", label: "Citi" },
  { pkg: "com.paypal.android.p2pmobile", label: "PayPal" },
  { pkg: "com.squareup.cash", label: "Cash App" },
  { pkg: "com.venmo", label: "Venmo" },
  { pkg: "com.revolut.revolut", label: "Revolut" },
  { pkg: "net.one97.paytm", label: "Paytm" },
  { pkg: "com.phonepe.app", label: "PhonePe" },
  { pkg: "com.google.android.apps.walletnfcrel", label: "Google Wallet" },
  { pkg: "com.samsung.android.spay", label: "Samsung Wallet" },
];

export const DEFAULT_ORB_CONFIG = {
  enabled: false,
  inAppOrb: false,
  sizeDp: 48,
  opacity: 0.9,
  snapEdge: "free",
  liveAssist: false,
  grammarLevel: "minimal",
  grammarTemperature: 0.0,
  grammarMaxTokens: 512,
  excludedPackages: DEFAULT_EXCLUDED_APPS.map((item) => item.pkg),
};

export function getOverlayPermissionStatus() {
  if (platform !== "android") return Promise.resolve({ granted: true });
  return safe(EdithOrb.getOverlayPermissionStatus(), { granted: false });
}

export function requestOverlayPermission() {
  if (platform !== "android") return Promise.resolve({ granted: true });
  return safe(EdithOrb.requestOverlayPermission(), { granted: false });
}

export function getAccessibilityStatus() {
  if (platform !== "android") return Promise.resolve({ enabled: false, connected: false });
  return safe(EdithOrb.getAccessibilityStatus(), { enabled: false, connected: false });
}

export function openAccessibilitySettings() {
  if (platform !== "android") return openAppSettings();
  return safe(EdithOrb.openAccessibilitySettings(), null);
}

export function openAppSettings() {
  return safe(EdithOrb.openAppSettings(), null);
}

export function getOrbConfig() {
  return safe(EdithOrb.getOrbConfig(), DEFAULT_ORB_CONFIG);
}

export function startOrbService(config) {
  if (platform !== "android") return Promise.resolve({ running: false });
  return safe(EdithOrb.startOrbService({ config }), { running: false });
}

export function stopOrbService() {
  if (platform !== "android") return Promise.resolve({ running: false });
  return safe(EdithOrb.stopOrbService(), { running: false });
}

export function updateOrbConfig(config) {
  return safe(EdithOrb.updateOrbConfig({ config }), { running: false });
}

export function getPendingSharedText() {
  return safe(EdithOrb.getPendingSharedText(), { text: "" });
}

export function onSharedText(handler) {
  if (typeof EdithOrb.addListener !== "function") return Promise.resolve({ remove() {} });
  return safe(EdithOrb.addListener("sharedText", (payload) => handler(payload?.text || "")), {
    remove() {},
  });
}

export async function onAppResume(handler) {
  if (isNative) {
    try {
      const { App } = await import("@capacitor/app");
      const handle = await App.addListener("appStateChange", (state) => {
        if (state.isActive) handler();
      });
      return () => handle.remove();
    } catch {
      // Fall through to visibility listener below
    }
  }
  const onVisible = () => {
    if (document.visibilityState === "visible") handler();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
  };
}

export async function hideSplashScreen() {
  if (platform !== "ios") return;
  try {
    const { SplashScreen } = await import("@capacitor/splash-screen");
    await SplashScreen.hide();
  } catch {
    // Splash auto-hides; ignore
  }
}
