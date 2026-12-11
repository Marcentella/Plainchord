/**
 * The tuner's dial: an arc with ticks every 20°, a green mark at the top
 * for "in tune", and a needle pivoting at the bottom. Shared by the landing
 * card (needle and note animated by CSS classes) and the real tuner
 * (needle angle from live cents).
 */
export default function TunerGauge({
  note,
  angle,
  width = 160,
  needleClassName = "",
  noteClassName = "",
}: {
  note: string;
  /** Degrees from center, ±60 at the ends; omit to let a CSS class drive it. */
  angle?: number;
  width?: number;
  needleClassName?: string;
  noteClassName?: string;
}) {
  return (
    <svg viewBox="0 0 160 96" width={width} height={(width * 96) / 160} aria-hidden>
      <path d="M 20 86 A 60 60 0 0 1 140 86" fill="none" stroke="var(--line)" strokeWidth={2} />
      {[-60, -40, -20, 20, 40, 60].map((a) => (
        <line key={a} x1={80} y1={30} x2={80} y2={36} stroke="var(--muted)" strokeWidth={1.5} transform={`rotate(${a} 80 86)`} />
      ))}
      <line x1={80} y1={22} x2={80} y2={34} stroke="var(--difficulty-facil)" strokeWidth={2.5} />
      <line
        className={needleClassName}
        x1={80}
        y1={86}
        x2={80}
        y2={34}
        stroke="var(--foreground)"
        strokeWidth={2}
        strokeLinecap="round"
        style={angle === undefined ? undefined : { transformBox: "view-box", transformOrigin: "80px 86px", transform: `rotate(${angle}deg)` }}
      />
      <circle cx={80} cy={86} r={4} fill="var(--foreground)" />
      <text className={noteClassName} x={80} y={70} textAnchor="middle" fontSize={20} fontWeight={500}>
        {note}
      </text>
    </svg>
  );
}
