import { z } from 'zod'

// The audit report the model must return. The same schema is used three ways:
// 1. sent to the model as JSON Schema — every .describe() is an instruction for that field;
// 2. validates the model's answer;
// 3. gives the TypeScript type (AuditReport).
//
// Limits ("up to 3") live in descriptions, not in .max(): a hard limit would fail the whole
// report over one extra item. The code trims lists after validation instead.
//
// The model only writes judgements. Everything the code already knows (URL, date, language,
// model, overall score, the note about the agency) is added by the code, not generated.

// good / needs_work / poor are shown as green / yellow / red; unknown is grey and means
// "could not be checked", not a quality level.
export const AuditStatusSchema = z
  .enum(['good', 'needs_work', 'poor', 'unknown'])
  .describe(
    'good = no real problems; needs_work = noticeable problems; poor = serious problems that cost visitors or rankings; unknown = the page data is not enough to judge (use it instead of guessing)',
  )

const FindingSchema = z.object({
  title: z.string().describe('The problem in one short line'),
  evidence: z
    .string()
    .describe('The exact fact from the page data that proves the problem, e.g. "h1Count is 0"'),
  fix: z.string().describe('What to change, concretely, in 1–2 sentences'),
  impact: z.enum(['high', 'medium', 'low']).describe('How much fixing it helps visitors or rankings'),
})

const SectionSchema = z.object({
  status: AuditStatusSchema,
  summary: z.string().describe('One or two sentences about this area'),
  findings: z
    .array(FindingSchema)
    .describe('0 to 4 problems, most important first. Empty when nothing is wrong'),
})

export const AuditReportSchema = z.object({
  summary: z
    .string()
    .describe('2–3 sentences: what the site is, who it is for, and its main weakness'),
  strengths: z
    .array(z.string())
    .describe(
      'Up to 3 things the site really does well, each backed by a fact from the page data. Empty if there is nothing to praise — never invent praise',
    ),
  sections: z.object({
    positioning: SectionSchema.describe(
      'Is it clear in the first screen what the business does, for whom, and why choose it',
    ),
    seo: SectionSchema.describe(
      'Title, meta description, H1 and heading structure, canonical, structured data, hreflang, image alt texts, robots.txt, sitemap, HTTPS and certificate',
    ),
    mobile: SectionSchema.describe('Mobile readiness as far as the page data shows (viewport and similar)'),
    speed: SectionSchema.describe(
      'Measured mobile speed from check_speed (score, LCP, CLS, TBT, biggest savings); page weight as supporting facts. Preliminary only when speed could not be measured',
    ),
    conversion: SectionSchema.describe(
      'Does the page answer what a buyer asks: prices, cases or reviews, clear contacts (phone, email, WhatsApp), forms, and trust signals such as privacy, cookies and legal notice links',
    ),
  }),
  topPriorities: z
    .array(z.string())
    .describe('Up to 3 actions with the biggest impact, most important first'),
})

export type AuditStatus = z.infer<typeof AuditStatusSchema>
export type AuditReport = z.infer<typeof AuditReportSchema>
