import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeRule } from '../../test/fixtures.ts';
import { StreakSteps } from './StreakSteps.tsx';

const steps = (overrides: Parameters<typeof makeRule>[0]) => {
  const { container } = render(<StreakSteps rule={makeRule(overrides)} />);
  return [...container.querySelectorAll('.streak__step')].map(
    (step) => step.getAttribute('data-on') === 'true',
  );
};

describe('StreakSteps', () => {
  it('counts matching checks towards firing', () => {
    expect(steps({ consecutive_failures: 3, failure_streak: 1 })).toEqual([true, false, false]);
  });

  it('counts healthy checks towards recovery while the rule fires', () => {
    expect(
      steps({
        current_state: 'FIRING',
        failure_streak: 9,
        recovery_successes: 2,
        recovery_streak: 1,
      }),
    ).toEqual([true, false]);
  });

  it('draws nothing when a single check decides, or when there are too many steps to read', () => {
    expect(steps({ consecutive_failures: 1 })).toEqual([]);
    expect(steps({ consecutive_failures: 50 })).toEqual([]);
  });
});
