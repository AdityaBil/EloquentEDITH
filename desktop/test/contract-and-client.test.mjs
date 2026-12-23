import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { EdithGrammarClient, EdithApiError, contract } from "../../shared/edith-orb-client.mjs";

const require = createRequire(import.meta.url);
const { SettingsStore, sanitizeSettings } = require("../src/main/settingsStore.js");

test("shared contract locks Quick Grammar defaults and levels", () => {
  assert.equal(contract.quickGrammar.defaultLevel, "minimal");
  assert.equal(contract.quickGrammar.defaultTemperature, 0.0);
  assert.equal(contract.quickGrammar.defaultMaxTokens, 512);
  assert.deepEqual(
    contract.quickGrammar.levels.map((l) => l.id),
    ["minimal", "smooth", "polite"],
  );
  assert.equal(contract.theme.bg, "#101316");
});

test("EdithGrammarClient handles cold-start wake, retry on 503, and LRU cache", async () => {
  let grammarCalls = 0;
  const statuses = [];
  const mockFetch = async (url) => {
    if (url.includes("/health")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: "ok", engine: "ready" }),
      };
    }
    grammarCalls += 1;
    if (grammarCalls === 1) {
      return { ok: false, status: 503, headers: new Headers(), json: async () => ({}) };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        original: "i didnt recieve it",
        corrected: "I didn't receive it.",
        is_clean: false,
        changes: [
          { original: "recieve", replacement: "receive", category: "spelling", reason: "Spelling" },
        ],
        level: "minimal",
        provider: "demo",
        model: "c2-demo-engine",
        latency_seconds: 0.04,
        cached: false,
      }),
    };
  };

  const client = new EdithGrammarClient({
    apiBaseUrl: "https://eloquentedith.onrender.com",
    fetch: mockFetch,
  });

  const first = await client.checkGrammar(
    { text: "i didnt recieve it", level: "minimal", temperature: 0.0 },
    { onStatus: (s) => statuses.push(s) },
  );
  assert.equal(first.corrected, "I didn't receive it.");
  assert.equal(grammarCalls, 2);
  assert.ok(statuses.includes("waking"));
  assert.ok(statuses.includes("issues"));

  // Second identical call should hit in-memory LRU cache without another network call
  const second = await client.checkGrammar({
    text: "i didnt recieve it",
    level: "minimal",
    temperature: 0.0,
  });
  assert.equal(second.cached, true);
  assert.equal(grammarCalls, 2);
});

test("EdithGrammarClient surfaces 429 rate limits cleanly", async () => {
  const mockFetch = async () => ({
    ok: false,
    status: 429,
    headers: new Headers({ "Retry-After": "12" }),
    json: async () => ({ detail: "Too many grammar checks. Please pause for 12s." }),
  });

  const client = new EdithGrammarClient({ fetch: mockFetch });
  await assert.rejects(
    () => client.checkGrammar({ text: "hello world", level: "minimal", temperature: 0 }),
    (err) => err instanceof EdithApiError && err.status === 429 && err.retryAfterSeconds === 12,
  );
});

test("SettingsStore sanitizes values and persists non-sensitive settings", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "edith-settings-"));
  const store = new SettingsStore(tmpDir, "win32");
  const updated = store.update({
    apiBaseUrl: "http://127.0.0.1:8000/",
    grammarLevel: "polite",
    grammarTemperature: 9.9,
    orbEdge: "left",
    orbYRatio: 0.4,
  });
  assert.equal(updated.apiBaseUrl, "http://127.0.0.1:8000");
  assert.equal(updated.grammarLevel, "polite");
  assert.equal(updated.grammarTemperature, 1.5);
  assert.equal(updated.orbEdge, "left");

  const reloaded = new SettingsStore(tmpDir, "win32");
  assert.equal(reloaded.get().apiBaseUrl, "http://127.0.0.1:8000");

  const safe = sanitizeSettings({ apiBaseUrl: "javascript:alert(1)", grammarLevel: "invalid" });
  assert.equal(safe.apiBaseUrl, contract.urls.defaultApiBaseUrl);
  assert.equal(safe.grammarLevel, "minimal");
});
