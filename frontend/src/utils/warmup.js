// Highest-priority, deduplicated LLM engine warmup fired immediately at module boot
// (before React mounts or decorative artwork/animations run).
// Zero user draft data is ever sent.

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

let preconnected = false;
function ensureApiPreconnect() {
  if (preconnected || !API_BASE || typeof document === "undefined") return;
  try {
    const origin = new URL(API_BASE, window.location.origin).origin;
    if (origin === window.location.origin) return;
    preconnected = true;
    const pre = document.createElement("link");
    pre.rel = "preconnect";
    pre.href = origin;
    pre.crossOrigin = "anonymous";
    document.head.appendChild(pre);
    const dns = document.createElement("link");
    dns.rel = "dns-prefetch";
    dns.href = origin;
    document.head.appendChild(dns);
  } catch {
    // Ignore invalid URL strings safely
  }
}

let bootPromise = null;
let bootResult = null; // "ready" | "offline" | null

export function startEngineWarmup() {
  if (bootPromise) return bootPromise;
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return Promise.resolve("offline");
  }
  ensureApiPreconnect();
  bootPromise = fetch(`${API_BASE}/health?warm=1`, {
    method: "GET",
    priority: "high",
    keepalive: true,
    cache: "no-store",
  })
    .then(async (res) => {
      if (!res.ok) {
        bootResult = "offline";
        return "offline";
      }
      const data = await res.json().catch(() => null);
      // Backend already kicked off background TLS + LLM pool warmup for both clients.
      bootResult = data && data.status === "ok" ? "ready" : "offline";
      return bootResult;
    })
    .catch(() => {
      bootResult = "offline";
      return "offline";
    });
  return bootPromise;
}

export function getCachedWarmupState() {
  return bootResult;
}

export function registerPassThroughSWDeferred() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  };
  const schedule = () => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(register, { timeout: 3500 });
    } else {
      window.setTimeout(register, 1500);
    }
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}
