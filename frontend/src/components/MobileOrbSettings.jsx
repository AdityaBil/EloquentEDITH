import { useCallback, useEffect, useRef, useState } from "react";
import {
  Accessibility,
  Check,
  Eye,
  EyeOff,
  Gauge,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";

const ACCESSIBILITY_DISCLOSURE = [
  "Eloquent Edith reads the text in the field you are typing in, only after you pause or turn Live check on.",
  "It sends that text over HTTPS to the Eloquent Edith API to find grammar and style fixes.",
  "It never reads passwords, one-time codes, card numbers, or apps on your excluded list.",
  "No draft text, keystrokes, or clipboard history is saved on your phone or on our servers.",
];

/**
 * Native-only "Mobile & Orb" settings sheet.
 * Privacy & Permissions disclosure, Orb controls, excluded sensitive apps,
 * and a live API warmup/health indicator. Zero persistence on web.
 */
function MobileOrbSettings({
  open,
  onClose,
  bridge,
  platform,
  config,
  onChangeConfig,
  apiBase,
  returnFocusRef,
}) {
  const [overlay, setOverlay] = useState(false);
  const [accessibility, setAccessibility] = useState({ enabled: false, connected: false });
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [engine, setEngine] = useState({ state: "idle", latency: null, checkedAt: null });
  const [notice, setNotice] = useState("");
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const abortRef = useRef(null);

  const refreshStatus = useCallback(async () => {
    if (!bridge) return;
    const [overlayStatus, accessStatus] = await Promise.all([
      bridge.getOverlayPermissionStatus(),
      bridge.getAccessibilityStatus(),
    ]);
    setOverlay(Boolean(overlayStatus?.granted));
    setAccessibility({
      enabled: Boolean(accessStatus?.enabled),
      connected: Boolean(accessStatus?.connected),
    });
  }, [bridge]);

  const warmUp = useCallback(async () => {
    if (!open) return;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setEngine((prev) => ({ ...prev, state: "warming" }));
    const started = performance.now();
    try {
      const res = await fetch(`${apiBase}/health?warm=1`, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error("offline");
      setEngine({
        state: data.engine || "ok",
        latency: Math.max(1, Math.round(performance.now() - started)),
        checkedAt: Date.now(),
      });
    } catch (error) {
      if (error?.name === "AbortError") return;
      setEngine({ state: "offline", latency: null, checkedAt: Date.now() });
    }
  }, [apiBase, open]);

  useEffect(() => {
    if (!open) {
      setDisclosureOpen(false);
      setNotice("");
      if (abortRef.current) abortRef.current.abort();
      return undefined;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const raf = window.requestAnimationFrame(() => closeRef.current?.focus());
    refreshStatus();
    warmUp();

    const handleKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const handleFocus = () => refreshStatus();
    window.addEventListener("keydown", handleKey);
    window.addEventListener("focus", handleFocus);
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("focus", handleFocus);
      if (returnFocusRef?.current) returnFocusRef.current.focus();
    };
  }, [open, onClose, refreshStatus, warmUp, returnFocusRef]);

  if (!open) return null;

  const defaultApps = bridge?.DEFAULT_EXCLUDED_APPS || [];
  const excluded = new Set(config.excludedPackages || []);

  async function handleOrbToggle() {
    setNotice("");
    if (platform === "android") {
      if (config.enabled) {
        await onChangeConfig({ enabled: false, inAppOrb: false });
        setNotice("Floating Orb stopped. No background service is running.");
        return;
      }
      let granted = overlay;
      if (!granted) {
        const result = await bridge.requestOverlayPermission();
        granted = Boolean(result?.granted);
        setOverlay(granted);
      }
      if (!granted) {
        setNotice("Allow “Display over other apps” to turn on the floating Orb.");
        return;
      }
      await onChangeConfig({ enabled: true, inAppOrb: false });
      setNotice("Floating Orb is on. Tap it inside any app.");
      return;
    }
    // iOS: no floating overlay is allowed by Apple; the in-app Orb + Keyboard Orb work together.
    await onChangeConfig({ enabled: !config.inAppOrb, inAppOrb: !config.inAppOrb });
  }

  async function handleAccessibilityRequest() {
    setDisclosureOpen(false);
    await bridge.openAccessibilitySettings();
    setNotice("Find Eloquent Edith in the list, then turn the service on.");
  }

  function toggleExcluded(pkg) {
    const next = new Set(excluded);
    if (next.has(pkg)) next.delete(pkg);
    else next.add(pkg);
    onChangeConfig({ excludedPackages: Array.from(next) });
  }

  const orbOn = platform === "android" ? config.enabled : config.inAppOrb;
  const engineLabel =
    engine.state === "ready"
      ? "Engine hot"
      : engine.state === "warming"
        ? "Warming TLS pool…"
        : engine.state === "offline"
          ? "API offline"
          : engine.state === "cold"
            ? "Engine cold"
            : "Warming…";

  return (
    <div
      className="install-backdrop mos-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="install-modal mos-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mos-title"
      >
        <header className="install-header">
          <div className="install-badge">
            <Smartphone size={14} aria-hidden="true" />
            <span>{platform === "ios" ? "iPhone & Orb" : "Android & Orb"}</span>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="hierarchy-close"
            onClick={onClose}
            aria-label="Close Mobile and Orb settings"
          >
            <span>Esc</span>
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="install-body mos-body">
          <div className="mos-heading">
            <img src="/icons/icon-192.png" alt="" className="install-icon" width="46" height="46" />
            <div>
              <h2 id="mos-title">Mobile &amp; Orb</h2>
              <p className="install-lead">
                A small floating Orb that brings Eloquent Edith into any app. Nothing you type is saved.
              </p>
            </div>
          </div>

          <div className={`mos-engine mos-engine-${engine.state}`}>
            <span className="mos-engine-dot" aria-hidden="true" />
            <div className="mos-engine-copy">
              <strong>{engineLabel}</strong>
              <small>
                {engine.latency !== null ? `${engine.latency}ms health ping · ` : ""}
                {engine.state === "ready" ? "TLS keep-alive pool is hot" : "GET /health?warm=1 on open"}
              </small>
            </div>
            <button type="button" className="mos-mini-btn" onClick={warmUp}>
              <RefreshCw size={12} aria-hidden="true" /> Warm
            </button>
          </div>

          <section className="mos-section">
            <div className="mos-row">
              <div className="mos-row-copy">
                <strong>{platform === "android" ? "Floating Orb over other apps" : "In-app floating Orb"}</strong>
                <small>
                  {platform === "android"
                    ? "Shows a draggable Orb above your apps. Needs “Display over other apps”."
                    : "Apple does not allow overlays over other apps. Use this Orb in the app and the Eloquent Edith keyboard everywhere else."}
                </small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={orbOn}
                aria-label="Enable Orb"
                className={`mos-switch ${orbOn ? "is-on" : ""}`}
                onClick={handleOrbToggle}
              >
                <span />
              </button>
            </div>

            {platform === "android" && (
              <div className="mos-permission-line">
                <span className={`mos-chip ${overlay ? "ok" : "warn"}`}>
                  {overlay ? <Check size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                  Overlay {overlay ? "allowed" : "not allowed"}
                </span>
                {!overlay && (
                  <button
                    type="button"
                    className="mos-mini-btn"
                    onClick={async () => {
                      const result = await bridge.requestOverlayPermission();
                      setOverlay(Boolean(result?.granted));
                    }}
                  >
                    Grant overlay access
                  </button>
                )}
              </div>
            )}

            {platform === "ios" && (
              <div className="mos-permission-line">
                <span className={`mos-chip ${accessibility.enabled ? "ok" : "warn"}`}>
                  <Layers size={12} aria-hidden="true" /> Keyboard extension
                </span>
                <button type="button" className="mos-mini-btn" onClick={() => bridge.openAppSettings()}>
                  Open iPhone Settings
                </button>
              </div>
            )}

            <div className="mos-grid">
              <div className="mos-field">
                <span className="mos-label">Orb size</span>
                <div className="mos-seg" role="group" aria-label="Orb size">
                  {[42, 48].map((size) => (
                    <button
                      key={size}
                      type="button"
                      className={config.sizeDp === size ? "active" : ""}
                      aria-pressed={config.sizeDp === size}
                      onClick={() => onChangeConfig({ sizeDp: size })}
                    >
                      {size} dp
                    </button>
                  ))}
                </div>
              </div>
              <div className="mos-field">
                <span className="mos-label">Snap edge</span>
                <div className="mos-seg" role="group" aria-label="Snap edge">
                  {["free", "auto", "left", "right"].map((edge) => (
                    <button
                      key={edge}
                      type="button"
                      className={(config.snapEdge || "free") === edge ? "active" : ""}
                      aria-pressed={(config.snapEdge || "free") === edge}
                      onClick={() => onChangeConfig({ snapEdge: edge })}
                    >
                      {edge === "free" ? "Free" : edge === "auto" ? "Auto" : edge === "left" ? "Left" : "Right"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mos-grid">
              <div className="mos-field">
                <span className="mos-label">Default grammar level</span>
                <div className="mos-seg" role="group" aria-label="Default grammar level">
                  {["minimal", "smooth", "polite"].map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      className={(config.grammarLevel || "minimal") === lvl ? "active" : ""}
                      aria-pressed={(config.grammarLevel || "minimal") === lvl}
                      onClick={() => onChangeConfig({ grammarLevel: lvl })}
                    >
                      {lvl === "minimal" ? "Minimal" : lvl === "smooth" ? "Smooth" : "Polite"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="mos-opacity">
                <span className="mos-label">
                  Temperature <strong>{Number(config.grammarTemperature ?? 0).toFixed(2)}</strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="1.5"
                  step="0.05"
                  value={Number(config.grammarTemperature ?? 0)}
                  onChange={(event) => onChangeConfig({ grammarTemperature: Number(event.target.value) })}
                />
              </label>
            </div>

            <label className="mos-opacity">
              <span className="mos-label">
                Idle opacity <strong>{Math.round((config.opacity ?? 0.85) * 100)}%</strong>
              </span>
              <input
                type="range"
                min="0.7"
                max="1"
                step="0.05"
                value={config.opacity ?? 0.85}
                onChange={(event) => onChangeConfig({ opacity: Number(event.target.value) })}
              />
            </label>
          </section>

          <section className="mos-section">
            <button
              type="button"
              className="mos-disclosure-toggle"
              aria-expanded={privacyOpen}
              onClick={() => setPrivacyOpen((value) => !value)}
            >
              <ShieldCheck size={15} aria-hidden="true" />
              <span>Privacy &amp; Permissions disclosure</span>
              {privacyOpen ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            </button>
            {privacyOpen && (
              <div className="mos-disclosure-body">
                <p><strong>Zero draft storage.</strong> Text is held in memory only, then discarded. Closing the app or locking the screen wipes it.</p>
                <p><strong>What leaves your phone.</strong> Only the text you ask to check goes over HTTPS to the Eloquent Edith API. The API keeps it in memory for at most 120 seconds.</p>
                <p><strong>What is never read.</strong> Passwords, payment cards, one-time codes, and apps on your excluded list are blocked by the system and by hard-coded rules.</p>
                <p><strong>Settings only.</strong> We save just your Orb toggle, size, edge, opacity, and excluded app list. No analytics. No clipboard polling.</p>
              </div>
            )}
          </section>

          {platform === "android" && (
            <section className="mos-section mos-accessibility">
              <div className="mos-row">
                <div className="mos-row-copy">
                  <strong><Accessibility size={14} aria-hidden="true" /> Live Assist (optional)</strong>
                  <small>
                    Lets the Orb read the focused text field and replace fixes directly. Off by default.
                    Works without it through text selection, Share, and manual paste.
                  </small>
                </div>
                <span className={`mos-chip ${accessibility.enabled ? "ok" : "warn"}`}>
                  {accessibility.enabled ? "On" : "Off"}
                </span>
              </div>
              {!accessibility.enabled && !disclosureOpen && (
                <button
                  type="button"
                  className="mos-mini-btn"
                  onClick={() => setDisclosureOpen(true)}
                >
                  Set up Live Assist
                </button>
              )}
              {disclosureOpen && (
                <div className="mos-disclosure-card" role="region" aria-label="Live Assist disclosure">
                  <h3>Before you turn on Live Assist</h3>
                  <ul>
                    {ACCESSIBILITY_DISCLOSURE.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <p className="mos-disclosure-foot">
                    Password fields, one-time codes, card fields, and selected apps are always skipped,
                    even if you try to use Live Assist there.
                  </p>
                  <div className="mos-disclosure-actions">
                    <button
                      type="button"
                      className="hierarchy-dismiss-btn"
                      onClick={() => setDisclosureOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="hierarchy-explore-btn"
                      onClick={handleAccessibilityRequest}
                    >
                      <Accessibility size={14} aria-hidden="true" /> I understand — open Settings
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {platform === "android" && (
            <section className="mos-section">
              <button
                type="button"
                className="mos-disclosure-toggle"
                aria-expanded={appsOpen}
                onClick={() => setAppsOpen((value) => !value)}
              >
                <Lock size={15} aria-hidden="true" />
                <span>Excluded sensitive apps ({defaultApps.length})</span>
                <small>Always skipped</small>
              </button>
              {appsOpen && (
                <div className="mos-app-list">
                  {defaultApps.map((app) => {
                    const on = excluded.has(app.pkg);
                    return (
                      <label key={app.pkg} className="mos-app-row">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleExcluded(app.pkg)}
                        />
                        <span className="mos-app-name">{app.label}</span>
                        <span className="mos-app-pkg">{app.pkg}</span>
                      </label>
                    );
                  })}
                  <p className="mos-disclosure-foot">
                    Password managers, authenticators, and banks are on by default. Turning one off does
                    not unlock password fields — those are blocked in code.
                  </p>
                </div>
              )}
            </section>
          )}

          {platform === "ios" && (
            <section className="mos-section">
              <div className="mos-info-line">
                <Gauge size={14} aria-hidden="true" />
                <span>
                  To add the keyboard: Settings → General → Keyboard → Keyboards → Add New Keyboard →
                  Eloquent Edith. Then allow Full Access for HTTPS API calls only.
                </span>
              </div>
            </section>
          )}

          {notice && (
            <div className="mos-notice" role="status">
              <Check size={13} aria-hidden="true" /> {notice}
            </div>
          )}
        </div>

        <footer className="install-footer">
          <button type="button" className="hierarchy-explore-btn" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

export default MobileOrbSettings;
