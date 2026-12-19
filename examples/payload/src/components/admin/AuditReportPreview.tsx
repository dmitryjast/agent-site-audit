'use client'

import { useFormFields } from '@payloadcms/ui'
import { renderAuditReport, type AuditReport } from 'agent-site-audit/report' // browser-safe entry
import { reportBrand, reportLinks } from '@/ai/adapters/payload/audit/brand'

// Admin preview of an audit report: the exact HTML the client received by email,
// in a sandboxed iframe (no scripts, isolated from the admin's styles).
// Registered in the collection as a `ui` field: '/components/admin/AuditReportPreview#AuditReportPreview'.
export function AuditReportPreview() {
  const report = useFormFields(([fields]) => fields.report?.value) as AuditReport | null | undefined
  const url = useFormFields(([fields]) => fields.url?.value) as string | undefined
  const locale = useFormFields(([fields]) => fields.locale?.value) as 'en' | 'es' | undefined

  if (!report?.sections) {
    return <p style={{ color: 'var(--theme-elevation-500)' }}>No report yet.</p>
  }

  const { subject, html } = renderAuditReport(report, {
    url: url ?? '',
    locale: locale ?? 'en',
    brand: { ...reportBrand, ...reportLinks },
  })

  return (
    <div style={{ marginBottom: 24 }}>
      <p style={{ margin: '0 0 8px', color: 'var(--theme-elevation-600)' }}>
        Subject: <strong>{subject}</strong>
      </p>
      <iframe
        title="Audit report preview"
        srcDoc={html}
        sandbox=""
        style={{ width: '100%', height: '80vh', border: '1px solid var(--theme-elevation-150)', background: '#fff' }}
      />
    </div>
  )
}
