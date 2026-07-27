/**
 * Simple in-memory per-key sliding-window rate limiter. Resets on process
 * restart and isn't shared across instances — fine for a single
 * bot-gateway process; would need a shared store (e.g. Redis) to scale
 * horizontally to multiple instances.
 * @param {{maxRequests: number, windowMs: number}} options
 * @returns {{isAllowed: (key: string) => boolean}}
 */
export function createRateLimiter({ maxRequests, windowMs }) {
  const timestampsByKey = new Map();

  return {
    isAllowed(key) {
      const now = Date.now();
      const windowStart = now - windowMs;
      const timestamps = (timestampsByKey.get(key) ?? []).filter((t) => t > windowStart);

      if (timestamps.length >= maxRequests) {
        timestampsByKey.set(key, timestamps);
        return false;
      }

      timestamps.push(now);
      timestampsByKey.set(key, timestamps);
      return true;
    },
  };
}
