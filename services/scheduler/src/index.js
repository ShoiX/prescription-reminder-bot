// TODO: not yet implemented. Per CLAUDE.md/README.md this service should:
//  1. Run a ticker every 15 minutes.
//  2. Materialize upcoming `doses` rows from confirmed, active medications,
//     resolving each schedule's local wall-clock times to UTC at this
//     point (never earlier — see CLAUDE.md's schedule time invariant).
//  3. Claim due doses and publish `reminder.due` for each.
//  4. Rely on the `doses` unique(medication_id, scheduled_at) constraint
//     (ON CONFLICT DO NOTHING) so this stays safe to run twice or crash
//     mid-run — no app-level dedup logic.
// See services/bot-gateway/src for the composition-root/layering pattern
// (index.js -> transport adapters -> use-cases -> repositories) to follow.
