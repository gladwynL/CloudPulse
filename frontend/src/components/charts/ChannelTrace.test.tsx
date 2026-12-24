import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TimeseriesBucket } from '../../lib/api/types.ts';
import { makeTimeseries } from '../../test/fixtures.ts';
import { ChannelTrace } from './ChannelTrace.tsx';

const bucket = (minute: number, overrides: Partial<TimeseriesBucket> = {}): TimeseriesBucket => ({
  bucket_start: new Date(Date.UTC(2026, 9, 28, 11, minute)).toISOString(),
  total: 5,
  healthy: 5,
  degraded: 0,
  down: 0,
  availability_percent: 100,
  avg_response_time_ms: 20,
  p95_response_time_ms: 30,
  ...overrides,
});

describe('ChannelTrace', () => {
  it('says when there were no checks instead of drawing a flat line', () => {
    render(<ChannelTrace name="payments" series={makeTimeseries({ interval: '1m' })} />);
    expect(screen.getByText('No checks in the last hour')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('describes the hour in words, counting checks rather than buckets', () => {
    const buckets = [
      bucket(1),
      bucket(2, { healthy: 3, degraded: 2 }),
      bucket(3, { healthy: 0, down: 5, avg_response_time_ms: null }),
    ];
    render(<ChannelTrace name="payments" series={makeTimeseries({ interval: '1m', buckets })} />);
    expect(
      screen.getByRole('img', {
        name: 'payments, last hour: 8 healthy, 2 degraded and 5 down checks',
      }),
    ).toBeInTheDocument();
  });

  it('breaks the line where nothing answered and marks each bucket by its worst result', () => {
    const buckets = [
      bucket(1),
      bucket(2),
      bucket(3, { healthy: 0, down: 5, avg_response_time_ms: null }),
      bucket(4),
      bucket(5, { healthy: 4, degraded: 1 }),
    ];
    const { container } = render(
      <ChannelTrace name="payments" series={makeTimeseries({ interval: '1m', buckets })} />,
    );
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
    const tones = [...container.querySelectorAll('.trace__mark')].map(
      (mark) => /tone-(\w+)/.exec(mark.getAttribute('class') ?? '')?.[1],
    );
    expect(tones).toEqual(['healthy', 'healthy', 'down', 'healthy', 'degraded']);
  });
});
