interface RatingSparklineProps {
  values: readonly number[];
}

/**
 * A deliberately dependency-free sparkline. Five or more points plot a line
 * with a soft area fill; a single point still draws a dot so a first attempt
 * does not render as an empty box.
 */
export function RatingSparkline({ values }: RatingSparklineProps) {
  if (values.length === 0) return null;
  const width = 320;
  const height = 92;
  const padX = 6;
  const padY = 12;
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const span = Math.max(1, maxValue - minValue);
  const low = minValue - span * 0.12;
  const high = maxValue + span * 0.12;

  const point = (value: number, index: number): [number, number] => {
    const x =
      values.length === 1
        ? width / 2
        : padX + (index / (values.length - 1)) * (width - padX * 2);
    const y = height - padY - ((value - low) / (high - low)) * (height - padY * 2);
    return [x, y];
  };

  const points = values.map(point);
  const line = points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${line} L${points.at(-1)?.[0].toFixed(1) ?? width} ${height - padY} L${points[0]?.[0].toFixed(1) ?? padX} ${height - padY} Z`;
  const last = points.at(-1) ?? [width / 2, height / 2];

  return (
    <svg
      className="sparkline"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Rating trend, ${values.length} points, from ${Math.round(values[0] ?? 0)} to ${Math.round(values.at(-1) ?? 0)}`}
    >
      <defs>
        <linearGradient id="rating-spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#rating-spark-fill)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="4" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" />
    </svg>
  );
}
