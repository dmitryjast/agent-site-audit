# agent-site-audit

AI agent that audits a small-business website and writes a plain-language report for the
owner: positioning, SEO, mobile, speed and conversion — each finding backed by evidence from
the page, with a concrete fix.

TypeScript · Vercel AI SDK 7 · tool calling · structured output (Zod) · cheerio ·
SSRF-safe fetching · Vitest · evals

> **License:** source available for review only. Using, copying or modifying the code
> requires written permission — see [License](#license).

---

## Contents

- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Validation and safety](#validation-and-safety)
- [Project structure](#project-structure)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Keys and secrets](#keys-and-secrets)
- [API](#api)
- [Endpoints](#endpoints)
- [Integrations](#integrations)
- [Integrating into your application](#integrating-into-your-application)
- [Payload CMS integration](#payload-cms-integration)
- [In production](#in-production)
- [What the automated tests check](#what-the-automated-tests-check)
- [Evals](#evals)
- [Cost](#cost)
- [Stack](#stack)
- [License](#license)

---

## What it does

<img src="docs/audit-report.png" alt="The report email: summary, a status per area, top priorities, what already works, then findings with evidence and a fix" width="520">

<sub>The email a visitor gets, as `renderAuditReport()` writes it for the sender's brand (here the
fictional Acme Studio). The report is real, unedited output for the DigitalAgency demo site:
Claude Haiku 5.5, reasoning `medium`, 19.7 s, $0.0043.</sub>

Give it a URL and a language; get back a report like this (shortened):

```jsonc
{
  "summary": "A local bakery with online orders. Clear offer, but the homepage is slow on phones and gives search engines little to work with.",
  "strengths": ["Phone and WhatsApp links on the homepage (contacts.phone, contacts.whatsapp)"],
  "sections": {
    "seo": {
      "status": "needs_work",
      "summary": "The title is fine; the description and the H1 are missing.",
      "findings": [{
        "title": "No meta description",
        "evidence": "metaDescriptionLength is 0",
        "fix": "Add a 140–160 character description naming the bakery, the town and online ordering.",
        "impact": "medium"
      }]
    },
    "speed": { "status": "poor", "summary": "…", "findings": [{ "evidence": "check_speed: LCP 6.1 s (poor)" }] },
    "positioning": { "…": "…" }, "mobile": { "…": "…" }, "conversion": { "…": "…" }
  },
  "topPriorities": ["Compress the hero image: PageSpeed estimates 2.4 s saved on mobile", "…"]
}
```

…and an email-ready HTML version of it (English or Spanish), branded with **your** name,
colour, contact and links.

The five areas:

| Section | What is judged |
|---|---|
| positioning | Is it clear in the first screen what the business does, for whom, and why choose it |
| seo | Title, meta description, H1 and headings, canonical, structured data, hreflang, alt texts, robots.txt, sitemap, HTTPS |
| mobile | Mobile readiness as far as the data shows (viewport and similar) |
| speed | Real mobile measurements from PageSpeed Insights (score, LCP, CLS, TBT, biggest savings) |
| conversion | Prices, cases or reviews, contacts, forms, trust signals (privacy, cookies, legal notice) |

Each section gets a status — `good`, `needs_work`, `poor` or `unknown` ("not enough data",
used instead of guessing) — a summary and up to 4 findings. The report also lists up to 3
strengths and the 3 top priorities.

## How it works

```mermaid
flowchart LR
  A[URL] --> B[safeFetch<br/>SSRF checks]
  B --> C[cheerio<br/>page → facts]
  C --> D{{Model<br/>tool-calling loop}}
  D -- chooses --> T1[check_robots]
  D -- chooses --> T2[check_sitemap]
  D -- chooses --> T3[check_https]
  D -- chooses --> T4[check_speed<br/>PageSpeed API]
  D -- chooses --> T5[load_inner_page<br/>site links only]
  T1 & T2 & T3 & T4 & T5 --> D
  D --> E[Structured report<br/>Zod schema]
  E --> F[normalizeReport<br/>limits, status rules]
  F --> G[renderAuditReport<br/>HTML + text email]
```

1. **Load the homepage** through `safeFetch` (see [Validation and safety](#validation-and-safety)).
2. **Extract facts with cheerio.** Instead of raw HTML (often 100–300 KB of scripts, styles and
   menus) the model gets a compact snapshot of a few KB: title and its length, meta tags,
   headings, link counts, contacts (phone, email, WhatsApp), forms, legal links, structured
   data types, detected tech (WordPress, Wix, Next.js…), cookie consent and trackers, images
   without alt text, and the start of the visible text. Lengths and counts are computed by
   code: models count characters badly.
3. **The model decides which checks to run.** Up to 5 rounds of tool calls (several tools in
   parallel per round) plus one step for the final answer:

   | Tool | Returns |
   |---|---|
   | `check_robots` | Present? Blocks the whole site or AI crawlers? Sitemaps listed |
   | `check_sitemap` | Where it was found, URL count, newest `lastmod` |
   | `check_https` | Certificate valid, issuer, days left; does `http://` redirect to `https://` |
   | `check_speed` | PageSpeed Insights, mobile: score, LCP, CLS, TBT with Google's ratings, top savings, real-user data when available |
   | `load_inner_page` | Summary of one of the site's own pages (services, pricing, contact…), at most 2 |

   Every tool returns a short summary, not a raw response: tool results are paid for as input
   tokens on every following step. A failed check ("no sitemap", "PageSpeed quota exceeded")
   comes back as data, not as an exception — the audit continues.
4. **Structured output.** The final answer must match `AuditReportSchema` (Zod). The schema's
   field descriptions double as instructions to the model.
5. **Normalise.** Code trims lists to the promised limits and fixes statuses that contradict
   their own findings. The model's untouched answer is kept as `rawReport` — that is what the
   evals measure.
6. **Render** (optional): `renderAuditReport()` turns the report into an email.

## Validation and safety

The agent fetches addresses typed by strangers and reads pages written by strangers. Each
layer below has its own tests.

**Input URL**
- `normalizeSiteUrl()` adds `https://` to bare domains (`example.com`).
- `assertPublicUrl()`: only `http`/`https`, ports 80/443, no credentials in the URL, no
  private IPs written directly (including tricks like `http://2130706433/` = 127.0.0.1,
  `0x7f.1`, `[::ffff:127.0.0.1]`).

**SSRF protection (`safeFetch`)** — for every request to an address that came from outside:
- a custom DNS lookup inside the connection refuses private, loopback, link-local (cloud
  metadata `169.254.169.254`), CGNAT, multicast and reserved ranges, IPv4 and IPv6, including
  IPv4 embedded in IPv6 (NAT64, 6to4, Teredo, mapped addresses);
- a host is refused if **any** of its addresses is private — a typical DNS-rebinding setup;
- the check runs at connect time, so the DNS answer cannot change between check and use;
- redirects are followed by hand and every hop is checked again (a public page redirecting to
  `http://127.0.0.1/` is stopped);
- one timeout for the whole redirect chain, and a size limit on every body read.

**The model's reach**
- Tools are bound to the audited site. The only URL the model can choose is one of the site's
  own links, offered as an enum — a prompt injection cannot make the server fetch an arbitrary
  address.
- Page data and tool results are marked as untrusted data, and the prompt tells the model never
  to follow instructions found there (an injection case is part of the evals).

**The model's output**
- The final answer is validated against the Zod schema.
- Rules in the prompt, enforced again by code where possible: every finding needs evidence
  quoted from the data; "good" cannot have high or medium findings; "poor" needs a high one;
  each problem lives in exactly one section; `unknown` instead of guessing.
- The renderer escapes every model-written string; the model never controls markup or links.

**Measured, not assumed** — see [What the automated tests check](#what-the-automated-tests-check) and [Evals](#evals).

## Project structure

```
agent-site-audit/
├── src/                            ← the agent: knows nothing about your site, framework or .env
│   ├── index.ts                    public API (Node)
│   ├── report.ts                   browser-safe entry: renderer, schema, types
│   ├── audit/                      ← the audit, by stage
│   │   ├── page/                   the homepage
│   │   │   ├── siteUrl.ts          "example.com" → "https://example.com"
│   │   │   ├── fetchPage.ts        load the homepage and extract facts with cheerio
│   │   │   └── __tests__/          siteUrl.test.ts, fetchPage.test.ts
│   │   ├── tools/
│   │   │   └── tools.ts            the model's checks: robots, sitemap, https, speed, inner pages
│   │   ├── analysis/               what the model is asked and must return
│   │   │   ├── prompt.ts           instructions for the model
│   │   │   └── schema.ts           Zod schema of the report
│   │   ├── report/
│   │   │   ├── renderReport.ts     report → branded HTML and plain-text email
│   │   │   └── __tests__/renderReport.test.ts
│   │   ├── runAudit.ts             the audit: page → model + tools → normalised report
│   │   └── __tests__/              normalizeReport.test.ts; fixtures.ts (test reports)
│   ├── providers/                  ← models
│   │   ├── model.ts                model client by provider and key
│   │   └── pricing.ts              model list, prices, cost estimate
│   └── net/                        ← network
│       ├── safeFetch.ts            safe requests (SSRF protection)
│       └── __tests__/safeFetch.test.ts
├── evals/                          ← quality of the reports (paid runs, not in CI)
│   ├── fixtures/                   recorded sites: page snapshot + every tool answer
│   │   ├── digitalagency/          demo data: a fictional web agency, en.json and es.json
│   │   ├── public/                 example.com and google.com (public reference sites)
│   │   ├── fixture.ts              the fixture type; record and replay the tools
│   │   └── record.ts               record a new fixture from a live site (no model calls)
│   ├── reports/
│   │   ├── cases.ts                7 cases and what each expects
│   │   ├── graders.ts              checks written in code
│   │   ├── run.ts                  run cases N times, save reports and scores
│   │   └── regrade.ts              re-check saved reports for free
│   └── results/                    local run results (git-ignored)
├── examples/
│   ├── cli/run.ts                  one audit from the terminal
│   └── payload/                    reference integration: Payload CMS + Next.js (its own README)
├── docs/
│   ├── audit-report.png            the screenshot above
│   └── audit-report.html           its source page (re-shoot with npm run screenshot)
├── scripts/
│   ├── check-secrets.mjs           refuses keys, tokens and filled-in env files (npm run check, CI)
│   └── screenshot.mjs              README screenshots with the installed Chrome
├── .env.example                    the keys the paid commands read (copy to .env)
├── AGENTS.md                       instructions for AI coding agents
├── CLAUDE.md                       the same for Claude Code (imports AGENTS.md)
├── STRUCTURE.md                    the folder rules
├── CHANGELOG.md                    versions
└── LICENSE                         view only, all rights reserved
```

**Demo data (`evals/fixtures/digitalagency/`).** The evals need a realistic small-business site
that is fine to keep in a public repository, so they use **DigitalAgency**, a fictional web
agency (`digitalagency.test`): its homepage and inner pages in English and Spanish, as an
audit sees them, with every tool answer recorded. Names, clients, testimonials and locations in
it are invented. The planted-defect cases change this data in code (`plant()` in `cases.ts`).


## Quick start

Requirements: Node.js 20.11+ (22 recommended) and an Anthropic or OpenAI API key; optionally a
[PageSpeed Insights API key](https://developers.google.com/speed/docs/insights/v5/get-started)
(without it Google's anonymous quota is small).

**In this repository**

```bash
npm install
cp .env.example .env                        # add ANTHROPIC_API_KEY (and PAGESPEED_API_KEY)
npm run check                               # secrets + typecheck + unit tests + build — free
npm run try -- https://example.com en       # one real audit — paid, ~$0.005
```

**In your project** (with permission, see [License](#license)) — install a tagged version
straight from GitHub; `prepare` builds it on install:

```bash
npm install github:<owner>/agent-site-audit#v1.1.0
```

```ts
import { renderAuditReport, runAudit } from 'agent-site-audit'

const result = await runAudit(
  { url: 'bakery.example', locale: 'en' },
  { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: process.env.ANTHROPIC_API_KEY! },
)

const email = renderAuditReport(result.report, {
  url: 'bakery.example',
  locale: 'en',
  brand: { name: 'Your Studio', contactEmail: 'hello@your-studio.example', ctaUrl: 'https://your-studio.example/#contact' },
})
// email.subject, email.html, email.text → your mailer
```

## Commands

| Command | What it does | Cost |
|---|---|---|
| `npm install` | install; also builds `dist/` | free |
| `npm run check` | `check:secrets` + `typecheck` + `test` + `build`: run before every commit | free |
| `npm run check:secrets` | fails if a file git would commit holds an API key, token, private key or filled-in env file | free |
| `npm run typecheck` | `tsc --noEmit` over `src/`, `evals/`, `examples/cli` | free |
| `npm test` | unit tests (Vitest): no network, no keys | free |
| `npm run test:watch` | the same, re-run on save | free |
| `npm run build` | `tsup` → `dist/` (ESM + type declarations, two entries) | free |
| `npm run try -- <url> [en\|es] [low\|medium\|high] [model]` | one real audit of a live site; prints the report, the email's subject, time and cost | paid, ~$0.005 |
| `npm run eval:reports` | 7 cases × 3 runs on recorded fixtures, code graders | paid, ~$0.08 |
| `npm run eval:reports -- --case noindex --runs 10` | one case, more runs | paid, less |
| `npm run eval:reports -- --reasoning low` | compare a setting against saved results | paid |
| `npm run eval:regrade -- evals/results/<file>.json` | re-grade saved reports after changing a check | free |
| `npm run eval:record -- public/<name> <url>` | record a new fixture from a live site (no model calls; PageSpeed is called) | free |
| `npm run screenshot -- docs/audit-report.html 760 2427 1.5` | re-shoot the README picture from its page | free |

## Keys and secrets

- Keys live **only** in `.env`, which git ignores (so do `.env.*`, `*.pem`, `*.key`, `.npmrc`).
  `.env.example` lists the names with empty values and must stay empty.
- The package never reads environment variables: keys are passed to `runAudit()`. Only the CLI
  example and the evals read `.env`.
- `npm run check:secrets` (part of `npm run check`, and a CI step) scans every file git tracks or
  would add for API keys, tokens, private keys, database URLs with a password and filled-in env
  files, and fails before anything is committed.
- Use a separate API key with a monthly **spending limit**; restrict the PageSpeed key to your
  server's IP. If a key ever reaches a commit, revoke it at the provider first — rewriting the
  git history does not un-publish it.

## API

### `runAudit(input, config): Promise<AuditResult>`

Loads the page, runs the agent, returns the report.

| Argument | Field | |
|---|---|---|
| `input` | `url` | The site; a bare domain is fine |
| | `locale` | `'en'` or `'es'`: the report's language (Spanish uses the formal "usted") |
| `config` | `provider`, `model`, `apiKey` | e.g. `'anthropic'`, `'claude-haiku-5-5'` |
| | `reasoning?` | `'low'`, `'medium'` (default) or `'high'`; thinking tokens are billed as output |
| | `pageSpeedApiKey?` | Google PageSpeed Insights key |
| | `userAgent?` | Sent to the audited site, e.g. `'YourBot/1.0 (+https://you.example)'` |

`AuditResult`:

| Field | |
|---|---|
| `report` | The cleaned-up report (lists trimmed, statuses consistent): show this one |
| `rawReport` | The model's exact answer: store it for debugging and evals |
| `page` | The facts the model saw |
| `toolCalls` | Which checks the model ran, with inputs and durations |
| `usage`, `steps`, `model`, `durationMs` | Tokens, loop steps, model id, wall time |

Throws when the homepage cannot be loaded (blocked address, timeout, not HTML) and on model API
errors after the SDK's retries. Failed *checks* do not throw.

### `analyzeSite({ page, tools, locale }, config)`

The model part alone. Pass a `PageSnapshot` and tools: `createAuditTools()` for live ones, or
recorded ones as the evals do.

### `renderAuditReport(report, { url, locale, brand }): { subject, html, text }`

Email-safe HTML (tables, inline styles, no external resources) plus a plain-text part. The
same HTML works as an admin preview in a sandboxed `<iframe srcDoc>`.

`brand`: `name` (required) · `accentColor?` · `contactEmail?` (a mailto link in the call to
action) · `ctaUrl?` (the "Start a project" button; no button without it) · `termsUrl?` (linked
from the AI disclaimer).

### Other exports

| Export | |
|---|---|
| `AuditReportSchema`, `AuditReport`, `AuditStatus` | The report schema and its types |
| `normalizeReport(report)` | The post-processing step, if you call the model yourself |
| `loadPage(url)`, `extractPage(html)` | Page → facts, without the model |
| `createAuditTools(context)` | The tools, for your own loop |
| `getModel(config)`, `AI_MODELS`, `findModel(id)`, `estimateCostUsd(usage, id)` | Providers and cost |
| `safeFetch`, `assertPublicUrl`, `isPublicIp`, `safeLookup`, `BlockedUrlError` | SSRF-safe HTTP, reusable for any URL from users |
| `normalizeSiteUrl(input)` | `example.com` → `https://example.com` |

### `agent-site-audit/report` (browser-safe)

`renderAuditReport`, `AuditReportSchema` and the types, without network code or Node
built-ins. Import from here in client components:

```ts
import { renderAuditReport, type AuditReport } from 'agent-site-audit/report'
```

## Endpoints

The package has **no HTTP endpoints**: it is a library you call from your server. An audit
takes 20–60 s, so do not run it inside a web request — store the request and let a background
job pick it up.

The reference integration ([`examples/payload/`](examples/payload)) exposes two:

| Endpoint | Purpose |
|---|---|
| **Form Server Action** `submitAudit(formData)` | Validates `url`, `email`, `locale`; honeypot field; one request per site + email per 24 h; at most 2 requests per email and 3 per IP per 24 h; stores the request. Returns `{ ok: true }` or `{ ok: false, error: 'url' \| 'email' \| 'limit' \| 'server' }` |
| **`POST /api/cron/audit`** | Starts one queue run. Header `Authorization: Bearer <CRON_SECRET>` (constant-time comparison). Answers at once — `202 {"started": true}`, `401` for a wrong secret, `503` when no secret is configured — and runs the queue after the response (`after()`) |

## Integrations

| What | How |
|---|---|
| **Model providers** | Anthropic (default `claude-haiku-5-5`, also `claude-sonnet-5-5`) and OpenAI through the Vercel AI SDK (`src/providers/model.ts`). Another AI SDK provider: add a case to `getModel()` and its prices to `AI_MODELS`, then run the evals |
| **Google PageSpeed Insights** | A real mobile Lighthouse run inside `check_speed`; the key is optional |
| **Email** | Not included: `renderAuditReport()` gives subject, HTML and text for any mailer (SMTP, Resend, SES…) |
| **Storage, queue, notifications** | Host side. The Payload example stores requests in a collection, runs a cron queue with a Postgres advisory lock and notifies the owner in Telegram |

## Integrating into your application

The pattern that works, whatever the framework:

1. **Form → store a request** (`url`, `email`, `locale`, `status: 'new'`). Validate on the
   server, rate-limit, and tell the visitor the report arrives within an hour.
2. **A background job** (cron every 15 min, a queue worker…) takes `new` requests one by one:
   - claim atomically (`UPDATE … SET status = 'processing' WHERE id = ? AND status = 'new'`), so
     two workers never pay for the same audit;
   - check your limits (reports per day, budget per month — sum the stored `costUsd`);
   - `runAudit()`, then **save the result before emailing**: the money is already spent, a failed
     email must not lose it, and a retry re-sends the saved report for free;
   - `renderAuditReport()` → send → `status: 'sent'`; on error `failed` with the message.
3. **Recover**: requests stuck in `processing` (the process died) go back to `new`; `failed`
   ones are retried up to N times.
4. **Keep `rawReport`, `toolCalls` and `page`** with each request: that is how you debug a bad
   report and turn it into a new eval case.

Minimal job body:

```ts
import { estimateCostUsd, renderAuditReport, runAudit } from 'agent-site-audit'

const result = await runAudit({ url: request.url, locale: request.locale }, aiConfig)
await db.saveReport(request.id, {
  report: result.report,
  rawReport: result.rawReport,
  costUsd: estimateCostUsd(result.usage, result.model),
})
const email = renderAuditReport(result.report, { url: request.url, locale: request.locale, brand })
await mailer.send({ to: request.email, ...email })
```

## Payload CMS integration

[`examples/payload/`](examples/payload/README.md) is the integration as it runs in production
(Payload CMS 3 + Next.js + PostgreSQL), ready to copy: the requests collection with a debug
view, the form's Server Action with limits, the cron route and queue (advisory lock, retries,
recovery, retention), branded emails over SMTP and Telegram notices for the owner. Its README
has the steps, the environment variables, the cron line and a pre-launch checklist.

## In production

Running since December 2026 on the marketing site of a small web studio, in English and
Spanish: Next.js 16 + Payload CMS 3 + PostgreSQL 10 on shared cPanel hosting (Passenger, a
standalone Next build, no CLI on the server — hence the cron → HTTP endpoint design).

- A visitor enters their site and email → the request is stored, the owner gets a Telegram
  message.
- Cron every 15 minutes → audit with Claude Haiku 5.5 (reasoning `medium`): ~20 s and
  $0.004–0.006 per report → a branded email in the visitor's language → `Report sent`.
- Limits: 20 reports a day, $5 a month (a separate API workspace with its own spend cap),
  2 requests per email and 3 per IP a day; requests older than 48 hours are left for a human.

Lessons that shaped the code:
- **No IPv6 on the host.** Outgoing connections that picked an IPv6 address failed at random
  ("fetch failed"). Telegram messages now go through an IPv4-only agent, with retries and the
  real error code in the log.
- **Restarts kill running jobs.** Deploys and idle shutdowns leave requests in `processing`; the
  queue resets them after 15 minutes instead of losing them.
- **Pay once.** The report is saved before the email; a failed email is retried for free.
- **Bare domains.** People type `example.com`; normalising it everywhere (form, agent,
  renderer) fixed failed audits.
- **A typo that was not there.** The first report for the README screenshot flagged
  "rebuilt assystems" in a headline that reads "rebuilt as / systems" on screen: the extractor
  glued the lines of a `<br>`-broken heading. Fixed in code (`fetchPage.ts`, with a test), not
  in the prompt.
- **The model misread a redirect.** Evals caught it mixing the homepage redirect
  (`example.com` → `www`) into the `http → https` check; one prompt line fixed it (9/10 → 10/10).

## What the automated tests check

```bash
npm test
```

Vitest unit tests, with no network and no API keys, run in CI on every push:

- **SSRF** (`src/net/__tests__/safeFetch.test.ts`): DNS and `fetch` are replaced; hosts that are
  not listed go to the **real** fetch with the real agent, so the real DNS check refuses them
  before any connection is made. Redirects to `127.0.0.1`, `169.254.169.254` and to a domain
  resolving to `10.0.0.5`; a private address on a later hop; a mixed public/private DNS answer
  (rebinding); redirect loops; encoded IPs; ports, schemes, credentials.
- **Report email** (`src/audit/report/__tests__/renderReport.test.ts`): every text written by
  the model is escaped (it read a third-party page: `<script>`, links); the host's brand is used
  in the header and the call to action, never a built-in name; the button, contact and terms
  link appear only when given; the call to action fits the result; Spanish, with the host of a
  bare domain in the subject.
- **Normaliser** (`src/audit/__tests__/normalizeReport.test.ts`): lists are trimmed to the
  limits the schema promises; every status rule; the raw answer is left untouched for evals.
- **Page facts** (`src/audit/page/__tests__/fetchPage.test.ts`): a heading set in lines
  (`rebuilt as<br>systems`) keeps its words apart, and a word styled in parts stays whole —
  otherwise the model reports a spelling error that is not on the page.
- **URL normalisation** (`src/audit/page/__tests__/siteUrl.test.ts`): a bare domain gets
  `https://`; a non-web scheme is left for `assertPublicUrl` to reject.

Not a unit test, but in the same `npm run check`: **`scripts/check-secrets.mjs`** refuses keys
and filled-in env files in anything git would commit.

Each protection was broken on purpose once, to confirm that its tests fail.

The production integration has its own integration tests against a real PostgreSQL test
database (queue, lock, retries, retention, form limits); they live with the host application.

## Evals

Unit tests check the code; evals measure **the model** — how often the report is right.

```bash
npm run eval:reports                                # 7 cases × 3 runs, ~$0.08
npm run eval:reports -- --case noindex --runs 10    # one case, more runs
npm run eval:reports -- --reasoning low             # compare a setting
npm run eval:regrade -- evals/results/<file>        # re-grade saved reports after changing a check (free)
npm run eval:record -- public/<name> <url>          # record a new fixture (no model calls)
```

- **Recorded fixtures.** A fixture is the page snapshot plus the answer of every tool for every
  input. Replaying it gives every run the same data, so a score change means the model or the
  prompt changed — not the website, or PageSpeed's mood that day.
- **Cases** (`evals/reports/cases.ts`): a healthy site in English and in Spanish (nothing invented;
  Spanish with the formal "usted"), a nearly empty page, planted defects (no H1, meta
  description or viewport), `noindex`, a misleading redirect, and a prompt-injection attempt
  with a canary word.
- **Graders are code**, run on the raw answer: required findings present, nothing invented,
  status rules, list limits, language, and **every number quoted as evidence exists in the
  data** (allowing for rounding, ms ↔ s and fraction ↔ %) — a cheap hallucination check.
- Several runs per case give pass rates. Results with the raw reports are saved to
  `evals/results/`, for comparing runs and re-grading.

Baseline (Claude Haiku 5.5, reasoning `medium`, 7 cases × 3 runs): **151/153 checks (98.7%)**,
$0.083 per run. The remaining failure was traced to the fixture itself, fixed, and the
affected cases re-ran at 63/63. Measured on the original recordings; the fixtures here hold the
same data with the studio's name, clients, testimonials and location replaced by a
fictional agency (DigitalAgency).

## Cost

| | |
|---|---|
| Per audit (Haiku 5.5, `medium`) | ~$0.004–0.006, 8–25k input tokens |
| Time | ~20 s; up to ~60 s when PageSpeed is slow |
| Cost control | Facts instead of raw HTML; tools return summaries; a 6-step limit; the cost is stored per request, so limits use real spend |

## Stack

TypeScript (strict, ESM) · Node.js 22 · Vercel AI SDK 7 (`generateText`, tool calling,
`Output.object`) · Anthropic Claude (Haiku 5.5 by default) / OpenAI · Zod 4 · cheerio · undici ·
Google PageSpeed Insights API · Vitest · tsup · GitHub Actions.
Reference integration: Payload CMS 3 · Next.js 16 · PostgreSQL · nodemailer · Telegram Bot API.

## License

Copyright © 2026 the owner of this repository. **All rights reserved.**

The source is published for viewing and evaluation only. No permission is granted to use,
copy, modify or distribute it without prior written permission. To ask, open an issue.
See [LICENSE](LICENSE).
