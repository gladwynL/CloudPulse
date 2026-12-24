import { useSystemStatus, type Connectivity } from '../../features/system/useSystemStatus.ts';

const LABELS: Record<Connectivity, { tone: string; short: string; long: string }> = {
  checking: { tone: 'unknown', short: 'Checking', long: 'Checking API…' },
  online: { tone: 'healthy', short: 'Online', long: 'API online' },
  degraded: { tone: 'degraded', short: 'Degraded', long: 'API up · database unavailable' },
  offline: { tone: 'down', short: 'Offline', long: 'API unreachable' },
};

/** Live backend connectivity: polls /health and /ready. Text + lamp, never colour alone. */
export function ApiStatus() {
  const { connectivity, data } = useSystemStatus();
  const { tone, short, long } = LABELS[connectivity];
  const checked = data ? new Date(data.checkedAt).toLocaleTimeString() : 'not yet';
  return (
    <span
      className={`api-status tone-${tone}`}
      role="status"
      aria-label={`${long}. Last checked ${checked}.`}
      title={`${long} · last checked ${checked}`}
      data-connectivity={connectivity}
    >
      <span className="api-status__lamp" aria-hidden="true" />
      <span aria-hidden="true">API {short.toLowerCase()}</span>
    </span>
  );
}
