import type { MetricsSummary as Summary } from '../../lib/api/types.ts';
import { formatCount, formatMs, formatPercent } from '../../lib/utils/format.ts';

function Metric({
  label,
  value,
  hint,
  tone,
  lead,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
  lead?: boolean;
}) {
  return (
    <div className={`stat${lead ? ' stat--lead' : ''}${tone ? ` tone-${tone}` : ''}`}>
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {hint && <span className="stat__hint">{hint}</span>}
    </div>
  );
}

function availabilityTone(percent: number | null): string | undefined {
  if (percent === null) return undefined;
  if (percent >= 99) return 'healthy';
  return percent >= 90 ? 'degraded' : 'down';
}

/**
 * The readings beside the recorder lanes. Availability here is **observation-based**: healthy checks
 * divided by all checks in the period. It is not continuously measured uptime, and nothing is
 * assumed about the time between checks.
 */
export function MetricsSummary({ summary }: { summary: Summary }) {
  const { checks, latency } = summary;
  const none = checks.total === 0;
  return (
    <div className="readings">
      <div className="readings__group">
        <Metric
          lead
          label="Average latency"
          value={formatMs(latency.avg_ms)}
          hint={`${formatCount(latency.samples)} responses`}
        />
        <Metric label="p50" value={formatMs(latency.p50_ms)} />
        <Metric label="p95" value={formatMs(latency.p95_ms)} />
        <Metric label="Min" value={formatMs(latency.min_ms)} />
        <Metric label="Max" value={formatMs(latency.max_ms)} />
      </div>
      <div className="readings__group">
        <Metric
          lead
          label="Availability"
          value={formatPercent(summary.availability_percent)}
          tone={availabilityTone(summary.availability_percent)}
          hint={
            none
              ? 'no checks in this period'
              : `${checks.healthy} of ${checks.total} checks healthy`
          }
        />
        <Metric label="Total checks" value={formatCount(checks.total)} />
        <Metric label="Healthy" value={formatCount(checks.healthy)} />
        <Metric label="Degraded" value={formatCount(checks.degraded)} />
        <Metric label="Down" value={formatCount(checks.down)} />
      </div>
      <p className="chart-note">
        Availability counts a check as healthy only when it returned the expected status; degraded
        responses do not count. It reflects the checks that ran, not continuous uptime. Latency
        statistics cover checks that received a response; checks with no response (down) have none.
      </p>
    </div>
  );
}
