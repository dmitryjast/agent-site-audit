// Public API of agent-site-audit.
//
// Typical use:
//   const result = await runAudit({ url, locale: 'en' }, { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey })
//   const email = renderAuditReport(result.report, { url, locale: 'en', brand: { name: 'Your Studio' } })
//
// The package never reads environment variables and has no framework dependencies:
// keys, limits, storage, queues and email belong to the host application.

// The audit
export { runAudit, analyzeSite, normalizeReport } from './audit/runAudit'
export type { AuditInput, AuditConfig, AuditResult, AuditTools, ReasoningLevel, ToolCallLog } from './audit/runAudit'

// The report: schema (also the type) and the email / preview renderer
export { AuditReportSchema, AuditStatusSchema } from './audit/analysis/schema'
export type { AuditReport, AuditStatus } from './audit/analysis/schema'
export { renderAuditReport } from './audit/report/renderReport'
export type { RenderOptions, RenderedReport, ReportBrand } from './audit/report/renderReport'
export type { AuditLocale } from './audit/analysis/prompt'

// Building blocks, for custom pipelines and evals
export { loadPage, extractPage } from './audit/page/fetchPage'
export type { PageSnapshot } from './audit/page/fetchPage'
export { createAuditTools } from './audit/tools/tools'
export type { AuditToolsContext } from './audit/tools/tools'
export { normalizeSiteUrl } from './audit/page/siteUrl'

// Model providers and pricing
export { getModel } from './providers/model'
export type { AiConfig, AiProvider } from './providers/model'
export { AI_MODELS, DEFAULT_MODEL, findModel, estimateCostUsd } from './providers/pricing'
export type { AiModel, AiModelId } from './providers/pricing'

// SSRF-safe fetching: use it for any URL that comes from outside
export { safeFetch, safeLookup, assertPublicUrl, isPublicIp, BlockedUrlError } from './net/safeFetch'
export type { SafeFetchOptions, SafeFetchResult } from './net/safeFetch'
