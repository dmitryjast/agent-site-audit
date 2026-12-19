import { DEFAULT_MODEL, type ReasoningLevel } from 'agent-site-audit'
import { reportBrand } from './brand'

// Everything the integration needs, in one place. Read from environment variables here;
// in a larger site you can move the non-secret part to a Payload global (an admin tab
// with the on/off switch, the model and the limits) and keep only keys in env.

const number = (value: string | undefined, fallback: number) => (value ? Number(value) : fallback)

export const auditConfig = {
  // Your public site: used in links (admin link in notifications, report call to action)
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? 'https://your-site.example',

  // Master switch: requests are still stored when off, reports are not written
  autoReport: process.env.AUDIT_AUTO_REPORT === 'true',
  model: process.env.AUDIT_MODEL ?? DEFAULT_MODEL,
  reasoning: (process.env.AUDIT_REASONING ?? 'medium') as ReasoningLevel,

  // Cost limits, checked against the costs stored in the requests themselves
  dailyLimit: number(process.env.AUDIT_DAILY_LIMIT, 20), // reports per UTC day
  monthlyBudgetUsd: number(process.env.AUDIT_MONTHLY_BUDGET_USD, 5),

  // Sent with every request to the audited site; name your bot and give a contact URL
  userAgent: process.env.AUDIT_USER_AGENT ?? 'SiteAuditBot/1.0 (+https://your-site.example)',

  // Branding of the report email (the agent itself has none): see ./brand.ts
  brand: reportBrand,
}
