/**
 * Deterministic, zero-dependency span matching and fallback word diff utilities
 * for Quick Grammar. Never relies on LLM-computed character offsets.
 */

const WORD_CHAR_RE = /[A-Za-z0-9_]/;

function isWordBoundary(text, start, end) {
  const needsLeft = start > 0 && WORD_CHAR_RE.test(text[start]);
  const needsRight = end < text.length && WORD_CHAR_RE.test(text[end - 1]);
  const leftOk = !needsLeft || !WORD_CHAR_RE.test(text[start - 1]);
  const rightOk = !needsRight || !WORD_CHAR_RE.test(text[end]);
  return leftOk && rightOk;
}

function overlapsClaimed(start, end, claimed) {
  for (let i = 0; i < claimed.length; i += 1) {
    const [cStart, cEnd] = claimed[i];
    if (start < cEnd && end > cStart) return true;
  }
  return false;
}

function findOccurrence(text, needle, fromIndex, claimed, requireBoundary) {
  if (!needle) return -1;
  let searchPos = Math.max(0, fromIndex);
  while (searchPos <= text.length - needle.length) {
    const idx = text.indexOf(needle, searchPos);
    if (idx === -1) return -1;
    const end = idx + needle.length;
    if (
      !overlapsClaimed(idx, end, claimed) &&
      (!requireBoundary || isWordBoundary(text, idx, end))
    ) {
      return idx;
    }
    searchPos = idx + 1;
  }
  return -1;
}

function locateSpan(text, needle, cursor, claimed) {
  if (!needle) return -1;
  const boundedFromCursor = findOccurrence(text, needle, cursor, claimed, true);
  if (boundedFromCursor !== -1) return boundedFromCursor;

  const boundedFromStart = findOccurrence(text, needle, 0, claimed, true);
  if (boundedFromStart !== -1) return boundedFromStart;

  const rawFromCursor = findOccurrence(text, needle, cursor, claimed, false);
  if (rawFromCursor !== -1) return rawFromCursor;

  return findOccurrence(text, needle, 0, claimed, false);
}

/**
 * Deterministic key for a suggested change so ignoring one fix suppresses
 * nagging on that exact occurrence/pair for the current draft.
 */
export function changeKey(change, occurrence = 0) {
  const original = change?.original ?? "";
  const replacement = change?.replacement ?? "";
  return `${occurrence}::${original}::${replacement}`;
}

/**
 * Attach deterministic occurrence keys to a fresh list of changes once,
 * preserving identity for repeated identical mistakes even after partial applies.
 */
export function tagChangesWithKeys(changes = []) {
  const counts = new Map();
  return (Array.isArray(changes) ? changes : []).map((change) => {
    const pairId = `${change?.original ?? ""}::${change?.replacement ?? ""}`;
    const occurrence = counts.get(pairId) || 0;
    counts.set(pairId, occurrence + 1);
    return {
      ...change,
      _key: change._key || changeKey(change, occurrence),
    };
  });
}

function toKeySet(ignoredKeys) {
  if (!ignoredKeys) return new Set();
  if (ignoredKeys instanceof Set) return ignoredKeys;
  return new Set(ignoredKeys);
}

/**
 * Match changes sequentially inside originalText using a moving cursor and
 * word-boundary preference. Ignored changes still reserve their matched range
 * so repeated identical words stay aligned without shifting underlines.
 */
export function buildHighlightedSegments(originalText = "", changes = [], ignoredKeys = new Set()) {
  const text = typeof originalText === "string" ? originalText : "";
  const list = Array.isArray(changes) ? changes : [];
  const ignored = toKeySet(ignoredKeys);

  const pairCounts = new Map();
  const claimed = [];
  const activeSpans = [];
  const unmatchedChanges = [];
  let cursor = 0;

  for (let index = 0; index < list.length; index += 1) {
    const change = list[index];
    if (!change || typeof change.original !== "string" || change.original.length === 0) {
      continue;
    }

    const pairId = `${change.original}::${change.replacement ?? ""}`;
    const occurrence = pairCounts.get(pairId) || 0;
    pairCounts.set(pairId, occurrence + 1);
    const key = change._key || changeKey(change, occurrence);
    const isIgnored = ignored.has(key);

    const start = locateSpan(text, change.original, cursor, claimed);
    if (start !== -1) {
      const end = start + change.original.length;
      claimed.push([start, end]);
      if (start >= cursor) {
        cursor = end;
      }
      if (!isIgnored) {
        activeSpans.push({
          type: "change",
          text: text.slice(start, end),
          change,
          key,
          index,
          start,
          end,
        });
      }
    } else if (!isIgnored) {
      unmatchedChanges.push({
        change,
        key,
        index,
      });
    }
  }

  activeSpans.sort((a, b) => a.start - b.start);

  const segments = [];
  let pos = 0;
  for (let i = 0; i < activeSpans.length; i += 1) {
    const span = activeSpans[i];
    if (span.start > pos) {
      segments.push({ type: "text", text: text.slice(pos, span.start) });
    }
    segments.push(span);
    pos = span.end;
  }
  if (pos < text.length) {
    segments.push({ type: "text", text: text.slice(pos) });
  }

  return {
    segments,
    matchedChanges: activeSpans,
    unmatchedChanges,
    activeCount: activeSpans.length + unmatchedChanges.length,
  };
}

/**
 * Safely replace only the matched occurrence of change.original inside text.
 */
export function applySingleChange(text, change, startHint, endHint) {
  if (typeof text !== "string" || !change || typeof change.original !== "string" || !change.original) {
    return text;
  }
  const replacement = typeof change.replacement === "string" ? change.replacement : "";
  if (
    typeof startHint === "number" &&
    typeof endHint === "number" &&
    startHint >= 0 &&
    endHint >= startHint &&
    endHint <= text.length &&
    text.slice(startHint, endHint) === change.original
  ) {
    return text.slice(0, startHint) + replacement + text.slice(endHint);
  }

  const boundedIdx = findOccurrence(text, change.original, 0, [], true);
  const idx = boundedIdx !== -1 ? boundedIdx : text.indexOf(change.original);
  if (idx === -1) return text;
  return text.slice(0, idx) + replacement + text.slice(idx + change.original.length);
}

function coalesceDiffTokens(tokens) {
  const merged = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === token.type) {
      prev.text += token.text;
    } else {
      merged.push({ type: token.type, text: token.text });
    }
  }
  return merged;
}

/**
 * Lightweight token-level diff used only when corrected !== original but
 * the model returned an empty changes list.
 */
export function computeFallbackWordDiff(original = "", corrected = "") {
  if (original === corrected) {
    return original ? [{ type: "equal", text: original }] : [];
  }
  if (!original) return corrected ? [{ type: "added", text: corrected }] : [];
  if (!corrected) return [{ type: "removed", text: original }];

  const a = original.split(/(\s+)/).filter(Boolean);
  const b = corrected.split(/(\s+)/).filter(Boolean);

  // Guard against quadratic DP on very long heavily rewritten messages
  if (a.length * b.length > 60000) {
    return [
      { type: "removed", text: original },
      { type: "added", text: corrected },
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp = new Array(m + 1);
  for (let i = 0; i <= m; i += 1) {
    dp[i] = new Int32Array(n + 1);
  }

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const tokens = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      tokens.push({ type: "equal", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      tokens.push({ type: "removed", text: a[i] });
      i += 1;
    } else {
      tokens.push({ type: "added", text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    tokens.push({ type: "removed", text: a[i] });
    i += 1;
  }
  while (j < n) {
    tokens.push({ type: "added", text: b[j] });
    j += 1;
  }

  return coalesceDiffTokens(tokens);
}
