import { Eye } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { IncidentStatusBadge, SeverityBadge, StatusBadge } from '../../components/ui/Badges.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { ErrorState, LoadingState, Notice, NotFoundState } from '../../components/ui/States.tsx';
import { DateTime, RelativeTime } from '../../components/ui/Time.tsx';
import { useToast } from '../../components/ui/useToast.ts';
import { errorMessage, isApiError } from '../../lib/api/client.ts';
import type { Incident } from '../../lib/api/types.ts';
import { formatDuration, formatMs } from '../../lib/utils/format.ts';
import { RESOLUTION_LABELS, RULE_TYPE_LABELS } from '../../lib/utils/rules.ts';
import { Timeline } from './Timeline.tsx';
import { useAcknowledge, useIncident, useIncidentEvents, useTriggeringCheck } from './hooks.ts';

/** Detected, acknowledged, resolved: how far the incident has come, and when. */
function Lifeline({ incident }: { incident: Incident }) {
  const acknowledged = incident.acknowledged_at !== null;
  const resolved = incident.resolved_at !== null;
  return (
    <dl className="lifeline" aria-label="Incident progress">
      <div
        className="lifeline__stage tone-down"
        data-reached="true"
        data-ahead={acknowledged || resolved ? 'done' : 'pending'}
      >
        <dt>Detected</dt>
        <dd>
          <DateTime iso={incident.triggered_at} />
          <span className="cell-sub">
            <RelativeTime iso={incident.triggered_at} />
          </span>
        </dd>
      </div>
      <div
        className="lifeline__stage tone-degraded"
        data-reached={acknowledged}
        data-ahead={resolved ? 'done' : 'pending'}
      >
        <dt>Acknowledged</dt>
        <dd>
          <DateTime iso={incident.acknowledged_at} empty="Not acknowledged" />
        </dd>
      </div>
      <div className="lifeline__stage tone-healthy" data-reached={resolved}>
        <dt>Resolved</dt>
        <dd>
          <DateTime iso={incident.resolved_at} empty="Still active" />
          {incident.resolved_at && (
            <span className="cell-sub">
              after {formatDuration(incident.triggered_at, incident.resolved_at)}
            </span>
          )}
        </dd>
      </div>
    </dl>
  );
}

export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const incident = useIncident(id);
  const events = useIncidentEvents(id);
  const trigger = useTriggeringCheck(incident.data);
  const acknowledge = useAcknowledge();

  const back = { to: '/incidents', label: 'All incidents' };

  if (incident.isPending) {
    return (
      <div className="page">
        <PageHeader title="Incident" back={back} />
        <LoadingState label="Loading incident…" />
      </div>
    );
  }
  if (incident.isError) {
    return (
      <div className="page">
        <PageHeader title="Incident" back={back} />
        {isApiError(incident.error, 'not_found') ? (
          <NotFoundState
            what="Incident"
            action={
              <Link to="/incidents">
                <Button>Back to incidents</Button>
              </Link>
            }
          />
        ) : (
          <ErrorState
            error={incident.error}
            onRetry={() => void incident.refetch()}
            retrying={incident.isFetching}
          />
        )}
      </div>
    );
  }

  const data = incident.data;

  const onAcknowledge = () =>
    acknowledge.mutate(data.id, {
      onSuccess: () => toast.success('Incident acknowledged.'),
      // 409: it resolved while the request was in flight. The refetch shows the real state.
      onError: (error) => toast.error(errorMessage(error)),
    });

  return (
    <div className="page">
      <PageHeader
        title={data.title}
        documentTitle={`Incident · ${data.resource_name}`}
        back={back}
        subtitle={
          <span className="row">
            <SeverityBadge severity={data.severity} />
            <IncidentStatusBadge status={data.status} />
          </span>
        }
        actions={
          data.status === 'OPEN' ? (
            <Button variant="primary" onClick={onAcknowledge} loading={acknowledge.isPending}>
              <Eye size={16} aria-hidden="true" /> Acknowledge
            </Button>
          ) : undefined
        }
      />

      {data.status === 'OPEN' && (
        <Notice tone="info">
          Acknowledging records that someone has looked at this incident. It does not resolve it:
          the incident resolves automatically when the rule&apos;s recovery condition is met. No
          user identity is attached because CloudPulse has no authentication yet.
        </Notice>
      )}
      {data.status === 'ACKNOWLEDGED' && (
        <Notice tone="info">
          Acknowledged, still active. It resolves automatically on recovery.
        </Notice>
      )}

      <Lifeline incident={data} />

      <div className="grid-2">
        <div className="stack stack--loose">
          <section className="log" aria-labelledby="details-title">
            <div className="log__header">
              <h2 id="details-title">Details</h2>
            </div>
            <div className="log__body">
              <dl className="kv log__facts">
                <div className="kv__item">
                  <dt>Resource</dt>
                  <dd>
                    {data.resource_id ? (
                      <Link to={`/resources/${data.resource_id}`}>{data.resource_name}</Link>
                    ) : (
                      <>
                        {data.resource_name} <span className="subtle">(deleted)</span>
                      </>
                    )}
                  </dd>
                </div>
                <div className="kv__item">
                  <dt>Rule</dt>
                  <dd>
                    {data.alert_rule_id && data.resource_id ? (
                      <Link to={`/alerts?resource=${data.resource_id}`}>{data.rule_name}</Link>
                    ) : (
                      <>
                        {data.rule_name} <span className="subtle">(deleted)</span>
                      </>
                    )}
                    <span className="cell-sub">{RULE_TYPE_LABELS[data.rule_type]}</span>
                  </dd>
                </div>
                <div className="kv__item">
                  <dt>Resolution</dt>
                  <dd>
                    {data.resolution_reason ? RESOLUTION_LABELS[data.resolution_reason] : '—'}
                  </dd>
                </div>
                <div className="kv__item">
                  <dt>Last matching check</dt>
                  <dd>
                    <RelativeTime iso={data.last_observed_at} />
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="log" aria-labelledby="trigger-title">
            <div className="log__header">
              <h2 id="trigger-title">Triggering check</h2>
            </div>
            <div className="log__body">
              {!data.resource_id ? (
                <p className="muted">The resource was deleted, so its history is gone.</p>
              ) : !data.opened_by_check_id ? (
                <p className="muted">
                  The measurement that opened this incident is no longer stored.
                </p>
              ) : trigger.isPending ? (
                <LoadingState label="Looking up the check…" />
              ) : trigger.isError ? (
                <p className="muted">Could not load the triggering check.</p>
              ) : trigger.data === null || trigger.data === undefined ? (
                <p className="muted">
                  That measurement is no longer available (it is past the history retention period).
                </p>
              ) : (
                <dl className="kv kv--pair log__facts">
                  <div className="kv__item">
                    <dt>Result</dt>
                    <dd>
                      <StatusBadge status={trigger.data.status} />
                    </dd>
                  </div>
                  <div className="kv__item">
                    <dt>HTTP status</dt>
                    <dd>{trigger.data.http_status_code ?? 'no response'}</dd>
                  </div>
                  <div className="kv__item">
                    <dt>Response time</dt>
                    <dd>{formatMs(trigger.data.response_time_ms)}</dd>
                  </div>
                  <div className="kv__item">
                    <dt>Source</dt>
                    <dd>{trigger.data.source === 'MANUAL' ? 'Manual check' : 'Scheduled'}</dd>
                  </div>
                  {trigger.data.error_summary && (
                    <div className="kv__item kv__item--wide">
                      <dt>Error</dt>
                      <dd>{trigger.data.error_summary}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </section>
        </div>

        <section className="log" aria-labelledby="timeline-title">
          <div className="log__header">
            <h2 id="timeline-title">Timeline</h2>
          </div>
          <div className="log__body">
            {events.isPending ? (
              <LoadingState label="Loading timeline…" />
            ) : events.isError ? (
              <ErrorState error={events.error} onRetry={() => void events.refetch()} />
            ) : (
              <Timeline events={events.data.items} />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
