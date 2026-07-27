// TODO: export a small base-repository helper enforcing the project's hard
// authorization rule (CLAUDE.md "Security requirements") — every lookup of
// a user-owned row must be scoped server-side, e.g. `WHERE id = $1 AND
// user_id = $2`, never a bare findById. Concrete repositories (users,
// prescriptions, medications, doses) build on this per-service.
