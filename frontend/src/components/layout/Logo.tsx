/** A strip of chart paper with one pulse on it; the pen is still drawing at the right edge. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg
      className="logo"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <path fill="#fffdfd" d="M2 4h28v24H2z" />
      <path stroke="#e6b3b6" d="M9.5 4v24M16.5 4v24M23.5 4v24M2 16.5h28" />
      <path
        d="M2 18h7l3-9 5 15 3-6h5"
        fill="none"
        stroke="#211f2e"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <circle cx="25.5" cy="18" r="2.8" fill="#211f2e" />
    </svg>
  );
}
