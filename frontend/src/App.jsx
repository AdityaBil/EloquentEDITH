import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  Clipboard,
  Feather,
  Gauge,
  Menu,
  PenLine,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";
import GrammarStudio from "./components/GrammarStudio";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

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

function App() {
  const [mode, setMode] = useState("enhance");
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

  // Ephemeral in-memory cache only (zero localStorage/sessionStorage/IndexedDB)
  const generateCacheRef = useRef(new Map());
  const generateAbortRef = useRef(null);

  const isGrammarMode = mode === "grammar";
  const activeTemp = isGrammarMode ? grammarTemperature : temperature;
  const activeMaxTokens = isGrammarMode ? grammarMaxTokens : maxTokens;
  const isCustomParams = isGrammarMode
    ? grammarTemperature !== DEFAULT_GRAMMAR_TEMPERATURE || grammarMaxTokens !== DEFAULT_GRAMMAR_MAX_TOKENS
    : temperature !== DEFAULT_TEMPERATURE || maxTokens !== DEFAULT_MAX_TOKENS;

  const tempPercent = Math.max(0, Math.min(100, (activeTemp / 1.5) * 100));
  const tokensPercent = Math.max(0, Math.min(100, ((activeMaxTokens - 128) / (2048 - 128)) * 100));

  // Quietly wake Render backend & open TLS pool as soon as the app loads
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_BASE}/health`, { signal: controller.signal })
      .then((res) => setApiStatus(res.ok ? "ready" : "offline"))
      .catch((err) => {
        if (err && err.name === "AbortError") return;
        setApiStatus("offline");
      });
    return () => {
      controller.abort();
      if (generateAbortRef.current) {
        generateAbortRef.current.abort();
        generateAbortRef.current = null;
      }
    };
  }, []);

  const current = MODES[mode];
  const Icon = current.icon;
  const charCount = input.length;

  const resultTitle = useMemo(() => {
    if (mode === "synonyms") return "A more precise vocabulary set";
    if (mode === "polish") return "Polished version";
    return "C2 version";
  }, [mode]);

  function resetParameters() {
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
    } catch (requestError) {
      if (requestError && requestError.name === "AbortError") return;
      setError(requestError.message || "Could not reach the writing engine.");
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
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand-row">
          <div className="brand-mark"><Feather size={18} strokeWidth={2.4} /></div>
          <div><div className="brand-name">C2 /</div><div className="brand-sub">writing assistant</div></div>
          <button className="icon-button mobile-close" aria-label="Close menu" onClick={() => setMobileOpen(false)}><X size={18} /></button>
        </div>

        <div className="sidebar-rule" />
        <div className="nav-label">Workspace</div>
        <nav className="mode-nav">
          {Object.entries(MODES).map(([key, item]) => {
            const ModeIcon = item.icon;
            return <button key={key} className={`mode-link ${mode === key ? "active" : ""}`} onClick={() => selectMode(key)}>
              <ModeIcon size={17} /><span>{item.label}</span>{mode === key && <ArrowUpRight size={15} className="mode-arrow" />}
            </button>;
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
          <div className="param-control">
            <div className="param-label-row">
              <label htmlFor="param-temperature">Temperature</label>
              <span className="param-value">{activeTemp.toFixed(2)}</span>
            </div>
            <input
              id="param-temperature"
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={activeTemp}
              style={{ "--range-pct": `${tempPercent}%` }}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (isGrammarMode) setGrammarTemperature(next);
                else setTemperature(next);
              }}
            />
            <div className="param-scale">
              <span>0.0</span>
              <span className="param-tag">{tempLabel(activeTemp)}</span>
              <span>1.5</span>
            </div>
          </div>

          <div className="param-control">
            <div className="param-label-row">
              <label htmlFor="param-max-tokens">Max tokens</label>
              <span className="param-value">{activeMaxTokens}</span>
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
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{current.label}</strong></div>
          <div className="topbar-right"><span className="live-pill"><span className="status-dot" /> private draft space</span><button className="avatar">AB</button></div>
        </header>

        <div className="content-wrap">
          <section className="hero-row">
            <div>
              <div className="eyebrow"><Icon size={14} /> {current.eyebrow}</div>
              <h1>{current.title}</h1>
              <p className="hero-description">{current.description}</p>
            </div>
            {mode === "grammar" ? (
              <div className="grammar-level-picker">
                <span className="level-picker-label" id="grammar-level-label">Fix level</span>
                <div className="level-segmented" role="radiogroup" aria-labelledby="grammar-level-label">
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
              <div className="style-picker">
                <label htmlFor="style">Writing register</label>
                <div className="select-wrap"><select id="style" value={style} onChange={(event) => setStyle(event.target.value)}>{STYLES.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={15} /></div>
              </div>
            )}
          </section>

          {mode === "grammar" ? (
            <GrammarStudio
              level={grammarLevel}
              temperature={grammarTemperature}
              maxTokens={grammarMaxTokens}
              apiBase={API_BASE}
              onHandoff={handoffToMode}
            />
          ) : (
            <>
              <section className="workspace-grid">
                <div className="editor-card panel-card">
                  <div className="panel-topline"><div><span className="panel-kicker">01 / Your words</span><span className="panel-hint">{mode === "synonyms" ? "One word is enough" : "Meaning stays yours"}</span></div><span className="char-count">{charCount.toLocaleString()} / 6,000</span></div>
                  <textarea value={input} onChange={(event) => { setInput(event.target.value); setError(""); }} placeholder={current.placeholder} maxLength={6000} />
                  <div className="editor-bottom"><div className="example-row"><span>Try</span>{current.examples.map((example) => <button key={example} onClick={() => applyExample(example)}>{example}</button>)}</div><button className="clear-button" onClick={() => { setInput(""); setResult(null); setError(""); }}>Clear</button></div>
                </div>

                <div className={`result-card panel-card ${result ? "has-result" : ""}`}>
                  <div className="panel-topline"><div><span className="panel-kicker">02 / The refinement</span><span className="panel-hint">{result ? (result.cached ? "cached · 0ms" : `${result.latency_seconds}s response`) : "Your result will appear here"}</span></div>{result && <button className="copy-button" onClick={copyResult}>{copied ? <Check size={14} /> : <Clipboard size={14} />}{copied ? "Copied" : "Copy"}</button>}</div>
                  {!result && !loading && <div className="empty-state"><div className="empty-orbit"><WandSparkles size={22} /></div><div><strong>Ready when you are.</strong><p>Give your words a little room to become more exact, natural, and alive.</p></div></div>}
                  {loading && <div className="loading-state"><RefreshCw className="spin" size={21} /><strong>Finding the right turn of phrase…</strong><span>Considering meaning, cadence, and register</span></div>}
                  {result && <div className="result-body"><div className="result-title-row"><span className="result-label">{resultTitle}</span><span className="result-style">{style}</span></div>{mode === "synonyms" ? <div className="synonym-list">{result.synonyms?.map((item) => <article className="synonym-item" key={item.term}><div className="synonym-heading"><h3>{item.term}</h3><span>context</span></div><p>{item.nuance}</p><blockquote>{item.example}</blockquote></article>)}{result.notes && <div className="context-note"><span>Context matters</span><p>{result.notes}</p></div>}</div> : <><div className="main-result">{result.main_text}</div>{result.notes && <div className="notes-block"><span>Why it works</span><p>{result.notes}</p></div>}</>}</div>}
                </div>
              </section>

              {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError("")}><X size={15} /></button></div>}
              <div className="action-row"><div className="mode-caption"><Icon size={15} /><span>{mode === "synonyms" ? "Six context-aware alternatives" : "Meaning, voice, and intent stay intact"}</span></div><button className="primary-action" onClick={generate} disabled={loading}><span>{loading ? "Working…" : current.action}</span>{!loading && <ArrowUpRight size={17} />}</button></div>
            </>
          )}

          <section className="principles-row"><div><span className="principle-number">01</span><strong>Context before thesaurus</strong><p>A synonym only helps when its connotation and collocation are right.</p></div><div><span className="principle-number">02</span><strong>Natural, never ornate</strong><p>High-level English should feel effortless—not artificially elaborate.</p></div><div><span className="principle-number">03</span><strong>Your voice remains yours</strong><p>Polish should reveal the writer, not replace them.</p></div></section>
          <footer className="page-footer"><span>Built for writers who care about the exact word.</span><span>External LLM inference · no drafts stored</span></footer>
        </div>
      </main>
    </div>
  );
}

export default App;
