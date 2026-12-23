import { useEffect, useRef } from "react";
import greekBustArt from "../assets/art/greek-bust-xerox.webp";
import doricEtchingArt from "../assets/art/doric-etching-xerox.webp";
import parchmentStripArt from "../assets/art/parchment-strip.webp";

/**
 * Non-interactive editorial poster & Renaissance / Classical Greek Xerox collage
 * layered subtly behind `.main-area` and concentrated around `.hero-row`.
 *
 * Features the original dripping oxblood-crimson "ART OF WRITING" masthead with
 * fluted Doric columns visible inside the condensed letterforms, original marble
 * sculpture & copperplate etchings, antique olive-laurel sprig, subtle classical
 * editorial dialogue pills, triangular "C2 VERIFIED" seal, and archival barcode.
 */
function EditorialBackdrop() {
  const rootRef = useRef(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;

    const finePointerQuery = window.matchMedia("(pointer: fine)");
    const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!finePointerQuery.matches || reduceMotionQuery.matches) return undefined;

    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let rafId = null;
    let active = true;

    const writeVars = (x, y) => {
      el.style.setProperty("--px", x.toFixed(4));
      el.style.setProperty("--py", y.toFixed(4));
    };

    const tick = () => {
      if (!active) return;
      curX += (targetX - curX) * 0.085;
      curY += (targetY - curY) * 0.085;
      writeVars(curX, curY);

      if (Math.abs(targetX - curX) > 0.001 || Math.abs(targetY - curY) > 0.001) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const scheduleTick = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(tick);
    };

    const handlePointerMove = (event) => {
      if (event.pointerType && event.pointerType !== "mouse") return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = Math.max(-1, Math.min(1, (event.clientX / w - 0.5) * 2));
      targetY = Math.max(-1, Math.min(1, (event.clientY / h - 0.5) * 2));
      scheduleTick();
    };

    const handlePointerLeave = () => {
      targetX = 0;
      targetY = 0;
      scheduleTick();
    };

    const handleMotionChange = () => {
      if (reduceMotionQuery.matches) {
        targetX = 0;
        targetY = 0;
        curX = 0;
        curY = 0;
        writeVars(0, 0);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      }
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("pointerleave", handlePointerLeave);
    if (reduceMotionQuery.addEventListener) reduceMotionQuery.addEventListener("change", handleMotionChange);

    return () => {
      active = false;
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerleave", handlePointerLeave);
      if (reduceMotionQuery.removeEventListener) reduceMotionQuery.removeEventListener("change", handleMotionChange);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="editorial-backdrop" ref={rootRef} aria-hidden="true">
      {/* Shared crisp torn-paper SVG clip-paths & stipple noise filter */}
      <svg className="collage-defs" width="0" height="0" focusable="false">
        <defs>
          <clipPath id="torn-bust-clip" clipPathUnits="objectBoundingBox">
            <path d="M0.06,0.02 L0.22,0.01 L0.34,0.03 L0.51,0.005 L0.69,0.025 L0.84,0.01 L0.96,0.04 L0.99,0.18 L0.96,0.34 L0.99,0.52 L0.95,0.68 L0.98,0.84 L0.92,0.96 L0.78,0.98 L0.61,0.95 L0.45,0.99 L0.28,0.96 L0.13,0.98 L0.03,0.93 L0.01,0.78 L0.04,0.61 L0.01,0.44 L0.05,0.28 L0.02,0.13 Z" />
          </clipPath>
          <clipPath id="torn-strip-clip" clipPathUnits="objectBoundingBox">
            <path d="M0.01,0.08 L0.08,0.03 L0.18,0.09 L0.31,0.02 L0.45,0.07 L0.58,0.01 L0.73,0.08 L0.86,0.03 L0.98,0.09 L0.995,0.42 L0.97,0.74 L0.99,0.91 L0.87,0.97 L0.72,0.92 L0.55,0.98 L0.41,0.92 L0.25,0.97 L0.11,0.91 L0.02,0.95 L0.005,0.65 L0.025,0.34 Z" />
          </clipPath>
          <clipPath id="torn-column-clip" clipPathUnits="objectBoundingBox">
            <path d="M0.04,0.05 L0.21,0.01 L0.42,0.06 L0.66,0.02 L0.88,0.05 L0.97,0.14 L0.95,0.38 L0.99,0.64 L0.94,0.88 L0.82,0.97 L0.58,0.94 L0.33,0.98 L0.11,0.94 L0.02,0.82 L0.05,0.54 L0.01,0.29 Z" />
          </clipPath>
          <filter id="risograph-grain" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.92" numOctaves="2" stitchTiles="stitch" result="noise" />
            <feColorMatrix type="matrix" values="0 0 0 0 0.56  0 0 0 0 0.14  0 0 0 0 0.12  0 0 0 0.42 0" in="noise" result="tinted" />
            <feComposite in="tinted" in2="SourceGraphic" operator="atop" />
          </filter>
        </defs>
      </svg>

      {/* Warm candlelit atmospheric aura (nods to dark mahogany scholar desk) */}
      <div className="collage-layer collage-candle-aura" />

      {/* Subtle fine halftone Xerox screen fading from upper-right hero */}
      <div className="collage-layer collage-halftone" />

      {/* Monumental dripping oxblood-crimson "ART OF WRITING" masthead with Doric columns peeking through */}
      <div className="collage-layer collage-masthead">
        <div className="collage-drift collage-drift-subtle">
          <svg
            className="masthead-svg"
            viewBox="0 0 920 218"
            xmlns="http://www.w3.org/2000/svg"
            preserveAspectRatio="xMaxYMin slice"
          >
            <defs>
              <mask id="masthead-cutout-mask">
                <rect x="0" y="0" width="920" height="218" fill="black" />
                <g transform="translate(0, 122) scale(0.94, 1.24)">
                  <text
                    x="906"
                    y="0"
                    textAnchor="end"
                    fill="white"
                    fontFamily="Oswald, 'Arial Narrow', Impact, sans-serif"
                    fontWeight="700"
                    fontSize="112"
                    letterSpacing="1"
                  >
                    ART OF WRITING
                  </text>
                </g>
              </mask>
              <linearGradient id="oxblood-ink" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#b0332c" />
                <stop offset="52%" stopColor="#8a221f" />
                <stop offset="100%" stopColor="#5c1311" />
              </linearGradient>
              <linearGradient id="masthead-fade-left" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#000" stopOpacity="0" />
                <stop offset="22%" stopColor="#fff" stopOpacity="0.6" />
                <stop offset="100%" stopColor="#fff" stopOpacity="1" />
              </linearGradient>
            </defs>

            {/* Speckled oxblood crimson ink halo peeking behind the upper poster edge */}
            <rect
              x="0"
              y="0"
              width="920"
              height="148"
              fill="url(#oxblood-ink)"
              fillOpacity="0.46"
              filter="url(#risograph-grain)"
            />

            {/* Cutout typography revealing sunlit fluted Doric column & sepia parchment */}
            <g mask="url(#masthead-cutout-mask)">
              <image
                href={parchmentStripArt}
                x="-20"
                y="-10"
                width="960"
                height="240"
                preserveAspectRatio="xMidYMid slice"
                opacity="1"
              />
              <image
                href={doricEtchingArt}
                x="110"
                y="-60"
                width="440"
                height="440"
                preserveAspectRatio="xMidYMid slice"
                opacity="0.9"
              />
              <image
                href={doricEtchingArt}
                x="490"
                y="-90"
                width="470"
                height="470"
                preserveAspectRatio="xMidYMid slice"
                opacity="0.72"
              />
              <rect
                x="0"
                y="0"
                width="920"
                height="218"
                fill="#101316"
                fillOpacity="0.16"
              />
            </g>

            {/* Subtle organic oxblood ink-drip tendrils below the masthead baseline */}
            <g className="masthead-drips" fill="#7c1d1b" fillOpacity="0.78">
              <path d="M188,128 v18 a4,4 0 0 0 8,0 v-18 z" className="drip d1" />
              <path d="M306,128 v34 a5,5 0 0 0 10,0 v-34 z" className="drip d2" />
              <path d="M448,128 v14 a3.5,3.5 0 0 0 7,0 v-14 z" className="drip d3" />
              <path d="M582,128 v46 a5.5,5.5 0 0 0 11,0 v-46 z" className="drip d4" />
              <path d="M716,128 v24 a4,4 0 0 0 8,0 v-24 z" className="drip d5" />
              <path d="M846,128 v58 a6,6 0 0 0 12,0 v-58 z" className="drip d6" />
              <path d="M876,128 v20 a3.5,3.5 0 0 0 7,0 v-20 z" className="drip d7" />
              <circle cx="587.5" cy="190" r="3.2" className="drip-drop" />
              <circle cx="852" cy="204" r="3.8" className="drip-drop d-late" />
            </g>
          </svg>
        </div>
      </div>

      {/* Architectural Vitruvian-inspired geometric drafting diagram (pure SVG) */}
      <div className="collage-layer collage-blueprint">
        <div className="collage-drift collage-drift-slow">
          <svg viewBox="0 0 560 560" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="280" cy="280" r="244" stroke="currentColor" strokeWidth="0.9" strokeDasharray="3 7" />
            <circle cx="280" cy="280" r="196" stroke="currentColor" strokeWidth="0.8" />
            <circle cx="280" cy="280" r="122" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.65" />
            <rect x="84" y="84" width="392" height="392" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.7" />
            <line x1="20" y1="280" x2="540" y2="280" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.7" />
            <line x1="280" y1="20" x2="280" y2="540" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.7" />
            <line x1="84" y1="84" x2="476" y2="476" stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.45" />
            <circle cx="280" cy="280" r="3" fill="currentColor" />
            <text x="292" y="76" fill="currentColor" fontSize="9" fontFamily="DM Mono, monospace" letterSpacing="2">
              FIG. IV · PROPORTIO
            </text>
            <text x="372" y="492" fill="currentColor" fontSize="8.5" fontFamily="DM Mono, monospace" letterSpacing="1.6">
              1 : 1.618
            </text>
          </svg>
        </div>
      </div>

      {/* Torn sepia laid-paper parchment strip with subtle fold crease */}
      <div className="collage-layer collage-parchment">
        <div className="collage-drift collage-drift-mid">
          <div className="parchment-sheet">
            <img src={parchmentStripArt} alt="" loading="eager" decoding="async" />
            <span className="paper-crease" />
          </div>
        </div>
      </div>

      {/* Antique olive-laurel botanical sprig (inspired by classical collage) */}
      <div className="collage-layer collage-olive">
        <div className="collage-drift collage-drift-slow">
          <svg viewBox="0 0 180 280" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M132 272 C110 200, 88 120, 42 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M116 218 C142 204, 158 188, 166 174 C146 176, 128 190, 116 218 Z" fill="currentColor" fillOpacity="0.55" />
            <path d="M108 194 C78 186, 56 170, 42 156 C66 154, 92 168, 108 194 Z" fill="currentColor" fillOpacity="0.62" />
            <path d="M98 164 C126 148, 146 128, 156 112 C134 114, 112 132, 98 164 Z" fill="currentColor" fillOpacity="0.52" />
            <path d="M88 134 C58 124, 34 106, 20 88 C44 88, 70 104, 88 134 Z" fill="currentColor" fillOpacity="0.6" />
            <path d="M74 102 C100 84, 116 64, 122 46 C102 52, 84 72, 74 102 Z" fill="currentColor" fillOpacity="0.5" />
            <path d="M62 72 C36 62, 18 46, 8 30 C28 32, 48 48, 62 72 Z" fill="currentColor" fillOpacity="0.55" />
            <path d="M46 38 C52 18, 52 8, 42 2 C34 14, 34 26, 46 38 Z" fill="currentColor" fillOpacity="0.65" />
            <ellipse cx="94" cy="176" rx="5" ry="7" transform="rotate(-18 94 176)" fill="currentColor" fillOpacity="0.72" />
            <ellipse cx="78" cy="116" rx="4.5" ry="6.5" transform="rotate(14 78 116)" fill="currentColor" fillOpacity="0.68" />
          </svg>
        </div>
      </div>

      {/* Classical Greek marble sculpture bust (Xerox halftone print) concentrated top-right */}
      <div className="collage-layer collage-bust">
        <div className="collage-drift collage-drift-gentle">
          <div className="bust-torn-frame">
            <img src={greekBustArt} alt="" loading="eager" decoding="async" />
          </div>
        </div>
      </div>

      {/* Secondary Doric column etching peeking softly along the bottom-right bleed */}
      <div className="collage-layer collage-column">
        <div className="collage-drift collage-drift-reverse">
          <div className="column-torn-frame">
            <img src={doricEtchingArt} alt="" loading="lazy" decoding="async" />
          </div>
        </div>
      </div>

      {/* Witty modern-meets-classical editorial dialogue pills (nods to Image 2) */}
      <div className="collage-layer collage-bubbles">
        <span className="editorial-bubble bubble-ask">A bit plain?</span>
        <span className="editorial-bubble bubble-reply">Try “consummate”.</span>
      </div>

      {/* Crisp archival "C2 VERIFIED" triangular seal (clean original zine badge) */}
      <div className="collage-layer collage-seal">
        <svg viewBox="0 0 64 58" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M32 3 L61 54 H3 Z" fill="#101316" fillOpacity="0.82" stroke="#dfc29a" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M32 10 L54 49 H10 Z" stroke="#8c2623" strokeWidth="0.9" strokeOpacity="0.85" />
          <path d="M26 31 L30.5 35.5 L39 26" stroke="#d4e57a" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          <text x="32" y="45" textAnchor="middle" fill="#dfc29a" fontSize="6.4" fontFamily="DM Mono, monospace" letterSpacing="1">
            VERIFIED
          </text>
        </svg>
      </div>

      {/* Archival library barcode strip */}
      <div className="collage-layer collage-barcode">
        <div className="barcode-strip">
          <svg viewBox="0 0 120 26" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
            <rect x="0" y="0" width="2" height="26" />
            <rect x="5" y="0" width="1" height="26" />
            <rect x="9" y="0" width="3" height="26" />
            <rect x="15" y="0" width="1" height="26" />
            <rect x="19" y="0" width="2" height="26" />
            <rect x="24" y="0" width="4" height="26" />
            <rect x="31" y="0" width="1" height="26" />
            <rect x="35" y="0" width="2" height="26" />
            <rect x="40" y="0" width="1" height="26" />
            <rect x="44" y="0" width="3" height="26" />
            <rect x="50" y="0" width="2" height="26" />
            <rect x="55" y="0" width="1" height="26" />
            <rect x="59" y="0" width="4" height="26" />
            <rect x="66" y="0" width="1" height="26" />
            <rect x="70" y="0" width="2" height="26" />
            <rect x="76" y="0" width="3" height="26" />
            <rect x="82" y="0" width="1" height="26" />
            <rect x="86" y="0" width="2" height="26" />
            <rect x="91" y="0" width="1" height="26" />
            <rect x="95" y="0" width="3" height="26" />
            <rect x="102" y="0" width="2" height="26" />
            <rect x="107" y="0" width="1" height="26" />
            <rect x="111" y="0" width="3" height="26" />
            <rect x="117" y="0" width="2" height="26" />
          </svg>
          <span>FOLIO · C2-0148</span>
        </div>
      </div>

      {/* Subtle left-margin registration mark */}
      <div className="collage-layer collage-registration">
        <span className="reg-cross">+</span>
        <span className="reg-rule" />
        <span className="reg-label">ELOQUENT EDITH · ART OF WRITING · OXON</span>
      </div>
    </div>
  );
}

export default EditorialBackdrop;
