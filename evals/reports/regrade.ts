import { readFileSync } from 'node:fs'
import { CASES } from './cases'
import { grade } from './graders'

// Grades the reports saved by an earlier eval run again, with the current checks.
// Free (no model calls): use it after changing a check, to see whether the check or the
// model was wrong. Usage: npm run eval:regrade -- evals/results/<file>.json
const file = process.argv[2]
if (!file) throw new Error('Pass a results file')
const saved = JSON.parse(readFileSync(file, 'utf8')) as {
  results: { case: string; run: number; report?: Parameters<typeof grade>[1] }[]
}

for (const result of saved.results) {
  const evalCase = CASES.find((item) => item.name === result.case)
  if (!evalCase || !result.report) continue
  const failed = grade(evalCase, result.report, { page: evalCase.fixture.page, tools: evalCase.fixture.tools }).filter(
    (check) => !check.pass,
  )
  console.log(`${failed.length ? '✗' : '✓'} ${result.case} #${result.run}`)
  for (const check of failed) console.log(`    ${check.name}: ${check.detail ?? ''}`)
}
