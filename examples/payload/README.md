# Payload CMS 3 + Next.js integration

A complete, production-tested setup for **Payload CMS 3 + Next.js (App Router) + PostgreSQL**.
These files are reference code to copy and adapt
(imports assume the Payload template: `src/`, the `@/` alias and `@payload-config`).

```
examples/payload/
└── src/                                       paths as in your project (`@/` = `src/`)
    ├── ai/adapters/payload/audit/             ← adapter: everything Payload-specific
    │   ├── config.ts                          switch, model, limits, user agent (from env)
    │   ├── brand.ts                           report branding and links
    │   ├── processAuditRequest.ts             one request: limits → audit → save → email
    │   ├── runAuditQueue.ts                   one queue run: lock, cleanup, retries
    │   └── notify.ts                          owner notifications (never the client's email)
    ├── app/
    │   ├── api/cron/audit/route.ts            POST /api/cron/audit
    │   └── audit/actions.ts                   the form's Server Action
    ├── collections/AuditRequests.ts           requests: status, costs, report, debug tabs
    ├── components/admin/AuditReportPreview.tsx  report preview in the admin (optional)
    └── lib/
        ├── mailer.ts                          SMTP via nodemailer
        └── telegram.ts                        Telegram messages to the owner (optional)
```

Not compiled in this repository (it needs your Payload project and its generated
`payload-types.ts`); it imports the agent from `agent-site-audit`.

**1. Install**

```bash
npm install github:<owner>/agent-site-audit#v1.1.0 nodemailer undici
```

**2. Add the collection.** Copy `src/collections/AuditRequests.ts`, add it to `collections` in
`payload.config.ts`, then:

```bash
npx payload generate:types                    # the AuditRequest type used by the adapter
npx payload migrate:create audit_requests     # production databases need a migration
```

The admin then shows every request with its status, attempts, cost and tokens, the report as
the client saw it, and a Debug tab (the raw answer, the checks the model ran, the page facts).

**3. Copy the adapter**: `src/ai/adapters/payload/audit/`, `src/lib/`, the cron route and the form action. Connect your form
to `submitAudit` (fields `url`, `email`, `locale` and a hidden honeypot `company_site`).

**4. Environment variables**

| Variable | |
|---|---|
| `ANTHROPIC_API_KEY` | Model key; a separate workspace with its own spend limit is a good idea |
| `PAGESPEED_API_KEY` | Optional; restrict it to your server's IP and the PageSpeed API |
| `CRON_SECRET` | Random, 32+ bytes: `openssl rand -hex 32` |
| `AUDIT_AUTO_REPORT` | `true` to write reports; requests are stored either way |
| `AUDIT_MODEL`, `AUDIT_REASONING` | Default `claude-haiku-5-5`, `medium` |
| `AUDIT_DAILY_LIMIT`, `AUDIT_MONTHLY_BUDGET_USD` | Default 20 reports a day, $5 a month |
| `AUDIT_USER_AGENT` | Your bot's name with a contact URL |
| `NEXT_PUBLIC_SITE_URL` | Your site, for links |
| `NEXT_PUBLIC_AUDIT_BRAND_NAME`, `NEXT_PUBLIC_AUDIT_BRAND_COLOR`, `NEXT_PUBLIC_AUDIT_CONTACT_EMAIL` | Report branding (public: printed in every email) |
| `SMTP_URL`, `SMTP_FROM` | e.g. `smtps://user:pass@smtp.example.com:465` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional owner notifications |

**5. Schedule the queue**, every 15 minutes:

```bash
# the secret stays out of the crontab and the process list:
# printf 'Authorization: Bearer %s\n' "<CRON_SECRET>" > ~/.audit-cron-header && chmod 600 ~/.audit-cron-header
*/15 * * * * curl -fsS -X POST -H @$HOME/.audit-cron-header https://your-site.example/api/cron/audit > /dev/null
```

Each run takes a Postgres advisory lock (a second run exits at once), deletes requests older
than 12 months, resets requests stuck in `processing` for over 15 minutes, retries `failed` ones
(3 attempts at most), then processes up to 3 `new` requests younger than 48 hours, oldest first,
within a 3-minute budget. When a limit is reached the request waits: the reason goes into its
Error field and the owner is notified once.

**6. Check before going live**

- [ ] Submit the form: the request appears as `New` and the owner notification arrives.
- [ ] After the next cron run: `Processing` → `Report sent`, and the email arrives (check spam).
- [ ] `curl -X POST …/api/cron/audit` without the header answers `401`.
- [ ] Privacy policy: what is stored (URL, email, IP hash, report), for how long (12 months),
      and which processors get what (the model provider gets the site URL and public page
      content, never the email; Google PageSpeed gets the URL).
- [ ] The report says it is AI-generated (built into the template) and links your terms.

## Telegram notices: rules

`src/lib/telegram.ts` and `notify.ts`. Setup: @BotFather → `/newbot` → token; write to the
bot, open `https://api.telegram.org/bot<token>/getUpdates`, copy `message.chat.id`; set
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` on the server (never in the repository).

- Messages go only to the one chat in `TELEGRAM_CHAT_ID`; the site never reads incoming messages.
- Never throws, never blocks the form or the queue; failures are only logged.
- Retries network errors and 429/5xx twice (1 s, 3 s); IPv4 only (shared hosts often have no
  working IPv6).
- The token is never logged (errors carry the status, never the URL).
- **The client's email is never sent**: messages carry the site, the language, the status and an
  admin link; error texts pass through an e-mail filter. HTML parse mode; inserted text is escaped.
- A reached limit is reported once, not on every queue run.
