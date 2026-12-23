import { useCallback, useEffect, useRef, useState } from "react";

function canUseMagnetic() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  const finePointer = window.matchMedia("(pointer: fine)").matches;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return finePointer && !reducedMotion;
}

/**
 * Tactile pointer-pull hook using CSS custom properties (`--mag-x`, `--mag-y`,
 * `--mag-inner-x`, `--mag-inner-y`) so hover/active states stay GPU-composited.
 */
export function useMagnetic({ maxX = 6, maxY = 4, innerX = 2, innerY = 1.5, disabled = false } = {}) {
  const ref = useRef(null);
  const rafRef = useRef(null);
  const pendingRef = useRef({ x: 0, y: 0, ix: 0, iy: 0 });
  const [isTracking, setIsTracking] = useState(false);

  const applyVars = useCallback((el, x, y, ix, iy) => {
    if (!el) return;
    el.style.setProperty("--mag-x", `${x.toFixed(2)}px`);
    el.style.setProperty("--mag-y", `${y.toFixed(2)}px`);
    el.style.setProperty("--mag-inner-x", `${ix.toFixed(2)}px`);
    el.style.setProperty("--mag-inner-y", `${iy.toFixed(2)}px`);
  }, []);

  const reset = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsTracking(false);
    applyVars(ref.current, 0, 0, 0, 0);
  }, [applyVars]);

  useEffect(() => {
    if (disabled) reset();
  }, [disabled, reset]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const onPointerMove = useCallback(
    (event) => {
      if (disabled || !canUseMagnetic()) return;
      if (event.pointerType && event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      const el = ref.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));

      pendingRef.current = {
        x: nx * maxX,
        y: ny * maxY,
        ix: nx * innerX,
        iy: ny * innerY,
      };

      if (!isTracking) setIsTracking(true);

      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          const next = pendingRef.current;
          applyVars(ref.current, next.x, next.y, next.ix, next.iy);
        });
      }
    },
    [disabled, maxX, maxY, innerX, innerY, isTracking, applyVars],
  );

  const onPointerLeave = useCallback(() => {
    reset();
  }, [reset]);

  const onPointerCancel = useCallback(() => {
    reset();
  }, [reset]);

  const onBlur = useCallback(() => {
    reset();
  }, [reset]);

  return {
    ref,
    isTracking,
    handlers: {
      onPointerMove,
      onPointerLeave,
      onPointerCancel,
      onBlur,
    },
  };
}
