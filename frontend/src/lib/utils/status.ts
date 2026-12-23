import type { ResourceStatus } from '../api/types.ts';

/** Sort key: the most severe status first. */
export const STATUS_ORDER: Record<ResourceStatus, number> = {
  DOWN: 0,
  DEGRADED: 1,
  UNKNOWN: 2,
  HEALTHY: 3,
};

/** Row attributes that put the status colour on the edge of a table row that needs attention. */
export function alarmRow(status: ResourceStatus): { className?: string; 'data-alarm'?: true } {
  return status === 'DOWN' || status === 'DEGRADED'
    ? { className: `tone-${status.toLowerCase()}`, 'data-alarm': true }
    : {};
}
