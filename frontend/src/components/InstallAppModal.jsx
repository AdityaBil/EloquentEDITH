import { useEffect, useRef, useState } from "react";
import { Check, Download, Share, Smartphone, X } from "lucide-react";

const ANDROID_APK_URL = (import.meta.env.VITE_ANDROID_APK_URL || "").trim();

function detectPlatform() {
  if (typeof navigator === "undefined") return { isIOS: false, isAndroid: false, isSafari: false };
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isSafari = isIOS && /Safari/i.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return { isIOS, isAndroid, isSafari };
}

function sendCacheShellMessage() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return Promise.resolve(false);
  return navigator.serviceWorker
    .ready
    .then((reg) => {
      if (reg && reg.active) {
        reg.active.postMessage({ type: "CACHE_APP_SHELL" });
        return true;
      }
      return false;
    })
    .catch(() => false);
}

/**
 * Lazy-loaded confirmation sheet for installing Eloquent Edith on mobile.
 * Zero bytes are downloaded, cached, or precached until the user explicitly
 * taps "Confirm & Install".
 */
function InstallAppModal({ open, deferredPrompt, onInstalled, onClose, returnFocusRef, orbEnabled = false, onToggleOrb }) {
  const [stage, setStage] = useState("confirm"); // "confirm" | "installing" | "done" | "ios-guide"
  const [cacheNote, setCacheNote] = useState("");
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const { isIOS, isAndroid, isSafari } = detectPlatform();

  useEffect(() => {
    if (!open) {
      setStage("confirm");
      setCacheNote("");
      return undefined;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const raf = window.requestAnimationFrame(() => closeBtnRef.current?.focus());

    const handleKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
      if (returnFocusRef?.current) returnFocusRef.current.focus();
    };
  }, [open, onClose, returnFocusRef]);

  if (!open) return null;

  async function handleConfirmInstall() {
    setStage("installing");
    // Opt-in app shell cache ONLY after explicit user confirmation
    const cached = await sendCacheShellMessage();
    if (cached) setCacheNote("Offline shell cached (zero drafts ever stored).");

    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          setStage("done");
          if (onInstalled) onInstalled();
          return;
        }
        setStage("confirm");
        return;
      } catch {
        // Fall through cleanly to manual guidance if browser cancels
      }
    }

    if (isIOS) {
      setStage("ios-guide");
      return;
    }

    setStage("done");
  }

  return (
    <div
      className="install-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="install-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-modal-title"
      >
        <header className="install-header">
          <div className="install-badge">
            <Smartphone size={14} aria-hidden="true" />
            <span>Mobile App</span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="hierarchy-close"
            onClick={onClose}
            aria-label="Close install dialog"
          >
            <span>Esc</span>
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="install-body">
          <img src="/icons/icon-192.png" alt="" className="install-icon" width="56" height="56" />
          <h2 id="install-modal-title">Install Eloquent Edith</h2>
          <p className="install-lead">
            Add Eloquent Edith to your home screen for full-screen writing, instant launches, and offline CEFR lookup.
            No app files are downloaded until you confirm below.
          </p>

          <ul className="install-facts">
            <li><Check size={13} aria-hidden="true" /> Zero drafts, keystrokes, or clipboard data stored</li>
            <li><Check size={13} aria-hidden="true" /> Instant LLM engine warmup on every launch</li>
            <li><Check size={13} aria-hidden="true" /> Uninstall anytime in one tap from your home screen</li>
          </ul>

          <div className="install-ios-steps" style={{ marginTop: "12px" }}>
            <strong>Get System-Wide Orb (Windows / Mac / Android / iOS):</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: "18px", fontSize: "12.5px", lineHeight: 1.55 }}>
              <li><strong>Windows &amp; macOS:</strong> Floating always-on-top EE Orb + global hotkey (<code>Ctrl/Cmd+Shift+E</code>) in <code>desktop/</code>.</li>
              <li><strong>Android:</strong> System-wide overlay Orb + Accessibility Live Assist &amp; <em>Refine with Eloquent Edith</em> selection action.</li>
              <li><strong>iOS:</strong> Native Custom Keyboard Extension with EE Orb toolbar + Share Extension.</li>
            </ul>
          </div>

          {onToggleOrb && (
            <label className="install-orb-toggle">
              <input
                type="checkbox"
                checked={Boolean(orbEnabled)}
                onChange={(event) => onToggleOrb(event.target.checked)}
              />
              <span>
                <strong>Floating Quick Grammar Orb (optional)</strong>
                <small>Off by default. Drag freely anywhere in the background; tap to open a mini grammar bar using your current level and temperature.</small>
              </span>
            </label>
          )}

          {stage === "ios-guide" && (
            <div className="install-ios-steps">
              <strong>Add to iPhone / iPad Home Screen:</strong>
              <ol>
                <li>Tap the <strong><Share size={12} aria-hidden="true" /> Share</strong> button in {isSafari ? "Safari" : "your browser"}.</li>
                <li>Scroll and choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
              </ol>
              <p className="install-note">
                iOS blocks floating overlays over other apps; install the native iOS companion app to enable the Eloquent Edith Custom Keyboard &amp; Share Extension.
              </p>
            </div>
          )}

          {stage === "done" && (
            <div className="install-success">
              <Check size={15} aria-hidden="true" />
              <span>Ready! {cacheNote || "You can also add Eloquent Edith from your browser menu."}</span>
            </div>
          )}
        </div>

        <footer className="install-footer">
          {stage === "confirm" && (
            <>
              <button type="button" className="hierarchy-dismiss-btn" onClick={onClose}>
                Not now
              </button>
              <button type="button" className="hierarchy-explore-btn" onClick={handleConfirmInstall}>
                <Download size={14} aria-hidden="true" />
                <span>Confirm &amp; Install</span>
              </button>
            </>
          )}
          {stage === "installing" && (
            <span className="install-status">Preparing lightweight app shell…</span>
          )}
          {(stage === "ios-guide" || stage === "done") && (
            <button type="button" className="hierarchy-explore-btn" onClick={onClose}>
              <span>Done</span>
            </button>
          )}
          {isAndroid && ANDROID_APK_URL && (
            <a
              href={ANDROID_APK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="install-apk-link"
            >
              Download Android APK (with Floating Orb)
            </a>
          )}
        </footer>
      </div>
    </div>
  );
}

export default InstallAppModal;
