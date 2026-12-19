import { DEFAULT_MODEL, estimateCostUsd, findModel, runAudit, type AuditLocale } from '../../src/index'

// Runs one audit from the terminal and prints the report, the checks the model ran,
// token usage and cost. Costs real money (one model call chain, ~$0.005 on Haiku).
//
//   npm run try -- https://example.com [en|es] [low|medium|high] [model]
//
// In your own project import from 'agent-site-audit' instead of '../../src/index'.
const url = process.argv[2]
const locale: AuditLocale = process.argv[3] === 'es' ? 'es' : 'en'
const reasoning = (['low', 'medium', 'high'] as const).find((level) => level === process.argv[4]) ?? 'medium'
const modelInfo = findModel(process.argv[5] ?? DEFAULT_MODEL)
if (!url) throw new Error('Pass a URL: npm run try -- https://example.com')

const apiKey = modelInfo.provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY
if (!apiKey) throw new Error(`The API key for ${modelInfo.provider} is not set (put it in .env, see .env.example)`)

const { report, rawReport, toolCalls, steps, usage, model, durationMs } = await runAudit(
  { url, locale },
  {
    provider: modelInfo.provider,
    model: modelInfo.id,
    apiKey,
    reasoning,
    pageSpeedApiKey: process.env.PAGESPEED_API_KEY, // optional, raises Google's quota
  },
)

console.dir(report, { depth: null })

// Where the code had to correct the model's statuses
for (const [name, section] of Object.entries(report.sections)) {
  const rawStatus = rawReport.sections[name as keyof typeof report.sections].status
  if (rawStatus !== section.status) console.log(`status fixed in ${name}: ${rawStatus} → ${section.status}`)
}

// Which checks the model decided to run
console.log(`\n${steps} steps, tools called:`)
for (const call of toolCalls) {
  const input = JSON.stringify(call.input)
  console.log(`  ${call.tool}${input === '{}' ? '' : ` ${input}`} — ${call.ms} ms`)
}

console.log({
  model,
  reasoning,
  seconds: (durationMs / 1000).toFixed(1),
  inputTokens: usage.inputTokens ?? 0,
  outputTokens: usage.outputTokens ?? 0,
  reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
  costUSD: estimateCostUsd(usage, model).toFixed(5),
})
