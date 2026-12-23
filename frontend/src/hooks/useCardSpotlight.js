import { useCallback, useEffect, useRef } from "react";

function canUseSpotlight() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    window.matchMedia("(pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Lightweight GPU-composited cursor-follow radial highlight for `.panel-card`.
 * Updates `--spot-x` / `--spot-y` via rAF without triggering React re-renders.
 */
export function useCardSpotlight() {
  const ref = useRef(null);
  const rafRef = useRef(null);
  const coordsRef = useRef({ x: 50, y: 0 });

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const onPointerMove = useCallback((event) => {
    if (!canUseSpotlight()) return;
    if (event.pointerType && event.pointerType !== "mouse") return;
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    coordsRef.current = {
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    };
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const el = ref.current;
        if (!el) return;
        el.style.setProperty("--spot-x", `${coordsRef.current.x.toFixed(1)}%`);
        el.style.setProperty("--spot-y", `${coordsRef.current.y.toFixed(1)}%`);
        el.style.setProperty("--spot-opacity", "1");
      });
    }
  }, []);

  const onPointerLeave = useCallback(() => {
    const el = ref.current;
    if (el) el.style.setProperty("--spot-opacity", "0");
  }, []);

  return {
    ref,
    handlers: {
      onPointerMove,
      onPointerLeave,
    },
  };
}
