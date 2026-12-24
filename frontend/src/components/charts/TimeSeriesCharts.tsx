import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Timeseries } from '../../lib/api/types.ts';
import { formatMs, formatPercent } from '../../lib/utils/format.ts';
import {
  INTERVAL_MS,
  buildChartData,
  hasChecks,
  hasLatency,
  tickFormatter,
  timeTicks,
  tooltipTime,
  type ChartPoint,
} from './chartData.ts';

function TooltipBody({
  active,
  payload,
  intervalMs,
  kind,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: ChartPoint }>;
  intervalMs: number;
  kind: 'latency' | 'availability';
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip__time">
        {tooltipTime.format(new Date(point.t))} · {Math.round(intervalMs / 60_000)} min bucket
      </p>
      {point.total === 0 ? (
        <p>No checks in this period (no data, not downtime)</p>
      ) : (
        <dl>
          {kind === 'latency' ? (
            <>
              <dt>Average</dt>
              <dd>{point.avg === null ? 'no response' : formatMs(point.avg)}</dd>
              <dt>p95</dt>
              <dd>{point.p95 === null ? 'no response' : formatMs(point.p95)}</dd>
            </>
          ) : (
            <>
              <dt>Availability</dt>
              <dd>{formatPercent(point.availability)}</dd>
            </>
          )}
          <dt>Checks</dt>
          <dd>{point.total}</dd>
          <dt>Healthy / degraded / down</dt>
          <dd>
            {point.healthy} / {point.degraded} / {point.down}
          </dd>
        </dl>
      )}
    </div>
  );
}

function axisProps(series: Timeseries) {
  const step = INTERVAL_MS[series.interval];
  const start = Math.floor(Date.parse(series.window.start) / step) * step;
  const end = Date.parse(series.window.end);
  return {
    dataKey: 't',
    type: 'number',
    scale: 'time',
    domain: [start, end],
    ticks: timeTicks(start, end),
    tickFormatter: tickFormatter(end - start),
    tickMargin: 6,
    minTickGap: 12,
    stroke: 'var(--border-strong)',
  } as const;
}

const PLOT_MARGIN = { top: 8, right: 30, bottom: 0, left: 0 };
const Y_AXIS_WIDTH = 60;

const AVAILABILITY_SERIES = [
  { key: 'healthy', name: 'Healthy' },
  { key: 'degraded', name: 'Degraded' },
  { key: 'down', name: 'Down' },
] as const;

export function LatencyKey() {
  return (
    <span className="trace-key">
      <span className="trace-key__item">
        <span className="swatch swatch--line" aria-hidden="true" /> Average (ms)
      </span>
      <span className="trace-key__item">
        <span className="swatch swatch--dash" aria-hidden="true" /> p95 (ms)
      </span>
    </span>
  );
}

export function AvailabilityKey() {
  return (
    <span className="trace-key">
      {AVAILABILITY_SERIES.map(({ key, name }) => (
        <span key={key} className={`trace-key__item tone-${key}`}>
          <span className="swatch" aria-hidden="true" /> {name}
        </span>
      ))}
    </span>
  );
}

/** Average and p95 response time. Buckets without a response are gaps, not zeros. */
export function LatencyChart({ series }: { series: Timeseries }) {
  const points = buildChartData(series);
  const intervalMs = INTERVAL_MS[series.interval];
  const sparse = points.filter((p) => p.avg !== null).length <= 80;
  if (!hasLatency(points)) {
    return (
      <p className="muted" role="status">
        {hasChecks(points)
          ? 'No check in this period received a response, so there is no latency to plot.'
          : 'No checks in this period.'}
      </p>
    );
  }
  return (
    <div
      className="chart"
      role="img"
      aria-label={`Response time over time, ${points.filter((p) => p.avg !== null).length} buckets with data, in milliseconds`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={PLOT_MARGIN}>
          <CartesianGrid />
          <XAxis {...axisProps(series)} />
          <YAxis
            width={Y_AXIS_WIDTH}
            tickFormatter={(v: number) => formatMs(v)}
            stroke="var(--border-strong)"
          />
          <Tooltip
            content={(p) => (
              <TooltipBody
                active={p.active}
                payload={p.payload as never}
                intervalMs={intervalMs}
                kind="latency"
              />
            )}
          />
          <Line
            name="Average (ms)"
            dataKey="avg"
            stroke="var(--pen)"
            strokeWidth={2}
            dot={sparse ? { r: 2.2, fill: 'var(--pen)', strokeWidth: 0 } : false}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            name="p95 (ms)"
            dataKey="p95"
            stroke="var(--pen-2)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Check-based availability per bucket (0 to 100%). Each bucket that has checks is a full column,
 * split into the shares that were healthy, degraded and down, so 0% is as visible as 100%. Empty
 * buckets are gaps, not 0% or 100%.
 */
export function AvailabilityChart({ series }: { series: Timeseries }) {
  const points = buildChartData(series);
  const intervalMs = INTERVAL_MS[series.interval];
  const [width, setWidth] = useState(0);
  if (!hasChecks(points)) {
    return (
      <p className="muted" role="status">
        No checks in this period.
      </p>
    );
  }
  const plotWidth = Math.max(0, width - Y_AXIS_WIDTH - PLOT_MARGIN.right);
  // Separate columns while there is room for a gap; a solid band once there is not.
  const slot = plotWidth / points.length;
  const barSize = Math.max(1, slot > 7 ? slot * 0.8 : slot);
  const columns = points.map((p) => ({
    ...p,
    // A column stands for the whole bucket, so it is centred on it rather than on its start.
    t: p.t + intervalMs / 2,
    share:
      p.total === 0
        ? null
        : (['healthy', 'degraded', 'down'] as const).map((k) => (p[k] / p.total) * 100),
    point: p,
  }));
  return (
    <div
      className="chart chart--short"
      role="img"
      aria-label={`Availability percentage over time, ${points.filter((p) => p.total > 0).length} buckets with data`}
    >
      <ResponsiveContainer width="100%" height="100%" onResize={(w) => setWidth(w)}>
        <BarChart data={columns} margin={PLOT_MARGIN}>
          <CartesianGrid />
          <XAxis {...axisProps(series)} />
          <YAxis
            width={Y_AXIS_WIDTH}
            domain={[0, 100]}
            ticks={[0, 50, 100]}
            tickFormatter={(v: number) => `${v}%`}
            stroke="var(--border-strong)"
          />
          <Tooltip
            cursor={{ fill: 'var(--pen-soft)' }}
            content={(p) => (
              <TooltipBody
                active={p.active}
                payload={(p.payload as unknown as { payload: { point: ChartPoint } }[])?.map(
                  (entry) => ({ payload: entry.payload.point }),
                )}
                intervalMs={intervalMs}
                kind="availability"
              />
            )}
          />
          {AVAILABILITY_SERIES.map(({ key, name }, index) => (
            <Bar
              key={key}
              name={name}
              dataKey={(column: (typeof columns)[number]) => column.share?.[index] ?? null}
              stackId="checks"
              fill={`var(--${key}-fill)`}
              barSize={barSize}
              shapeRendering="crispEdges"
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
