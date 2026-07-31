import { z } from 'zod';

/**
 * Actions a confirmation keyboard button can carry.
 */
export const CALLBACK_ACTIONS = Object.freeze({
  TOGGLE: 't',
  SAVE: 'save',
  DISCARD: 'discard',
  DELETE_DATA: 'deldata',
});

const CALLBACK_PATTERN = /^rx:(\d{1,19}):(t|save|discard|deldata)(?::(\d{1,2}))?$/;

const callbackSchema = z.object({
  prescriptionId: z.string().regex(/^\d{1,19}$/),
  action: z.enum(Object.values(CALLBACK_ACTIONS)),
  index: z.number().int().min(0).max(19).nullable(),
});

/**
 * Builds the `callback_data` string for one button.
 *
 * Telegram caps this at 64 bytes; the longest form here is 26.
 * @param {object} params
 * @param {string} params.prescriptionId
 * @param {string} params.action - one of CALLBACK_ACTIONS.
 * @param {number} [params.index] - which medication, for a toggle.
 * @returns {string} e.g. 'rx:123:t:0'.
 */
export function encodeCallbackData({ prescriptionId, action, index }) {
  const suffix = index === undefined || index === null ? '' : `:${index}`;
  return `rx:${prescriptionId}:${action}${suffix}`;
}

/**
 * Parses `callback_data` coming back from Telegram.
 *
 * This tells you what the user *asked for*, and nothing more. It is not
 * evidence that the prescription exists, that it belongs to them, or that
 * it is in a state where the action makes sense — callback data is client
 * data and is never trusted for authorization. Every action re-scopes to
 * `WHERE id = $1 AND user_id = $2` at the repository layer, and `index` is
 * bounds-checked against the medications actually stored on the row before
 * being used as an offset.
 * @param {string} data - the raw callback_data.
 * @returns {{prescriptionId: string, action: string, index: number|null}|null}
 *   null if it is malformed.
 */
export function decodeCallbackData(data) {
  const match = CALLBACK_PATTERN.exec(data ?? '');
  if (!match) {
    return null;
  }

  const parsed = callbackSchema.safeParse({
    prescriptionId: match[1],
    action: match[2],
    index: match[3] === undefined ? null : Number(match[3]),
  });

  return parsed.success ? parsed.data : null;
}
