import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, RotateCw, X } from "lucide-react";
import { CEFR_LADDERS, pickRandomLadder } from "../data/cefrLexicon";
import MagneticButton from "./MagneticButton";
import doricEtchingArt from "../assets/art/doric-etching-xerox.webp";
import parchmentStripArt from "../assets/art/parchment-strip.webp";

function LevelHierarchyModal({ open, onClose, onExploreSynonym, returnFocusRef }) {
  const [ladder, setLadder] = useState(() => CEFR_LADDERS[0]);
  const [exploded, setExploded] = useState(false);
  const [activeLevel, setActiveLevel] = useState("C2");
  const [shuffleKey, setShuffleKey] = useState(0);
  const [spinning, setSpinning] = useState(false);

  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const spinTimerRef = useRef(null);
  const wasOpenRef = useRef(false);

  // Trigger exploded 3D separation right after opening & lock scroll
  useEffect(() => {
    if (!open) {
      setExploded(false);
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        if (returnFocusRef?.current) {
          window.requestAnimationFrame(() => returnFocusRef.current?.focus());
        }
      }
      return undefined;
    }

    wasOpenRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const raf1 = window.requestAnimationFrame(() => {
      setExploded(true);
      closeBtnRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, returnFocusRef]);

  // Clear transient spin timer on unmount
  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) window.clearTimeout(spinTimerRef.current);
    };
  }, []);

  // Keyboard handling: Escape to dismiss + Tab focus trap
  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;

      const focusable = Array.from(
        dialog.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey) {
        if (document.activeElement === first || !dialog.contains(document.activeElement)) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const ladderIndex = Math.max(0, CEFR_LADDERS.findIndex((item) => item.id === ladder.id));
  const c2Entry = ladder.entries[0];

  function handleStepLadder(delta) {
    const nextIndex = (ladderIndex + delta + CEFR_LADDERS.length) % CEFR_LADDERS.length;
    setLadder(CEFR_LADDERS[nextIndex]);
    setActiveLevel("C2");
    setShuffleKey((k) => k + 1);
  }

  function handleNewWords() {
    const next = pickRandomLadder(ladder.id);
    setLadder(next);
    setActiveLevel("C2");
    setShuffleKey((k) => k + 1);
    setSpinning(true);
    if (spinTimerRef.current !== null) window.clearTimeout(spinTimerRef.current);
    spinTimerRef.current = window.setTimeout(() => {
      setSpinning(false);
      spinTimerRef.current = null;
    }, 520);
  }

  function handleExploreC2(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    if (!c2Entry) return;
    onExploreSynonym(c2Entry.word);
    onClose();
  }

  return (
    <div
      className={`hierarchy-backdrop ${exploded ? "is-open" : ""}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`hierarchy-modal ${exploded ? "is-exploded" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hierarchy-modal-title"
        aria-describedby="hierarchy-modal-desc"
      >
        {/* Subtle non-interactive archival torn-paper watermark inside modal */}
        <div className="modal-watermark" aria-hidden="true">
          <img className="modal-wm-parchment" src={parchmentStripArt} alt="" loading="lazy" />
          <img className="modal-wm-column" src={doricEtchingArt} alt="" loading="lazy" />
        </div>

        <header className="hierarchy-header">
          <div className="hierarchy-title-group">
            <div className="hierarchy-colophon">
              <span>ELOQUENT EDITH</span>
              <span className="colophon-sep">·</span>
              <span>FOLIO LEXICON</span>
              <span className="colophon-sep">·</span>
              <span>
                {String(ladderIndex + 1).padStart(2, "0")} / {String(CEFR_LADDERS.length).padStart(2, "0")}
              </span>
            </div>
            <h2 id="hierarchy-modal-title">The Ladder of Nuance</h2>
            <p id="hierarchy-modal-desc">
              Hover or select any folio plate to compare how one concept rises from everyday English to C2 mastery.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="hierarchy-close"
            onClick={onClose}
            aria-label="Close level hierarchy"
          >
            <span>Esc</span>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="hierarchy-theme-row">
          <div className="hierarchy-theme-badge" key={`theme-${ladder.id}`}>
            <span className="theme-kicker">Theme</span>
            <strong>{ladder.theme}</strong>
            <span className="theme-sub">{ladder.subtitle}</span>
          </div>
          <div className="hierarchy-axis-hint" aria-hidden="true">
            <span>C2 Mastery</span>
            <span className="axis-dots" />
            <span>A1 Foundation</span>
          </div>
        </div>

        <div className="exploded-stage" key={`stage-${shuffleKey}`}>
          <div className="exploded-rail" aria-hidden="true" />
          <ol className={`exploded-stack ${exploded ? "is-exploded" : ""}`} aria-label={`${ladder.theme} CEFR progression from C2 to A1`}>
            {ladder.entries.map((entry, idx) => {
              const isSelected = activeLevel === entry.level;
              const isC2 = entry.level === "C2";
              const depthPx = (5 - idx) * 14 - 30;
              return (
                <li
                  key={`${ladder.id}-${entry.level}`}
                  className={`exploded-slot tier-${entry.level.toLowerCase()} ${isSelected ? "is-focused" : ""}`}
                  style={{
                    "--slot-index": idx,
                    "--slot-z": `${depthPx}px`,
                  }}
                >
                  <div className="exploded-plate">
                    <div className="plate-main">
                      <button
                        type="button"
                        className="plate-main-btn"
                        aria-expanded={isSelected}
                        onMouseEnter={() => setActiveLevel(entry.level)}
                        onFocus={() => setActiveLevel(entry.level)}
                        onClick={() => setActiveLevel(entry.level)}
                      >
                        <span className="plate-level-pill">
                          <strong>{entry.level}</strong>
                          <span>{entry.tierLabel}</span>
                        </span>
                        <span className="plate-word-wrap">
                          <span className="plate-word">{entry.word}</span>
                          <span className="plate-pos">{entry.partOfSpeech}</span>
                        </span>
                      </button>
                      {isC2 && (
                        <button
                          type="button"
                          className="plate-c2-link"
                          onClick={handleExploreC2}
                          aria-label={`Explore ${entry.word} in C2 synonyms`}
                        >
                          <span>Synonyms</span>
                          <ArrowUpRight size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <div className="plate-detail-collapse">
                      <div className="plate-detail-inner">
                        <p className="plate-gloss">{entry.gloss}</p>
                        <blockquote className="plate-example">“{entry.example}”</blockquote>
                      </div>
                    </div>
                  </div>
                  {idx < ladder.entries.length - 1 && (
                    <span className="plate-connector" aria-hidden="true">
                      <ChevronDown size={13} />
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <footer className="hierarchy-footer">
          <div className="hierarchy-footer-left">
            <div className="hierarchy-stepper" role="group" aria-label="Browse synonym ladders">
              <button
                type="button"
                className="hierarchy-step-btn"
                onClick={() => handleStepLadder(-1)}
                aria-label="Previous theme ladder"
                title="Previous theme"
              >
                <ChevronLeft size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="hierarchy-step-btn"
                onClick={() => handleStepLadder(1)}
                aria-label="Next theme ladder"
                title="Next theme"
              >
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
            <MagneticButton
              className="hierarchy-new-btn"
              onClick={handleNewWords}
              maxX={5}
              maxY={3}
              innerX={1.8}
              innerY={1}
            >
              <RotateCw size={14} className={spinning ? "is-spinning" : ""} aria-hidden="true" />
              <span>New words</span>
            </MagneticButton>
            <span className="hierarchy-local-note">16 local ladders · instant 0ms</span>
          </div>
          <div className="hierarchy-footer-right">
            <button type="button" className="hierarchy-dismiss-btn" onClick={onClose}>
              Close
            </button>
            <button type="button" className="hierarchy-explore-btn" onClick={handleExploreC2}>
              <span>Explore in C2 synonyms</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default LevelHierarchyModal;
