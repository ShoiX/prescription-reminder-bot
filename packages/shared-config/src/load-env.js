import 'dotenv/config';

/**
 * Reads process.env and asserts every name in `requiredKeys` is set.
 * @param {string[]} [requiredKeys] - env var names that must be non-empty.
 * @returns {NodeJS.ProcessEnv} the process environment.
 * @throws {Error} if any required key is missing, naming the first one found.
 */
export function loadEnv(requiredKeys = []) {
  for (const key of requiredKeys) {
    if (!process.env[key]) {
      throw new Error(`${key} env var is required`);
    }
  }
  return process.env;
}
