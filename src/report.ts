// Browser-safe entry point: agent-site-audit/report
//
// Only the report renderer, the schema and types: no network, no Node built-ins. Import
// from here in client code (e.g. an admin preview component); the main entry point pulls
// in undici and node:dns/node:tls, which a browser bundle cannot contain.
export { renderAuditReport } from './audit/report/renderReport'
export type { RenderOptions, RenderedReport, ReportBrand } from './audit/report/renderReport'
export { AuditReportSchema, AuditStatusSchema } from './audit/analysis/schema'
export type { AuditReport, AuditStatus } from './audit/analysis/schema'
export type { AuditLocale } from './audit/analysis/prompt'
export { normalizeSiteUrl } from './audit/page/siteUrl'
