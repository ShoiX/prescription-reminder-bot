export const DISCLAIMER_TEXT =
  '⚠️ This is a sample/portfolio project only — not a real medical tool. ' +
  'Do not rely on it for actual medication guidance.';

/**
 * @returns {string} the /start reply: disclaimer plus a short instruction.
 */
export function getStartMessage() {
  return `${DISCLAIMER_TEXT}\n\nSend me a photo of your prescription to get started.`;
}
