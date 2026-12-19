# AGENTS.md

Instructions for AI coding agents working in this repository. Humans: see [README.md](README.md).

## Project

`agent-site-audit` is a TypeScript library: an AI agent that audits a website (homepage facts
extracted with cheerio + tool calls the model chooses) and returns a structured report, plus a
renderer that turns the report into an email. It is a library, not a service: no HTTP server,
no database, no queue. Those live in the host application (see `examples/payload/`).

## Commands

```bash
npm install          # also builds dist/ (prepare)
npm run typecheck    # tsc --noEmit
npm test             # unit tests (Vitest): no network, no API keys
npm run build        # tsup → dist/ (ESM + .d.ts), entry points: index, report
npm run check:secrets  # refuses keys and filled-in env files in anything git would commit
npm run check        # check:secrets + the three above: run before every commit

npm run try -- https://example.com [en|es]      # one real audit — PAID, needs .env
npm run eval:reports                            # evals — PAID, needs .env
npm run eval:regrade -- evals/results/<file>    # re-grade saved reports — free
npm run eval:record -- public/<name> <url>      # record a fixture — calls the live site and PageSpeed
npm run screenshot -- docs/audit-report.html 760 2427 1.5  # README picture — free
```

The README's "Commands" table lists every command with its cost: keep it in sync.

**Never run `npm run try`, `npm run eval:reports` or `npm run eval:record` without the user's
explicit approval**: they call paid APIs. State the expected cost first (one audit ≈ $0.005 on
Claude Haiku 5.5; a full eval run, 7 cases × 3 runs ≈ $0.08).

## Layout

```
src/
  index.ts            public API (Node)
  report.ts           browser-safe entry: renderer + schema + types only
  audit/
    page/             siteUrl, fetchPage: the homepage and its facts
    tools/            the model's checks (robots, sitemap, https, speed, inner pages)
    analysis/         prompt and report schema
    report/           renderReport: the email
    runAudit.ts       ties the stages together; normalizeReport
  providers/          model factory (AI SDK providers) and the pricing table
  net/                safeFetch: SSRF-safe HTTP for every URL that comes from outside
  **/__tests__/       unit tests next to the code they cover
evals/
  fixtures/           digitalagency/ (the fictional demo agency), public/, fixture.ts, record.ts
  reports/            cases, graders, run, regrade (not part of the package)
examples/cli/run.ts   one audit from the terminal
examples/payload/     reference integration (Payload CMS + Next.js); excluded from tsc
docs/                 README picture + its source page
scripts/              check-secrets.mjs, screenshot.mjs
```

The folder rules are in [STRUCTURE.md](STRUCTURE.md); the full tree, one line per file, is in
the README ("Project structure"): keep it in sync.

## Architecture rules

- **The core never reads `process.env`** and imports no framework (no Next, no Payload, no
  database client). Keys, limits and settings are passed in by the caller.
- `src/report.ts` must stay browser-safe: nothing from `net/`, `tools/`, `page/fetchPage.ts`,
  `runAudit.ts`, `undici` or `node:*`. After a build, `dist/report.js` and its chunks may import
  only `zod`.
- Facts are collected by code, judgements by the model. Numbers the model needs (lengths,
  counts, ratings) are computed in code and passed in; never ask the model to count.
- The model writes text only. Everything else in the report (URL, date, brand, overall score)
  is added by code.
- Public API changes go through `src/index.ts` (and `src/report.ts`), with README updated.

## Security invariants (do not weaken; add tests when touching them)

- Every outgoing request to an address from outside goes through `safeFetch` (`src/net/`):
  scheme/port/credentials checks, a DNS lookup that refuses private and reserved ranges,
  redirects followed by hand with every hop checked. Do not call `fetch` directly on such URLs.
- Tools are bound to the audited site. The only URL the model can choose is one of the site's
  own links (a `z.enum`), never a free string.
- Page content and tool results are untrusted data: they stay inside `<page_data>` / tool
  results, and the prompt tells the model to ignore instructions found there.
- Every string written by the model is escaped in the renderer. The model never controls
  markup or links.

## Tests and evals

- Unit tests must not touch the network: replace `undici`/`node:dns` with `vi.mock`, use
  fixtures. Look at `src/net/__tests__/safeFetch.test.ts` for the pattern.
- When adding a protection, break it on purpose once and check that a test fails.
- Prompt, schema or model changes: run the evals before and after (with approval, see above)
  and report both scores. Change one thing at a time.
- A failing eval check is not automatically a model error: read the saved report
  (`evals/results/`) first. Fix the check if it was wrong, then `npm run eval:regrade`.
- Fixtures contain public sites only. Never add a client's site.

## Style

- TypeScript strict, ESM, 2-space indent, single quotes, no semicolons.
- Comments and docs in English. Comments explain *why*, not what the code does.
- No personal contact data, client names or secrets anywhere in the repository: no email
  addresses, phone numbers, client sites or real API keys (including in fixtures, examples and
  commit messages). Commits use the GitHub noreply email.
- No real company: the evals use the fictional DigitalAgency (`evals/fixtures/digitalagency/`)
  and public reference sites (`example.com`, `google.com`) only; never a client's site or the
  site the agent was first built for. Numbers from production are quoted without naming it.
- Keys only in the git-ignored `.env`; `.env.example` stays empty; `npm run check:secrets`
  must pass before every commit.
- README screenshots follow STRUCTURE.md, "Screenshots" (`docs/audit-report.html`; re-shoot
  command at its top).
- Keep `README.md`, `CHANGELOG.md` and this file in sync with behaviour changes.

## Releases

Semantic versioning with git tags (`v1.2.0`). Hosts install a tag, not a branch:
update `version` in `package.json`, add a `CHANGELOG.md` entry, tag, push the tag.
