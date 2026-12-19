# CLAUDE.md

@AGENTS.md
@STRUCTURE.md

## Claude Code specifics

- Read `AGENTS.md` (imported above) before changing code: architecture rules and security
  invariants apply to every change.
- Never print `.env` or any file that may contain keys; check a key by its length or prefix only.
- Paid or outgoing commands (`npm run try`, `npm run eval:reports`, `npm run eval:record`): ask
  first, with the expected cost. Keys are read from `.env`; never copy a key into a file.
- Never write a real key anywhere but `.env`; `npm run check:secrets` must pass before a commit.
- Never name a real company (the owner's included) in this repository: use DigitalAgency.
- Finish every change with `npm run check` and report the result (test count, failures).
