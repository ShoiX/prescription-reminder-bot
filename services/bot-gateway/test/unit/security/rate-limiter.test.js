import { describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '../../../src/security/rate-limiter.js';

describe('createRateLimiter', () => {
  it('allows requests under the limit and blocks once exceeded', () => {
    const limiter = createRateLimiter({ maxRequests: 2, windowMs: 60_000 });

    expect(limiter.isAllowed('user-1')).toBe(true);
    expect(limiter.isAllowed('user-1')).toBe(true);
    expect(limiter.isAllowed('user-1')).toBe(false);
  });

  it('tracks each key independently', () => {
    const limiter = createRateLimiter({ maxRequests: 1, windowMs: 60_000 });

    expect(limiter.isAllowed('user-1')).toBe(true);
    expect(limiter.isAllowed('user-2')).toBe(true);
    expect(limiter.isAllowed('user-1')).toBe(false);
  });

  it('allows again once the window has passed', () => {
    vi.useFakeTimers();
    const limiter = createRateLimiter({ maxRequests: 1, windowMs: 1000 });

    expect(limiter.isAllowed('user-1')).toBe(true);
    expect(limiter.isAllowed('user-1')).toBe(false);

    vi.advanceTimersByTime(1001);

    expect(limiter.isAllowed('user-1')).toBe(true);
    vi.useRealTimers();
  });
});
