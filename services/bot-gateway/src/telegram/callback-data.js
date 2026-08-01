// Moved to @prescription-bot/shared-schemas: the notifier builds the stop
// button's callback_data and bot-gateway parses it, so the format needs a
// single owner. Re-exported here so this service's existing imports keep
// working rather than churning every call site.
export {
  CALLBACK_ACTIONS,
  encodeCallbackData,
  encodeStopMedicationData,
  decodeCallbackData,
} from '@prescription-bot/shared-schemas';
