import type { AuditReport } from '../analysis/schema'

type Section = AuditReport['sections']['seo']

export function section(overrides: Partial<Section> = {}): Section {
  return { status: 'good', summary: 'Fine.', findings: [], ...overrides }
}

// A small valid report; tests change only what they check
export function report(overrides: Partial<AuditReport> = {}): AuditReport {
  return {
    summary: 'A local bakery site.',
    strengths: ['Fast on mobile'],
    topPriorities: ['Add a meta description'],
    sections: {
      positioning: section(),
      seo: section(),
      mobile: section(),
      speed: section(),
      conversion: section(),
    },
    ...overrides,
  }
}
