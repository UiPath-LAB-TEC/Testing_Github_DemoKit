// Reset demo, GitHub part. Run by actions/github-script in .github/workflows/reset-demo.yml.
// Puts the repository back to .github/demo-baseline.json + tags baseline/*. Mode: dry-run | reset | record-baseline.
// Returns nothing; writes report.github.json and the job summary. Git pushes are done by the workflow's shell steps
// from the plan this script writes (plan.json), so the push can use a deploy key that bypasses branch protection.
const fs = require('fs')

module.exports = async ({ github, context, core }) => {
  const mode = process.env.MODE
  const apply = mode === 'reset'
  const { owner, repo } = context.repo
  const base = JSON.parse(fs.readFileSync('.github/demo-baseline.json', 'utf8'))
  const keepBranches = Object.keys(base.branches)
  const slug = b => b.replace(/\//g, '-')
  const report = { mode, changed: [], wouldChange: [], kept: [], cannotFix: [] }
  const note = (what) => (apply ? report.changed : report.wouldChange).push(what)
  const plan = { branches: {}, deleteRefs: [], pages: [] }

  const all = (fn, args) => github.paginate(fn, { owner, repo, per_page: 100, ...args })

  // Baseline commits ----------------------------------------------------------------------------------------
  const branches = await all(github.rest.repos.listBranches)
  const heads = Object.fromEntries(branches.map(b => [b.name, b.commit.sha]))
  const tags = await all(github.rest.repos.listTags)
  const tagSha = Object.fromEntries(tags.map(t => [t.name, t.commit.sha]))

  for (const b of keepBranches) {
    let target
    if (mode === 'record-baseline') {
      const pin = base.branches[b].pin
      target = pin ? (await github.rest.repos.getCommit({ owner, repo, ref: pin })).data.sha : heads[b]
      if (!target) throw new Error(`Baseline branch ${b} does not exist and has no pin`)
      if (tagSha[`baseline/${slug(b)}`] !== target) report.changed.push(`Record baseline/${slug(b)} = ${target.slice(0, 7)}`)
    } else {
      target = tagSha[`baseline/${slug(b)}`]
      if (!target) throw new Error(`No baseline recorded for ${b}: run the workflow once with mode record-baseline`)
    }
    plan.branches[b] = target
    plan.pages.push({ branch: b, slug: slug(b), sha: target })
    if (heads[b] !== target) note(`Branch ${b}: ${heads[b] ? heads[b].slice(0, 7) : '(deleted)'} -> ${target.slice(0, 7)}`)
    else report.kept.push(`Branch ${b} at ${target.slice(0, 7)}`)
  }

  // Pull requests -------------------------------------------------------------------------------------------
  const prs = await all(github.rest.pulls.list, { state: 'open' })
  for (const pr of prs) {
    note(`Close PR #${pr.number} "${pr.title}" (${pr.head.label})`)
    if (pr.head.repo && pr.head.repo.full_name !== `${owner}/${repo}`) report.cannotFix.push(`PR #${pr.number} comes from fork ${pr.head.repo.full_name}: closed, the fork itself stays`)
    if (apply) {
      await github.rest.issues.createComment({ owner, repo, issue_number: pr.number, body: 'Closed by Reset demo.' })
      await github.rest.pulls.update({ owner, repo, pull_number: pr.number, state: 'closed' })
    }
  }

  // Branches not in the baseline (pushed by the shell step) ---------------------------------------------------
  for (const b of branches.map(b => b.name)) {
    if (keepBranches.includes(b) || b === base.pagesBranch) continue
    note(`Delete branch ${b}`)
    plan.deleteRefs.push(`refs/heads/${b}`)
  }

  // Issues ---------------------------------------------------------------------------------------------------
  const issues = (await all(github.rest.issues.listForRepo, { state: 'open' })).filter(i => !i.pull_request)
  for (const i of issues) {
    if (base.issues.includes(i.number)) { report.kept.push(`Issue #${i.number}`); continue }
    note(`Close issue #${i.number} "${i.title}"`)
    if (apply) await github.rest.issues.update({ owner, repo, issue_number: i.number, state: 'closed', state_reason: 'not_planned' })
  }
  for (const n of base.issues) {
    const { data: i } = await github.rest.issues.get({ owner, repo, issue_number: n })
    if (i.state !== 'open') {
      note(`Reopen kept issue #${n}`)
      if (apply) await github.rest.issues.update({ owner, repo, issue_number: n, state: 'open' })
    }
    if (i.updated_at > base.testManager.recordedAt && i.comments) report.cannotFix.push(`Kept issue #${n} has comments or edits since the baseline: check it by hand`)
  }

  // Releases and tags ------------------------------------------------------------------------------------------
  const keepTag = t => base.tags.includes(t) || t.startsWith('baseline/')
  for (const r of await all(github.rest.repos.listReleases)) {
    if (keepTag(r.tag_name)) continue
    note(`Delete release "${r.name || r.tag_name}"`)
    if (apply) await github.rest.repos.deleteRelease({ owner, repo, release_id: r.id })
  }
  for (const t of tags.map(t => t.name)) {
    if (keepTag(t)) continue
    note(`Delete tag ${t}`)
    plan.deleteRefs.push(`refs/tags/${t}`)
  }

  report.cannotFix.push('Forks, local clones (Studio) and repository settings changed by an admin are outside the reset')
  fs.writeFileSync('plan.json', JSON.stringify(plan, null, 2))
  fs.writeFileSync('report.github.json', JSON.stringify(report, null, 2))

  const list = (h, xs) => xs.length ? `\n**${h}** (${xs.length})\n${xs.map(x => `- ${x}`).join('\n')}\n` : ''
  await core.summary.addRaw(`## Reset demo: GitHub (${mode})\n`
    + list(apply || mode === 'record-baseline' ? 'Changed' : 'Would change', apply || mode === 'record-baseline' ? report.changed : report.wouldChange)
    + list('Already at baseline', report.kept) + list('Not fixed by the reset', report.cannotFix)
    + '\nGitHub Pages is rebuilt from the baseline commits of the kept branches.\n').write()
}
