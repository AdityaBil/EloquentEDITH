import { forwardRef } from "react";
import { useMagnetic } from "../hooks/useMagnetic";

const MagneticButton = forwardRef(function MagneticButton(
  {
    children,
    className = "",
    innerClassName = "",
    maxX = 6,
    maxY = 4,
    innerX = 2,
    innerY = 1.5,
    disabled = false,
    type = "button",
    onPointerMove,
    onPointerLeave,
    onPointerCancel,
    onBlur,
    ...rest
  },
  forwardedRef,
) {
  const { ref, isTracking, handlers } = useMagnetic({ maxX, maxY, innerX, innerY, disabled });

  function setRefs(node) {
    ref.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }

  return (
    <button
      ref={setRefs}
      type={type}
      disabled={disabled}
      className={`magnetic-btn ${isTracking ? "is-magnetic-tracking" : ""} ${className}`.trim()}
      onPointerMove={(event) => {
        handlers.onPointerMove(event);
        if (onPointerMove) onPointerMove(event);
      }}
      onPointerLeave={(event) => {
        handlers.onPointerLeave(event);
        if (onPointerLeave) onPointerLeave(event);
      }}
      onPointerCancel={(event) => {
        handlers.onPointerCancel(event);
        if (onPointerCancel) onPointerCancel(event);
      }}
      onBlur={(event) => {
        handlers.onBlur(event);
        if (onBlur) onBlur(event);
      }}
      {...rest}
    >
      <span className={`magnetic-inner ${innerClassName}`.trim()}>{children}</span>
    </button>
  );
});

export default MagneticButton;
