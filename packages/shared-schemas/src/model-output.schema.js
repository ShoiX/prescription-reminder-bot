// TODO: implement per CLAUDE.md "Model output envelope" — a Zod
// discriminated union on `status` covering ok (with a nested `schedule`
// matching schedule.schema.js) / no_sig_found / unreadable. Used by
// parser-worker to validate PaddleOCR-VL + MedGemma output before it's
// trusted anywhere else in the system.
