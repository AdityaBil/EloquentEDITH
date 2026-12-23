/**
 * Shared cold-start-resilient Quick Grammar API client for Eloquent Edith.
 * Used by the Electron desktop main process and available to any JS/Node runtime.
 *
 * Privacy guarantee: in-memory LRU cache only; zero disk logging or persistence
 * of user text.
 */

import fs from "node:fs";

export const contract = JSON.parse(
  fs.readFileSync(new URL("./edith-orb-contract.json", import.meta.url), "utf8"),
);

export class EdithApiError extends Error {
  constructor(message, { status = 0, retryAfterSeconds = 0, code = "API_ERROR" } = {}) {
    super(message);
    this.name = "EdithApiError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = code;
  }
}

export class EdithGrammarClient {
  constructor(options = {}) {
    this.apiBaseUrl = this._normalizeBase(
      options.apiBaseUrl || contract.urls.defaultApiBaseUrl,
    );
    this.fetchImpl = options.fetch || globalThis.fetch;
    this.cache = new Map();
    this.cacheMax = contract.coldStartResilience.cacheMaxEntries;
    this.cacheTtlMs = contract.coldStartResilience.cacheTtlMs;
    this.engineState = "cold";
    this.lastWarmAt = 0;
    this.cooldownUntil = 0;
  }

  _normalizeBase(url) {
    return String(url || contract.urls.defaultApiBaseUrl)
      .trim()
      .replace(/\/+$/, "");
  }

  setApiBaseUrl(url) {
    const next = this._normalizeBase(url);
    if (next !== this.apiBaseUrl) {
      this.apiBaseUrl = next;
      this.engineState = "cold";
      this.lastWarmAt = 0;
      this.cache.clear();
    }
  }

  clearCache() {
    this.cache.clear();
  }

  _cacheKey(text, level, temperature, maxTokens) {
    return `${level}::${Number(temperature).toFixed(2)}::${maxTokens ?? "auto"}::${text}`;
  }

  _getCached(key) {
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    this.cache.delete(key);
    this.cache.set(key, hit);
    return { ...hit.value, cached: true };
  }

  _setCached(key, value) {
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + this.cacheTtlMs,
    });
    while (this.cache.size > this.cacheMax) {
      const oldestKey = this.cache.keys().next().value;
      this.cache.delete(oldestKey);
    }
  }

  /**
   * Lightweight non-blocking wake ping (`GET /health?warm=1`).
   */
  async wake(signal) {
    const now = Date.now();
    if (this.engineState === "ready" && now - this.lastWarmAt < 45_000) {
      return { status: "ok", engine: "ready" };
    }
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      contract.coldStartResilience.wakeTimeoutMs,
    );
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener?.("abort", onExternalAbort, { once: true });

    try {
      const res = await this.fetchImpl(
        `${this.apiBaseUrl}${contract.endpoints.health.path}${contract.endpoints.health.warmQuery}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        return { status: "degraded", engine: "cold" };
      }
      const data = await res.json();
      this.engineState = data?.engine || "ready";
      this.lastWarmAt = Date.now();
      return data;
    } catch {
      this.engineState = "cold";
      return { status: "offline", engine: "cold" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onExternalAbort);
    }
  }

  /**
   * Run Quick Grammar with cold-start status transitions (`waking` -> `polishing`)
   * and automatic single retry on transient 502/503/504 or network hiccups.
   */
  async checkGrammar(params, { signal, onStatus } = {}) {
    const text = String(params?.text || "").trim();
    if (!text) {
      throw new EdithApiError("Please enter or select some text first.", {
        status: 422,
        code: "EMPTY_TEXT",
      });
    }
    if (text.length > contract.endpoints.grammar.maxChars) {
      throw new EdithApiError(
        `Quick Grammar supports up to ${contract.endpoints.grammar.maxChars} characters.`,
        { status: 422, code: "TOO_LONG" },
      );
    }

    const level = ["minimal", "smooth", "polite"].includes(params?.level)
      ? params.level
      : contract.quickGrammar.defaultLevel;
    const rawTemp = Number(params?.temperature);
    const temperature = Number.isFinite(rawTemp)
      ? Math.round(Math.max(0, Math.min(1.5, rawTemp)) * 100) / 100
      : contract.quickGrammar.defaultTemperature;
    const maxTokens = Number.isFinite(Number(params?.max_tokens))
      ? Math.max(128, Math.min(2048, Math.round(Number(params.max_tokens))))
      : contract.quickGrammar.defaultMaxTokens;

    const cacheKey = this._cacheKey(text, level, temperature, maxTokens);
    const cached = this._getCached(cacheKey);
    if (cached) {
      onStatus?.(cached.is_clean ? "clean" : "issues");
      return cached;
    }

    if (Date.now() < this.cooldownUntil) {
      const waitSec = Math.max(1, Math.ceil((this.cooldownUntil - Date.now()) / 1000));
      onStatus?.("cooldown");
      throw new EdithApiError(`Rate limited. Try again in ${waitSec}s.`, {
        status: 429,
        retryAfterSeconds: waitSec,
        code: "RATE_LIMITED",
      });
    }

    const emitStatus = (next) => {
      try {
        onStatus?.(next);
      } catch {
        // Ignore callback errors
      }
    };

    emitStatus(this.engineState === "ready" ? "polishing" : "waking");

    let slowTimer = null;
    if (this.engineState === "ready") {
      slowTimer = setTimeout(
        () => emitStatus("waking"),
        contract.coldStartResilience.coldStartSlowThresholdMs,
      );
    }

    const payload = {
      text,
      level,
      temperature,
      max_tokens: maxTokens,
    };

    const maxAttempts = 1 + contract.coldStartResilience.maxRetries;
    let lastError = null;

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (signal?.aborted) {
          throw new EdithApiError("Request cancelled.", { code: "ABORTED" });
        }

        const controller = new AbortController();
        const timeout = setTimeout(
          () => controller.abort(),
          contract.coldStartResilience.requestTimeoutMs,
        );
        const onExternalAbort = () => controller.abort();
        signal?.addEventListener?.("abort", onExternalAbort, { once: true });

        try {
          if (attempt > 1) {
            emitStatus("waking");
          } else if (this.engineState !== "ready") {
            this.wake(signal).catch(() => {});
          }

          const res = await this.fetchImpl(
            `${this.apiBaseUrl}${contract.endpoints.grammar.path}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json", Accept: "application/json" },
              body: JSON.stringify(payload),
              signal: controller.signal,
            },
          );

          if (res.status === 429) {
            const retryAfter = Number(res.headers.get("Retry-After")) || 15;
            this.cooldownUntil = Date.now() + retryAfter * 1000;
            emitStatus("cooldown");
            let detail = `Too many grammar checks. Please pause for ${retryAfter}s.`;
            try {
              const errBody = await res.json();
              if (errBody?.detail) detail = errBody.detail;
            } catch {
              // keep default
            }
            throw new EdithApiError(detail, {
              status: 429,
              retryAfterSeconds: retryAfter,
              code: "RATE_LIMITED",
            });
          }

          if (res.status >= 500 && attempt < maxAttempts) {
            lastError = new EdithApiError(`Server warming up (${res.status}).`, {
              status: res.status,
              code: "UPSTREAM_WARMING",
            });
            await new Promise((r) => setTimeout(r, contract.coldStartResilience.retryDelayMs));
            continue;
          }

          if (!res.ok) {
            let detail = `API error (${res.status})`;
            try {
              const errBody = await res.json();
              if (errBody?.detail) detail = errBody.detail;
            } catch {
              // ignore
            }
            throw new EdithApiError(detail, { status: res.status, code: "HTTP_ERROR" });
          }

          emitStatus("polishing");
          const data = await res.json();
          this.engineState = "ready";
          this.lastWarmAt = Date.now();
          this._setCached(cacheKey, data);
          emitStatus(data.is_clean ? "clean" : "issues");
          return data;
        } catch (err) {
          if (err instanceof EdithApiError) {
            if (err.code === "ABORTED" || err.status === 429 || err.status === 422) {
              throw err;
            }
            lastError = err;
          } else if (signal?.aborted) {
            throw new EdithApiError("Request cancelled.", { code: "ABORTED" });
          } else {
            lastError = new EdithApiError(
              "Could not reach Eloquent Edith API. Check your connection or API URL.",
              { status: 0, code: "NETWORK_ERROR" },
            );
          }

          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, contract.coldStartResilience.retryDelayMs));
          }
        } finally {
          clearTimeout(timeout);
          signal?.removeEventListener?.("abort", onExternalAbort);
        }
      }

      emitStatus("offline");
      throw lastError || new EdithApiError("Grammar check failed.", { code: "UNKNOWN" });
    } finally {
      if (slowTimer) clearTimeout(slowTimer);
    }
  }
}
