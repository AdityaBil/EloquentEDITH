import { useEffect, useRef } from "react";

function canTrackLiquid() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  return (
    !saveData &&
    window.matchMedia("(pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Sculpted "Eloquent Edith" display title:
 *  - Base layer: letterpress-EMBOSSED "Eloquent" (raised toward top-left key light)
 *    paired with DEBOSSED "Edith" (stamped deeply into dark slate-ink paper).
 *  - Underneath layer (revealed via trailing multi-droplet liquid cursor mask):
 *    a phosphor CRT distorted signal with scanlines, chromatic RGB split, subtle
 *    horizontal sync ripple, and a velocity-reactive molten aperture.
 *  - Idle / touch: smooth ambient liquid wave sweep; 0% idle CPU when settled.
 */
function LiquidTitle({ as: Tag = "div", className = "", showRule = true }) {
  const wrapRef = useRef(null);
  const rafRef = useRef(null);
  const stateRef = useRef({
    active: false,
    tx: 160,
    ty: 28,
    prevTx: 160,
    prevTy: 28,
    r: 0,
    tr: 0,
    p0x: 160,
    p0y: 28,
    p1x: 160,
    p1y: 28,
    p2x: 160,
    p2y: 28,
    crtShift: 0,
    targetShift: 0,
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

    // Three staggered fluid droplets follow pointer with viscous inertia
    s.p0x += (s.tx - s.p0x) * 0.22;
    s.p0y += (s.ty - s.p0y) * 0.22;
    s.p1x += (s.p0x - s.p1x) * 0.125;
    s.p1y += (s.p0y - s.p1y) * 0.125;
    s.p2x += (s.p1x - s.p2x) * 0.08;
    s.p2y += (s.p1y - s.p2y) * 0.08;
    s.r += (s.tr - s.r) * 0.15;

    // Decay pointer velocity boost back to calm CRT baseline split
    s.targetShift *= 0.86;
    s.crtShift += (s.targetShift - s.crtShift) * 0.24;

    el.style.setProperty("--lx", `${s.p0x.toFixed(1)}px`);
    el.style.setProperty("--ly", `${s.p0y.toFixed(1)}px`);
    el.style.setProperty("--lx1", `${s.p1x.toFixed(1)}px`);
    el.style.setProperty("--ly1", `${s.p1y.toFixed(1)}px`);
    el.style.setProperty("--lx2", `${s.p2x.toFixed(1)}px`);
    el.style.setProperty("--ly2", `${s.p2y.toFixed(1)}px`);
    el.style.setProperty("--lr", `${s.r.toFixed(1)}px`);
    el.style.setProperty("--crt-shift", `${(2.4 + s.crtShift).toFixed(2)}px`);

    const settled =
      Math.abs(s.tx - s.p0x) < 0.25 &&
      Math.abs(s.ty - s.p0y) < 0.25 &&
      Math.abs(s.p0x - s.p2x) < 0.35 &&
      Math.abs(s.p0y - s.p2y) < 0.35 &&
      Math.abs(s.tr - s.r) < 0.35 &&
      Math.abs(s.crtShift) < 0.08;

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
    s.prevTx = x;
    s.prevTy = y;
    s.p0x = x;
    s.p0y = y;
    s.p1x = x;
    s.p1y = y;
    s.p2x = x;
    s.p2y = y;
    s.tr = 112;
    s.targetShift = 1.6;
    el.classList.add("is-liquid-active");
    kick();
  };

  const handlePointerMove = (event) => {
    if (!canTrackLiquid()) return;
    if (event.pointerType && event.pointerType !== "mouse") return;
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const s = stateRef.current;
    const speed = Math.hypot(x - s.prevTx, y - s.prevTy);
    s.prevTx = x;
    s.prevTy = y;
    s.active = true;
    s.tx = x;
    s.ty = y;
    // Faster sweeps momentarily expand the liquid aperture and widen RGB phosphor split
    s.tr = Math.min(148, 108 + speed * 1.45);
    s.targetShift = Math.min(4.8, speed * 0.22);
    el.classList.add("is-liquid-active");
    kick();
  };

  const handlePointerLeave = () => {
    const s = stateRef.current;
    s.active = false;
    s.tr = 0;
    s.targetShift = 0;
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
      {/* Inline SVG turbulence ripple filter applied solely to the CRT reveal layer */}
      <svg className="liquid-filter-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="liquid-crt-ripple" x="-6%" y="-18%" width="112%" height="136%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.018 0.14"
              numOctaves="1"
              seed="11"
              result="scanwave"
            >
              <animate
                attributeName="baseFrequency"
                dur="6.2s"
                values="0.016 0.12;0.028 0.19;0.016 0.12"
                repeatCount="indefinite"
              />
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" in2="scanwave" scale="4.6" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>

      <span className="liquid-title-stage">
        {/* Layer 1: Sculpted Letterpress Base (Embossed Eloquent + Debossed Edith) */}
        <span className="liquid-title-base">
          <span className="word-emboss">Eloquent</span>{" "}
          <em className="word-deboss">Edith</em>
        </span>

        {/* Layer 2: CRT Distorted Phosphor Signal revealed underneath the liquid cursor pool */}
        <span className="liquid-crt-mask" aria-hidden="true">
          <span className="crt-layer crt-cyan">
            <span>Eloquent</span> <em>Edith</em>
          </span>
          <span className="crt-layer crt-red">
            <span>Eloquent</span> <em>Edith</em>
          </span>
          <span className="crt-layer crt-core">
            <span>Eloquent</span> <em>Edith</em>
          </span>
          <span className="crt-scanlines" />
        </span>

        {/* Layer 3: Subtle molten rim sheen & idle ambient liquid wave */}
        <span className="liquid-title-rim" aria-hidden="true" />
        <span className="liquid-title-sheen" aria-hidden="true">
          <span>Eloquent</span> <em>Edith</em>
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
