// Runs one Test Manager test set with the UiPath CLI against one deployed version of the app,
// waits for it, and writes the results for the pull request comment, job summary and issue.
// Usage: node .github/uipath/run-testset.mjs <TEST-SET-KEY> <out-dir>
// Needs: `uip login` already done.
// Env:   APP_URL       URL of the deployed version; passed to the test cases as the in_AppUrl parameter
//        TM_BASE_URL   e.g. https://cloud.uipath.com/<org>/<tenant>/testmanager_   (for links)
//        MAX_WAIT_MINUTES (default 30)
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const [key, outDir = 'tm-results'] = process.argv.slice(2);
const project = key.split(':')[0];
const appUrl = process.env.APP_URL || '';
const tmBase = (process.env.TM_BASE_URL || '').replace(/\/$/, '');
const maxWait = Number(process.env.MAX_WAIT_MINUTES || 30) * 60_000;
mkdirSync(outDir, { recursive: true });

// Runs uip and returns the Data of its JSON envelope (the CLI may print other lines around it).
function uip(args, { allowFail = false } = {}) {
  let out;
  try {
    out = execFileSync(process.platform === 'win32' ? 'uip.cmd' : 'uip', [...args, '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  } catch (e) { out = (e.stdout || '') + ''; }
  const start = out.indexOf('{'), end = out.lastIndexOf('}');
  if (start < 0) throw new Error(`uip ${args.join(' ')} returned no JSON:\n${out}`);
  const env = JSON.parse(out.slice(start, end + 1));
  if (env.Result !== 'Success') {
    lastError = `uip ${args.slice(0, 3).join(' ')} failed: ${env.Message || JSON.stringify(env)}`;
    if (!allowFail) throw new Error(lastError);
    return null;
  }
  return env.Data;
}
let lastError = '';
const pick = (o, ...names) => { for (const n of names) for (const k of Object.keys(o || {})) if (k.toLowerCase() === n.toLowerCase()) return o[k]; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FINAL = ['finished', 'passed', 'failed', 'cancelled', 'canceled'];

// 1. Start the test set, passing the URL of this version as the in_AppUrl parameter.
//    Test Manager only passes a value when the test cases declare in_AppUrl as a parameter, and a
//    String value must be a quoted literal ("\"https://...\""); otherwise the CLI drops it silently
//    and the robots test the default URL. Step 3 checks that the URL really reached the robots.
let started = null;
if (appUrl) {
  writeFileSync(`${outDir}/input.json`, JSON.stringify([{ name: 'in_AppUrl', value: JSON.stringify(appUrl) }]));
  started = uip(['tm', 'testsets', 'run', '--test-set-key', key, '--input-path', `${outDir}/input.json`]);
}
started ??= uip(['tm', 'testsets', 'run', '--test-set-key', key]);
const executionId = pick(started, 'ExecutionId', 'Id');
console.log(`▶ ${key} started: execution ${executionId} against ${appUrl || 'the default URL'}`);

// 2. Wait for it to finish.
const r = { key, executionId, status: 'Pending', passed: 0, failed: 0 };
const t0 = Date.now();
for (;;) {
  const stats = uip(['tm', 'executions', 'get-stats', '--execution-id', executionId, '--project-key', project]);
  r.status = pick(stats, 'Status') || 'Pending';
  r.passed = pick(stats, 'Passed') ?? 0; r.failed = pick(stats, 'Failed') ?? 0;
  if (FINAL.includes(String(r.status).toLowerCase())) { r.done = true; break; }
  if (Date.now() - t0 > maxWait) { console.log('⏱ Timed out waiting for Test Cloud'); break; }
  console.log(`⏳ ${key}: ${r.status}`);
  await sleep(20_000);
}

// 3. The result of every test case.
try {
  const logs = uip(['tm', 'executions', 'testcaselogs', 'list', '--execution-id', executionId, '--project-key', project]);
  r.cases = (Array.isArray(logs) ? logs : pick(logs, 'Items') || []).map(l => {
    const tc = pick(l, 'TestCase') || {};
    return {
      key: pick(l, 'TestCaseKey', 'TestCaseObjKey') || pick(tc, 'ObjKey', 'Key') || '',
      name: pick(l, 'TestCaseName') || pick(tc, 'Name') || pick(l, 'Name') || '',
      testCaseId: pick(l, 'TestCaseId') || pick(tc, 'Id') || '',
      logId: pick(l, 'Id') || '',
      defectId: pick(l, 'DefectId') || '',
      result: pick(l, 'Result') || 'None',
      version: pick(l, 'PackageVersion', 'Version') || '',
      info: pick(l, 'Info') || '',
    };
  });
  // Why each failed test failed: the robot error, else the first failed verification.
  for (const c of r.cases.filter(x => x.result === 'Failed')) {
    try { c.failureMessage = JSON.parse(c.info).Title || ''; } catch { c.failureMessage = ''; }
    if (!c.failureMessage && c.logId) {
      const a = uip(['tm', 'testcaselog', 'list-assertions', '--project-key', project, '--test-case-log-id', c.logId], { allowFail: true });
      const bad = (Array.isArray(a) ? a : []).find(x => pick(x, 'Succeeded') === false);
      if (bad) c.failureMessage = [pick(bad, 'Message'), pick(bad, 'Payload')].filter(Boolean).join(': ');
    }
  }
  for (const c of r.cases) delete c.info;
  // The arguments the robots actually received, as Test Manager recorded them on each test case log.
  r.testedUrls = [...new Set((Array.isArray(logs) ? logs : pick(logs, 'Items') || []).map(l => {
    try { return pick(JSON.parse(pick(l, 'InputArguments') || '{}'), 'in_AppUrl') || ''; } catch { return ''; }
  }))];
} catch (e) { r.cases = []; console.log(`Could not read the test case results: ${e.message}`); }
// Check the robots received this version's URL, so a dropped parameter fails the run instead of
// quietly testing another version.
if (appUrl) {
  r.testedUrl = (r.testedUrls || []).find(u => u !== appUrl) ?? (r.testedUrls || [])[0] ?? '';
  r.urlVerified = r.testedUrl === appUrl;
  console.log(r.urlVerified ? `✔ The robots received in_AppUrl = ${appUrl}` : `✖ The robots received ${r.testedUrl || 'no in_AppUrl'}, not ${appUrl}`);
}
r.link = tmBase ? `${tmBase}/${project}/testexecutions/${executionId}` : '';

const failed = r.cases.filter(c => c.result === 'Failed');
const ok = r.done && r.urlVerified !== false && !failed.length && !['cancelled', 'canceled'].includes(String(r.status).toLowerCase()) && r.passed + r.failed > 0;

// 4. Markdown for the pull request comment, job summary and issue.
const icon = c => c.result === 'Passed' ? '✅' : c.result === 'Failed' ? '❌' : '⚪';
let md = `<!-- uipath-test-cloud -->\n### ${ok ? '✅' : '❌'} UiPath Test Cloud: ${r.cases.filter(c => c.result === 'Passed').length} passed, ${failed.length} failed\n\n`;
md += `Tested **${process.env.BRANCH || ''}** (commit \`${(process.env.GITHUB_SHA || '').slice(0, 7)}\`) at ${appUrl || 'the default URL'}\n\n`;
md += `**Test set ${key}**: ${r.status}${r.link ? ` · [open the execution in Test Manager](${r.link})` : ''}\n\n`;
md += `| | Test case | Package version | Result |\n|---|---|---|---|\n`;
for (const c of r.cases) md += `| ${icon(c)} | ${c.key ? c.key + ' ' : ''}${c.name} | ${c.version} | ${c.result} |\n`;
for (const c of failed) if (c.failureMessage) md += `\n- **${c.name}**: ${c.failureMessage}`;
if (failed.some(c => c.failureMessage)) md += '\n';
if (failed.length) md += `\nOpen the execution in Test Manager for the failed step, the error and the screenshot.\n`;
if (r.urlVerified === false) md += `\n⚠️ The robots tested ${r.testedUrl || 'their default URL'} instead of ${appUrl}: the in_AppUrl parameter did not reach them, so these results are not for this version.\n`;
if (r.done && r.passed + r.failed === 0) md += `\n⚠️ The test set finished without results. Check the robot and the test set's package.\n`;

writeFileSync(`${outDir}/results.json`, JSON.stringify({ ok, ...r }, null, 2));
writeFileSync(`${outDir}/results.md`, md);
console.log(md);
process.exit(ok ? 0 : 1);
