import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  CheckCheck,
  ClipboardPaste,
  Copy,
  GripHorizontal,
  Minus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import AnimatedCheck from "./AnimatedCheck";
import {
  applySingleChange,
  buildHighlightedSegments,
  computeFallbackWordDiff,
  tagChangesWithKeys,
} from "../utils/textDiff";
import { warmEngineNow } from "../utils/warmup";

const MAX_CHARS = 2000;
const DEBOUNCE_MS = 350;
const TEMP_DEBOUNCE_MS = 240;
const MIN_AUTO_CHECK_CHARS = 3;
const CACHE_MAX = 25;
const MINI_BAR_WIDTH = 440;
const MOBILE_BREAKPOINT = 680;
const DEFAULT_GRAMMAR_TEMP = 0.0;
const DEFAULT_GRAMMAR_MAX_TOKENS = 512;

const LEVELS = [
  { id: "minimal", label: "Minimal", hint: "Errors only" },
  { id: "smooth", label: "Smooth", hint: "Natural flow" },
  { id: "polite", label: "Polite", hint: "Friendly tone" },
];

const STATUS_LABEL = {
  idle: "Ready",
  checking: "Checking…",
  clean: "All clean",
  issues: "Fixes ready",
  cooldown: "Paused",
  offline: "Offline",
};

function tempLabel(value) {
  if (value <= 0.2) return "Focused";
  if (value <= 0.85) return "Balanced";
  return "Creative";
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

function formatLatency(result) {
  if (!result) return "";
  if (result.cached) return "Cached · 0ms";
  const ms = Math.max(1, Math.round((result.latency_seconds || 0) * 1000));
  return `${ms}ms`;
}

function getViewportMetrics() {
  if (typeof window === "undefined") {
    return { width: 1024, height: 768, offsetTop: 0, isMobile: false };
  }
  const vv = window.visualViewport;
  const width = window.innerWidth;
  const height = vv ? vv.height : window.innerHeight;
  const offsetTop = vv ? vv.offsetTop : 0;
  return { width, height, offsetTop, isMobile: width <= MOBILE_BREAKPOINT };
}

/**
 * Lazy-loaded floating Quick Grammar Orb + expandable Mini Bar.
 * Zero bytes load until the user triggers the 3D EE header Orb or enables it.
 * - Drag freely anywhere in the background (clamped to viewport bounds).
 * - Drag to bottom-center Hide zone to dismiss.
 * - Tap to morph into a compact Quick Grammar mini bar using the active
 *   grammar level (default Minimal) and temperature (default 0.00).
 * - In-memory LRU cache only; zero browser storage persistence.
 */
function EdithOrb({
  enabled = false,
  size = 48,
  opacity = 0.92,
  snapEdge = "free",
  status = "idle",
  issueCount = 0,
  platform = "web",
  apiBase = "",
  level = "minimal",
  temperature = DEFAULT_GRAMMAR_TEMP,
  maxTokens = DEFAULT_GRAMMAR_MAX_TOKENS,
  onChangeLevel,
  onChangeTemperature,
  onOpenStudio,
  onOpenSettings,
  onHide,
}) {
  const orbSize = size === 42 ? 42 : 48;
  const safeLevel = LEVELS.some((item) => item.id === level) ? level : "minimal";
  const safeTemp = Number.isFinite(temperature) ? Math.max(0, Math.min(1.5, temperature)) : DEFAULT_GRAMMAR_TEMP;
  const safeMaxTokens = Number.isFinite(maxTokens) ? maxTokens : DEFAULT_GRAMMAR_MAX_TOKENS;
  const safeOpacity = Number.isFinite(opacity) ? Math.max(0.7, Math.min(1, opacity)) : 0.92;
  const levelMeta = LEVELS.find((item) => item.id === safeLevel) || LEVELS[0];
  const paramsKey = `${safeTemp.toFixed(2)}::${safeMaxTokens}`;
  const customMaxTokens = safeMaxTokens === DEFAULT_GRAMMAR_MAX_TOKENS ? null : safeMaxTokens;

  // Floating Orb position (completely free x/y by default)
  const [pos, setPos] = useState(() => {
    const vp = getViewportMetrics();
    const left = snapEdge === "left" ? 12 : Math.max(12, vp.width - orbSize - 14);
    const top = Math.max(76, Math.min(vp.height - orbSize - 88, Math.round(vp.height * 0.62)));
    return { left, top };
  });
  const [dragState, setDragState] = useState(null);
  const [hideHot, setHideHot] = useState(false);

  // Mini Bar state
  const [expanded, setExpanded] = useState(false);
  const [tempDrawerOpen, setTempDrawerOpen] = useState(false);
  const [barOffset, setBarOffset] = useState(null); // Desktop user-dragged position { left, top }
  const [barDragging, setBarDragging] = useState(false);
  const [viewport, setViewport] = useState(getViewportMetrics);

  // Grammar session state (ephemeral in-memory only)
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [ignoredKeys, setIgnoredKeys] = useState(() => new Set());
  const [copied, setCopied] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);

  const orbRef = useRef(null);
  const barRef = useRef(null);
  const textareaRef = useRef(null);
  const orbGestureRef = useRef(null);
  const barGestureRef = useRef(null);
  const dragLiveRef = useRef(null);
  const movedRef = useRef(false);

  const cacheRef = useRef(new Map());
  const abortRef = useRef(null);
  const debounceRef = useRef(null);
  const requestIdRef = useRef(0);
  const lastCheckedKeyRef = useRef("");
  const inFlightKeyRef = useRef("");
  const suppressAutoRef = useRef(false);
  const isComposingRef = useRef(false);
  const copyTimerRef = useRef(null);
  const hintTimerRef = useRef(null);
  const prevLevelRef = useRef(safeLevel);
  const prevParamsRef = useRef(paramsKey);

  const isCoolingDown = cooldownUntil !== null && cooldownRemaining > 0;
  const trimmedText = text.trim();

  const clampOrbPos = useCallback(
    (left, top) => {
      const vp = getViewportMetrics();
      const minX = 8;
      const maxX = Math.max(minX, vp.width - orbSize - 8);
      const minY = Math.max(68, vp.offsetTop + 12);
      const maxY = Math.max(minY, vp.offsetTop + vp.height - orbSize - 18);
      return {
        left: Math.round(Math.max(minX, Math.min(maxX, left))),
        top: Math.round(Math.max(minY, Math.min(maxY, top))),
      };
    },
    [orbSize],
  );

  // Track viewport & soft keyboard changes
  useEffect(() => {
    const syncViewport = () => {
      const next = getViewportMetrics();
      setViewport(next);
      setPos((prev) => clampOrbPos(prev.left, prev.top));
      setBarOffset((prev) => {
        if (!prev || next.isMobile) return null;
        const barW = Math.min(MINI_BAR_WIDTH, next.width - 24);
        const barH = barRef.current?.offsetHeight || 220;
        return {
          left: Math.max(12, Math.min(next.width - barW - 12, prev.left)),
          top: Math.max(12, Math.min(next.height - barH - 12, prev.top)),
        };
      });
    };
    window.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("scroll", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("scroll", syncViewport);
    };
  }, [clampOrbPos]);

  // Snap to explicit edge only if user explicitly selects left/right in native settings
  useEffect(() => {
    if (snapEdge === "left" || snapEdge === "right") {
      setPos((prev) => {
        const vp = getViewportMetrics();
        const left = snapEdge === "left" ? 12 : Math.max(12, vp.width - orbSize - 14);
        return clampOrbPos(left, prev.top);
      });
    }
  }, [snapEdge, orbSize, clampOrbPos]);

  // Auto-grow mini textarea cleanly up to 112px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || !expanded) return;
    el.style.height = "auto";
    const nextHeight = Math.min(112, Math.max(38, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [text, expanded, viewport.width]);

  // Auto-focus textarea when Mini Bar expands
  useEffect(() => {
    if (!expanded) {
      setTempDrawerOpen(false);
      return undefined;
    }
    const raf = window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [expanded]);

  // Escape closes temperature drawer first, then collapses Mini Bar back to Orb
  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (tempDrawerOpen) setTempDrawerOpen(false);
        else setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [expanded, tempDrawerOpen]);

  const clearScheduledAndInflight = useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightKeyRef.current = "";
  }, []);

  // Wipe ephemeral cache and cancel requests on unmount / hide
  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      clearScheduledAndInflight();
      cache.clear();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    };
  }, [clearScheduledAndInflight]);

  // Rate-limit cooldown ticker
  useEffect(() => {
    if (cooldownUntil === null) {
      setCooldownRemaining(0);
      return undefined;
    }
    const tick = () => {
      const remaining = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (remaining <= 0) {
        setCooldownUntil(null);
        setCooldownRemaining(0);
      } else {
        setCooldownRemaining(remaining);
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const flashHint = useCallback((message) => {
    setHint(message);
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      setHint("");
      hintTimerRef.current = null;
    }, 2100);
  }, []);

  const flashCopied = useCallback(() => {
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  }, []);

  const writeCache = useCallback((key, value) => {
    const cache = cacheRef.current;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    while (cache.size > CACHE_MAX) {
      cache.delete(cache.keys().next().value);
    }
  }, []);

  const readCache = useCallback((key) => {
    const cache = cacheRef.current;
    if (!cache.has(key)) return null;
    const hit = cache.get(key);
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }, []);

  const runCheck = useCallback(
    async (rawText, targetLevel, { force = false } = {}) => {
      const normalized = rawText.trim();
      if (!normalized) {
        clearScheduledAndInflight();
        setLoading(false);
        setResult(null);
        setError("");
        return;
      }
      if (!force && normalized.length < MIN_AUTO_CHECK_CHARS) {
        clearScheduledAndInflight();
        setLoading(false);
        return;
      }
      if (cooldownUntil !== null && Date.now() < cooldownUntil) return;

      const cacheKey = `${targetLevel}::${paramsKey}::${normalized}`;
      if (!force && cacheKey === lastCheckedKeyRef.current) return;

      const hit = readCache(cacheKey);
      if (hit) {
        clearScheduledAndInflight();
        requestIdRef.current += 1;
        lastCheckedKeyRef.current = cacheKey;
        setLoading(false);
        setError("");
        setIgnoredKeys(new Set());
        setResult({
          ...hit,
          changes: tagChangesWithKeys(hit.changes),
          cached: true,
          latency_seconds: 0,
        });
        return;
      }

      clearScheduledAndInflight();
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      const controller = new AbortController();
      abortRef.current = controller;
      inFlightKeyRef.current = cacheKey;
      setLoading(true);
      setError("");

      try {
        const payload = {
          text: normalized,
          level: targetLevel,
          temperature: Number(safeTemp.toFixed(2)),
        };
        if (customMaxTokens !== null) payload.max_tokens = customMaxTokens;

        const response = await fetch(`${apiBase}/api/grammar`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (requestId !== requestIdRef.current) return;

        const data = await response.json().catch(() => ({}));
        if (response.status === 429) {
          const retryHeader = parseInt(response.headers.get("Retry-After") || "", 10);
          const waitSeconds = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 15;
          setCooldownUntil(Date.now() + waitSeconds * 1000);
          setCooldownRemaining(waitSeconds);
          setError(data.detail || `Too many checks. Pausing for ${waitSeconds}s.`);
          setLoading(false);
          return;
        }
        if (!response.ok) {
          throw new Error(data.detail || "The grammar engine could not respond.");
        }

        const tagged = { ...data, changes: tagChangesWithKeys(data.changes) };
        writeCache(cacheKey, tagged);
        lastCheckedKeyRef.current = cacheKey;
        setIgnoredKeys(new Set());
        setResult(tagged);
        setError("");
      } catch (err) {
        if (err?.name === "AbortError") return;
        if (requestId !== requestIdRef.current) return;
        setError(err?.message || "Could not reach the grammar engine.");
      } finally {
        if (requestId === requestIdRef.current) {
          abortRef.current = null;
          inFlightKeyRef.current = "";
          setLoading(false);
        }
      }
    },
    [apiBase, clearScheduledAndInflight, cooldownUntil, customMaxTokens, paramsKey, readCache, safeTemp, writeCache],
  );

  // Debounced auto-check when typing, changing level, or tweaking temperature
  useEffect(() => {
    const levelChanged = prevLevelRef.current !== safeLevel;
    const paramsChanged = prevParamsRef.current !== paramsKey;
    if (levelChanged || paramsChanged) {
      prevLevelRef.current = safeLevel;
      prevParamsRef.current = paramsKey;
      suppressAutoRef.current = false;
      if (trimmedText.length >= MIN_AUTO_CHECK_CHARS && !isComposingRef.current && !isCoolingDown) {
        if (levelChanged) {
          runCheck(text, safeLevel);
        } else {
          clearScheduledAndInflight();
          debounceRef.current = window.setTimeout(() => {
            debounceRef.current = null;
            runCheck(text, safeLevel);
          }, TEMP_DEBOUNCE_MS);
        }
      }
      return undefined;
    }

    if (!trimmedText) {
      clearScheduledAndInflight();
      setLoading(false);
      setResult(null);
      setError("");
      lastCheckedKeyRef.current = "";
      return undefined;
    }
    if (suppressAutoRef.current || isComposingRef.current || isCoolingDown) {
      return undefined;
    }
    if (trimmedText.length < MIN_AUTO_CHECK_CHARS) {
      clearScheduledAndInflight();
      setLoading(false);
      return undefined;
    }
    const cacheKey = `${safeLevel}::${paramsKey}::${trimmedText}`;
    if (cacheKey === lastCheckedKeyRef.current || cacheKey === inFlightKeyRef.current) {
      return undefined;
    }

    clearScheduledAndInflight();
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      runCheck(text, safeLevel);
    }, DEBOUNCE_MS);
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [text, safeLevel, paramsKey, isCoolingDown, trimmedText, clearScheduledAndInflight, runCheck]);

  const hasChangesList = Boolean(result) && Array.isArray(result.changes) && result.changes.length > 0;
  const isStaleResult = Boolean(result) && result.original !== trimmedText && !suppressAutoRef.current;

  const { matchedChanges, unmatchedChanges, activeCount } = useMemo(() => {
    if (!result || !hasChangesList) {
      return { matchedChanges: [], unmatchedChanges: [], activeCount: 0 };
    }
    return buildHighlightedSegments(result.original, result.changes, ignoredKeys);
  }, [result, hasChangesList, ignoredKeys]);

  const orderedActiveIssues = useMemo(() => {
    return [...matchedChanges, ...unmatchedChanges].sort((a, b) => a.index - b.index);
  }, [matchedChanges, unmatchedChanges]);

  const showFallbackDiff =
    Boolean(result) &&
    !hasChangesList &&
    !result.is_clean &&
    typeof result.corrected === "string" &&
    result.corrected !== result.original;

  const fallbackTokens = useMemo(() => {
    if (!showFallbackDiff) return [];
    return computeFallbackWordDiff(result.original, result.corrected);
  }, [showFallbackDiff, result]);

  const ignoredCount = useMemo(() => {
    if (!result || !hasChangesList) return 0;
    return result.changes.filter((change) => ignoredKeys.has(change._key)).length;
  }, [result, hasChangesList, ignoredKeys]);

  const isCleanView =
    Boolean(result) &&
    ((result.is_clean && !showFallbackDiff && activeCount === 0) ||
      (!hasChangesList && !showFallbackDiff));

  const computeAcceptedText = useCallback(() => {
    if (!result) return text;
    if (showFallbackDiff) return result.corrected;
    if (!hasChangesList) return text;
    if (ignoredCount === 0 && !isStaleResult) return result.corrected || text;

    let nextText = text;
    const matchedDesc = [...matchedChanges].sort((a, b) => b.start - a.start);
    for (let i = 0; i < matchedDesc.length; i += 1) {
      const item = matchedDesc[i];
      nextText = applySingleChange(nextText, item.change, item.start, item.end);
    }
    for (let i = 0; i < unmatchedChanges.length; i += 1) {
      nextText = applySingleChange(nextText, unmatchedChanges[i].change);
    }
    return nextText;
  }, [result, text, showFallbackDiff, hasChangesList, ignoredCount, isStaleResult, matchedChanges, unmatchedChanges]);

  function handleApplyOne(item) {
    if (!result) return;
    const nextText = applySingleChange(text, item.change, item.start, item.end);
    if (nextText === text) return;
    clearScheduledAndInflight();
    suppressAutoRef.current = true;
    const nextTrimmed = nextText.trim();
    lastCheckedKeyRef.current = `${safeLevel}::${paramsKey}::${nextTrimmed}`;
    const remaining = result.changes.filter((_, idx) => idx !== item.index);
    const nextResult = {
      ...result,
      original: nextTrimmed,
      changes: remaining,
      is_clean: remaining.length === 0,
      ...(remaining.length === 0 ? { corrected: nextTrimmed } : {}),
    };
    setText(nextText);
    setResult(nextResult);
    setError("");
  }

  function handleIgnore(key) {
    setIgnoredKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }

  function handleAcceptAll() {
    if (!result) return text;
    const nextText = computeAcceptedText();
    const nextTrimmed = nextText.trim();
    clearScheduledAndInflight();
    suppressAutoRef.current = true;
    lastCheckedKeyRef.current = `${safeLevel}::${paramsKey}::${nextTrimmed}`;
    setText(nextText);
    setResult({
      ...result,
      original: nextTrimmed,
      corrected: nextTrimmed,
      changes: [],
      is_clean: true,
    });
    setIgnoredKeys(new Set());
    setError("");
    return nextText;
  }

  async function handleFixAndCopy() {
    let payload = text;
    if (result && (activeCount > 0 || showFallbackDiff)) {
      payload = handleAcceptAll();
    }
    if (!payload.trim()) return;
    const ok = await copyText(payload);
    if (ok) flashCopied();
    else flashHint("Select text to copy");
  }

  async function handlePasteOnce() {
    // Explicit one-tap read only; never polled in the background.
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      flashHint("Long-press or Ctrl+V to paste");
      textareaRef.current?.focus();
      return;
    }
    try {
      const clip = (await navigator.clipboard.readText()) || "";
      if (!clip.trim()) {
        flashHint("Clipboard is empty");
        return;
      }
      const next = clip.slice(0, MAX_CHARS);
      suppressAutoRef.current = false;
      setText(next);
      setError("");
      setIgnoredKeys(new Set());
      runCheck(next, safeLevel, { force: true });
    } catch {
      flashHint("Allow paste or press Ctrl+V");
      textareaRef.current?.focus();
    }
  }

  function handleClear() {
    clearScheduledAndInflight();
    requestIdRef.current += 1;
    lastCheckedKeyRef.current = "";
    suppressAutoRef.current = false;
    setText("");
    setResult(null);
    setLoading(false);
    setError("");
    setIgnoredKeys(new Set());
    textareaRef.current?.focus();
  }

  function handleHideOrb() {
    clearScheduledAndInflight();
    cacheRef.current.clear();
    setExpanded(false);
    onHide?.();
  }

  // --------------------------------------------------- Orb free drag handlers
  function handleOrbPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const rect = orbRef.current?.getBoundingClientRect();
    if (!rect) return;
    movedRef.current = false;
    dragLiveRef.current = null;
    orbGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      lastX: event.clientX,
      lastAt: performance.now(),
      velocity: 0,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Best effort
    }
  }

  function handleOrbPointerMove(event) {
    const gesture = orbGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!movedRef.current && Math.hypot(dx, dy) < 6) return;
    movedRef.current = true;

    const now = performance.now();
    const dt = Math.max(1, now - gesture.lastAt);
    gesture.velocity = (event.clientX - gesture.lastX) / dt;
    gesture.lastX = event.clientX;
    gesture.lastAt = now;

    const vp = getViewportMetrics();
    const nextPos = clampOrbPos(gesture.originLeft + dx, gesture.originTop + dy);
    const atBottom = nextPos.top >= vp.offsetTop + vp.height - orbSize - 110;
    const centered = Math.abs(nextPos.left + orbSize / 2 - vp.width / 2) < 88;
    const hot = atBottom && centered;
    const tilt = Math.max(-14, Math.min(14, gesture.velocity * 9));

    const live = { left: nextPos.left, top: nextPos.top, tilt, hideHot: hot };
    dragLiveRef.current = live;
    setHideHot(hot);
    setDragState(live);
  }

  function finishOrbDrag(event) {
    const gesture = orbGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    orbGestureRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release failures
    }

    const live = dragLiveRef.current;
    dragLiveRef.current = null;
    setHideHot(false);
    setDragState(null);

    if (!movedRef.current || !live) {
      warmEngineNow();
      setBarOffset(null);
      setExpanded(true);
      return;
    }

    if (live.hideHot) {
      handleHideOrb();
      return;
    }

    if (snapEdge === "left" || snapEdge === "right" || snapEdge === "auto") {
      const vp = getViewportMetrics();
      const targetLeft =
        snapEdge === "left"
          ? 12
          : snapEdge === "right"
            ? Math.max(12, vp.width - orbSize - 14)
            : live.left + orbSize / 2 < vp.width / 2
              ? 12
              : Math.max(12, vp.width - orbSize - 14);
      setPos(clampOrbPos(targetLeft, live.top));
    } else {
      // Free mode: stay right where the user dropped it anywhere in the viewport.
      setPos(clampOrbPos(live.left, live.top));
    }
  }

  // ------------------------------------------------ Desktop mini-bar header drag
  function handleBarDragStart(event) {
    if (viewport.isMobile) return;
    if (event.target.closest("button")) return;
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect) return;
    barGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
    };
    setBarDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Best effort
    }
  }

  function handleBarDragMove(event) {
    const gesture = barGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const vp = getViewportMetrics();
    const barW = barRef.current?.offsetWidth || Math.min(MINI_BAR_WIDTH, vp.width - 24);
    const barH = barRef.current?.offsetHeight || 220;
    const left = Math.max(10, Math.min(vp.width - barW - 10, gesture.originLeft + (event.clientX - gesture.startX)));
    const top = Math.max(10, Math.min(vp.height - barH - 10, gesture.originTop + (event.clientY - gesture.startY)));
    setBarOffset({ left: Math.round(left), top: Math.round(top) });
  }

  function handleBarDragEnd(event) {
    const gesture = barGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    barGestureRef.current = null;
    setBarDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore
    }
  }

  if (!enabled) return null;

  // Orb live visual status: prioritize the mini bar's own grammar check when it has state
  const localStatus = loading
    ? "checking"
    : isCoolingDown
      ? "cooldown"
      : error
        ? "offline"
        : result
          ? isCleanView
            ? "clean"
            : activeCount > 0 || showFallbackDiff
              ? "issues"
              : "clean"
          : "idle";
  const effectiveStatus = localStatus !== "idle" || trimmedText ? localStatus : status;
  const effectiveCount =
    localStatus === "issues"
      ? Math.max(1, activeCount || (showFallbackDiff ? 1 : 0))
      : trimmedText
        ? 0
        : issueCount;

  const statusClass =
    effectiveStatus === "checking"
      ? "is-checking"
      : effectiveStatus === "clean"
        ? "is-clean"
        : effectiveStatus === "issues"
          ? "is-issues"
          : effectiveStatus === "cooldown" || effectiveStatus === "offline"
            ? "is-cooldown"
            : "";

  const statusText = loading
    ? "Checking…"
    : isCoolingDown
      ? `Paused · ${cooldownRemaining}s`
      : error
        ? "Offline"
        : result && result.original === trimmedText
          ? isCleanView
            ? `Clean · ${formatLatency(result)}`
            : `${activeCount || 1} ${activeCount === 1 ? "fix" : "fixes"} · ${formatLatency(result)}`
          : STATUS_LABEL[effectiveStatus] || "Ready";

  const badgeText = effectiveCount >= 3 ? "3+" : effectiveCount > 0 ? String(effectiveCount) : "";
  const activePos = dragState ? { left: dragState.left, top: dragState.top } : pos;
  const canFixOrCopy = Boolean(result) && (activeCount > 0 || showFallbackDiff);

  // Compute docked mobile / smart anchored desktop Mini Bar coordinates
  const barStyle = (() => {
    if (viewport.isMobile) {
      const bottomGap = Math.max(
        10,
        Math.round(window.innerHeight - (viewport.offsetTop + viewport.height) + 12),
      );
      return {
        left: "10px",
        right: "10px",
        bottom: `${bottomGap}px`,
        width: "auto",
        maxHeight: `${Math.max(210, Math.round(viewport.height - 28))}px`,
      };
    }
    const width = Math.min(MINI_BAR_WIDTH, viewport.width - 24);
    const estHeight = 250;
    if (barOffset) {
      return {
        left: `${barOffset.left}px`,
        top: `${barOffset.top}px`,
        width: `${width}px`,
        maxHeight: `${Math.max(240, viewport.height - 24)}px`,
      };
    }
    const preferLeft =
      pos.left + orbSize / 2 > viewport.width / 2
        ? pos.left + orbSize - width
        : pos.left;
    const left = Math.round(Math.max(12, Math.min(viewport.width - width - 12, preferLeft)));
    const preferTop = pos.top + orbSize + 12;
    const top = Math.round(
      preferTop + estHeight > viewport.height - 16
        ? Math.max(16, Math.min(viewport.height - estHeight - 16, pos.top - estHeight - 12))
        : Math.max(16, preferTop),
    );
    return {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      maxHeight: `${Math.max(240, viewport.height - 24)}px`,
    };
  })();

  const tempPercent = Math.max(0, Math.min(100, (safeTemp / 1.5) * 100));

  return (
    <div className={`edith-orb-layer ${expanded ? "is-expanded" : ""}`}>
      {dragState && (
        <div
          className={`orb-hide-target ${hideHot ? "is-hot" : ""}`}
          role="status"
          aria-live="polite"
        >
          <X size={13} aria-hidden="true" />
          <span>{hideHot ? "Release to hide Orb" : "Drag here to hide"}</span>
        </div>
      )}

      {!expanded && (
        <button
          ref={orbRef}
          type="button"
          className={`edith-orb ${statusClass} ${dragState ? "is-dragging" : ""}`}
          style={{
            "--orb-size": `${orbSize}px`,
            "--orb-idle-opacity": String(safeOpacity),
            left: `${activePos.left}px`,
            top: `${activePos.top}px`,
            transform: dragState ? `rotate(${dragState.tilt}deg) scale(1.08)` : undefined,
          }}
          aria-label={`Quick Grammar Orb (${levelMeta.label}, temperature ${safeTemp.toFixed(2)}). ${statusText}${badgeText ? `, ${badgeText} issues` : ""}. Drag anywhere or tap to open mini bar.`}
          aria-expanded={expanded}
          title={`Quick Grammar · ${levelMeta.label} · Temp ${safeTemp.toFixed(2)}`}
          onPointerDown={handleOrbPointerDown}
          onPointerMove={handleOrbPointerMove}
          onPointerUp={finishOrbDrag}
          onPointerCancel={finishOrbDrag}
          onContextMenu={(event) => event.preventDefault()}
        >
          <span className="edith-orb-glow" aria-hidden="true" />
          <span className="edith-orb-ring" aria-hidden="true" />
          <span className="edith-orb-core" aria-hidden="true">
            <span className="edith-orb-specular" />
            <span className="edith-orb-glyph">EE</span>
          </span>
          {badgeText && (
            <span className="edith-orb-badge" aria-hidden="true">
              {badgeText}
            </span>
          )}
          {effectiveStatus === "clean" && !badgeText && (
            <span className="edith-orb-check" aria-hidden="true">
              <Check size={10} strokeWidth={3} />
            </span>
          )}
        </button>
      )}

      {expanded && (
        <section
          ref={barRef}
          className={`orb-minibar ${statusClass} ${barDragging ? "is-dragging" : ""}`}
          style={barStyle}
          role="dialog"
          aria-label="Quick Grammar mini bar"
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "c") {
              if (trimmedText) {
                event.preventDefault();
                handleFixAndCopy();
              }
            }
          }}
        >
          <header
            className="orb-minibar-head"
            onPointerDown={handleBarDragStart}
            onPointerMove={handleBarDragMove}
            onPointerUp={handleBarDragEnd}
            onPointerCancel={handleBarDragEnd}
          >
            <span className={`orb-minibar-dot ${statusClass}`} aria-hidden="true">
              <span>EE</span>
            </span>
            <div className="orb-minibar-title-group">
              <strong className="orb-minibar-title">Quick Grammar</strong>
              <span className={`orb-minibar-status ${statusClass}`}>{hint || statusText}</span>
            </div>
            {!viewport.isMobile && (
              <GripHorizontal size={13} className="orb-minibar-grip" aria-hidden="true" />
            )}
            <div className="orb-minibar-head-actions">
              {onOpenStudio && (
                <button
                  type="button"
                  className="orb-icon-btn"
                  title="Open in full Grammar Studio"
                  aria-label="Open in full Grammar Studio"
                  onClick={() => {
                    const draft = canFixOrCopy ? computeAcceptedText() : text;
                    setExpanded(false);
                    onOpenStudio(draft);
                  }}
                >
                  <ArrowUpRight size={14} />
                </button>
              )}
              {onOpenSettings && platform !== "web" && (
                <button
                  type="button"
                  className="orb-icon-btn"
                  title="Orb settings"
                  aria-label="Orb settings"
                  onClick={() => {
                    setExpanded(false);
                    onOpenSettings();
                  }}
                >
                  <Settings2 size={13} />
                </button>
              )}
              <button
                type="button"
                className="orb-icon-btn"
                title="Minimize back to Orb"
                aria-label="Minimize back to floating Orb"
                onClick={() => setExpanded(false)}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="orb-icon-btn orb-icon-btn-close"
                title="Hide Orb"
                aria-label="Hide Quick Grammar Orb"
                onClick={handleHideOrb}
              >
                <X size={14} />
              </button>
            </div>
          </header>

          <div className="orb-minibar-controls">
            <div className="orb-level-group" role="radiogroup" aria-label="Grammar fix level">
              {LEVELS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={safeLevel === item.id}
                  title={item.hint}
                  className={`orb-level-pill ${safeLevel === item.id ? "is-active" : ""}`}
                  onClick={() => onChangeLevel?.(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`orb-temp-chip ${tempDrawerOpen ? "is-open" : ""} ${safeTemp > 0 ? "is-custom" : ""}`}
              aria-expanded={tempDrawerOpen}
              title="Adjust grammar temperature"
              onClick={() => setTempDrawerOpen((open) => !open)}
            >
              <SlidersHorizontal size={11} aria-hidden="true" />
              <span>{safeTemp.toFixed(2)}</span>
            </button>
          </div>

          {tempDrawerOpen && (
            <div className="orb-temp-drawer">
              <div className="orb-temp-drawer-row">
                <label htmlFor="orb-temp-range">Temperature</label>
                <span className="orb-temp-meta">
                  {tempLabel(safeTemp)} · <strong>{safeTemp.toFixed(2)}</strong>
                </span>
                {safeTemp !== DEFAULT_GRAMMAR_TEMP && (
                  <button
                    type="button"
                    className="orb-temp-reset"
                    title="Reset temperature to 0.00"
                    onClick={() => onChangeTemperature?.(DEFAULT_GRAMMAR_TEMP)}
                  >
                    <RotateCcw size={10} aria-hidden="true" /> 0.0
                  </button>
                )}
              </div>
              <input
                id="orb-temp-range"
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={safeTemp}
                style={{ "--range-pct": `${tempPercent}%` }}
                onChange={(event) => onChangeTemperature?.(Number(event.target.value))}
              />
            </div>
          )}

          <div className="orb-minibar-input-row">
            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              maxLength={MAX_CHARS}
              placeholder="Type or paste a message to fix…"
              aria-label="Message for Quick Grammar"
              onChange={(event) => {
                suppressAutoRef.current = false;
                setText(event.target.value);
                if (error && !isCoolingDown) setError("");
              }}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                isComposingRef.current = false;
                const val = event.target.value;
                setText(val);
                if (!isCoolingDown && val.trim().length >= MIN_AUTO_CHECK_CHARS) {
                  clearScheduledAndInflight();
                  debounceRef.current = window.setTimeout(() => {
                    debounceRef.current = null;
                    runCheck(val, safeLevel);
                  }, DEBOUNCE_MS);
                }
              }}
              onKeyDown={(event) => {
                if ((event.key === "Enter" && !event.shiftKey && !event.isComposing) || ((event.metaKey || event.ctrlKey) && event.key === "Enter")) {
                  event.preventDefault();
                  if (trimmedText && !isCoolingDown) {
                    suppressAutoRef.current = false;
                    clearScheduledAndInflight();
                    runCheck(text, safeLevel, { force: true });
                  }
                }
              }}
            />
            <div className="orb-input-actions">
              <button
                type="button"
                className="orb-mini-tool"
                title="Paste from clipboard and check"
                aria-label="Paste from clipboard and check"
                onClick={handlePasteOnce}
              >
                <ClipboardPaste size={14} />
              </button>
              {text && (
                <button
                  type="button"
                  className="orb-mini-tool"
                  title="Clear message"
                  aria-label="Clear message"
                  onClick={handleClear}
                >
                  <X size={13} />
                </button>
              )}
              <button
                type="button"
                className="orb-send-btn"
                disabled={!trimmedText || loading || isCoolingDown}
                title="Check grammar now (Enter)"
                aria-label="Check grammar now"
                onClick={() => {
                  suppressAutoRef.current = false;
                  clearScheduledAndInflight();
                  runCheck(text, safeLevel, { force: true });
                }}
              >
                <ArrowUp size={15} strokeWidth={2.5} />
              </button>
            </div>
          </div>

          {error && (
            <div className="orb-minibar-error" role="alert">
              <span>{error}</span>
              {!isCoolingDown && trimmedText && (
                <button
                  type="button"
                  onClick={() => runCheck(text, safeLevel, { force: true })}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {result && (
            <div className="orb-minibar-tray">
              {isCleanView ? (
                <div className="orb-clean-row">
                  <span className="orb-clean-copy">
                    <CheckCheck size={14} aria-hidden="true" />
                    <span>All clean — sounds natural.</span>
                  </span>
                  <button
                    type="button"
                    className={`orb-copy-pill ${copied ? "is-copied" : ""}`}
                    onClick={handleFixAndCopy}
                  >
                    {copied ? <AnimatedCheck size={13} /> : <Copy size={12} />}
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              ) : (
                <>
                  {showFallbackDiff ? (
                    <div className="orb-diff-preview" aria-label="Suggested correction">
                      {fallbackTokens.map((tok, idx) => (
                        <span key={idx} className={`orb-diff-tok is-${tok.type}`}>
                          {tok.text}
                        </span>
                      ))}
                    </div>
                  ) : orderedActiveIssues.length > 0 ? (
                    <div className="orb-fix-chips" aria-label="Suggested fixes">
                      {orderedActiveIssues.map((item) => (
                        <div className={`orb-fix-chip cat-${item.change.category || "grammar"}`} key={item.key}>
                          <button
                            type="button"
                            className="orb-fix-apply"
                            title={item.change.reason || "Tap to apply this fix"}
                            onClick={() => handleApplyOne(item)}
                          >
                            <span className="orb-fix-old">{item.change.original}</span>
                            <span className="orb-fix-arrow" aria-hidden="true">→</span>
                            <span className="orb-fix-new">{item.change.replacement || "∅"}</span>
                          </button>
                          <button
                            type="button"
                            className="orb-fix-dismiss"
                            aria-label={`Ignore fix ${item.change.original}`}
                            title="Ignore"
                            onClick={() => handleIgnore(item.key)}
                          >
                            <X size={10} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="orb-clean-row">
                      <span className="orb-clean-copy muted">All suggestions dismissed.</span>
                    </div>
                  )}

                  <div className="orb-tray-actions">
                    <span className="orb-tray-count">
                      {showFallbackDiff
                        ? "Suggested polish"
                        : activeCount > 0
                          ? `${activeCount} ${activeCount === 1 ? "fix" : "fixes"} ready`
                          : "Ready"}
                    </span>
                    <div className="orb-tray-btns">
                      {orderedActiveIssues.length > 1 && (
                        <button type="button" className="orb-ghost-pill" onClick={handleAcceptAll}>
                          Apply all
                        </button>
                      )}
                      <button
                        type="button"
                        className={`orb-copy-pill is-primary ${copied ? "is-copied" : ""}`}
                        onClick={handleFixAndCopy}
                      >
                        {copied ? <AnimatedCheck size={13} /> : <Check size={13} strokeWidth={2.5} />}
                        <span>{copied ? "Copied!" : canFixOrCopy ? "Fix & Copy" : "Copy"}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export default EdithOrb;
