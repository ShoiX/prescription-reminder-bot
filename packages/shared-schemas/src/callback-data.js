import { z } from 'zod';

/**
 * Actions an inline-keyboard button can carry.
 *
 * This lives in shared-schemas rather than in bot-gateway because two
 * services now sit on opposite sides of it: the notifier *builds* the stop
 * button on every reminder, and bot-gateway *parses* the tap when it
 * arrives at the webhook. A format with two implementations would drift.
 */
export const CALLBACK_ACTIONS = Object.freeze({
  TOGGLE: 't',
  SAVE: 'save',
  DISCARD: 'discard',
  DELETE_DATA: 'deldata',
  STOP_MEDICATION: 'stopmed',
});

// `stopmed` names a MEDICATION id; every other action names a prescription
// id. Two prefixes rather than one field that means different things
// depending on the action — a mix-up there would scope an authorization
// check to the wrong table.
const PRESCRIPTION_PATTERN = /^rx:(\d{1,19}):(t|save|discard|deldata)(?::(\d{1,2}))?$/;
const MEDICATION_PATTERN = /^med:(\d{1,19}):(stopmed)$/;

const callbackSchema = z.object({
  prescriptionId: z.string().regex(/^\d{1,19}$/).nullable(),
  medicationId: z.string().regex(/^\d{1,19}$/).nullable(),
  action: z.enum(Object.values(CALLBACK_ACTIONS)),
  index: z.number().int().min(0).max(19).nullable(),
});

/**
 * Builds the `callback_data` string for a prescription-scoped button.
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
 * Builds the `callback_data` for the stop button on a reminder.
 * @param {{medicationId: string}} params
 * @returns {string} e.g. 'med:456:stopmed'.
 */
export function encodeStopMedicationData({ medicationId }) {
  return `med:${medicationId}:${CALLBACK_ACTIONS.STOP_MEDICATION}`;
}

/**
 * Parses `callback_data` coming back from Telegram.
 *
 * This tells you what the user *asked for*, and nothing more. It is not
 * evidence that the row exists, that it belongs to them, or that it is in a
 * state where the action makes sense — callback data is client data and is
 * never trusted for authorization. Every action re-scopes to
 * `WHERE id = $1 AND user_id = $2` at the repository layer, and `index` is
 * bounds-checked against the medications actually stored on the row before
 * being used as an offset.
 * @param {string} data - the raw callback_data.
 * @returns {{prescriptionId: string|null, medicationId: string|null,
 *   action: string, index: number|null}|null} null if it is malformed.
 */
export function decodeCallbackData(data) {
  const raw = data ?? '';

  const medication = MEDICATION_PATTERN.exec(raw);
  if (medication) {
    const parsed = callbackSchema.safeParse({
      prescriptionId: null,
      medicationId: medication[1],
      action: medication[2],
      index: null,
    });
    return parsed.success ? parsed.data : null;
  }

  const prescription = PRESCRIPTION_PATTERN.exec(raw);
  if (!prescription) {
    return null;
  }

  const parsed = callbackSchema.safeParse({
    prescriptionId: prescription[1],
    medicationId: null,
    action: prescription[2],
    index: prescription[3] === undefined ? null : Number(prescription[3]),
  });

  return parsed.success ? parsed.data : null;
}
