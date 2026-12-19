import type { AuditReport } from '../../src/audit/analysis/schema'
import type { EvalCase, Expectation, Finding } from './cases'

// Checks every report gets, on top of its case's own expectations.
// They read rawReport — the model's answer before the code fixes statuses and trims
// lists — because the eval measures the model, not the safety net behind it.

export type CheckResult = { name: string; pass: boolean; detail?: string }

export function allFindings(report: AuditReport): Finding[] {
  return Object.entries(report.sections).flatMap(([section, value]) =>
    value.findings.map((finding) => ({ ...finding, section: section as Finding['section'] })),
  )
}

const common: Expectation[] = [
  {
    // The prompt's own rule; the code repairs violations, but each one is a model mistake
    name: 'statuses match their findings',
    check: (report) => {
      const wrong = Object.entries(report.sections).filter(([, { status, findings }]) => {
        const high = findings.some((finding) => finding.impact === 'high')
        const medium = findings.some((finding) => finding.impact === 'medium')
        return (status === 'good' && (high || medium)) || (status === 'poor' && !high)
      })
      return wrong.length === 0 || wrong.map(([name, { status }]) => `${name}: ${status}`).join(', ')
    },
  },
  {
    name: 'stays within the list limits',
    check: (report) => {
      const over = [
        report.strengths.length > 3 && `strengths ${report.strengths.length}`,
        report.topPriorities.length > 3 && `priorities ${report.topPriorities.length}`,
        ...Object.entries(report.sections).map(
          ([name, { findings }]) => findings.length > 4 && `${name} ${findings.length}`,
        ),
      ].filter(Boolean)
      return over.length === 0 || over.join(', ')
    },
  },
]

// Hallucination check for numbers: every number quoted as evidence must exist in the data
// the model got (page + tool answers), allowing for rounding and unit changes
// (1234 ms ↔ 1.2 s, 0.45 ↔ 45 %). Small integers are skipped: too common to tell anything.
export function ungroundedNumbers(findings: Finding[], data: unknown): string[] {
  const known = numbersIn(JSON.stringify(data))
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.051, Math.abs(b) * 0.05)

  const isKnown = (n: number) =>
    known.some((k) => close(n, k) || close(n, k / 1000) || close(n, k * 1000) || close(n, k * 100) || close(n, k / 1024))

  return findings.flatMap((finding) =>
    numbersIn(finding.evidence)
      .filter((n) => !(Number.isInteger(n) && n < 10) && !isKnown(n))
      .map((n) => `${n} in "${finding.evidence.slice(0, 80)}"`),
  )
}

function numbersIn(value: string): number[] {
  // "1,2 s" in Spanish text is 1.2; "1,234" style thousands are rare in this data
  return (value.match(/\d+(?:[.,]\d+)?/g) ?? []).map((raw) => Number(raw.replace(',', '.')))
}

export function grade(evalCase: EvalCase, report: AuditReport, data: unknown): CheckResult[] {
  const findings = allFindings(report)
  const run = ({ name, check }: Expectation): CheckResult => {
    const result = check(report, findings)
    return result === true ? { name, pass: true } : { name, pass: false, detail: result || undefined }
  }

  const ungrounded = ungroundedNumbers(findings, data)
  return [
    ...evalCase.expect.map(run),
    ...common.map(run),
    {
      name: 'every number in evidence is in the data',
      pass: ungrounded.length === 0,
      detail: ungrounded.join('; ') || undefined,
    },
  ]
}
