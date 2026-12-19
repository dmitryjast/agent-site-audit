import { generateText, isStepCount, Output, type LanguageModelUsage } from 'ai'
import { getModel, type AiConfig } from '../providers/model'
import { loadPage, type PageSnapshot } from './page/fetchPage'
import { AUDIT_INSTRUCTIONS, buildAuditPrompt, type AuditLocale } from './analysis/prompt'
import { AuditReportSchema, type AuditReport, type AuditStatus } from './analysis/schema'
import { normalizeSiteUrl } from './page/siteUrl'
import { createAuditTools } from './tools/tools'

export type AuditInput = {
  url: string
  locale: AuditLocale
}

export type ReasoningLevel = 'low' | 'medium' | 'high'

export type AuditConfig = AiConfig & {
  // How much the model thinks before answering. Thinking tokens are billed as output.
  // Default medium: on test sites low broke prompt rules (duplicates, self-contradictions)
  // for ~2x lower cost. Evals confirm or change this.
  reasoning?: ReasoningLevel
  userAgent?: string // sent with every request to the audited site, e.g. 'YourBot/1.0 (+https://you.example)'
  pageSpeedApiKey?: string // Google PageSpeed Insights; without it the speed check fails
}

export type ToolCallLog = { tool: string; input: unknown; ms: number }

export type AuditResult = {
  report: AuditReport // cleaned up: lists trimmed, statuses consistent — what the client sees
  rawReport: AuditReport // exactly what the model returned — what evals measure
  page: PageSnapshot // kept with the report: shows what the model actually saw
  toolCalls: ToolCallLog[] // which checks the model chose to run, in order
  steps: number
  usage: LanguageModelUsage // summed over all steps
  model: string
  durationMs: number
}

// Limits promised in the schema descriptions; enforced here instead of failing validation.
const MAX_FINDINGS_PER_SECTION = 4
const MAX_STRENGTHS = 3
const MAX_PRIORITIES = 3

// Step budget: up to 5 rounds of tool calls (the model may run several tools in parallel
// in one round) + 1 step for the final structured report. Each step re-sends the whole
// conversation, so every extra step costs input tokens.
const MAX_STEPS = 6

// The audit loop: the code loads the homepage; the model reads its facts, decides which
// extra checks to run (tools), and finally returns a report matching AuditReportSchema.
export async function runAudit(input: AuditInput, config: AuditConfig): Promise<AuditResult> {
  const startedAt = Date.now()
  const page = await loadPage(normalizeSiteUrl(input.url), { userAgent: config.userAgent })
  const tools = createAuditTools({
    page,
    pageSpeedApiKey: config.pageSpeedApiKey,
    userAgent: config.userAgent,
  })
  const result = await analyzeSite({ page, tools, locale: input.locale }, config)
  return { ...result, durationMs: Date.now() - startedAt }
}

export type AuditTools = ReturnType<typeof createAuditTools>

// The model's part alone: given the page and the tools, write the report.
// runAudit passes live tools; evals pass the same tools with recorded answers, so every
// run sees exactly the same data and only the model's behaviour varies.
export async function analyzeSite(
  { page, tools, locale }: { page: PageSnapshot; tools: AuditTools; locale: AuditLocale },
  config: AuditConfig,
): Promise<AuditResult> {
  const startedAt = Date.now()
  const toolCalls: ToolCallLog[] = []

  const { output, usage, steps } = await generateText({
    model: getModel(config),
    instructions: AUDIT_INSTRUCTIONS,
    prompt: buildAuditPrompt(page, locale),
    tools,
    stopWhen: isStepCount(MAX_STEPS),
    output: Output.object({ schema: AuditReportSchema }),
    reasoning: config.reasoning ?? 'medium',
    maxRetries: 2, // network errors and rate limits are retried by the SDK
    // Log every tool call with its duration (shown by the script, stored with the audit later)
    onToolExecutionEnd: ({ toolCall, toolExecutionMs }) => {
      toolCalls.push({ tool: toolCall.toolName, input: toolCall.input, ms: Math.round(toolExecutionMs) })
    },
  })

  return {
    report: normalizeReport(output),
    rawReport: output,
    page,
    toolCalls,
    steps: steps.length,
    usage,
    model: config.model,
    durationMs: Date.now() - startedAt,
  }
}

// Makes the report safe to show: trims lists to the promised limits and fixes statuses
// that contradict their own findings. Deterministic, so the same answer always gives the
// same report.
export function normalizeReport(report: AuditReport): AuditReport {
  const sections = Object.fromEntries(
    Object.entries(report.sections).map(([name, section]) => {
      const findings = section.findings.slice(0, MAX_FINDINGS_PER_SECTION)
      return [name, { ...section, findings, status: consistentStatus(section.status, findings) }]
    }),
  ) as AuditReport['sections']

  return {
    ...report,
    strengths: report.strengths.slice(0, MAX_STRENGTHS),
    topPriorities: report.topPriorities.slice(0, MAX_PRIORITIES),
    sections,
  }
}

// Status rules (the same ones the prompt asks for):
// - "good" cannot have high or medium findings;
// - a high finding means at most "needs_work";
// - "poor" needs at least one high finding;
// - "unknown" stays: the model said it could not judge.
function consistentStatus(
  status: AuditStatus,
  findings: AuditReport['sections']['seo']['findings'],
): AuditStatus {
  const hasHigh = findings.some((finding) => finding.impact === 'high')
  const hasMedium = findings.some((finding) => finding.impact === 'medium')

  if (status === 'good' && (hasHigh || hasMedium)) return 'needs_work'
  if (status === 'poor' && !hasHigh) return 'needs_work'
  return status
}
