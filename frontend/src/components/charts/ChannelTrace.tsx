import type { Timeseries } from '../../lib/api/types.ts';
import { INTERVAL_MS, buildChartData, type ChartPoint } from './chartData.ts';

const W = 600;
const H = 58;
const LINE_TOP = 7;
const LINE_BOTTOM = 38;
const MARK_BOTTOM = 55;

/** Unbroken runs of buckets that got a response; a bucket without one breaks the line. */
function runs(points: ChartPoint[]): ChartPoint[][] {
  const result: ChartPoint[][] = [];
  let current: ChartPoint[] = [];
  for (const point of points) {
    if (point.avg !== null) current.push(point);
    else if (current.length > 0) {
      result.push(current);
      current = [];
    }
  }
  if (current.length > 0) result.push(current);
  return result;
}

/** The worst result in the bucket decides its mark; height as well as colour tells them apart. */
function markOf(point: ChartPoint): { tone: string; height: number } {
  if (point.down > 0) return { tone: 'down', height: 14 };
  if (point.degraded > 0) return { tone: 'degraded', height: 9 };
  return { tone: 'healthy', height: 4 };
}

/**
 * One recorder channel: average response time as a pen line over a row of check marks. Each channel
 * uses its own vertical scale. Buckets without checks are left blank, never drawn as zero or as down.
 */
export function ChannelTrace({ name, series }: { name: string; series: Timeseries }) {
  const points = buildChartData(series);
  const step = INTERVAL_MS[series.interval];
  const end = Date.parse(series.window.end);
  const start = Date.parse(series.window.start);
  const x = (t: number) => Math.min(W, Math.max(0, ((t - start) / (end - start)) * W));
  const max = Math.max(0, ...points.map((p) => p.avg ?? 0)) || 1;
  const y = (ms: number) => LINE_BOTTOM - (ms / max) * (LINE_BOTTOM - LINE_TOP);
  const mid = (p: ChartPoint) => x(p.t + step / 2);

  const totals = points.reduce(
    (sum, p) => ({
      healthy: sum.healthy + p.healthy,
      degraded: sum.degraded + p.degraded,
      down: sum.down + p.down,
    }),
    { healthy: 0, degraded: 0, down: 0 },
  );

  if (totals.healthy + totals.degraded + totals.down === 0) {
    return (
      <span className="trace">
        <span className="trace__empty">No checks in the last hour</span>
      </span>
    );
  }

  const markWidth = Math.max(2, (W / points.length) * 0.7);
  return (
    <span className="trace">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${name}, last hour: ${totals.healthy} healthy, ${totals.degraded} degraded and ${totals.down} down checks`}
      >
        {points
          .filter((p) => p.total > 0)
          .map((p) => {
            const { tone, height } = markOf(p);
            return (
              <rect
                key={p.t}
                className={`trace__mark tone-${tone}`}
                x={mid(p) - markWidth / 2}
                y={MARK_BOTTOM - height}
                width={markWidth}
                height={height}
              />
            );
          })}
        {runs(points).map((run) => {
          const first = run[0]!;
          return run.length === 1 ? (
            // A round cap on a zero-length line is a dot that the stretched viewBox cannot distort.
            <path
              key={first.t}
              className="trace__line trace__dot"
              d={`M${mid(first)} ${y(first.avg!)}h0.01`}
            />
          ) : (
            <polyline
              key={first.t}
              className="trace__line"
              points={run.map((p) => `${mid(p).toFixed(1)},${y(p.avg!).toFixed(1)}`).join(' ')}
            />
          );
        })}
      </svg>
    </span>
  );
}
