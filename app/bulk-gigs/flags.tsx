// Small country flags (drawn here, since flag emoji show as letters on Windows).

export function Flag({ country, size = 16 }: { country: "PH" | "US"; size?: number }) {
  const h = Math.round(size * 0.66);
  const box = { width: size, height: h, borderRadius: 2, flexShrink: 0, boxShadow: "0 0 0 1px rgba(0,0,0,.15)" } as const;
  if (country === "US") {
    return (
      <svg viewBox="0 0 19 10" style={box} role="img" aria-label="United States" preserveAspectRatio="none">
        <title>United States</title>
        <rect width="19" height="10" fill="#fff" />
        {/* 13 stripes, red ones on the even rows */}
        {[0, 2, 4, 6, 8, 10, 12].map((i) => <rect key={i} y={(i * 10) / 13} width="19" height={10 / 13} fill="#b22234" />)}
        <rect width="7.6" height={10 / 13 * 7} fill="#3c3b6e" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 18 9" style={box} role="img" aria-label="Philippines" preserveAspectRatio="none">
      <title>Philippines</title>
      <rect width="18" height="4.5" fill="#0038a8" />
      <rect y="4.5" width="18" height="4.5" fill="#ce1126" />
      <path d="M0 0 L7.8 4.5 L0 9 Z" fill="#fff" />
      <circle cx="2.6" cy="4.5" r="1" fill="#fcd116" />
    </svg>
  );
}
