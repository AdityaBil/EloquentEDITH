import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { useMagnetic } from "../hooks/useMagnetic";

function canAnimate3D() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    window.matchMedia("(pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function CornerFiligree({ className = "" }) {
  return (
    <svg className={`book-filigree ${className}`} viewBox="0 0 22 22" fill="none" aria-hidden="true">
      <path d="M2 20V5.5C2 3.57 3.57 2 5.5 2H20" stroke="currentColor" strokeWidth="1.2" />
      <path d="M5.5 14V7C5.5 6.17 6.17 5.5 7 5.5H14" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.8" />
      <circle cx="5.2" cy="5.2" r="1.35" fill="currentColor" />
    </svg>
  );
}

const VintageBook = forwardRef(function VintageBook({ open = false, onOpen }, forwardedRef) {
  const { ref: magnetRef, isTracking, handlers: magHandlers } = useMagnetic({
    maxX: 5,
    maxY: 3.5,
    innerX: 1.5,
    innerY: 1,
  });
  const stageRef = useRef(null);
  const rafRef = useRef(null);
  const tiltRef = useRef({ rx: -6, ry: -14 });
  const [hovered, setHovered] = useState(false);

  const setRefs = (node) => {
    magnetRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const applyTilt = useCallback((rx, ry, glintX = 50, glintY = 30) => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.style.setProperty("--book-rx", `${rx.toFixed(2)}deg`);
    stage.style.setProperty("--book-ry", `${ry.toFixed(2)}deg`);
    stage.style.setProperty("--book-glint-x", `${glintX.toFixed(1)}%`);
    stage.style.setProperty("--book-glint-y", `${glintY.toFixed(1)}%`);
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const handlePointerMove = (event) => {
    magHandlers.onPointerMove(event);
    if (!canAnimate3D()) return;
    if (event.pointerType && event.pointerType !== "mouse" && event.pointerType !== "pen") return;
    const node = magnetRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));

    tiltRef.current = {
      rx: -4 - ny * 11,
      ry: -12 + nx * 16,
      gx: 50 + nx * 36,
      gy: 35 + ny * 28,
    };

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const t = tiltRef.current;
        applyTilt(t.rx, t.ry, t.gx, t.gy);
      });
    }
  };

  const handlePointerEnter = () => {
    setHovered(true);
  };

  const handlePointerLeave = () => {
    setHovered(false);
    magHandlers.onPointerLeave();
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    applyTilt(-6, -14, 42, 26);
  };

  return (
    <div className="vintage-book-slot enter" style={{ "--enter-index": 3 }}>
      <button
        ref={setRefs}
        type="button"
        className={`vintage-book-trigger magnetic-btn ${isTracking ? "is-magnetic-tracking" : ""} ${hovered ? "is-hovered" : ""} ${open ? "is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Open English level hierarchy (C2 to A1)"
        onClick={onOpen}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerLeave}
        onBlur={() => {
          setHovered(false);
          magHandlers.onBlur();
          applyTilt(-6, -14, 42, 26);
        }}
      >
        <span className="vintage-book-stage magnetic-inner" ref={stageRef}>
          <span className="book-shadow" aria-hidden="true" />

          <span className="book-3d" aria-hidden="true">
            {/* Back cover */}
            <span className="book-face book-back" />

            {/* Layered parchment page block edges */}
            <span className="book-face book-pages-right" />
            <span className="book-face book-pages-top" />
            <span className="book-face book-pages-bottom" />

            {/* Inner glowing title page revealed when front cover swings open */}
            <span className="book-face book-title-page">
              <span className="title-page-rule" />
              <span className="title-page-kicker">ELOQUENT EDITH</span>
              <span className="title-page-range">A1 → C2</span>
              <span className="title-page-sub">Six registers <br />of nuance</span>
              <span className="title-page-rule" />
            </span>

            {/* Curved ribbed leather spine */}
            <span className="book-face book-spine">
              <span className="spine-rib" />
              <span className="spine-rib" />
              <span className="spine-label">ED. II</span>
              <span className="spine-rib" />
              <span className="spine-rib" />
            </span>

            {/* Hinged front hardcover */}
            <span className="book-cover-hinge">
              <span className="book-face book-front">
                <span className="book-grain" />
                <span className="book-frame">
                  <CornerFiligree className="fil-tl" />
                  <CornerFiligree className="fil-tr" />
                  <CornerFiligree className="fil-bl" />
                  <CornerFiligree className="fil-br" />
                  <span className="book-emblem">
                    <svg className="book-quill" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                      <path
                        d="M22.5 5.5C15.8 6.4 10.6 11.1 7.6 18.2L5.5 23L10.3 20.9C17.4 17.9 21.8 12.4 22.5 5.5Z"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinejoin="round"
                      />
                      <path d="M5.5 23L17.5 10.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                      <path d="M12 13L13.5 14.5M15 9.8L16.5 11.3" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
                    </svg>
                    <span className="book-monogram">C2</span>
                    <span className="book-cover-sub">LEXICON</span>
                  </span>
                </span>
                <span className="book-clasp" />
                <span className="book-sheen" />
              </span>
              <span className="book-face book-front-inner" />
            </span>
          </span>
        </span>
        <span className="vintage-book-caption" aria-hidden="true">
          Explore C2 → A1
        </span>
      </button>
    </div>
  );
});

export default VintageBook;
