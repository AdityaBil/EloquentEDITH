import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  Clipboard,
  Copy,
  Download,
  Feather,
  Gauge,
  Menu,
  Orbit as OrbitIcon,
  PenLine,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";
import FormattedNotes from "./components/FormattedNotes";
import AnimatedCheck from "./components/AnimatedCheck";
import EditorialBackdrop from "./components/EditorialBackdrop";
import MagneticButton from "./components/MagneticButton";
import VintageBook from "./components/VintageBook";
import LiquidTitle from "./components/LiquidTitle";
import { useVelocityTilt } from "./hooks/useVelocityTilt";
import { useCardSpotlight } from "./hooks/useCardSpotlight";
import { computeFallbackWordDiff } from "./utils/textDiff";
import { API_BASE, startEngineWarmup, warmEngineNow } from "./utils/warmup";

// Code-split heavy optional surfaces so initial interactive paint stays ultra-fast
const GrammarStudio = lazy(() => import("./components/GrammarStudio"));
const LevelHierarchyModal = lazy(() => import("./components/LevelHierarchyModal"));
const InstallAppModal = lazy(() => import("./components/InstallAppModal"));
const EdithOrb = lazy(() => import("./components/EdithOrb"));
const MobileOrbSettings = lazy(() => import("./components/MobileOrbSettings"));

// Native bridge (Capacitor) is imported dynamically only inside a native shell.
function isNativeShell() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.Capacitor?.isNativePlatform?.() || window.edithAndroid || window.edithIOS)
  );
}

function isDesktopShell() {
  return typeof window !== "undefined" && Boolean(window.edithDesktop?.isDesktop);
}

const WEB_ORB_CONFIG = {
  enabled: false,
  inAppOrb: false,
  sizeDp: 48,
  opacity: 0.92,
  snapEdge: "free",
  liveAssist: false,
  grammarLevel: "minimal",
  grammarTemperature: 0.0,
  grammarMaxTokens: 512,
  excludedPackages: [],
};

function getInitialMode() {
  if (typeof window === "undefined") return "enhance";
  const param = new URLSearchParams(window.location.search).get("mode");
  return ["enhance", "synonyms", "polish", "grammar"].includes(param) ? param : "enhance";
}

function isStandaloneMode() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator?.standalone === true
  );
}

function isLikelyMobileDevice() {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod/i.test(ua) || Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}

const MODES = {
  enhance: {
    label: "Enhance phrase",
    eyebrow: "Refine your expression",
    icon: Sparkles,
    title: "Make the ordinary feel exact.",
    description: "Elevate a sentence without losing its meaning, energy, or point of view.",
    placeholder: "Paste a sentence that deserves a sharper turn of phrase…",
    examples: ["This is an ideal opportunity.", "We need to rethink the old approach."],
    action: "Enhance to C2",
  },
  synonyms: {
    label: "C2 synonyms",
    eyebrow: "Find the word behind the word",
    icon: BookOpen,
    title: "Choose nuance, not decoration.",
    description: "Explore high-precision alternatives with the context that makes each one fit.",
    placeholder: "Enter a word or concept, e.g. ideal…",
    examples: ["ideal", "important", "unreachable"],
    action: "Find C2 synonyms",
  },
  polish: {
    label: "Polish voice",
    eyebrow: "Keep your voice. Raise the finish.",
    icon: PenLine,
    title: "Sound more like yourself at your best.",
    description: "Tighten rhythm and diction while keeping the personality in the original prose.",
    placeholder: "Paste a paragraph you want to polish without flattening…",
    examples: ["Even though I disagree with this philosophy…", "I realized that making software…"],
    action: "Polish prose",
  },
  grammar: {
    label: "Quick grammar",
    eyebrow: "Live chat & DM check",
    icon: CheckCheck,
    title: "Clean up fast. Sound like you.",
    description: "Catch typos, grammar slips, and punctuation mistakes in real time without turning casual chat into formal prose.",
  },
};

const STYLES = ["Natural C2", "Academic", "Literary", "Philosophical", "Poetic", "Formal", "Concise"];
const MODE_KEYS = Object.keys(MODES);

const GRAMMAR_LEVELS = [
  { id: "minimal", label: "Minimal", hint: "Errors only" },
  { id: "smooth", label: "Smooth", hint: "Natural flow" },
  { id: "polite", label: "Polite", hint: "Friendly tone" },
];

const DEFAULT_TEMPERATURE = 0.7;
const DEFAULT_MAX_TOKENS = 768;
const DEFAULT_GRAMMAR_TEMPERATURE = 0.0;
const DEFAULT_GRAMMAR_MAX_TOKENS = 512;
const GENERATE_CACHE_MAX = 40;

function tempLabel(value) {
  if (value <= 0.2) return "Focused";
  if (value <= 0.85) return "Balanced";
  return "Creative";
}

function lerpHex(hexA, hexB, t) {
  const clamped = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * clamped);
  const g = Math.round(ag + (bg - ag) * clamped);
  const bl = Math.round(ab + (bb - ab) * clamped);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

function tempToneColor(value) {
  // Cool slate-lime (0.0) -> crisp accent lime (0.7) -> warm sand-coral (1.5)
  if (value <= 0.7) return lerpHex("#9ebaa2", "#d4e57a", value / 0.7);
  if (value <= 1.15) return lerpHex("#d4e57a", "#dfc29a", (value - 0.7) / 0.45);
  return lerpHex("#dfc29a", "#e07a6b", (value - 1.15) / 0.35);
}

function fallbackCopy(value) {
  const helper = document.createElement("textarea");
  helper.value = value;
  helper.setAttribute("readonly", "");
  helper.style.position = "fixed";
  helper.style.opacity = "0";
  document.body.appendChild(helper);
  helper.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(helper);
  return ok;
}

async function copyText(value) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return fallbackCopy(value);
    }
  }
  return fallbackCopy(value);
}

function App() {
  const [mode, setMode] = useState(getInitialMode);
  const [style, setStyle] = useState("Natural C2");
  const [grammarLevel, setGrammarLevel] = useState("minimal");
  const [temperature, setTemperature] = useState(DEFAULT_TEMPERATURE);
  const [maxTokens, setMaxTokens] = useState(DEFAULT_MAX_TOKENS);
  const [grammarTemperature, setGrammarTemperature] = useState(DEFAULT_GRAMMAR_TEMPERATURE);
  const [grammarMaxTokens, setGrammarMaxTokens] = useState(DEFAULT_GRAMMAR_MAX_TOKENS);
  const [input, setInput] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [apiStatus, setApiStatus] = useState("waking"); // "waking" | "ready" | "offline"
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerActive, setRegisterActive] = useState(0);
  const [view, setView] = useState("result"); // "result" | "compare"
  const [resultVersion, setResultVersion] = useState(0);
  const [synonymCopied, setSynonymCopied] = useState(null);
  const [bookOpen, setBookOpen] = useState(false);
  const [tempActive, setTempActive] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [installedStandalone, setInstalledStandalone] = useState(isStandaloneMode);
  const [isMobileDevice] = useState(isLikelyMobileDevice);
  const [isTypingFocused, setIsTypingFocused] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState(
    typeof document !== "undefined" ? document.hidden : false,
  );
  const [mobileInfo, setMobileInfo] = useState(null); // { bridge, platform } when inside Capacitor
  const [orbConfig, setOrbConfig] = useState(null);
  const [orbSettingsOpen, setOrbSettingsOpen] = useState(false);
  const [inAppOrbOn, setInAppOrbOn] = useState(false);
  const [orbStatus, setOrbStatus] = useState({ status: "idle", count: 0 });
  const [isDesktopHost] = useState(isDesktopShell);
  const [desktopOrbVisible, setDesktopOrbVisible] = useState(false);

  // Ephemeral in-memory cache only (zero localStorage/sessionStorage/IndexedDB)
  const generateCacheRef = useRef(new Map());
  const generateAbortRef = useRef(null);
  const registerRef = useRef(null);
  const registerButtonRef = useRef(null);
  const bookButtonRef = useRef(null);
  const installBtnRef = useRef(null);
  const orbSettingsBtnRef = useRef(null);
  const nativeBridgeRef = useRef(null);
  const orbConfigRef = useRef(null);
  orbConfigRef.current = orbConfig;
  const tempControlRef = useRef(null);
  const tempSettleTimerRef = useRef(null);
  const copyTimerRef = useRef(null);
  const synonymCopyTimerRef = useRef(null);
  const loadingRef = useRef(loading);
  const bookOpenRef = useRef(bookOpen);
  const generateRef = useRef(null);
  loadingRef.current = loading;
  bookOpenRef.current = bookOpen;

  const { impulse: tiltTemp, reset: resetTempTilt } = useVelocityTilt(tempControlRef);
  const editorSpot = useCardSpotlight();
  const resultSpot = useCardSpotlight();

  const isGrammarMode = mode === "grammar";
  const activeTemp = isGrammarMode ? grammarTemperature : temperature;
  const activeMaxTokens = isGrammarMode ? grammarMaxTokens : maxTokens;
  const isCustomParams = isGrammarMode
    ? grammarTemperature !== DEFAULT_GRAMMAR_TEMPERATURE || grammarMaxTokens !== DEFAULT_GRAMMAR_MAX_TOKENS
    : temperature !== DEFAULT_TEMPERATURE || maxTokens !== DEFAULT_MAX_TOKENS;

  const tempPercent = Math.max(0, Math.min(100, (activeTemp / 1.5) * 100));
  const tokensPercent = Math.max(0, Math.min(100, ((activeMaxTokens - 128) / (2048 - 128)) * 100));
  const tempTone = tempToneColor(activeTemp);

  // Reuse the priority boot warmup ping launched in main.jsx (zero duplicate requests)
  useEffect(() => {
    let active = true;
    const onVisible = () => {
      if (document.visibilityState === "visible") warmEngineNow();
    };
    document.addEventListener("visibilitychange", onVisible);
    startEngineWarmup().then((status) => {
      if (active) setApiStatus(status);
    });
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      if (generateAbortRef.current) {
        generateAbortRef.current.abort();
        generateAbortRef.current = null;
      }
    };
  }, []);

  const applyOrbConfig = useCallback(async (patch) => {
    const bridge = nativeBridgeRef.current;
    const base = orbConfigRef.current || (bridge ? bridge.DEFAULT_ORB_CONFIG : WEB_ORB_CONFIG);
    const next = { ...base, ...patch };
    orbConfigRef.current = next;
    setOrbConfig(next);
    if (bridge) {
      if (bridge.platform === "android") {
        if (next.enabled) await bridge.startOrbService(next);
        else await bridge.stopOrbService();
      } else {
        await bridge.updateOrbConfig(next);
      }
    }
    setInAppOrbOn(Boolean(next.inAppOrb) && platformNotAndroid(bridge));
  }, []);

  // Desktop Electron host sync: hydrate orb visibility & push grammar setting updates
  useEffect(() => {
    if (!isDesktopHost || !window.edithDesktop) return undefined;
    let active = true;
    window.edithDesktop.getSettings().then((settings) => {
      if (!active || !settings) return;
      setDesktopOrbVisible(Boolean(settings.orbVisible));
      if (["minimal", "smooth", "polite"].includes(settings.grammarLevel)) {
        setGrammarLevel(settings.grammarLevel);
      }
      if (Number.isFinite(settings.grammarTemperature)) {
        setGrammarTemperature(settings.grammarTemperature);
      }
    }).catch(() => {});
    const unsub = window.edithDesktop.onSettingsChanged?.((settings) => {
      if (!active || !settings) return;
      setDesktopOrbVisible(Boolean(settings.orbVisible));
    });
    return () => {
      active = false;
      if (typeof unsub === "function") unsub();
    };
  }, [isDesktopHost]);

  const handleOrbTrigger = useCallback(async () => {
    const bridge = nativeBridgeRef.current;
    const grammarSnapshot = {
      grammarLevel,
      grammarTemperature: Number(grammarTemperature.toFixed(2)),
      grammarMaxTokens,
    };

    if (isDesktopHost && window.edithDesktop) {
      await window.edithDesktop.updateSettings(grammarSnapshot).catch(() => {});
      const res = await window.edithDesktop.toggleOrb().catch(() => null);
      if (res && typeof res.visible === "boolean") {
        setDesktopOrbVisible(res.visible);
      }
      return;
    }

    if (bridge?.platform === "ios") {
      setOrbSettingsOpen(true);
      return;
    }

    if (bridge?.platform === "android") {
      const active = Boolean(orbConfigRef.current?.enabled);
      if (active) {
        await applyOrbConfig({ enabled: false, inAppOrb: false });
        return;
      }
      const status = await bridge.getOverlayPermissionStatus();
      if (!status?.granted) {
        await applyOrbConfig(grammarSnapshot);
        setOrbSettingsOpen(true);
        return;
      }
      warmEngineNow();
      await applyOrbConfig({
        enabled: true,
        inAppOrb: false,
        ...grammarSnapshot,
      });
      return;
    }

    const currentlyOpen = Boolean(orbConfigRef.current?.inAppOrb);
    if (currentlyOpen) {
      await applyOrbConfig({
        inAppOrb: false,
        ...(bridge?.platform === "ios" ? { enabled: false } : {}),
      });
      return;
    }

    warmEngineNow();
    await applyOrbConfig({
      inAppOrb: true,
      ...(bridge?.platform === "ios" ? { enabled: true } : {}),
      snapEdge: orbConfigRef.current?.snapEdge || "free",
      ...grammarSnapshot,
    });
  }, [applyOrbConfig, grammarLevel, grammarTemperature, grammarMaxTokens]);

  // Keep an active Android floating Orb synced with the app's Quick Grammar settings.
  useEffect(() => {
    const bridge = nativeBridgeRef.current;
    if (!bridge || bridge.platform !== "android" || !orbConfigRef.current?.enabled) return undefined;
    const roundedTemp = Number(grammarTemperature.toFixed(2));
    const timer = window.setTimeout(() => {
      const currentCfg = orbConfigRef.current;
      if (!currentCfg?.enabled) return;
      if (
        currentCfg.grammarLevel === grammarLevel &&
        Number((currentCfg.grammarTemperature ?? 0).toFixed(2)) === roundedTemp &&
        (currentCfg.grammarMaxTokens ?? DEFAULT_GRAMMAR_MAX_TOKENS) === grammarMaxTokens
      ) {
        return;
      }
      const next = {
        ...currentCfg,
        grammarLevel,
        grammarTemperature: roundedTemp,
        grammarMaxTokens,
      };
      orbConfigRef.current = next;
      setOrbConfig(next);
      bridge.updateOrbConfig(next);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [grammarLevel, grammarTemperature, grammarMaxTokens]);

  // Native shell boot: load bridge + settings, read pending share text, resume warmup
  useEffect(() => {
    if (!isNativeShell()) return undefined;
    let cancelled = false;
    let resumeHandle = null;
    let shareHandle = null;

    (async () => {
      let bridge;
      try {
        bridge = await import("./utils/nativeBridge");
      } catch {
        return;
      }
      if (cancelled) return;
      nativeBridgeRef.current = bridge;
      setMobileInfo({ bridge, platform: bridge.platform });

      const stored = await bridge.getOrbConfig();
      if (cancelled) return;
      const merged = { ...bridge.DEFAULT_ORB_CONFIG, ...(stored || {}) };
      orbConfigRef.current = merged;
      setOrbConfig(merged);
      if (bridge.platform === "ios") {
        // In-app Orb is opt-out on iOS; it is the only floating option Apple allows.
        if (merged.enabled && !merged.inAppOrb) {
          const next = { ...merged, inAppOrb: true };
          orbConfigRef.current = next;
          setOrbConfig(next);
          setInAppOrbOn(true);
        } else {
          setInAppOrbOn(Boolean(merged.inAppOrb));
        }
      } else {
        setInAppOrbOn(false);
      }

      warmEngineNow();

      const takePending = async () => {
        const res = await bridge.getPendingSharedText();
        const shared = (res?.text || "").trim();
        if (shared) {
          handoffToMode("enhance", shared.slice(0, 6000));
          warmEngineNow();
        }
      };
      const syncFromNativePrefs = async () => {
        const latest = await bridge.getOrbConfig();
        if (cancelled || !latest) return;
        const mergedLatest = { ...bridge.DEFAULT_ORB_CONFIG, ...latest };
        orbConfigRef.current = mergedLatest;
        setOrbConfig(mergedLatest);
        if (["minimal", "smooth", "polite"].includes(mergedLatest.grammarLevel)) {
          setGrammarLevel(mergedLatest.grammarLevel);
        }
        if (typeof mergedLatest.grammarTemperature === "number" && Number.isFinite(mergedLatest.grammarTemperature)) {
          const clamped = Math.max(0, Math.min(1.5, Math.round(mergedLatest.grammarTemperature * 20) / 20));
          setGrammarTemperature(clamped);
        }
      };
      await takePending();
      shareHandle = await bridge.onSharedText((sharedText) => {
        const shared = (sharedText || "").trim();
        if (shared) handoffToMode("enhance", shared.slice(0, 6000));
      });
      resumeHandle = await bridge.onAppResume(() => {
        warmEngineNow();
        syncFromNativePrefs();
        takePending();
      });
      bridge.hideSplashScreen?.();
    })();

    return () => {
      cancelled = true;
      resumeHandle?.remove?.();
      shareHandle?.remove?.();
    };
  }, []);

  const handleGrammarStatus = useCallback((next) => {
    setOrbStatus({
      status: next?.status || "idle",
      count: Number(next?.count) || 0,
    });
  }, []);

  // Capture Android/Chrome install prompt passively (zero bytes downloaded until user confirms)
  useEffect(() => {
    const handleBeforeInstall = (event) => {
      event.preventDefault();
      setDeferredPrompt(event);
    };
    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setInstalledStandalone(true);
    };
    const handleVisibility = () => setIsTabHidden(document.hidden);

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  // Clear transient timers on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (synonymCopyTimerRef.current !== null) window.clearTimeout(synonymCopyTimerRef.current);
      if (tempSettleTimerRef.current !== null) window.clearTimeout(tempSettleTimerRef.current);
    };
  }, []);

  function wakeTempBadge(autoHideMs = 1050) {
    setTempActive(true);
    if (tempSettleTimerRef.current !== null) {
      window.clearTimeout(tempSettleTimerRef.current);
      tempSettleTimerRef.current = null;
    }
    if (autoHideMs > 0) {
      tempSettleTimerRef.current = window.setTimeout(() => {
        setTempActive(false);
        tempSettleTimerRef.current = null;
      }, autoHideMs);
    }
  }

  // Lock page scroll while the mobile drawer is open, and close it when resizing to desktop
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const media = window.matchMedia("(min-width: 681px)");
    const handleChange = (event) => {
      if (event.matches) setMobileOpen(false);
    };
    if (media.addEventListener) media.addEventListener("change", handleChange);
    return () => {
      document.body.style.overflow = previousOverflow;
      if (media.removeEventListener) media.removeEventListener("change", handleChange);
    };
  }, [mobileOpen]);

  // Close the register popover on outside pointer presses
  useEffect(() => {
    if (!registerOpen) return undefined;
    const handlePointerDown = (event) => {
      if (registerRef.current && !registerRef.current.contains(event.target)) {
        setRegisterOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [registerOpen]);

  const current = MODES[mode];
  const Icon = current.icon;
  const charCount = input.length;
  const modeIndex = Math.max(0, MODE_KEYS.indexOf(mode));
  const levelIndex = Math.max(0, GRAMMAR_LEVELS.findIndex((preset) => preset.id === grammarLevel));

  const resultTitle = useMemo(() => {
    if (mode === "synonyms") return "A more precise vocabulary set";
    if (mode === "polish") return "Polished version";
    return "C2 version";
  }, [mode]);

  const compareTokens = useMemo(() => {
    if (!result || mode === "synonyms") return [];
    const before = input.trim();
    const after = result.main_text || "";
    if (!before || !after) return [];
    return computeFallbackWordDiff(before, after);
  }, [result, mode, input]);

  function resetParameters() {
    resetTempTilt();
    if (isGrammarMode) {
      setGrammarTemperature(DEFAULT_GRAMMAR_TEMPERATURE);
      setGrammarMaxTokens(DEFAULT_GRAMMAR_MAX_TOKENS);
    } else {
      setTemperature(DEFAULT_TEMPERATURE);
      setMaxTokens(DEFAULT_MAX_TOKENS);
    }
  }

  function selectMode(nextMode) {
    if (generateAbortRef.current) {
      generateAbortRef.current.abort();
      generateAbortRef.current = null;
    }
    setLoading(false);
    setMode(nextMode);
    setInput("");
    setResult(null);
    setError("");
    setMobileOpen(false);
    setRegisterOpen(false);
    setView("result");
    setSynonymCopied(null);
    setOrbStatus({ status: "idle", count: 0 });
  }

  function handoffToMode(nextMode, nextText) {
    if (generateAbortRef.current) {
      generateAbortRef.current.abort();
      generateAbortRef.current = null;
    }
    setLoading(false);
    setMode(nextMode);
    setInput(nextText || "");
    setResult(null);
    setError("");
    setCopied(false);
    setMobileOpen(false);
    setRegisterOpen(false);
    setView("result");
    setSynonymCopied(null);
    setOrbStatus({ status: "idle", count: 0 });
  }

  function applyExample(example) {
    setInput(example);
    setResult(null);
    setError("");
  }

  async function generate() {
    const trimmed = input.trim();
    if (!trimmed) {
      setError(mode === "synonyms" ? "Enter a word or concept first." : "Add some writing first.");
      return;
    }

    const roundedTemp = Number(temperature.toFixed(2));
    const cacheKey = `${mode}::${style}::${roundedTemp}::${maxTokens}::${trimmed}`;
    const cache = generateCacheRef.current;
    if (cache.has(cacheKey)) {
      const hit = cache.get(cacheKey);
      cache.delete(cacheKey);
      cache.set(cacheKey, hit);
      setError("");
      setResult({ ...hit, cached: true, latency_seconds: 0 });
      setResultVersion((version) => version + 1);
      return;
    }

    if (generateAbortRef.current) {
      generateAbortRef.current.abort();
    }
    const controller = new AbortController();
    generateAbortRef.current = controller;

    setLoading(true);
    setError("");
    setResult(null);
    setCopied(false);
    setOrbStatus({ status: "checking", count: 0 });
    try {
      const response = await fetch(`${API_BASE}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          text: trimmed,
          style,
          alternatives: 6,
          temperature: roundedTemp,
          max_tokens: maxTokens,
        }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "The writing engine could not respond.");
      setApiStatus("ready");
      if (cache.has(cacheKey)) cache.delete(cacheKey);
      cache.set(cacheKey, data);
      while (cache.size > GENERATE_CACHE_MAX) {
        cache.delete(cache.keys().next().value);
      }
      setResult(data);
      setResultVersion((version) => version + 1);
      setOrbStatus({ status: "clean", count: 0 });
    } catch (requestError) {
      if (requestError && requestError.name === "AbortError") return;
      setError(requestError.message || "Could not reach the writing engine.");
      setOrbStatus({ status: "offline", count: 0 });
    } finally {
      if (generateAbortRef.current === controller) {
        generateAbortRef.current = null;
        setLoading(false);
      }
    }
  }

  async function copyResult() {
    if (!result) return;
    const text = mode === "synonyms"
      ? result.synonyms.map((item) => `${item.term}\n${item.nuance}\nExample: ${item.example}`).join("\n\n")
      : `${result.main_text}\n\n${result.notes}`.trim();
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  }

  async function copySynonym(item) {
    const payload = `${item.term}\n${item.nuance}\nExample: ${item.example}`;
    const ok = await copyText(payload);
    if (!ok) return;
    setSynonymCopied(item.term);
    if (synonymCopyTimerRef.current !== null) window.clearTimeout(synonymCopyTimerRef.current);
    synonymCopyTimerRef.current = window.setTimeout(() => {
      setSynonymCopied(null);
      synonymCopyTimerRef.current = null;
    }, 1600);
  }

  function openRegister(initialIndex) {
    setRegisterActive(Math.max(0, initialIndex));
    setRegisterOpen(true);
  }

  function closeRegister(returnFocus) {
    setRegisterOpen(false);
    if (returnFocus && registerButtonRef.current) registerButtonRef.current.focus();
  }

  function chooseRegister(nextStyle) {
    setStyle(nextStyle);
    closeRegister(true);
  }

  function handleRegisterKeyDown(event) {
    const key = event.key;
    if (!registerOpen) {
      if (key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        openRegister(key === "ArrowUp" ? STYLES.length - 1 : Math.max(0, STYLES.indexOf(style)));
      }
      return;
    }
    if (key === "ArrowDown") {
      event.preventDefault();
      setRegisterActive((index) => (index + 1) % STYLES.length);
    } else if (key === "ArrowUp") {
      event.preventDefault();
      setRegisterActive((index) => (index - 1 + STYLES.length) % STYLES.length);
    } else if (key === "Home") {
      event.preventDefault();
      setRegisterActive(0);
    } else if (key === "End") {
      event.preventDefault();
      setRegisterActive(STYLES.length - 1);
    } else if (key === "Enter" || key === " ") {
      event.preventDefault();
      chooseRegister(STYLES[registerActive]);
    } else if (key === "Escape") {
      event.preventDefault();
      closeRegister(true);
    } else if (key === "Tab") {
      setRegisterOpen(false);
    }
  }

  generateRef.current = generate;

  useEffect(() => {
    function handleWindowKeyDown(event) {
      if (bookOpenRef.current) return;
      if (event.key === "Escape") {
        setMobileOpen(false);
        setRegisterOpen(false);
        return;
      }
      if (mode === "grammar") return;
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        if (loadingRef.current) return;
        event.preventDefault();
        if (generateRef.current) generateRef.current();
      }
    }
    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [mode]);

  const isBusyWork = loading || isTypingFocused || isTabHidden;
  const isNative = Boolean(mobileInfo);
  const isAnyNativeHost = isNative || isDesktopHost;
  const showInstallBtn = !isAnyNativeHost && !installedStandalone;
  // Hide redundant in-DOM .edith-orb-layer inside Desktop, Android, or iOS native hosts
  const showOrb = !isAnyNativeHost && inAppOrbOn && Boolean(orbConfig?.inAppOrb);
  const isOrbActive = isDesktopHost
    ? desktopOrbVisible
    : mobileInfo?.platform === "android"
      ? Boolean(orbConfig?.enabled)
      : showOrb;
  const orbSize = orbConfig?.sizeDp === 42 ? 42 : 48;
  const grammarLevelLabel = GRAMMAR_LEVELS.find((preset) => preset.id === grammarLevel)?.label || "Minimal";

  return (
    <div
      className={`app-shell ${isBusyWork ? "is-busy-work" : ""}`}
      onFocusCapture={(event) => {
        if (event.target && event.target.tagName === "TEXTAREA") setIsTypingFocused(true);
      }}
      onBlurCapture={(event) => {
        if (event.target && event.target.tagName === "TEXTAREA") setIsTypingFocused(false);
      }}
    >
      <div
        className={`sidebar-backdrop ${mobileOpen ? "visible" : ""}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} aria-label="Workspace navigation">
        <div className="brand-row">
          <div className="brand-mark"><Feather size={18} strokeWidth={2.4} /></div>
          <div className="brand-identity">
            <div className="brand-name brand-wordmark">Eloquent <em>Edith</em></div>
            <div className="brand-sub">Art of Writing · C2</div>
          </div>
          <button type="button" className="icon-button mobile-close" aria-label="Close menu" onClick={() => setMobileOpen(false)}><X size={18} /></button>
        </div>

        <div className="sidebar-rule" />
        <div className="nav-label">Workspace</div>
        <nav className="mode-nav" aria-label="Writing modes">
          <span className="mode-indicator" style={{ "--mode-index": modeIndex }} aria-hidden="true" />
          {MODE_KEYS.map((key) => {
            const item = MODES[key];
            const ModeIcon = item.icon;
            const isActive = mode === key;
            return (
              <button
                type="button"
                key={key}
                className={`mode-link ${isActive ? "active" : ""}`}
                aria-current={isActive ? "page" : undefined}
                onMouseEnter={() => {
                  if (key === "grammar") import("./components/GrammarStudio");
                }}
                onFocus={() => {
                  if (key === "grammar") import("./components/GrammarStudio");
                }}
                onClick={() => selectMode(key)}
              >
                <ModeIcon size={17} />
                <span>{item.label}</span>
                {isActive && <ArrowUpRight size={15} className="mode-arrow" />}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-rule sidebar-params-rule" />
        <div className="params-header">
          <span className="nav-label params-title"><SlidersHorizontal size={12} /> Parameters</span>
          {isCustomParams && (
            <button type="button" className="params-reset" onClick={resetParameters} title="Reset to mode defaults">
              <RotateCcw size={11} /> Reset
            </button>
          )}
        </div>

        <div className="params-panel">
          <div
            className={`param-control temp-param-control ${tempActive ? "is-temp-active" : ""}`}
            ref={tempControlRef}
            style={{ "--temp-tone": tempTone, "--range-pct": `${tempPercent}%` }}
            onPointerEnter={() => wakeTempBadge(0)}
            onPointerLeave={() => setTempActive(false)}
          >
            <div className="param-label-row">
              <label htmlFor="param-temperature">Temperature</label>
              <span className="param-value temp-value-chip" key={`temp-${activeTemp.toFixed(2)}`}>
                {activeTemp.toFixed(2)}
              </span>
            </div>
            <div className="temp-slider-shell">
              <div className="temp-pendulum-anchor" aria-hidden="true">
                <span className="temp-pendulum-badge">
                  <span className="temp-pendulum-val">{activeTemp.toFixed(2)}</span>
                  <span className="temp-pendulum-sep">·</span>
                  <span className="temp-pendulum-label">{tempLabel(activeTemp)}</span>
                </span>
              </div>
              <input
                id="param-temperature"
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={activeTemp}
                style={{ "--range-pct": `${tempPercent}%` }}
                onPointerDown={() => wakeTempBadge(0)}
                onPointerUp={() => wakeTempBadge(950)}
                onFocus={() => wakeTempBadge(0)}
                onBlur={() => setTempActive(false)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                    tiltTemp(Math.min(1.5, activeTemp + 0.05), 1);
                    wakeTempBadge(950);
                  } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                    tiltTemp(Math.max(0, activeTemp - 0.05), -1);
                    wakeTempBadge(950);
                  }
                }}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  tiltTemp(next);
                  wakeTempBadge(950);
                  if (isGrammarMode) setGrammarTemperature(next);
                  else setTemperature(next);
                }}
              />
            </div>
            <div className="param-scale">
              <span>0.0</span>
              <span className="param-tag temp-tone-tag">{tempLabel(activeTemp)}</span>
              <span>1.5</span>
            </div>
          </div>

          <div className="param-control">
            <div className="param-label-row">
              <label htmlFor="param-max-tokens">Max tokens</label>
              <span className="param-value" key={`tokens-${activeMaxTokens}`}>{activeMaxTokens}</span>
            </div>
            <input
              id="param-max-tokens"
              type="range"
              min={128}
              max={2048}
              step={64}
              value={activeMaxTokens}
              style={{ "--range-pct": `${tokensPercent}%` }}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (isGrammarMode) setGrammarMaxTokens(next);
                else setMaxTokens(next);
              }}
            />
            <div className="param-scale">
              <span>128</span>
              <span className="param-tag">
                {isGrammarMode && activeMaxTokens === DEFAULT_GRAMMAR_MAX_TOKENS ? "Auto-tight" : "Limit"}
              </span>
              <span>2,048</span>
            </div>
          </div>
        </div>

        <div className="sidebar-spacer" />
        <div className="sidebar-note">
          <div className="note-icon"><Gauge size={15} /></div>
          <div><strong>Precision over ornament.</strong><p>Every suggestion considers register, rhythm, and context.</p></div>
        </div>
        <div className="sidebar-footer">
          <span className={`status-dot ${apiStatus === "waking" ? "dot-waking" : apiStatus === "offline" ? "dot-offline" : ""}`} />
          {apiStatus === "waking" ? "Waking API…" : apiStatus === "offline" ? "API offline" : "API engine ready"}
          <span className="footer-version">v1.1</span>
        </div>
      </aside>

      <main className="main-area">
        <EditorialBackdrop />
        <header className="topbar enter" style={{ "--enter-index": 0 }}>
          <button type="button" className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
          <div className="breadcrumb"><span className="breadcrumb-brand">Eloquent Edith</span><span className="breadcrumb-workspace">Workspace</span><span className="breadcrumb-slash">/</span><strong>{current.label}</strong></div>
          <div className="colophon-stamp colophon-author" aria-label="Created by Aditya B — Poet, Writer, Lyricist, Emcee">
            <span className="colophon-rule" />
            <span className="colophon-dot" />
            <span className="colophon-by">by <strong>Aditya B</strong></span>
            <span className="colophon-roles">( Poet, Writer, Lyricist, Emcee )</span>
            <span className="colophon-rule" />
          </div>
          <div className="topbar-right">
            {isNative && (
              <button
                ref={orbSettingsBtnRef}
                type="button"
                className="install-chip orb-settings-chip"
                onClick={() => setOrbSettingsOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={orbSettingsOpen}
              >
                <OrbitIcon size={12} aria-hidden="true" />
                <span>Orb</span>
              </button>
            )}
            {showInstallBtn && (
              <button
                ref={installBtnRef}
                type="button"
                className="install-chip"
                onClick={() => setInstallOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={installOpen}
              >
                <Download size={12} aria-hidden="true" />
                <span>{isMobileDevice ? "Install app" : "Get System-Wide Orb"}</span>
              </button>
            )}
            <span className="live-pill"><span className="status-dot" /> private draft space</span>
            <button
              type="button"
              className={`avatar orb-trigger-3d ${isOrbActive ? "is-active" : ""}`}
              onClick={handleOrbTrigger}
              onMouseEnter={() => { import("./components/EdithOrb"); }}
              onFocus={() => { import("./components/EdithOrb"); }}
              aria-pressed={isOrbActive}
              aria-label={
                isOrbActive
                  ? "Hide Quick Grammar Orb"
                  : `Launch Quick Grammar Orb (${grammarLevelLabel}, temperature ${grammarTemperature.toFixed(2)})`
              }
              title={
                isOrbActive
                  ? "Hide Quick Grammar Orb"
                  : `Quick Grammar Orb · ${grammarLevelLabel} · Temp ${grammarTemperature.toFixed(2)}`
              }
            >
              <span className="orb-trigger-halo" aria-hidden="true" />
              <span className="orb-trigger-rim" aria-hidden="true" />
              <span className="orb-trigger-sphere" aria-hidden="true">
                <span className="orb-trigger-specular" />
                <span className="orb-trigger-glyph">EE</span>
              </span>
              {isOrbActive && <span className="orb-trigger-dot" aria-hidden="true" />}
            </button>
          </div>
        </header>

        <div className="content-wrap">
          <section className="hero-row">
            <div className="hero-main">
              <LiquidTitle className="enter" showRule={false} />
              <div className="hero-copy">
                <div className="eyebrow enter" style={{ "--enter-index": 1 }}><Icon size={14} /> {current.eyebrow}</div>
                <h1 className="enter" style={{ "--enter-index": 2 }}>{current.title}</h1>
                <div className="hero-tagline-row enter" style={{ "--enter-index": 3 }}>
                  <p className="hero-description">{current.description}</p>
                  {mode === "grammar" ? (
                    <div className="grammar-level-picker">
                      <span className="level-picker-label" id="grammar-level-label">Fix level</span>
                      <div className="level-segmented" role="radiogroup" aria-labelledby="grammar-level-label">
                        <span className="level-indicator" style={{ "--level-index": levelIndex }} aria-hidden="true" />
                        {GRAMMAR_LEVELS.map((preset) => (
                          <button
                            type="button"
                            key={preset.id}
                            role="radio"
                            aria-checked={grammarLevel === preset.id}
                            className={`level-option ${grammarLevel === preset.id ? "active" : ""}`}
                            onClick={() => setGrammarLevel(preset.id)}
                            title={preset.hint}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <span className="level-picker-hint">
                        {GRAMMAR_LEVELS.find((preset) => preset.id === grammarLevel)?.hint}
                      </span>
                    </div>
                  ) : (
                    <div className="register-picker" ref={registerRef} onKeyDown={handleRegisterKeyDown}>
                      <span className="register-label" id="style-label">Writing register</span>
                      <MagneticButton
                        ref={registerButtonRef}
                        className="register-trigger"
                        maxX={4}
                        maxY={2.5}
                        innerX={1.2}
                        innerY={0.8}
                        aria-haspopup="listbox"
                        aria-expanded={registerOpen}
                        aria-labelledby="style-label style-current"
                        aria-activedescendant={registerOpen ? `style-opt-${registerActive}` : undefined}
                        onClick={() => (registerOpen ? closeRegister(false) : openRegister(Math.max(0, STYLES.indexOf(style))))}
                      >
                        <span id="style-current">{style}</span>
                        <ChevronDown size={15} aria-hidden="true" />
                      </MagneticButton>
                      {registerOpen && (
                        <ul className="register-menu" role="listbox" id="style-listbox" aria-labelledby="style-label">
                          {STYLES.map((item, index) => (
                            <li key={item} role="none">
                              <button
                                type="button"
                                role="option"
                                id={`style-opt-${index}`}
                                aria-selected={style === item}
                                tabIndex={-1}
                                className={`register-option ${registerActive === index ? "is-active" : ""}`}
                                onMouseEnter={() => setRegisterActive(index)}
                                onClick={() => chooseRegister(item)}
                              >
                                <span>{item}</span>
                                {style === item && <Check size={13} aria-hidden="true" />}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          <div className="workspace-shelf">
            <div className="mode-panel" key={mode}>
            {mode === "grammar" ? (
              <Suspense fallback={<div className="workspace-grid" style={{ minHeight: "404px" }} aria-hidden="true" />}>
                <GrammarStudio
                  level={grammarLevel}
                  temperature={grammarTemperature}
                  maxTokens={grammarMaxTokens}
                  apiBase={API_BASE}
                  onHandoff={handoffToMode}
                  onStatusChange={handleGrammarStatus}
                />
              </Suspense>
            ) : (
              <>
                <section className="workspace-grid enhance-workspace-grid">
                  <div className="editor-card panel-card" ref={editorSpot.ref} {...editorSpot.handlers}>
                    <div className="panel-topline">
                      <div className="panel-heading">
                        <span className="panel-kicker">01 / Your words</span>
                        <span className="panel-hint">{mode === "synonyms" ? "One word is enough" : "Meaning stays yours"}</span>
                      </div>
                      <span className="char-count">{charCount.toLocaleString()} / 6,000</span>
                    </div>
                    <textarea
                      value={input}
                      onChange={(event) => { setInput(event.target.value); setError(""); }}
                      placeholder={current.placeholder}
                      maxLength={6000}
                      aria-label={mode === "synonyms" ? "Word or concept" : "Your text"}
                    />
                    <div className="editor-bottom">
                      <div className="example-row">
                        <span>Try</span>
                        {current.examples.map((example) => (
                          <button type="button" key={example} onClick={() => applyExample(example)}>{example}</button>
                        ))}
                      </div>
                      <button type="button" className="clear-button" onClick={() => { setInput(""); setResult(null); setError(""); }}>Clear</button>
                    </div>
                  </div>

                  {error && (
                    <div className="error-banner" role="alert">
                      <span>{error}</span>
                      <button type="button" onClick={() => setError("")} aria-label="Dismiss error"><X size={15} /></button>
                    </div>
                  )}

                  <div className="action-row">
                    <div className="mode-caption">
                      <Icon size={15} />
                      <span>{mode === "synonyms" ? "Six context-aware alternatives" : "Meaning, voice, and intent stay intact"}</span>
                    </div>
                    <div className="cta-group">
                      <span className="cta-shortcut" aria-hidden="true"><kbd>Ctrl/⌘</kbd><kbd>Enter</kbd></span>
                      <MagneticButton
                        className="primary-action"
                        onClick={generate}
                        disabled={loading}
                        maxX={6}
                        maxY={4}
                        innerX={2}
                        innerY={1.5}
                      >
                        <span>{loading ? "Working…" : current.action}</span>
                        {!loading && <ArrowUpRight size={17} />}
                      </MagneticButton>
                    </div>
                  </div>

                  <div className={`result-card panel-card ${result ? "has-result" : ""}`} aria-busy={loading} ref={resultSpot.ref} {...resultSpot.handlers}>
                    <div className="panel-topline">
                      <div className="panel-heading">
                        <span className="panel-kicker">02 / The refinement</span>
                        <span className="panel-hint">
                          {result
                            ? (result.cached
                                ? "cached · 0ms"
                                : typeof result.latency_seconds === "number"
                                  ? `${result.latency_seconds}s response`
                                  : "response")
                            : loading ? "Composing…" : "Your result will appear here"}
                        </span>
                      </div>
                      {result && (
                        <button type="button" className={`copy-button ${copied ? "is-copied" : ""}`} onClick={copyResult}>
                          {copied ? <AnimatedCheck size={14} /> : <Clipboard size={14} />}
                          {copied ? "Copied" : "Copy"}
                        </button>
                      )}
                    </div>

                    {!result && !loading && (
                      <div className="empty-state">
                        <div className="empty-orbit"><WandSparkles size={22} /></div>
                        <div>
                          <strong>Ready when you are.</strong>
                          <p>Give your words a little room to become more exact, natural, and alive.</p>
                        </div>
                      </div>
                    )}

                    {loading && (
                      <>
                        <span className="sr-only" role="status">
                          {mode === "synonyms" ? "Finding precise synonyms…" : "Finding the right turn of phrase…"}
                        </span>
                        {mode === "synonyms" ? (
                          <div className="skeleton-synonyms" aria-hidden="true">
                            {[0, 1, 2].map((item) => (
                              <div className="skeleton-synonym-card" key={item} style={{ "--i": item }}>
                                <span className="skeleton-line" style={{ width: "36%", height: "18px" }} />
                                <span className="skeleton-line" style={{ width: "94%" }} />
                                <span className="skeleton-line" style={{ width: "72%" }} />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="skeleton-result" aria-hidden="true">
                            <div className="skeleton-title-row">
                              <span className="skeleton-line" style={{ width: "34%" }} />
                              <span className="skeleton-line" style={{ width: "12%" }} />
                            </div>
                            <div className="skeleton-serif">
                              <span className="skeleton-line skeleton-serif-line" style={{ width: "96%" }} />
                              <span className="skeleton-line skeleton-serif-line" style={{ width: "88%" }} />
                              <span className="skeleton-line skeleton-serif-line" style={{ width: "60%" }} />
                            </div>
                            <div className="skeleton-notes">
                              <span className="skeleton-line" style={{ width: "28%" }} />
                              <span className="skeleton-line skeleton-note-line" style={{ width: "95%" }} />
                              <span className="skeleton-line skeleton-note-line" style={{ width: "86%" }} />
                              <span className="skeleton-line skeleton-note-line" style={{ width: "54%" }} />
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    {result && (
                      <div className="result-body" key={resultVersion}>
                        <div className="result-toolbar">
                          <div className="result-title-row">
                            <span className="result-label">{resultTitle}</span>
                            <span className="result-style">{style}</span>
                          </div>
                          {mode !== "synonyms" && (
                            <div className="view-toggle" role="group" aria-label="Result view">
                              <span className="view-toggle-pill" style={{ "--view-index": view === "compare" ? 1 : 0 }} aria-hidden="true" />
                              <button type="button" className={`view-option ${view === "result" ? "active" : ""}`} aria-pressed={view === "result"} onClick={() => setView("result")}>Result</button>
                              <button type="button" className={`view-option ${view === "compare" ? "active" : ""}`} aria-pressed={view === "compare"} onClick={() => setView("compare")}>Compare</button>
                            </div>
                          )}
                        </div>

                        {mode === "synonyms" ? (
                          <div className="synonym-list">
                            {result.synonyms?.map((item, index) => (
                              <article className="synonym-item" key={item.term} style={{ "--i": index }}>
                                <div className="synonym-heading">
                                  <h3>{item.term}</h3>
                                  <span className="synonym-tag">context</span>
                                  <button
                                    type="button"
                                    className={`synonym-copy ${synonymCopied === item.term ? "is-copied" : ""}`}
                                    onClick={() => copySynonym(item)}
                                    aria-label={`Copy synonym ${item.term}`}
                                  >
                                    {synonymCopied === item.term ? <AnimatedCheck size={13} /> : <Copy size={13} />}
                                    <span>{synonymCopied === item.term ? "Copied" : "Copy"}</span>
                                  </button>
                                </div>
                                <p>{item.nuance}</p>
                                <blockquote>{item.example}</blockquote>
                              </article>
                            ))}
                            {result.notes && (
                              <div className="context-note">
                                <span>Context matters</span>
                                <FormattedNotes text={result.notes} />
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            {view === "compare" ? (
                              <div className="compare-view">
                                <div className="compare-legend">
                                  <span className="compare-chip compare-chip-removed">Before</span>
                                  <span className="compare-chip compare-chip-added">Elevated</span>
                                </div>
                                <div className="compare-box" aria-label="Before and after word diff">
                                  {compareTokens.map((token, idx) => (
                                    <span key={idx} className={`diff-tok diff-${token.type}`}>{token.text}</span>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <div className="main-result">{result.main_text}</div>
                            )}
                            {result.notes && (
                              <div className="notes-block">
                                <span>Why it works</span>
                                <FormattedNotes text={result.notes} />
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}
            </div>

            <div className="book-pedestal-rail">
              <VintageBook
                ref={bookButtonRef}
                open={bookOpen}
                onOpen={() => setBookOpen(true)}
              />
            </div>
          </div>

          <section className="principles-row enter" style={{ "--enter-index": 5 }}>
            <div><span className="principle-number">I</span><strong>Context before thesaurus</strong><p>A synonym only helps when its connotation and collocation are right.</p></div>
            <div><span className="principle-number">II</span><strong>Natural, never ornate</strong><p>High-level English should feel effortless—not artificially elaborate.</p></div>
            <div><span className="principle-number">III</span><strong>Your voice remains yours</strong><p>Polish should reveal the writer, not replace them.</p></div>
          </section>
          <footer className="page-footer enter" style={{ "--enter-index": 6 }}>
            <span>Eloquent Edith · Built for writers who care about the exact word.</span>
            <span>External LLM inference · no drafts stored</span>
          </footer>
        </div>
      </main>
      <Suspense fallback={null}>
        {bookOpen && (
          <LevelHierarchyModal
            open={bookOpen}
            onClose={() => setBookOpen(false)}
            onExploreSynonym={(word) => handoffToMode("synonyms", word)}
            returnFocusRef={bookButtonRef}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {installOpen && (
          <InstallAppModal
            open={installOpen}
            deferredPrompt={deferredPrompt}
            onInstalled={() => {
              setDeferredPrompt(null);
              setInstalledStandalone(true);
            }}
            onClose={() => setInstallOpen(false)}
            returnFocusRef={installBtnRef}
            orbEnabled={Boolean(orbConfig?.inAppOrb)}
            onToggleOrb={(nextEnabled) =>
              applyOrbConfig({
                inAppOrb: nextEnabled,
                snapEdge: orbConfigRef.current?.snapEdge || "free",
                grammarLevel,
                grammarTemperature: Number(grammarTemperature.toFixed(2)),
                grammarMaxTokens,
              })
            }
          />
        )}
      </Suspense>
      {showOrb && (
        <Suspense fallback={null}>
          <EdithOrb
            enabled={showOrb}
            size={orbSize}
            opacity={orbConfig?.opacity ?? 0.92}
            snapEdge={orbConfig?.snapEdge || "free"}
            status={orbStatus.status}
            issueCount={orbStatus.count}
            platform={mobileInfo?.platform || "web"}
            apiBase={API_BASE}
            level={grammarLevel}
            temperature={grammarTemperature}
            maxTokens={grammarMaxTokens}
            onChangeLevel={setGrammarLevel}
            onChangeTemperature={setGrammarTemperature}
            onOpenStudio={(draftText) => {
              if (typeof draftText === "string" && draftText.trim()) {
                handoffToMode("grammar", draftText.trim());
              } else {
                selectMode("grammar");
              }
            }}
            onOpenSettings={isNative ? () => setOrbSettingsOpen(true) : undefined}
            onHide={() => {
              if (mobileInfo?.platform === "ios") applyOrbConfig({ inAppOrb: false, enabled: false });
              else applyOrbConfig({ inAppOrb: false });
            }}
          />
        </Suspense>
      )}
      {isNative && (
        <Suspense fallback={null}>
          {orbSettingsOpen && (
            <MobileOrbSettings
              open={orbSettingsOpen}
              onClose={() => setOrbSettingsOpen(false)}
              bridge={mobileInfo.bridge}
              platform={mobileInfo.platform}
              config={orbConfig || mobileInfo.bridge.DEFAULT_ORB_CONFIG}
              onChangeConfig={applyOrbConfig}
              apiBase={API_BASE}
              returnFocusRef={orbSettingsBtnRef}
            />
          )}
        </Suspense>
      )}
    </div>
  );
}

function platformNotAndroid(bridge) {
  return !bridge || bridge.platform !== "android";
}

export default App;
