import type { AlertRule } from '../../lib/api/types.ts';

/** Longer streaks are left to the text beside the steps. */
const MAX_STEPS = 10;

/**
 * How far a rule is towards its next change of state: matching checks towards firing, or healthy
 * checks towards recovery while it fires. Decorative; the same counters are written out beside it.
 */
export function StreakSteps({
  rule,
}: {
  rule: Pick<
    AlertRule,
    | 'current_state'
    | 'failure_streak'
    | 'recovery_streak'
    | 'recovery_successes'
    | 'consecutive_failures'
  >;
}) {
  const firing = rule.current_state === 'FIRING';
  const needed = firing ? rule.recovery_successes : (rule.consecutive_failures ?? 1);
  const done = firing ? rule.recovery_streak : rule.failure_streak;
  if (needed < 2 || needed > MAX_STEPS) return null;
  return (
    <span className={`streak tone-${firing ? 'healthy' : 'degraded'}`} aria-hidden="true">
      {Array.from({ length: needed }, (_, i) => (
        <span key={i} className="streak__step" data-on={i < done} />
      ))}
    </span>
  );
}
