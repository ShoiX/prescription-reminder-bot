import { DISCLAIMER_TEXT } from '../telegram/commands/start.command.js';
import { formatSchedule } from './format-schedule.js';

/**
 * Both non-ok model statuses surface this identical text. Built from one
 * constant so the two paths can never drift into telling the user
 * different things about the same situation.
 */
export const RETAKE_PHOTO_MESSAGE =
  "I couldn't read a dosing instruction from that photo. Please retake it — get the whole label " +
  'in frame, in good light, and avoid glare.';

/**
 * Shown when the failure was ours, not the photo's — worth distinguishing,
 * because asking someone to retake a perfectly good photo is misleading.
 */
export const PARSE_FAILED_MESSAGE =
  'Something went wrong on my side while reading that photo. Please try sending it again.';

/**
 * Renders the message body listing what the models read.
 *
 * Nothing here is saved yet, and the text says so — this is the moment the
 * human-in-the-loop rule is actually enforced for the user.
 * @param {object} params
 * @param {Array<{medicine: string, schedule: object}>} params.medications
 * @param {number[]} params.selection - indices currently selected.
 * @returns {string} the message text.
 */
export function formatConfirmationMessage({ medications, selection }) {
  const count = medications.length;
  const heading =
    count === 1
      ? '📋 I read 1 medication from your prescription. Nothing is saved yet.'
      : `📋 I read ${count} medications from your prescription. Nothing is saved yet.`;

  const lines = medications.map((medication, index) => {
    const mark = selection.includes(index) ? '' : ' (not selected)';
    return `${index + 1}. ${medication.medicine}${mark}\n   ${formatSchedule(medication.schedule)}`;
  });

  return [
    heading,
    '',
    lines.join('\n'),
    '',
    `⚠️ ${DISCLAIMER_TEXT} Check this against your actual prescription before confirming.`,
  ].join('\n');
}
