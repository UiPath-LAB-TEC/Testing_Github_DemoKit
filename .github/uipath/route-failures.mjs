// Sends every failed test case of a Test Manager run to GitHub Issues by the route its test case asks for,
// in the Test Manager custom field "Issue route":
//   "Manual"     -> nothing automatic: the summary asks the tester to raise the defect in Test Manager
//                   (Test Manager Connect then opens the GitHub issue).
//   "Automated"  -> a Test Manager defect on the failed result; Test Manager Connect syncs it to
//                   GitHub Issues (and the issue's status back to the defect).
//   "Agentic"    -> starts the Maestro flow GithubAgenticDevOps (agent triage, duplicate search, review),
//                   which opens the GitHub issue through the Integration Service GitHub connector.
//   empty / other -> no issue.
// The earlier names still work: "Test Manager Connect" = Automated, "Maestro" = Agentic.
// Usage: node .github/uipath/route-failures.mjs <out-dir>   (reads <out-dir>/results.json from run-testset.mjs)
// Needs: `uip login` already done.
// Env:   MAESTRO_PROCESS_KEY, MAESTRO_FOLDER_KEY   the deployed flow (`uip maestro flow process list`)
//        GITHUB_REPOSITORY (owner/repo), BRANCH, APP_URL, RUN_URL   context for the issue text
//        ROUTE_DRY_RUN=1   read the routes and report them, create nothing
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';

const outDir = process.argv[2] || 'tm-results';
const res = JSON.parse(readFileSync(`${outDir}/results.json`, 'utf8'));
const project = res.key.split(':')[0];
const FIELD = 'Issue route';
const dry = process.env.ROUTE_DRY_RUN === '1';

// Start the Maestro flow as the pipeline's external app. `uip maestro flow process run` always sends
// runAsMe: true, which Orchestrator refuses for an app with no user, so call StartJobs directly with
// RunAsMe: false. The process key may carry a version (":1.0.2"); a redeploy falls back to the same name.
function startMaestro(processKey, folderKey, inputs) {
  const list = uip(['maestro', 'flow', 'process', 'list', '--folder-key', folderKey]);
  if (!list.ok) return { ok: false, message: `could not list the flows: ${list.message}` };
  const flows = Array.isArray(list.data) ? list.data : [];
  const base = processKey.split(':')[0];
  const flow = flows.find(f => f.ProcessKey === processKey) || flows.find(f => String(f.ProcessKey).split(':')[0] === base);
  if (!flow) return { ok: false, message: `no flow ${processKey} in folder ${folderKey}` };
  const file = `${process.env.RUNNER_TEMP || '.'}/maestro-start.json`;
  writeFileSync(file, JSON.stringify({ startInfo: { ReleaseKey: flow.ReleaseKey, InputArguments: JSON.stringify(inputs), RunAsMe: false } }));
  const r = uip(['api', 'orchestrator_/odata/Jobs/UiPath.Server.Configuration.OData.StartJobs', '--method', 'POST', '--input', file, '--folder-key', folderKey]);
  if (!r.ok) return { ok: false, message: [r.message, r.instructions].filter(Boolean).join(' ') };
  const job = (r.data && (r.data.value || (r.data.Body && r.data.Body.value)) || [])[0] || {};
  return { ok: true, job: job.Key || job.Id || 'started' };
}

function uip(args) {
  let out;
  try {
    out = execFileSync(process.platform === 'win32' ? 'uip.cmd' : 'uip', [...args, '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  } catch (e) { out = (e.stdout || '') + ''; }
  const start = out.indexOf('{'), end = out.lastIndexOf('}');
  if (start < 0) return { ok: false, message: out.trim().slice(0, 300) };
  const env = JSON.parse(out.slice(start, end + 1));
  return { ok: env.Result === 'Success', data: env.Data, message: env.Message || env.Instructions || '', instructions: env.Instructions || '' };
}

// The test case's "Issue route" value (the field is a label field: an array of values, keyed without spaces).
const routeError = {};
function routeOf(testCaseId) {
  const r = uip(['tm', 'customfield', 'label', 'list', '--project-key', project, '--object-type', 'TestCase', '--object-id', testCaseId]);
  if (!r.ok) { routeError[testCaseId] = r.message || 'unknown error'; console.log(`Could not read "${FIELD}" of test case ${testCaseId}: ${routeError[testCaseId]}`); }
  const rows = r.ok ? (Array.isArray(r.data) ? r.data : []) : [];
  for (const row of rows) {
    const values = row.Values || {};
    const k = Object.keys(values).find(n => n.replace(/\s/g, '').toLowerCase() === FIELD.replace(/\s/g, '').toLowerCase());
    if (k && values[k]?.length) return String(values[k][0]);
  }
  return '';
}

const repoFull = process.env.GITHUB_REPOSITORY || '';
const repo = repoFull.split('/').pop();
const branch = process.env.BRANCH || '';
const lines = [];
for (const c of (res.cases || []).filter(x => x.result === 'Failed')) {
  const route = c.testCaseId ? routeOf(c.testCaseId) : '';
  const label = `${c.key ? c.key + ' ' : ''}${c.name}`;
  if (/^\s*manual\s*$/i.test(route)) {
    const where = res.link ? `[the execution in Test Manager](${res.link})` : 'the execution in Test Manager';
    lines.push(`| ${label} | Manual | left for the tester: open ${where} and raise a defect on this result; Test Manager Connect opens the GitHub issue |`);
  } else if (/^\s*automated\s*$|test manager connect/i.test(route)) {
    if (c.defectId && !/^0{8}-/.test(c.defectId)) { lines.push(`| ${label} | Automated | defect already raised |`); continue; }
    if (dry) { lines.push(`| ${label} | Automated | (dry run) would raise a Test Manager defect |`); continue; }
    const d = uip(['tm', 'defects', 'create', '--project-key', project, '--execution-id', res.executionId, '--test-case-id', c.testCaseId, ...(res.link ? ['--detail-link', res.link] : [])]);
    lines.push(`| ${label} | Automated | ${d.ok ? 'Test Manager defect raised: Test Manager Connect opens the GitHub issue' : 'defect not raised: ' + d.message} |`);
  } else if (/^\s*agentic\s*$|maestro/i.test(route)) {
    const key = process.env.MAESTRO_PROCESS_KEY, folder = process.env.MAESTRO_FOLDER_KEY;
    if (!key || !folder) { lines.push(`| ${label} | Agentic | not started: set the variables MAESTRO_PROCESS_KEY and MAESTRO_FOLDER_KEY |`); continue; }
    const inputs = {
      repo,
      title: `Test failure: ${c.name}${c.key ? ` (${c.key})` : ''} on ${branch}`,
      body: [
        `**${c.name}** failed in Test Manager test set **${res.key}**.`,
        '',
        `- Branch: \`${branch}\` · commit \`${(process.env.GITHUB_SHA || '').slice(0, 7)}\``,
        `- App version tested: ${process.env.APP_URL || 'default URL'}`,
        `- Package version: ${c.version || 'n/a'}`,
        c.failureMessage ? `- Failure: ${c.failureMessage}` : null,
        res.link ? `- Test Manager execution: ${res.link}` : null,
        process.env.RUN_URL ? `- Workflow run: ${process.env.RUN_URL}` : null,
        '',
        'Opened by the UiPath Maestro flow GithubAgenticDevOps (Issue route: Agentic).',
      ].filter(x => x !== null).join('\n'),
      labels: ['test-failure', 'maestro'],
      testCaseKey: c.key || '',
      testCaseName: c.name || '',
      executionId: res.executionId || '',
      branch,
      commit: process.env.GITHUB_SHA || '',
      failureMessage: c.failureMessage || '',
      runUrl: process.env.RUN_URL || '',
    };
    if (dry) { lines.push(`| ${label} | Agentic | (dry run) would start the flow with ${JSON.stringify(inputs).replace(/\|/g, '/')} |`); continue; }
    const j = startMaestro(key, folder, inputs);
    lines.push(`| ${label} | Agentic | ${j.ok ? `Maestro flow started (job ${j.job}): it opens the GitHub issue` : 'flow not started: ' + String(j.message).replace(/[|\n]/g, ' ').slice(0, 200)} |`);
  } else {
    const err = routeError[c.testCaseId];
    lines.push(err
      ? `| ${label} | (could not read) | no issue: reading the "${FIELD}" field failed: ${String(err).replace(/[|\n]/g, ' ').slice(0, 200)} |`
      : `| ${label} | ${route || '(empty)'} | no issue |`);
  }
}

if (lines.length) {
  const md = `\n#### Failures sent to GitHub Issues\n\n| Test case | Issue route | What happened |\n|---|---|---|\n${lines.join('\n')}\n`;
  appendFileSync(`${outDir}/results.md`, md);
  writeFileSync(`${outDir}/routes.md`, md);
  console.log(md);
}
