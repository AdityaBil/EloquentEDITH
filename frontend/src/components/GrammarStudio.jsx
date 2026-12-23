import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  Clipboard,
  PenLine,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import AnimatedCheck from "./AnimatedCheck";
import MagneticButton from "./MagneticButton";
import { useCardSpotlight } from "../hooks/useCardSpotlight";
import {
  applySingleChange,
  buildHighlightedSegments,
  computeFallbackWordDiff,
  tagChangesWithKeys,
} from "../utils/textDiff";

const MAX_CHARS = 2000;
const DEBOUNCE_MS = 350;
const MIN_AUTO_CHECK_CHARS = 3;
const CLIENT_CACHE_MAX = 50;

const SAMPLES = [
  {
    label: "Typo & casual",
    text: "i didnt recieve the file yet, can u send it again",
  },
  {
    label: "Word order",
    text: "She don't know where is the meeting room at",
  },
  {
    label: "Already clean",
    text: "Thanks for the help, I really appreciate it!",
  },
];

const CATEGORY_LABELS = {
  spelling: "Spelling",
  grammar: "Grammar",
  punctuation: "Punctuation",
  phrasing: "Phrasing",
  clarity: "Clarity",
};

function copyTextFallback(value) {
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

async function copyToClipboard(value) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return copyTextFallback(value);
    }
  }
  return copyTextFallback(value);
}

function formatLatency(result) {
  if (!result) return "";
  if (result.cached) return "cached · 0ms";
  const ms = Math.max(1, Math.round((result.latency_seconds || 0) * 1000));
  return `${ms}ms`;
}

function GrammarStudio({ level, temperature = 0, maxTokens = 512, apiBase, onHandoff, onStatusChange }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [ignoredKeys, setIgnoredKeys] = useState(() => new Set());
  const [selectedKey, setSelectedKey] = useState(null);
  const [autoCheck, setAutoCheck] = useState(true);
  const [copied, setCopied] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  const [dismissingKeys, setDismissingKeys] = useState(() => new Set());
  const [pulsingKey, setPulsingKey] = useState(null);
  const [resultVersion, setResultVersion] = useState(0);

  // Ephemeral in-memory LRU cache only (zero localStorage/sessionStorage/IndexedDB)
  const cacheRef = useRef(new Map());
  const abortRef = useRef(null);
  const debounceRef = useRef(null);
  const requestIdRef = useRef(0);
  const lastCheckedKeyRef = useRef("");
  const inFlightKeyRef = useRef("");
  const suppressAutoCheckRef = useRef(false);
  const isComposingRef = useRef(false);
  const copyTimerRef = useRef(null);
  const prevLevelRef = useRef(level);
  const prevParamsKeyRef = useRef(`${temperature.toFixed(2)}::${maxTokens}`);
  const issueCardRefs = useRef(new Map());
  const textareaRef = useRef(null);
  const dismissTimersRef = useRef(new Map());
  const pulseTimerRef = useRef(null);
  const latestRef = useRef({ result, text });
  latestRef.current = { result, text };

  const isCoolingDown = cooldownUntil !== null && cooldownRemaining > 0;
  const trimmedText = text.trim();
  const orbStatus = loading
    ? "checking"
    : isCoolingDown
      ? "cooldown"
      : error
        ? "offline"
        : result
          ? result.is_clean
            ? "clean"
            : "issues"
          : "idle";
  const orbIssueCount = result && !result.is_clean ? Math.max(1, result.changes?.length || 0) : 0;

  // Report only counts/state upward (never draft text) for the floating Orb ring.
  useEffect(() => {
    if (typeof onStatusChange === "function") {
      onStatusChange({ status: orbStatus, count: orbIssueCount });
    }
  }, [orbStatus, orbIssueCount, onStatusChange]);  const paramsKey = `${temperature.toFixed(2)}::${maxTokens}`;
  const customMaxTokens = maxTokens === 512 ? null : maxTokens;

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

  const writeCache = useCallback((cacheKey, value) => {
    const cache = cacheRef.current;
    if (cache.has(cacheKey)) {
      cache.delete(cacheKey);
    }
    cache.set(cacheKey, value);
    while (cache.size > CLIENT_CACHE_MAX) {
      const oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
  }, []);

  const readCache = useCallback((cacheKey) => {
    const cache = cacheRef.current;
    if (!cache.has(cacheKey)) return null;
    const hit = cache.get(cacheKey);
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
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

      if (cooldownUntil !== null && Date.now() < cooldownUntil) {
        return;
      }

      const cacheKey = `${targetLevel}::${paramsKey}::${normalized}`;
      if (!force && cacheKey === lastCheckedKeyRef.current) {
        return;
      }

      const cachedHit = readCache(cacheKey);
      if (cachedHit) {
        clearScheduledAndInflight();
        requestIdRef.current += 1;
        lastCheckedKeyRef.current = cacheKey;
        setLoading(false);
        setError("");
        setSelectedKey(null);
        setResult({
          ...cachedHit,
          changes: tagChangesWithKeys(cachedHit.changes),
          cached: true,
          latency_seconds: 0,
        });
        setResultVersion((version) => version + 1);
        setDismissingKeys(new Set());
        setPulsingKey(null);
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
          temperature: Number(temperature.toFixed(2)),
        };
        if (customMaxTokens !== null) {
          payload.max_tokens = customMaxTokens;
        }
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
          setError(data.detail || `Too many checks. Pausing live checks for ${waitSeconds}s.`);
          setLoading(false);
          return;
        }

        if (!response.ok) {
          throw new Error(data.detail || "The grammar engine could not respond.");
        }

        const taggedResult = {
          ...data,
          changes: tagChangesWithKeys(data.changes),
        };
        writeCache(cacheKey, taggedResult);
        lastCheckedKeyRef.current = cacheKey;
        setResult(taggedResult);
        setResultVersion((version) => version + 1);
        setDismissingKeys(new Set());
        setPulsingKey(null);
        setSelectedKey(null);
        setError("");
      } catch (err) {
        if (err && err.name === "AbortError") return;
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
    [apiBase, clearScheduledAndInflight, cooldownUntil, customMaxTokens, paramsKey, readCache, temperature, writeCache]
  );

  // Cooldown countdown ticker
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

  // Debounced auto-check on text, level, or parameter changes
  useEffect(() => {
    const levelChanged = prevLevelRef.current !== level;
    const paramsChanged = prevParamsKeyRef.current !== paramsKey;
    if (levelChanged || paramsChanged) {
      prevLevelRef.current = level;
      prevParamsKeyRef.current = paramsKey;
      suppressAutoCheckRef.current = false;
      if (autoCheck && trimmedText.length >= MIN_AUTO_CHECK_CHARS && !isComposingRef.current && !isCoolingDown) {
        if (levelChanged) {
          runCheck(text, level);
        } else {
          // Debounce slider drags smoothly so we don't fire on every pixel step
          clearScheduledAndInflight();
          debounceRef.current = window.setTimeout(() => {
            debounceRef.current = null;
            runCheck(text, level);
          }, 250);
        }
      }
      return undefined;
    }

    if (!trimmedText) {
      clearScheduledAndInflight();
      setLoading(false);
      setResult(null);
      setSelectedKey(null);
      lastCheckedKeyRef.current = "";
      return undefined;
    }

    if (suppressAutoCheckRef.current) {
      return undefined;
    }

    if (!autoCheck || isComposingRef.current || isCoolingDown) {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      return undefined;
    }

    if (trimmedText.length < MIN_AUTO_CHECK_CHARS) {
      clearScheduledAndInflight();
      setLoading(false);
      return undefined;
    }

    const cacheKey = `${level}::${paramsKey}::${trimmedText}`;
    if (cacheKey === lastCheckedKeyRef.current || cacheKey === inFlightKeyRef.current) {
      return undefined;
    }

    // Abort superseded in-flight check immediately as the user types
    clearScheduledAndInflight();
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      runCheck(text, level);
    }, DEBOUNCE_MS);

    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [text, level, paramsKey, autoCheck, isCoolingDown, trimmedText, clearScheduledAndInflight, runCheck]);

  // Abort everything on unmount / mode switch
  useEffect(() => {
    return () => {
      clearScheduledAndInflight();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      dismissTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      dismissTimersRef.current.clear();
    };
  }, [clearScheduledAndInflight]);

  const isStaleResult =
    Boolean(result) && result.original !== trimmedText && !suppressAutoCheckRef.current;

  const hasChangesList = Boolean(result) && Array.isArray(result.changes) && result.changes.length > 0;
  const displaySource = result ? result.original : trimmedText;

  const { segments, matchedChanges, unmatchedChanges, activeCount } = useMemo(() => {
    if (!result || !hasChangesList) {
      return {
        segments: [],
        matchedChanges: [],
        unmatchedChanges: [],
        activeCount: 0,
      };
    }
    return buildHighlightedSegments(result.original, result.changes, ignoredKeys);
  }, [result, hasChangesList, ignoredKeys]);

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

  const allDismissed = hasChangesList && activeCount === 0 && ignoredCount > 0;
  const isCleanView =
    Boolean(result) &&
    ((result.is_clean && !showFallbackDiff && activeCount === 0) ||
      (!hasChangesList && !showFallbackDiff));

  const orderedActiveIssues = useMemo(() => {
    const items = [...matchedChanges, ...unmatchedChanges];
    return items.sort((a, b) => a.index - b.index);
  }, [matchedChanges, unmatchedChanges]);

  const computeAcceptedText = useCallback(() => {
    if (!result) return text;
    if (showFallbackDiff) {
      return result.corrected;
    }
    if (!hasChangesList) return text;
    if (ignoredCount === 0 && !isStaleResult) {
      return result.corrected || text;
    }

    // Apply only non-ignored changes so the user's explicit ignores stay respected
    let nextText = text;
    const matchedDescending = [...matchedChanges].sort((a, b) => b.start - a.start);
    for (let i = 0; i < matchedDescending.length; i += 1) {
      const item = matchedDescending[i];
      nextText = applySingleChange(nextText, item.change, item.start, item.end);
    }
    for (let i = 0; i < unmatchedChanges.length; i += 1) {
      const item = unmatchedChanges[i];
      nextText = applySingleChange(nextText, item.change);
    }
    return nextText;
  }, [result, text, showFallbackDiff, isStaleResult, hasChangesList, ignoredCount, matchedChanges, unmatchedChanges]);

  const flashCopied = useCallback(() => {
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  }, []);

  const runWithCollapse = useCallback((key, action, { safeOnStale = false } = {}) => {
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduceMotion || dismissTimersRef.current.has(key)) {
      action();
      return;
    }

    const snapshot = latestRef.current;
    setDismissingKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });

    const timer = window.setTimeout(() => {
      dismissTimersRef.current.delete(key);
      setDismissingKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      const isStale =
        latestRef.current.result !== snapshot.result || latestRef.current.text !== snapshot.text;
      if (safeOnStale || !isStale) {
        action();
      }
    }, 180);
    dismissTimersRef.current.set(key, timer);
  }, []);

  const handleApplyOne = useCallback(
    (item) => {
      if (!result) return;
      const nextText = applySingleChange(text, item.change, item.start, item.end);
      if (nextText === text) return;

      clearScheduledAndInflight();
      suppressAutoCheckRef.current = true;
      const nextTrimmed = nextText.trim();
      lastCheckedKeyRef.current = `${level}::${paramsKey}::${nextTrimmed}`;

      const remainingChanges = result.changes.filter((_, idx) => idx !== item.index);
      const nextResult = {
        ...result,
        original: nextTrimmed,
        changes: remainingChanges,
        is_clean: remainingChanges.length === 0,
      };
      if (remainingChanges.length === 0) {
        nextResult.corrected = nextTrimmed;
      }

      setText(nextText);
      setResult(nextResult);
      setSelectedKey(null);
      setError("");
    },
    [result, text, level, paramsKey, clearScheduledAndInflight]
  );

  const handleAcceptAll = useCallback(() => {
    if (!result) return text;
    const nextText = computeAcceptedText();
    const nextTrimmed = nextText.trim();

    clearScheduledAndInflight();
    suppressAutoCheckRef.current = true;
    lastCheckedKeyRef.current = `${level}::${paramsKey}::${nextTrimmed}`;

    setText(nextText);
    setResult({
      ...result,
      original: nextTrimmed,
      corrected: nextTrimmed,
      changes: [],
      is_clean: true,
    });
    setIgnoredKeys(new Set());
    setSelectedKey(null);
    setError("");
    return nextText;
  }, [result, text, level, paramsKey, computeAcceptedText, clearScheduledAndInflight]);

  const handleFixAndCopy = useCallback(async () => {
    let payload = text;
    if (result && (activeCount > 0 || showFallbackDiff)) {
      payload = handleAcceptAll();
    }
    if (!payload.trim()) return;
    const ok = await copyToClipboard(payload);
    if (ok) flashCopied();
  }, [text, result, activeCount, showFallbackDiff, handleAcceptAll, flashCopied]);

  const handleIgnore = useCallback((key) => {
    setIgnoredKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    setSelectedKey((prev) => (prev === key ? null : prev));
  }, []);

  const handleRestoreIgnored = useCallback(() => {
    setIgnoredKeys(new Set());
  }, []);

  const handleClear = useCallback(() => {
    clearScheduledAndInflight();
    requestIdRef.current += 1;
    lastCheckedKeyRef.current = "";
    suppressAutoCheckRef.current = false;
    setText("");
    setResult(null);
    setLoading(false);
    setError("");
    setIgnoredKeys(new Set());
    setSelectedKey(null);
    textareaRef.current?.focus();
  }, [clearScheduledAndInflight]);

  const handleTextChange = (event) => {
    suppressAutoCheckRef.current = false;
    setText(event.target.value);
    if (error && !isCoolingDown) {
      setError("");
    }
  };

  const handleSampleClick = (sample) => {
    clearScheduledAndInflight();
    suppressAutoCheckRef.current = false;
    setIgnoredKeys(new Set());
    setSelectedKey(null);
    setError("");
    setText(sample);
    if (autoCheck && !isCoolingDown) {
      runCheck(sample, level, { force: false });
    }
  };

  const handleSelectSpan = (key) => {
    const nextSelected = selectedKey === key ? null : key;
    setSelectedKey(nextSelected);
    if (nextSelected) {
      setPulsingKey(key);
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      pulseTimerRef.current = window.setTimeout(() => {
        setPulsingKey(null);
        pulseTimerRef.current = null;
      }, 620);
    }
    const card = issueCardRefs.current.get(key);
    if (card && typeof card.scrollIntoView === "function") {
      const reduceMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
    }
  };

  const handleKeyDown = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      if (trimmedText && !isCoolingDown) {
        suppressAutoCheckRef.current = false;
        clearScheduledAndInflight();
        runCheck(text, level, { force: true });
      }
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "c") {
      if (trimmedText) {
        event.preventDefault();
        handleFixAndCopy();
      }
      return;
    }

    if (event.key === "Escape") {
      if (selectedKey !== null) {
        setSelectedKey(null);
      } else if (error) {
        setError("");
      }
    }
  };

  const handoffText = useMemo(() => {
    if (!result || isStaleResult) return text;
    if (showFallbackDiff || (activeCount > 0 && ignoredCount === 0)) {
      return result.corrected || text;
    }
    return text;
  }, [result, text, isStaleResult, showFallbackDiff, activeCount, ignoredCount]);

  let statusText = "Ready";
  let statusTone = "idle";
  if (loading) {
    statusText = "Checking…";
    statusTone = "loading";
  } else if (isCoolingDown) {
    statusText = `Paused · ${cooldownRemaining}s`;
    statusTone = "paused";
  } else if (!autoCheck) {
    statusText = "Paused";
    statusTone = "paused";
  } else if (result && result.original === trimmedText) {
    statusText = result.cached ? "Cached · 0ms" : `Live · ${formatLatency(result)}`;
    statusTone = "live";
  }

  let badgeText = "Your fixes appear here";
  if (loading && !result) {
    badgeText = "Checking message…";
  } else if (result) {
    if (activeCount > 0) {
      badgeText = `${activeCount} ${activeCount === 1 ? "fix" : "fixes"}`;
    } else if (showFallbackDiff) {
      badgeText = "Suggested rewrite";
    } else if (allDismissed) {
      badgeText = "Dismissed";
    } else {
      badgeText = "All clean";
    }
  }

  const editorSpot = useCardSpotlight();
  const resultSpot = useCardSpotlight();
  const canAcceptOrFix = Boolean(result) && (activeCount > 0 || showFallbackDiff);

  return (
    <div className="grammar-studio" onKeyDown={handleKeyDown}>
      <section className="workspace-grid">
        <div className="editor-card panel-card grammar-editor-card" ref={editorSpot.ref} {...editorSpot.handlers}>
          <div className="panel-topline">
            <div>
              <span className="panel-kicker">01 / Your message</span>
              <span className="panel-hint">Voice stays casual</span>
            </div>
            <span className="char-count">
              {text.length.toLocaleString()} / {MAX_CHARS.toLocaleString()}
            </span>
          </div>

          <textarea
            ref={textareaRef}
            value={text}
            onChange={handleTextChange}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              isComposingRef.current = false;
              const val = event.target.value;
              setText(val);
              if (autoCheck && !isCoolingDown && val.trim().length >= MIN_AUTO_CHECK_CHARS) {
                clearScheduledAndInflight();
                debounceRef.current = window.setTimeout(() => {
                  debounceRef.current = null;
                  runCheck(val, level);
                }, DEBOUNCE_MS);
              }
            }}
            placeholder="Paste a Slack message, email, or quick reply… typos & grammar check automatically as you pause."
            maxLength={MAX_CHARS}
            aria-label="Message to check"
          />

          <div className="grammar-samples-bar">
            <div className="example-row">
              <span>Try</span>
              {SAMPLES.map((sample) => (
                <button
                  type="button"
                  key={sample.label}
                  onClick={() => handleSampleClick(sample.text)}
                  title={sample.text}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </div>

          <div className="editor-bottom grammar-editor-bottom">
            <div className="grammar-controls-left">
              <button
                type="button"
                className={`auto-toggle ${autoCheck ? "on" : ""}`}
                onClick={() => setAutoCheck((prev) => !prev)}
                aria-pressed={autoCheck}
                title="Toggle automatic live checking after a 500ms pause"
              >
                <span className="auto-toggle-dot" />
                <span>Auto-check</span>
              </button>
              <span className={`grammar-status status-${statusTone}`}>{statusText}</span>
            </div>
            <div className="grammar-controls-right">
              {!autoCheck && (
                <button
                  type="button"
                  className="check-now-button"
                  disabled={!trimmedText || loading || isCoolingDown}
                  onClick={() => {
                    suppressAutoCheckRef.current = false;
                    runCheck(text, level, { force: true });
                  }}
                >
                  Check now
                </button>
              )}
              <button type="button" className="clear-button" onClick={handleClear}>
                Clear
              </button>
            </div>
          </div>
        </div>

        <div
          className={`result-card panel-card grammar-result-card ${
            result ? "has-result" : ""
          } ${isStaleResult ? "is-stale" : ""}`}
          ref={resultSpot.ref}
          {...resultSpot.handlers}
        >
          <div className="panel-topline grammar-result-topline">
            <div className="grammar-result-title-group">
              <span className="panel-kicker">02 / Live check</span>
              <span
                className={`grammar-count-badge ${
                  activeCount > 0 || showFallbackDiff
                    ? "has-issues"
                    : result
                    ? "is-clean"
                    : ""
                }`}
              >
                {badgeText}
              </span>
            </div>
            <div className="grammar-result-actions">
              {canAcceptOrFix && (
                <button type="button" className="accept-all-button" onClick={handleAcceptAll}>
                  Accept all
                </button>
              )}
              {trimmedText && (
                <MagneticButton
                  className={`fix-copy-button ${copied ? "is-copied" : ""}`}
                  onClick={handleFixAndCopy}
                  title="Accept fixes and copy (Ctrl/Cmd + Shift + C)"
                  maxX={5}
                  maxY={3}
                  innerX={1.6}
                  innerY={1}
                >
                  {copied ? <AnimatedCheck size={14} /> : <Clipboard size={13} />}
                  <span>{copied ? "Copied!" : canAcceptOrFix ? "Fix & Copy" : "Copy"}</span>
                </MagneticButton>
              )}
            </div>
          </div>

          <span
            className={`grammar-recheck-bar ${loading ? "active" : ""}`}
            aria-hidden="true"
          />

          <div className="grammar-result-content">
            {!result && !loading && (
              <div className="empty-state grammar-empty-state">
                <div className="empty-orbit">
                  <CheckCheck size={22} />
                </div>
                <div>
                  <strong>Ready for quick edits.</strong>
                  <p>Paste or start typing a message — fixes appear as you pause.</p>
                </div>
              </div>
            )}

            {loading && !result && (
              <div className="loading-state grammar-loading-state" role="status">
                <div className="grammar-skeleton" aria-hidden="true">
                  <span className="skeleton-line" style={{ width: "42%" }} />
                  <span className="skeleton-line skeleton-serif-line" style={{ width: "94%" }} />
                  <span className="skeleton-line skeleton-serif-line" style={{ width: "82%" }} />
                  <span className="skeleton-line skeleton-serif-line" style={{ width: "58%" }} />
                </div>
                <strong>Checking spelling &amp; grammar…</strong>
                <span>Keeping your natural voice intact</span>
              </div>
            )}

            {result && !showFallbackDiff && isCleanView && (
              <div className="grammar-clean-state" key={`clean-${resultVersion}`}>
                <div className="clean-badge">
                  <AnimatedCheck size={20} />
                  <span>Clean — ready to send</span>
                </div>
                <p className="clean-meta">
                  Checked with <strong>{result.level || level}</strong> preset · {formatLatency(result)}
                  {loading ? " · rechecking…" : ""}
                </p>
                <div className="clean-preview">{displaySource}</div>
              </div>
            )}

            {result && allDismissed && (
              <div className="grammar-clean-state">
                <div className="clean-badge dismissed">
                  <Check size={18} />
                  <span>All suggestions ignored</span>
                </div>
                <p className="clean-meta">
                  {ignoredCount} {ignoredCount === 1 ? "fix" : "fixes"} dismissed for this draft.
                </p>
                <button
                  type="button"
                  className="restore-ignored-button"
                  onClick={handleRestoreIgnored}
                >
                  <RotateCcw size={13} />
                  <span>Restore ignored</span>
                </button>
              </div>
            )}

            {result && showFallbackDiff && (
              <div className="grammar-issues-wrap">
                <div className="grammar-meta-row">
                  <span>Suggested conversational fix</span>
                  <span>
                    {formatLatency(result)}
                    {loading ? " · updating…" : ""}
                  </span>
                </div>
                <div className="fallback-diff-box" aria-label="Suggested diff">
                  {fallbackTokens.map((token, idx) => (
                    <span key={idx} className={`diff-tok diff-${token.type}`}>
                      {token.text}
                    </span>
                  ))}
                </div>
                <p className="fallback-diff-hint">
                  Review the inline diff above, then click <strong>Accept all</strong> or{" "}
                  <strong>Fix &amp; Copy</strong>.
                </p>
              </div>
            )}

            {result && activeCount > 0 && (
              <div className="grammar-issues-wrap">
                <div className="grammar-meta-row">
                  <span>Click any underline to inspect</span>
                  <div className="grammar-meta-right">
                    {ignoredCount > 0 && (
                      <button
                        type="button"
                        className="restore-link"
                        onClick={handleRestoreIgnored}
                      >
                        Restore {ignoredCount} ignored
                      </button>
                    )}
                    <span>
                      {formatLatency(result)}
                      {loading ? " · updating…" : ""}
                    </span>
                  </div>
                </div>

                <div className="grammar-annotated" aria-label="Annotated message preview">
                  {segments.map((seg, idx) => {
                    if (seg.type === "text") {
                      return <span key={`t-${idx}`}>{seg.text}</span>;
                    }
                    const isSelected = selectedKey === seg.key;
                    const category = seg.change.category || "grammar";
                    return (
                      <button
                        type="button"
                        key={seg.key}
                        className={`grammar-span grammar-cat-${category} ${isSelected ? "selected" : ""}`}
                        onClick={() => handleSelectSpan(seg.key)}
                        aria-expanded={isSelected}
                        title={`${CATEGORY_LABELS[category] || "Grammar"}: ${seg.change.reason || "Suggested fix"}`}
                      >
                        {seg.text}
                      </button>
                    );
                  })}
                </div>

                <div className="grammar-issue-list" aria-label="Suggested fixes">
                  {orderedActiveIssues.map((item, orderIndex) => {
                    const isSelected = selectedKey === item.key;
                    const category = item.change.category || "grammar";
                    const canApplyDirectly =
                      item.change.original && text.includes(item.change.original);
                    const isDismissing = dismissingKeys.has(item.key);
                    return (
                      <article
                        key={`${resultVersion}:${item.key}`}
                        ref={(node) => {
                          if (node) issueCardRefs.current.set(item.key, node);
                          else issueCardRefs.current.delete(item.key);
                        }}
                        style={{ "--issue-index": orderIndex }}
                        className={`grammar-issue-card grammar-issue-${category} ${
                          isSelected ? "selected" : ""
                        } ${pulsingKey === item.key ? "pulsing" : ""} ${
                          isDismissing ? "is-dismissing" : ""
                        }`}
                        onClick={() => {
                          if (!isDismissing) setSelectedKey(item.key);
                        }}
                      >
                        <div className="issue-card-top">
                          <span className={`issue-cat-pill cat-pill-${category}`}>
                            {CATEGORY_LABELS[category] || "Grammar"}
                          </span>
                          <div className="issue-card-actions">
                            {canApplyDirectly ? (
                              <button
                                type="button"
                                className="issue-apply-btn"
                                disabled={isDismissing}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  runWithCollapse(item.key, () => handleApplyOne(item));
                                }}
                              >
                                Apply
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="issue-apply-btn"
                                disabled={isDismissing}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  runWithCollapse(item.key, () => handleAcceptAll());
                                }}
                              >
                                Apply all
                              </button>
                            )}
                            <button
                              type="button"
                              className="issue-ignore-btn"
                              disabled={isDismissing}
                              onClick={(event) => {
                                event.stopPropagation();
                                runWithCollapse(item.key, () => handleIgnore(item.key), {
                                  safeOnStale: true,
                                });
                              }}
                            >
                              Ignore
                            </button>
                          </div>
                        </div>

                        <div className="issue-diff-line">
                          <span className="issue-orig">{item.change.original}</span>
                          <ArrowRight size={13} className="issue-arrow" aria-hidden="true" />
                          <span className="issue-repl">
                            {item.change.replacement === "" ? "(remove)" : item.change.replacement}
                          </span>
                        </div>

                        {item.change.reason && <p className="issue-reason">{item.change.reason}</p>}
                      </article>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {trimmedText && onHandoff && (
            <div className="grammar-handoff-row">
              <span className="handoff-label">Need more polish?</span>
              <div className="handoff-buttons">
                <button
                  type="button"
                  className="handoff-button"
                  onClick={() => onHandoff("enhance", handoffText)}
                >
                  <Sparkles size={13} />
                  <span>Elevate in Enhance</span>
                  <ArrowUpRight size={12} />
                </button>
                <button
                  type="button"
                  className="handoff-button"
                  onClick={() => onHandoff("polish", handoffText)}
                >
                  <PenLine size={13} />
                  <span>Refine in Polish</span>
                  <ArrowUpRight size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <span>
            {error}
            {isCoolingDown ? ` (resuming in ${cooldownRemaining}s)` : ""}
          </span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
            <X size={15} />
          </button>
        </div>
      )}

      <div className="grammar-shortcut-row">
        <div className="grammar-legend">
          <span className="legend-item">
            <i className="legend-dot dot-spelling" /> Spelling
          </span>
          <span className="legend-item">
            <i className="legend-dot dot-grammar" /> Grammar &amp; punctuation
          </span>
          <span className="legend-item">
            <i className="legend-dot dot-phrasing" /> Phrasing &amp; clarity
          </span>
        </div>
        <div className="shortcut-hints">
          <span>
            <kbd>Ctrl/⌘</kbd>+<kbd>Enter</kbd> check
          </span>
          <span>
            <kbd>Ctrl/⌘</kbd>+<kbd>⇧</kbd>+<kbd>C</kbd> fix &amp; copy
          </span>
        </div>
      </div>
    </div>
  );
}

export default GrammarStudio;
