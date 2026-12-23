import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, CheckCheck, PenLine, Settings2, Sparkles, X } from "lucide-react";

const ORB_SIZE = 48;
const MENU_ITEMS = [
  { id: "grammar", label: "Grammar", hint: "Fix slips fast", icon: CheckCheck },
  { id: "enhance", label: "Enhance", hint: "Raise the phrasing", icon: Sparkles },
  { id: "synonyms", label: "Synonyms", hint: "Find the exact word", icon: BookOpen },
  { id: "polish", label: "Polish", hint: "Keep your voice", icon: PenLine },
];

const STATUS_LABEL = {
  idle: "Ready",
  checking: "Checking",
  clean: "All clean",
  issues: "Issues found",
  cooldown: "Paused",
  offline: "Offline",
};

/**
 * Lazy-loaded in-app floating Orb (web/PWA, iOS, Android).
 * Zero bytes load until a user enables it. Drag to snap left/right, drag to
 * the bottom "Hide" zone to dismiss, tap for one-thumb mode access.
 */
function EdithOrb({
  enabled = false,
  size = 48,
  status = "idle",
  issueCount = 0,
  platform = "web",
  onSelectMode,
  onOpenBook,
  onOpenSettings,
  onHide,
}) {
  const orbSize = size === 42 ? 42 : 48;
  const [side, setSide] = useState("right");
  const [top, setTop] = useState(() => {
    if (typeof window === "undefined") return 420;
    return Math.round(window.innerHeight * 0.62);
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [drag, setDrag] = useState(null);
  const [hideHot, setHideHot] = useState(false);
  const orbRef = useRef(null);
  const menuRef = useRef(null);
  const gestureRef = useRef(null);
  const movedRef = useRef(false);

  const clampTop = useCallback((value) => {
    if (typeof window === "undefined") return value;
    const min = 72;
    const max = window.innerHeight - orbSize - 96;
    return Math.max(min, Math.min(Math.max(min, max), value));
  }, [orbSize]);

  useEffect(() => {
    const handleResize = () => setTop((value) => clampTop(value));
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [clampTop]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handlePointer = (event) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target) &&
        orbRef.current &&
        !orbRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKey = (event) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  if (!enabled) return null;

  function handlePointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const rect = orbRef.current?.getBoundingClientRect();
    if (!rect) return;
    movedRef.current = false;
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      lastX: event.clientX,
      lastY: event.clientY,
      lastAt: performance.now(),
      velocity: 0,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort
    }
  }

  function handlePointerMove(event) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!movedRef.current && Math.hypot(dx, dy) < 6) return;
    movedRef.current = true;
    setMenuOpen(false);

    const now = performance.now();
    const dt = Math.max(1, now - gesture.lastAt);
    gesture.velocity = (event.clientX - gesture.lastX) / dt;
    gesture.lastX = event.clientX;
    gesture.lastAt = now;

    const nextLeft = Math.max(4, Math.min(window.innerWidth - orbSize - 4, gesture.originLeft + dx));
    const nextTop = clampTop(gesture.originTop + dy);
    const atBottom = nextTop >= window.innerHeight - orbSize - 140;
    const centered = Math.abs(nextLeft + ORB_SIZE / 2 - window.innerWidth / 2) < 80;
    setHideHot(atBottom && centered);
    setDrag({ left: nextLeft, top: nextTop, tilt: Math.max(-14, Math.min(14, gesture.velocity * 9)) });
  }

  function finishDrag(event) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release failures
    }

    if (!movedRef.current) {
      setDrag(null);
      setHideHot(false);
      setMenuOpen((open) => !open);
      return;
    }

    const wasHideHot = hideHot;
    setHideHot(false);
    if (wasHideHot && onHide) {
      setDrag(null);
      setMenuOpen(false);
      onHide();
      return;
    }

    if (drag) {
      const center = drag.left + orbSize / 2;
      const nextSide = center < window.innerWidth / 2 ? "left" : "right";
      setSide(nextSide);
      setTop(clampTop(drag.top));
    }
    setDrag(null);
  }

  const statusClass =
    status === "checking"
      ? "is-checking"
      : status === "clean"
        ? "is-clean"
        : status === "issues"
          ? "is-issues"
          : status === "cooldown" || status === "offline"
            ? "is-cooldown"
            : "";
  const badgeText = issueCount >= 3 ? "3+" : issueCount > 0 ? String(issueCount) : "";

  return (
    <div className={`edith-orb-layer ${menuOpen ? "menu-open" : ""}`}>
      {drag && hideHot && (
        <div className="orb-hide-target" role="status" aria-live="polite">
          <X size={14} aria-hidden="true" /> Release to hide Orb
        </div>
      )}
      <button
        ref={orbRef}
        type="button"
        className={`edith-orb ${statusClass} ${menuOpen ? "is-open" : ""} ${drag ? "is-dragging" : ""}`}
        style={{
          "--orb-size": `${orbSize}px`,
          top: `${drag ? drag.top : top}px`,
          left: drag ? `${drag.left}px` : undefined,
          right: drag ? "auto" : side === "right" ? "12px" : "auto",
          ...(drag ? {} : side === "left" ? { left: "12px" } : {}),
          transform: drag ? `rotate(${drag.tilt}deg) scale(1.06)` : undefined,
        }}
        aria-label={`Eloquent Edith Orb. ${STATUS_LABEL[status] || "Ready"}${badgeText ? `, ${badgeText} issue${badgeText === "1" ? "" : "s"}` : ""}. Tap for quick modes.`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className="edith-orb-glow" aria-hidden="true" />
        <span className="edith-orb-ring" aria-hidden="true" />
        <span className="edith-orb-core" aria-hidden="true">
          <span className="edith-orb-glyph">EE</span>
        </span>
        {badgeText && (
          <span className="edith-orb-badge" aria-hidden="true">
            {badgeText}
          </span>
        )}
        {status === "clean" && (
          <span className="edith-orb-check" aria-hidden="true">
            ✓
          </span>
        )}
      </button>

      {menuOpen && (
        <div
          ref={menuRef}
          className={`orb-menu orb-menu-${side}`}
          role="menu"
          aria-label="Quick writing modes"
          style={{ top: `${clampTop(top - 40)}px` }}
        >
          <div className="orb-menu-head">
            <span className="orb-menu-title">Eloquent Edith</span>
            <span className={`orb-menu-status ${statusClass}`}>{STATUS_LABEL[status] || "Ready"}</span>
          </div>
          {MENU_ITEMS.map((item) => {
            const ItemIcon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className="orb-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onSelectMode?.(item.id);
                }}
              >
                <ItemIcon size={15} aria-hidden="true" />
                <span className="orb-menu-item-copy">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </button>
            );
          })}
          <div className="orb-menu-rule" />
          <button
            type="button"
            role="menuitem"
            className="orb-menu-item"
            onClick={() => {
              setMenuOpen(false);
              onOpenBook?.();
            }}
          >
            <BookOpen size={15} aria-hidden="true" />
            <span className="orb-menu-item-copy">
              <strong>CEFR book</strong>
              <small>Offline C2 → A1 ladders</small>
            </span>
          </button>
          {onOpenSettings && (
            <button
              type="button"
              role="menuitem"
              className="orb-menu-item"
              onClick={() => {
                setMenuOpen(false);
                onOpenSettings();
              }}
            >
              <Settings2 size={15} aria-hidden="true" />
              <span className="orb-menu-item-copy">
                <strong>{platform === "web" ? "Hide Orb" : "Mobile & Orb"}</strong>
                <small>{platform === "web" ? "Remove from this screen" : "Permissions and privacy"}</small>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default EdithOrb;
