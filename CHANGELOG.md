# Changelog

All notable changes to this project are documented here. Versions follow
[Semantic Versioning](https://semver.org/).

## 1.1.0 — 2026-12-19

Same public API; the repository follows the shared agent template.

- `src/audit/` split by stage: `page/`, `tools/`, `analysis/`, `report/` (deep imports of
  `src/audit/*.ts` change; `agent-site-audit` and `agent-site-audit/report` do not).
- Evals in `evals/reports/`, fixtures in `evals/fixtures/`; commands `eval:reports`,
  `eval:regrade`, `eval:record`; the CLI is `npm run try`.
- Demo data: the recorded studio site is now DigitalAgency, a fictional agency (names, clients,
  testimonials and location invented).
- `npm run check` starts with `check:secrets`, also a CI step.
- Fixed: headings broken into lines with `<br>` were read without spaces ("rebuilt
  assystems"), and the model reported a spelling error that was not on the page.
- A README screenshot of a real report email, with its source page and `npm run screenshot`.
- The Payload example uses the host's `src/` layout and has its own README.

## 1.0.0 — 2026-12-15

First release, extracted from a production integration.

- `runAudit()`: homepage facts extracted with cheerio, a tool-calling loop (robots.txt,
  sitemap, HTTPS/certificate, PageSpeed Insights, up to two inner pages), a structured
  report validated with Zod and normalised by code.
- `analyzeSite()`: the model part alone, for evals and custom pipelines.
- `renderAuditReport()`: HTML + plain-text email and admin preview, English and Spanish,
  brand passed in by the caller (`name`, `accentColor`, `contactEmail`, `ctaUrl`, `termsUrl`).
- `agent-site-audit/report`: browser-safe entry point (renderer, schema, types).
- `safeFetch()`: SSRF-safe HTTP (private ranges, DNS rebinding, redirects re-checked).
- Providers: Anthropic and OpenAI through the Vercel AI SDK; pricing table for cost tracking.
- Unit tests (Vitest) and evals (7 cases on recorded fixtures, code graders).
- Reference integration for Payload CMS + Next.js in `examples/payload/`.
