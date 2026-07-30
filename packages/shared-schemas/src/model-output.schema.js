// TODO: implement per CLAUDE.md "Model output envelope" — a Zod
// discriminated union on `status` covering ok (with a `medications` array,
// each entry a `medicine` string + a `schedule` matching schedule.schema.js
// — one prescription commonly lists more than one drug) / no_sig_found /
// unreadable. Used by parser-worker to validate PaddleOCR-VL + MedGemma
// output before it's trusted anywhere else in the system.
