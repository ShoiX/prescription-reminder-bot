// TODO: implement per CLAUDE.md "Schedule JSON shape" — a Zod discriminated
// union on `kind` covering fixed_times / every_x_hours / as_needed. This is
// the schema both bot-gateway (confirmation flow) and parser-worker
// (validating model output) will import; it must have no dependency on
// DB/AMQP/Telegram libs, pure validation only.
