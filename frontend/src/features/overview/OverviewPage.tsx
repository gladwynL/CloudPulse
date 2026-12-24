import { useQueryClient } from '@tanstack/react-query';
import {
  CircleCheck,
  CircleHelp,
  CircleX,
  Plus,
  RefreshCw,
  Server,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ChannelTrace } from '../../components/charts/ChannelTrace.tsx';
import { StatusBadge } from '../../components/ui/Badges.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { EmptyState, ErrorState, LoadingState, Refreshing } from '../../components/ui/States.tsx';
import { RelativeTime } from '../../components/ui/Time.tsx';
import type { Overview, Resource, ResourceStatus } from '../../lib/api/types.ts';
import { keys } from '../../lib/queryKeys.ts';
import { STATUS_ORDER, alarmRow } from '../../lib/utils/status.ts';
import { displayTarget, formatCount, formatMs, formatPercent } from '../../lib/utils/format.ts';
import { useSystemStatus } from '../system/useSystemStatus.ts';
import { IncidentCompactList } from '../incidents/IncidentList.tsx';
import { useTimeseries } from '../metrics/hooks.ts';
import {
  SERVICE_LIST_LIMIT,
  useActiveIncidents,
  useOverview,
  useRecentlyResolved,
  useServiceList,
} from './hooks.ts';

function Stat({
  label,
  value,
  icon: Icon,
  tone,
  to,
  hint,
  alarm,
  share,
}: {
  label: string;
  value: number;
  icon?: LucideIcon;
  tone?: string;
  to: string;
  hint?: string;
  /** Draws the figure itself in the status colour: something needs attention. */
  alarm?: boolean;
  /** Percent of the fleet, drawn along the top edge. */
  share?: number;
}) {
  return (
    <Link to={to} className={`stat${tone ? ` tone-${tone}` : ''}`}>
      {share !== undefined && (
        <span className="stat__share" aria-hidden="true">
          <span style={{ width: `${share}%` }} />
        </span>
      )}
      <span className="stat__label">
        {Icon && <Icon size={15} aria-hidden="true" />}
        {label}
      </span>
      <span className={`stat__value${alarm ? ' stat__value--alarm' : ''}`}>
        {formatCount(value)}
      </span>
      {hint && <span className="stat__hint">{hint}</span>}
    </Link>
  );
}

const SEGMENTS: { status: ResourceStatus; label: string; tone: string; icon: LucideIcon }[] = [
  { status: 'HEALTHY', label: 'Healthy', tone: 'healthy', icon: CircleCheck },
  { status: 'DEGRADED', label: 'Degraded', tone: 'degraded', icon: TriangleAlert },
  { status: 'DOWN', label: 'Down', tone: 'down', icon: CircleX },
  { status: 'UNKNOWN', label: 'Unknown', tone: 'unknown', icon: CircleHelp },
];

/** The latest status of every resource: four counts, each with its share of the fleet. */
export function HealthDistribution({
  counts,
  total,
}: {
  counts: Overview['resources']['by_status'];
  total: number;
}) {
  const summary = SEGMENTS.map((s) => `${counts[s.status]} ${s.label.toLowerCase()}`).join(', ');
  return (
    <div className="band__health">
      <span
        className="sr-only"
        role="img"
        aria-label={`Health distribution of ${total} resources: ${summary}`}
      />
      <div className="band__statuses">
        {SEGMENTS.map((s) => (
          <Stat
            key={s.status}
            label={s.label}
            value={counts[s.status]}
            icon={s.icon}
            tone={s.tone}
            to={`/resources?status=${s.status}`}
            hint={`(${formatPercent((counts[s.status] / total) * 100)})`}
            share={(counts[s.status] / total) * 100}
            alarm={(s.status === 'DOWN' || s.status === 'DEGRADED') && counts[s.status] > 0}
          />
        ))}
      </div>
    </div>
  );
}

/** Each trace is one request per minute, so only the most severe services on screen get one. */
const TRACE_LIMIT = 12;
const AXIS_LABELS = ['−60 min', '−45', '−30', '−15'];

function TraceCell({ resource }: { resource: Resource }) {
  const series = useTimeseries(resource.id, '1h');
  if (series.data) return <ChannelTrace name={resource.name} series={series.data} />;
  return (
    <span className="trace">
      <span className="trace__empty">
        {series.isError ? 'Trace unavailable' : 'Loading trace…'}
      </span>
    </span>
  );
}

function ServiceChannels({ resources, total }: { resources: Resource[]; total: number }) {
  const sorted = [...resources].sort(
    (a, b) =>
      STATUS_ORDER[a.current_status] - STATUS_ORDER[b.current_status] ||
      a.name.localeCompare(b.name),
  );
  return (
    <>
      <div
        className="table-wrap channels-wrap"
        role="region"
        aria-label="Monitored services, most severe first"
        tabIndex={0}
      >
        <table className="table channels">
          <caption className="sr-only">Monitored services, most severe first</caption>
          <thead>
            <tr>
              <th scope="col" className="channels__name">
                Service
              </th>
              <th scope="col" className="channels__status">
                Status
              </th>
              <th scope="col" className="channels__axis">
                <span className="sr-only">Last hour</span>
                <span className="axis" aria-hidden="true">
                  {AXIS_LABELS.map((label, i) => (
                    <span key={label} className="axis__tick" style={{ left: `${i * 25}%` }}>
                      {label}
                    </span>
                  ))}
                  <span className="axis__tick" style={{ right: 0 }}>
                    now
                  </span>
                </span>
              </th>
              <th scope="col" className="num channels__latency">
                Latency
              </th>
              <th scope="col" className="channels__checked">
                Last checked
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r, index) => (
              <tr key={r.id} {...alarmRow(r.current_status)}>
                <td>
                  <div className="cell-title">
                    <Link to={`/resources/${r.id}`}>{r.name}</Link>
                    <span className="cell-sub truncate">{displayTarget(r.url)}</span>
                  </div>
                </td>
                <td className="channels__status-cell">
                  <StatusBadge status={r.current_status} />
                  {!r.is_enabled && <span className="cell-sub"> · paused</span>}
                </td>
                <td className="channels__trace">
                  {index < TRACE_LIMIT ? <TraceCell resource={r} /> : <span className="trace" />}
                </td>
                <td className="num">{formatMs(r.last_response_time_ms)}</td>
                <td className="channels__checked-cell">
                  <RelativeTime iso={r.last_checked_at} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="chart-note">
        {total > resources.length
          ? `Showing ${formatCount(resources.length)} of ${formatCount(total)} services (most severe first within the first ${SERVICE_LIST_LIMIT}). `
          : `All ${formatCount(total)} services shown. `}
        {resources.length > TRACE_LIMIT && `Traces are drawn for the first ${TRACE_LIMIT}. `}
        <Link to="/resources">Open the full list</Link>
      </p>
    </>
  );
}

/** The three mark heights used under every trace. */
function CheckMarksKey() {
  return (
    <svg width="22" height="14" aria-hidden="true">
      <rect className="trace__mark tone-healthy" x="0" y="10" width="6" height="4" />
      <rect className="trace__mark tone-degraded" x="8" y="5" width="6" height="9" />
      <rect className="trace__mark tone-down" x="16" y="0" width="6" height="14" />
    </svg>
  );
}

export function OverviewPage() {
  const queryClient = useQueryClient();
  const overview = useOverview();
  const services = useServiceList();
  const active = useActiveIncidents();
  const resolved = useRecentlyResolved();
  const system = useSystemStatus();

  const refreshing = [overview, services, active, resolved].some((q) => q.isFetching);
  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: keys.overview });
    void queryClient.invalidateQueries({ queryKey: keys.resources });
    void queryClient.invalidateQueries({ queryKey: keys.incidents });
    // The traces live under each resource's own key.
    void queryClient.invalidateQueries({
      predicate: ({ queryKey }) => queryKey[0] === 'resource' && queryKey[2] === 'timeseries',
    });
  };

  const header = (
    <PageHeader
      title="Overview"
      subtitle="Live health of everything CloudPulse monitors"
      actions={
        <>
          <Refreshing active={refreshing} />
          <Button small onClick={refreshAll}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </Button>
        </>
      }
    />
  );

  if (overview.isPending) {
    return (
      <div className="page">
        {header}
        <LoadingState label="Loading overview…" />
      </div>
    );
  }
  if (overview.isError) {
    return (
      <div className="page">
        {header}
        <ErrorState
          error={overview.error}
          onRetry={() => void overview.refetch()}
          retrying={overview.isFetching}
        />
      </div>
    );
  }

  const data = overview.data;
  const { by_status: counts, total } = data.resources;

  if (total === 0) {
    return (
      <div className="page">
        {header}
        <EmptyState
          icon={Server}
          title="No resources are being monitored yet"
          action={
            <Link to="/resources?new=1">
              <Button variant="primary">
                <Plus size={16} aria-hidden="true" /> Add your first resource
              </Button>
            </Link>
          }
        >
          Register an HTTP service and CloudPulse will check it on a schedule, record its history,
          and open incidents when it misbehaves.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="page">
      {header}

      <section className="band" aria-label="System summary">
        <Stat
          label="Resources"
          value={total}
          to="/resources"
          hint={`${data.resources.disabled} paused`}
        />
        <HealthDistribution counts={counts} total={total} />
        <Stat
          label="Active incidents"
          value={data.incidents.active}
          tone={data.incidents.active > 0 ? 'down' : undefined}
          alarm={data.incidents.active > 0}
          to="/incidents?state=active"
          hint={`${data.incidents.open} open · ${data.incidents.acknowledged} acknowledged`}
        />
        <Stat
          label="Firing rules"
          value={data.alert_rules.firing}
          tone={data.alert_rules.firing > 0 ? 'down' : undefined}
          alarm={data.alert_rules.firing > 0}
          to="/alerts?state=FIRING"
          hint={`of ${data.alert_rules.total} rules`}
        />
      </section>

      <div className="grid-main-side">
        <section className="section" aria-labelledby="services-title">
          <div className="section__header">
            <h2 id="services-title">Service status, last hour</h2>
            <span className="trace-key">
              <span className="trace-key__item">
                <span className="swatch swatch--line" aria-hidden="true" /> Response time, each on
                its own scale
              </span>
              <span className="trace-key__item">
                <CheckMarksKey /> Healthy, degraded and down checks
              </span>
            </span>
          </div>
          {services.isPending ? (
            <LoadingState label="Loading services…" />
          ) : services.isError ? (
            <ErrorState error={services.error} onRetry={() => void services.refetch()} />
          ) : (
            <ServiceChannels resources={services.data.items} total={services.data.total} />
          )}
        </section>

        <div className="stack stack--loose">
          <section className="log" aria-labelledby="active-title">
            <div className="log__header">
              <h2 id="active-title">Active incidents</h2>
              <Link to="/incidents?state=active">View all</Link>
            </div>
            <div className="log__body">
              {active.isPending ? (
                <LoadingState label="Loading incidents…" />
              ) : active.isError ? (
                <ErrorState error={active.error} onRetry={() => void active.refetch()} />
              ) : active.data.items.length === 0 ? (
                <p className="muted">No active incidents.</p>
              ) : (
                <IncidentCompactList items={active.data.items} />
              )}
            </div>
          </section>

          <section className="log" aria-labelledby="recent-title">
            <div className="log__header">
              <h2 id="recent-title">Recently resolved</h2>
              <Link to="/incidents?state=RESOLVED">View all</Link>
            </div>
            <div className="log__body">
              {resolved.isPending ? (
                <LoadingState label="Loading…" />
              ) : resolved.isError ? (
                <ErrorState error={resolved.error} onRetry={() => void resolved.refetch()} />
              ) : resolved.data.items.length === 0 ? (
                <p className="muted">No incidents have been resolved yet.</p>
              ) : (
                <IncidentCompactList items={resolved.data.items} />
              )}
            </div>
          </section>

          <section className="log" aria-labelledby="system-title">
            <div className="log__header">
              <h2 id="system-title">Platform</h2>
            </div>
            <div className="log__body">
              <dl className="kv kv--pair" style={{ paddingTop: 'var(--space-3)' }}>
                <div className="kv__item">
                  <dt>API</dt>
                  <dd>
                    {system.data?.apiReachable
                      ? 'Reachable'
                      : system.data
                        ? 'Unreachable'
                        : 'Checking…'}
                  </dd>
                </div>
                <div className="kv__item">
                  <dt>Database</dt>
                  <dd>
                    {system.data?.database === 'ok'
                      ? 'Ready'
                      : system.data?.database === 'unavailable'
                        ? 'Unavailable'
                        : 'Unknown'}
                  </dd>
                </div>
              </dl>
              <p className="chart-note" style={{ paddingTop: 0 }}>
                Alert rules: {data.alert_rules.enabled} enabled of {data.alert_rules.total}. Counts
                are computed by the API over every resource, not just the list shown.
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
