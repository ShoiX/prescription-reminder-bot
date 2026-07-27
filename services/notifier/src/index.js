// TODO: not yet implemented. Per CLAUDE.md/README.md this service should:
//  1. Consume `reminder.due` from RabbitMQ (shared-messaging).
//  2. Look up the dose/medication (repository, scoped by user_id like
//     every other user-owned lookup in this project).
//  3. Send the reminder message via the Telegram Bot API.
// See services/bot-gateway/src for the composition-root/layering pattern
// (index.js -> transport adapters -> use-cases -> repositories) to follow.
