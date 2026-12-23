function AnimatedCheck({ size = 18, className = "", strokeWidth = 2.2 }) {
  return (
    <svg
      className={`check-svg ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle
        className="check-svg-ring"
        cx="12"
        cy="12"
        r="9.5"
        pathLength="1"
        stroke="currentColor"
        strokeWidth="1.4"
        opacity="0.45"
      />
      <path
        className="check-svg-path"
        d="M7.6 12.4l2.9 2.9 5.9-6.4"
        pathLength="1"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default AnimatedCheck;
