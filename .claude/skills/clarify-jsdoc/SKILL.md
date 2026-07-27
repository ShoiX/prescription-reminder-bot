---
name: clarify-jsdoc
description: Use when asked to clean up naming or add/fix JSDoc in this project's Node.js code — reviews function and variable names for clarity and conciseness, and ensures every function has a clear, concise JSDoc comment with all parameters and the return value properly documented. Quality-only pass; does not change behavior.
allowed-tools: [Read, Edit, Grep, Glob, Bash]
---

# Clarify naming + JSDoc

A quality-only pass over Node.js code in this repo: rename unclear
identifiers, and make sure every function has accurate JSDoc. This does
**not** change behavior — it's a pure naming/documentation pass, not a
refactor.

## Scope

- If `$ARGUMENTS` names a file or directory, review only that.
- Otherwise, review changed code: `git diff` against the default branch, or
  uncommitted changes if there are any (`git status`) — same scope
  convention as the `simplify` skill.
- Only touch `.js`/`.mjs`/`.cjs` files (this project is plain Node.js, no
  TypeScript).

## What to do

1. **Naming pass** — for every function and variable in scope:
   - Function names should be verb-first for actions (`sendReminder`, not
     `reminder` or `doStuff`) and describe what they do, not how.
   - No single-letter or ambiguous names (`data`, `temp`, `val`, `res2`)
     except conventional loop indices (`i`, `j`) or extremely local,
     obvious bindings (e.g. a one-line arrow callback's sole parameter).
   - No unexplained abbreviations — spell it out unless the abbreviation is
     already standard in this codebase or domain (`req`/`res` for Express,
     `msg` for a Telegram message, `id`).
   - When you rename something, use Grep to find every reference (including
     other files) and update all of them — a rename that misses a call site
     is a bug, not a cleanup.

2. **JSDoc pass** — for every function in scope:
   - Add a JSDoc block if missing; fix it if present but inaccurate,
     outdated, or incomplete.
   - One concise summary line describing what the function does.
   - `@param {Type} name - description` for every parameter, including
     destructured object properties where they aren't self-evident.
   - `@returns {Type} description` unless the function returns nothing.
   - Keep it concise — document what a reader can't get from the signature
     alone (meaning of a param, shape of a returned object), not what's
     already obvious from a good name and type.
   - Don't document `@throws` or add other tags unless the function
     genuinely throws/behaves in a way worth flagging.

## What NOT to do

- Don't change logic, control flow, or behavior — if a rename or JSDoc fix
  would require touching how the code works, stop and flag it instead of
  guessing.
- Don't add JSDoc to trivial one-line arrow callbacks passed inline (e.g. an
  `Array#map` callback) — only named/exported functions and standalone
  function declarations/expressions need JSDoc.
- Don't rename framework-required names (Express handler signatures,
  event-emitter callback params like `msg` in `bot.on('message', ...)`)
  purely for taste if they already match the surrounding convention.

## Output

After applying the changes, summarize what was renamed (old → new, with
file) and which functions got new/fixed JSDoc. Keep the summary short — the
diff speaks for itself.
