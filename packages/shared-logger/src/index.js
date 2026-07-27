import pino from 'pino';
import { redactFields } from './redaction.js';

/**
 * Creates a structured logger for one service. Fields passed to info/warn/
 * error are redacted against the allowlist before being written, so a
 * caller can't accidentally log a sensitive value just by passing it in.
 * @param {string} service - service name, attached to every log line.
 * @returns {{info: Function, warn: Function, error: Function}} logger.
 */
export function createLogger(service) {
  const pinoLogger = pino({ base: { service } });

  /**
   * @param {'info'|'warn'|'error'} level
   * @returns {(msg: string, fields?: Record<string, unknown>) => void}
   */
  const logAt = (level) => (msg, fields = {}) => {
    pinoLogger[level](redactFields(fields), msg);
  };

  return {
    info: logAt('info'),
    warn: logAt('warn'),
    error: logAt('error'),
  };
}

export { redactFields, DEFAULT_ALLOWLIST } from './redaction.js';
