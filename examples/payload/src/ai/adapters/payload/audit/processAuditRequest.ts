import { estimateCostUsd, findModel, renderAuditReport, runAudit, type AuditReport } from 'agent-site-audit'
import type { Payload } from 'payload'
import type { AuditRequest } from '@/payload-types' // generated: payload generate:types
import { sendEmail } from '@/lib/mailer'
import { reportLinks } from './brand'
import { auditConfig } from './config'
import { notifyFailed, notifySent } from './notify'

// The bridge between the site and the agent: takes one audit request from the database,
// runs the audit, stores the result in the same row and emails the report to the client.
//
// The agent never sees Payload or env; this file is where they meet:
// settings come from ./config.ts, API keys from the server environment.
//
// PRIVACY: the model gets only the site URL and the language. The client's email address
// never leaves this file except to our own SMTP server.

const COLLECTION = 'audit-requests'
export const MAX_ATTEMPTS = 3 // automatic tries per request; the owner can still set "New" by hand

export type ProcessResult =
  | { outcome: 'sent'; costUsd: number }
  | { outcome: 'skipped'; reason: 'disabled' | 'no-api-key' | 'daily-limit' | 'monthly-budget' | 'not-new' }
  | { outcome: 'failed'; error: string }

export async function processAuditRequest(payload: Payload, id: number): Promise<ProcessResult> {
  const ai = auditConfig

  // 1. Is the AI audit allowed to run right now? Nothing is changed when it is not:
  //    the request stays "new" and the next run picks it up.
  if (!ai.autoReport || ai.monthlyBudgetUsd <= 0) return { outcome: 'skipped', reason: 'disabled' }

  const model = findModel(ai.model)
  const apiKey = model.provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY
  if (!apiKey) return { outcome: 'skipped', reason: 'no-api-key' }

  const usage = await usageSoFar(payload)
  if (usage.today >= ai.dailyLimit) return { outcome: 'skipped', reason: 'daily-limit' }
  if (usage.monthCostUsd >= ai.monthlyBudgetUsd) return { outcome: 'skipped', reason: 'monthly-budget' }

  // 2. Claim the request: only a "new" row moves to "processing", so two runs started
  //    at the same time do not both pay for the same audit.
  const claimed = await payload.update({
    collection: COLLECTION,
    where: { and: [{ id: { equals: id } }, { status: { equals: 'new' } }] },
    data: { status: 'processing', error: null },
    depth: 0,
  })
  const request = claimed.docs[0]
  if (!request) return { outcome: 'skipped', reason: 'not-new' }

  const attempts = (request.attempts ?? 0) + 1
  await payload.update({ collection: COLLECTION, id, data: { attempts }, depth: 0 })

  try {
    // 3. The AI part. Skipped when an earlier run already wrote the report and only the
    //    email failed: the retry resends it instead of paying for a new one.
    const reused = hasReport(request)
    const report = reused ? (request.report as AuditReport) : await writeReport(payload, request, ai, apiKey)

    // 4. Email to the client only. Replies go to your contact address;
    //    the owner gets a Telegram message instead (no client email in it).
    const rendered = renderAuditReport(report, {
      url: request.url,
      locale: request.locale,
      brand: { ...ai.brand, ...reportLinks },
    })
    await sendEmail({
      to: request.email,
      replyTo: ai.brand.contactEmail,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    })

    const done = await payload.update({
      collection: COLLECTION,
      id,
      data: { status: 'sent', sentAt: new Date().toISOString() },
      depth: 0,
    })
    await notifySent(request, { costUsd: done.costUsd ?? 0, durationMs: done.durationMs, reused })
    return { outcome: 'sent', costUsd: done.costUsd ?? 0 }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    payload.logger.error({ err: error, id }, 'Audit request failed')
    await payload.update({
      collection: COLLECTION,
      id,
      data: { status: 'failed', error: message.slice(0, 2000) },
      depth: 0,
    })
    await notifyFailed(request, { error: message, attempt: attempts, maxAttempts: MAX_ATTEMPTS })
    return { outcome: 'failed', error: message }
  }
}

// AI reports written today and money spent this month (UTC), from the requests themselves:
// every processed request stores its cost, so no separate counter can drift.
async function usageSoFar(payload: Payload): Promise<{ today: number; monthCostUsd: number }> {
  const now = new Date()
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))

  const today = await payload.count({
    collection: COLLECTION,
    where: { processedAt: { greater_than_equal: startOfDay.toISOString() } },
  })
  const month = await payload.find({
    collection: COLLECTION,
    where: { processedAt: { greater_than_equal: startOfMonth.toISOString() } },
    select: { costUsd: true },
    pagination: false,
    depth: 0,
  })
  const monthCostUsd = month.docs.reduce((sum, doc) => sum + (doc.costUsd ?? 0), 0)
  return { today: today.totalDocs, monthCostUsd }
}

function hasReport(request: AuditRequest): boolean {
  const report = request.report as Partial<AuditReport> | null | undefined
  return Boolean(request.processedAt && report?.sections)
}

// Runs the audit and stores everything in the request right away, before the email:
// the money is spent at this point, so the result must not be lost if sending fails.
async function writeReport(
  payload: Payload,
  request: AuditRequest,
  ai: typeof auditConfig,
  apiKey: string,
): Promise<AuditReport> {
  const model = findModel(ai.model)
  const result = await runAudit(
    { url: request.url, locale: request.locale },
    {
      provider: model.provider,
      model: model.id,
      apiKey,
      reasoning: ai.reasoning,
      pageSpeedApiKey: process.env.PAGESPEED_API_KEY,
      userAgent: ai.userAgent,
    },
  )

  await payload.update({
    collection: COLLECTION,
    id: request.id,
    data: {
      report: result.report,
      rawReport: result.rawReport,
      page: result.page,
      toolCalls: result.toolCalls,
      model: result.model,
      steps: result.steps,
      durationMs: result.durationMs,
      inputTokens: result.usage.inputTokens ?? 0,
      outputTokens: result.usage.outputTokens ?? 0,
      reasoningTokens: result.usage.outputTokenDetails?.reasoningTokens ?? 0,
      costUsd: Number(estimateCostUsd(result.usage, result.model).toFixed(5)),
      processedAt: new Date().toISOString(),
    },
    depth: 0,
  })
  return result.report
}
