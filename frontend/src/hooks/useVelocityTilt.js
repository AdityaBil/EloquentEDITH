import { useCallback, useEffect, useRef } from "react";

function prefersReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Spring-damper velocity tilt controller for the Temperature range slider.
 * Updates CSS custom properties directly on `targetRef` via requestAnimationFrame
 * so React never re-renders at 60fps during rapid dragging.
 */
export function useVelocityTilt(targetRef) {
  const prevRef = useRef({ value: null, time: 0 });
  const angleRef = useRef(0);
  const velRef = useRef(0);
  const rafRef = useRef(null);

  const writeVars = useCallback(
    (angle) => {
      const node = targetRef.current;
      if (!node) return;
      const clamped = Math.max(-14, Math.min(14, angle));
      const skew = Math.max(-4, Math.min(4, clamped * 0.28));
      const lean = Math.max(-1.5, Math.min(1.5, clamped * 0.11));
      node.style.setProperty("--temp-tilt", `${clamped.toFixed(2)}deg`);
      node.style.setProperty("--temp-skew", `${skew.toFixed(2)}deg`);
      node.style.setProperty("--track-lean", `${lean.toFixed(2)}deg`);
    },
    [targetRef],
  );

  const startLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    const step = () => {
      // Spring tension pulls back toward 0 while velocity decays smoothly (vel *= 0.84)
      const spring = -angleRef.current * 0.16;
      velRef.current = (velRef.current + spring) * 0.84;
      angleRef.current += velRef.current;

      if (Math.abs(angleRef.current) < 0.04 && Math.abs(velRef.current) < 0.04) {
        angleRef.current = 0;
        velRef.current = 0;
        writeVars(0);
        rafRef.current = null;
        return;
      }

      writeVars(angleRef.current);
      rafRef.current = window.requestAnimationFrame(step);
    };
    rafRef.current = window.requestAnimationFrame(step);
  }, [writeVars]);

  const impulse = useCallback(
    (nextValue, explicitDirection = null) => {
      const now = performance.now();
      const prev = prevRef.current;
      let deltaAngle = 0;

      if (prefersReducedMotion()) {
        prevRef.current = { value: nextValue, time: now };
        angleRef.current = 0;
        velRef.current = 0;
        writeVars(0);
        return;
      }

      if (explicitDirection !== null) {
        deltaAngle = explicitDirection * 9.5;
      } else if (prev.value !== null) {
        const dt = Math.max(now - prev.time, 16);
        const v = (nextValue - prev.value) / dt; // units per ms
        // Moving right kicks pendulum left (inertial drag lag) and vice versa
        deltaAngle = -v * 1150;
      }

      prevRef.current = { value: nextValue, time: now };

      if (Math.abs(deltaAngle) > 0.05) {
        const clampedKick = Math.max(-14, Math.min(14, deltaAngle));
        // Blend velocity impulse so sustained whips swing cleanly to ±14deg
        velRef.current = Math.max(-10, Math.min(10, velRef.current * 0.45 + clampedKick * 0.7));
        angleRef.current = Math.max(-14, Math.min(14, angleRef.current + clampedKick * 0.42));
        writeVars(angleRef.current);
        startLoop();
      }
    },
    [startLoop, writeVars],
  );

  const reset = useCallback(() => {
    prevRef.current = { value: null, time: 0 };
    angleRef.current = 0;
    velRef.current = 0;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    writeVars(0);
  }, [writeVars]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return { impulse, reset };
}
