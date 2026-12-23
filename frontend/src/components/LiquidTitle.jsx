import { useEffect, useRef } from "react";

function canTrackLiquid() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    window.matchMedia("(pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Aesthetic "Eloquent Edith" display title featuring a trailing multi-droplet
 * liquid cursor reveal (primary molten pool + two lagging fluid droplets) and
 * an SVG displacement ripple applied solely to the reveal overlay so base text
 * stays razor-sharp. Falls back to a gentle ambient liquid sweep on touch/idle.
 */
function LiquidTitle({ as: Tag = "div", className = "", showRule = true }) {
  const wrapRef = useRef(null);
  const rafRef = useRef(null);
  const stateRef = useRef({
    active: false,
    tx: 120,
    ty: 22,
    r: 0,
    tr: 0,
    p0x: 120,
    p0y: 22,
    p1x: 120,
    p1y: 22,
    p2x: 120,
    p2y: 22,
  });

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const tick = () => {
    const el = wrapRef.current;
    if (!el) {
      rafRef.current = null;
      return;
    }
    const s = stateRef.current;
    s.p0x += (s.tx - s.p0x) * 0.2;
    s.p0y += (s.ty - s.p0y) * 0.2;
    s.p1x += (s.p0x - s.p1x) * 0.12;
    s.p1y += (s.p0y - s.p1y) * 0.12;
    s.p2x += (s.p1x - s.p2x) * 0.085;
    s.p2y += (s.p1y - s.p2y) * 0.085;
    s.r += (s.tr - s.r) * 0.14;

    el.style.setProperty("--lx", `${s.p0x.toFixed(1)}px`);
    el.style.setProperty("--ly", `${s.p0y.toFixed(1)}px`);
    el.style.setProperty("--lx1", `${s.p1x.toFixed(1)}px`);
    el.style.setProperty("--ly1", `${s.p1y.toFixed(1)}px`);
    el.style.setProperty("--lx2", `${s.p2x.toFixed(1)}px`);
    el.style.setProperty("--ly2", `${s.p2y.toFixed(1)}px`);
    el.style.setProperty("--lr", `${s.r.toFixed(1)}px`);

    const settled =
      Math.abs(s.tx - s.p0x) < 0.25 &&
      Math.abs(s.ty - s.p0y) < 0.25 &&
      Math.abs(s.p0x - s.p2x) < 0.35 &&
      Math.abs(s.p0y - s.p2y) < 0.35 &&
      Math.abs(s.tr - s.r) < 0.35;

    if (!settled) {
      rafRef.current = window.requestAnimationFrame(tick);
    } else {
      rafRef.current = null;
      if (!s.active) el.classList.remove("is-liquid-active");
    }
  };

  const kick = () => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(tick);
    }
  };

  const handlePointerEnter = (event) => {
    if (!canTrackLiquid()) return;
    if (event.pointerType && event.pointerType !== "mouse") return;
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const s = stateRef.current;
    s.active = true;
    s.tx = x;
    s.ty = y;
    s.p0x = x;
    s.p0y = y;
    s.p1x = x;
    s.p1y = y;
    s.p2x = x;
    s.p2y = y;
    s.tr = 116;
    el.classList.add("is-liquid-active");
    kick();
  };

  const handlePointerMove = (event) => {
    if (!canTrackLiquid()) return;
    if (event.pointerType && event.pointerType !== "mouse") return;
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = stateRef.current;
    s.active = true;
    s.tx = event.clientX - rect.left;
    s.ty = event.clientY - rect.top;
    s.tr = 118;
    el.classList.add("is-liquid-active");
    kick();
  };

  const handlePointerLeave = () => {
    const s = stateRef.current;
    s.active = false;
    s.tr = 0;
    kick();
  };

  return (
    <Tag
      ref={wrapRef}
      className={`liquid-title ${className}`.trim()}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {/* Inline SVG turbulence filter applied exclusively to the molten reveal layer */}
      <svg className="liquid-filter-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="liquid-ink-ripple" x="-8%" y="-20%" width="116%" height="140%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.028 0.085"
              numOctaves="2"
              seed="7"
              result="wave"
            >
              <animate
                attributeName="baseFrequency"
                dur="7s"
                values="0.024 0.075;0.036 0.11;0.024 0.075"
                repeatCount="indefinite"
              />
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" in2="wave" scale="5" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>

      <span className="liquid-title-stage">
        <span className="liquid-title-base">
          Eloquent <em>Edith</em>
        </span>
        <span className="liquid-title-reveal" aria-hidden="true">
          Eloquent <em>Edith</em>
        </span>
        <span className="liquid-title-sheen" aria-hidden="true">
          Eloquent <em>Edith</em>
        </span>
      </span>

      {showRule && (
        <span className="liquid-title-meta" aria-hidden="true">
          <span className="liquid-meta-rule" />
          <span>Art of Writing</span>
        </span>
      )}
    </Tag>
  );
}

export default LiquidTitle;
