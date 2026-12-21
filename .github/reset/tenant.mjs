// Reset demo, UiPath Test Cloud part: Test Manager project and the Maestro folder only.
// node .github/reset/tenant.mjs   (env MODE = dry-run | reset | record-baseline, MAESTRO_FOLDER_KEY)
// Needs `uip login` done. Writes report.tenant.json and appends to the job summary.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const mode = process.env.MODE
const apply = mode === 'reset'
const base = JSON.parse(fs.readFileSync('.github/demo-baseline.json', 'utf8'))
const tm = base.testManager
const report = { mode, changed: [], wouldChange: [], kept: [], cannotFix: [], errors: [] }
const note = what => (apply ? report.changed : report.wouldChange).push(what)

function uip(args) {
  try {
    const out = execFileSync('uip', [...args, '--output', 'json'], { encoding: 'utf8', maxBuffer: 64 << 20, shell: process.platform === 'win32' })
    const j = JSON.parse(out)
    if (j.Result && j.Result !== 'Success') throw new Error(j.Message || out)
    return j.Data
  } catch (e) {
    throw new Error(`uip ${args.slice(0, 3).join(' ')}: ${String(e.stdout || e.message).slice(0, 300)}`)
  }
}
async function step(name, fn) { try { await fn() } catch (e) { report.errors.push(`${name}: ${e.message}`) } }
const rows = d => Array.isArray(d) ? d : (d?.items || d?.Items || d?.value || [])

// 1. Maestro runs still waiting in our folder (their Action Center tasks end with them)
await step('Maestro', () => {
  if (!process.env.MAESTRO_FOLDER_KEY) return report.cannotFix.push('MAESTRO_FOLDER_KEY not set: Maestro runs not checked')
  const live = rows(uip(['maestro', 'flow', 'instances', 'list', '--folder-key', process.env.MAESTRO_FOLDER_KEY, '--status', 'Running', '--status', 'Paused', '--status', 'Pending']))
  for (const i of live) {
    note(`Cancel Maestro run ${i.InstanceId} (${i.Status || i.LatestRunStatus || 'waiting'})`)
    if (apply) uip(['maestro', 'flow', 'instances', 'cancel', i.InstanceId, '--folder-key', process.env.MAESTRO_FOLDER_KEY, '--comment', 'Reset demo'])
  }
  if (!live.length) report.kept.push('No Maestro run waiting')
})

// 2. Open defects in the project
await step('Defects', () => {
  const open = rows(uip(['tm', 'defects', 'list', '--project-key', tm.project])).filter(d => d.Status !== 'Closed')
  for (const d of open) {
    note(`Close defect "${(d.Name || '').slice(0, 70)}"`)
    if (apply) uip(['tm', 'defects', 'update', '--project-key', tm.project, '--defect-id', d.Id, '--status', 'Closed'])
  }
  if (!open.length) report.kept.push('No open defect')
})

// 3. Test cases, test sets and requirements added since the baseline; renamed baseline items
await step('Test cases', () => {
  for (const t of rows(uip(['tm', 'testcases', 'list', '--project-key', tm.project]))) {
    const want = tm.testCases[t.TestCaseKey]
    if (!want) { note(`Delete test case ${t.TestCaseKey} "${t.Name}"`); if (apply) uip(['tm', 'testcases', 'delete', '--project-key', tm.project, '--test-case-key', t.TestCaseKey]) }
    else if (want !== t.Name) report.cannotFix.push(`Test case ${t.TestCaseKey} renamed to "${t.Name}" (baseline "${want}"): rename it back by hand`)
  }
  const have = rows(uip(['tm', 'testcases', 'list', '--project-key', tm.project])).map(t => t.TestCaseKey)
  for (const k of Object.keys(tm.testCases)) if (!have.includes(k) && apply) report.cannotFix.push(`Baseline test case ${k} was deleted: restore it from the Test Manager recycle bin or re-create it`)
})
await step('Test sets', () => {
  for (const s of rows(uip(['tm', 'testsets', 'list', '--project-key', tm.project]))) {
    const want = tm.testSets[s.TestSetKey]
    if (!want) { note(`Delete test set ${s.TestSetKey} "${s.Name}"`); if (apply) uip(['tm', 'testsets', 'delete', '--project-key', tm.project, '--test-set-key', s.TestSetKey]) }
    else if (want !== s.Name) report.cannotFix.push(`Test set ${s.TestSetKey} renamed to "${s.Name}": rename it back by hand`)
  }
})
await step('Requirements', () => {
  for (const r of rows(uip(['tm', 'requirements', 'list', '--project-key', tm.project]))) {
    const want = tm.requirements[r.ObjKey]
    if (!want) { note(`Delete requirement ${r.ObjKey} "${r.Name}"`); if (apply) uip(['tm', 'requirements', 'delete', '--project-key', tm.project, '--requirement-ids', r.Id]) }
    else if (r.Updated && r.Updated > tm.recordedAt) report.cannotFix.push(`Requirement ${r.ObjKey} was edited ${r.Updated.slice(0, 16)}: check its text by hand`)
  }
})

// 4. Test packages published since the baseline (listed, not deleted)
await step('Packages', () => {
  const versions = rows(uip(['or', 'packages', 'versions', base.packages.name])).map(v => v.Version)
  const extra = versions.filter(v => !base.packages.versions.includes(v))
  for (const v of extra) report.cannotFix.push(`Package ${base.packages.name} ${v} was published after the baseline: delete it in Orchestrator if it is a demo build`)
})

fs.writeFileSync('report.tenant.json', JSON.stringify(report, null, 2))
const list = (h, xs) => xs.length ? `\n**${h}** (${xs.length})\n${xs.map(x => `- ${x}`).join('\n')}\n` : ''
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY || '/dev/stdout', `## Reset demo: Test Cloud (${mode})\n`
  + list(apply ? 'Changed' : 'Would change', apply ? report.changed : report.wouldChange)
  + list('Already at baseline', report.kept) + list('Not fixed by the reset', report.cannotFix) + list('Errors', report.errors))
if (report.errors.length) process.exitCode = 1
