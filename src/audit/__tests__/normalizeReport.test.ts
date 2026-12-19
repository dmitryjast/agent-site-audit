import { describe, expect, it } from 'vitest'
import { normalizeReport } from '../runAudit'
import type { AuditReport } from '../analysis/schema'
import { report, section } from './fixtures'

type Finding = AuditReport['sections']['seo']['findings'][number]
const finding = (impact: Finding['impact']): Finding => ({ title: 't', evidence: 'e', fix: 'f', impact })

describe('normalizeReport (the safety net after the model)', () => {
  it('trims lists to the limits promised in the schema', () => {
    const result = normalizeReport(
      report({
        strengths: ['1', '2', '3', '4'],
        topPriorities: ['1', '2', '3', '4', '5'],
        sections: {
          ...report().sections,
          seo: section({ status: 'poor', findings: [1, 2, 3, 4, 5, 6].map(() => finding('high')) }),
        },
      }),
    )
    expect(result.strengths).toHaveLength(3)
    expect(result.topPriorities).toHaveLength(3)
    expect(result.sections.seo.findings).toHaveLength(4)
  })

  it.each([
    ['good', ['medium'], 'needs_work'], // "good" with real problems is not good
    ['good', ['high'], 'needs_work'],
    ['poor', ['low'], 'needs_work'], // "poor" needs a high-impact finding
    ['poor', ['high'], 'poor'],
    ['good', ['low'], 'good'],
    ['unknown', ['high'], 'unknown'], // the model said it could not judge: kept
  ] as const)('%s with %j findings becomes %s', (status, impacts, expected) => {
    const result = normalizeReport(
      report({ sections: { ...report().sections, mobile: section({ status, findings: impacts.map(finding) }) } }),
    )
    expect(result.sections.mobile.status).toBe(expected)
  })

  it('does not change the input (the raw answer is kept for evals)', () => {
    const raw = report({ strengths: ['1', '2', '3', '4'] })
    normalizeReport(raw)
    expect(raw.strengths).toHaveLength(4)
  })
})
