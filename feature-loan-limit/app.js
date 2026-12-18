// UiBank Loans demo app: sign in, page switching, version badge.
// Demo sign-in (fictitious app, no real accounts): any username, password "Welcome1".
const DEMO_PASSWORD = 'Welcome1';
const views = { '/login': 'login', '/apply': 'apply', '/result': 'result' };

function go(path) { location.hash = '#' + path; }
function signedIn() { return sessionStorage.getItem('uibankUser') !== null; }
function signOut() { sessionStorage.removeItem('uibankUser'); }

function show() {
  let path = location.hash.replace('#', '').split('?')[0] || '/login';
  if (!signedIn()) path = '/login';
  else if (path === '/login') path = '/apply';
  const view = document.getElementById('view-' + (views[path] || 'apply'));
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  view.classList.add('active');
  document.title = view.dataset.title;
  document.body.classList.toggle('signed-out', !signedIn());
  if (path === '/result') renderResult(new URLSearchParams(location.hash.split('?')[1]).get('id'));
}

function setErr(id, bad) { document.getElementById(id + '-err').classList.toggle('show', bad); return bad; }
const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const value = id => document.getElementById(id).value.trim();

// The version badge: version.json holds the app version; the deploy workflow adds the branch and commit.
async function loadVersion() {
  const badge = document.getElementById('appVersion');
  try {
    const v = await (await fetch('version.json', { cache: 'no-store' })).json();
    badge.textContent = 'v' + v.version + (v.branch ? ' · ' + v.branch : '') + (v.commit ? ' · ' + v.commit : '');
    document.body.dataset.version = v.version;
  } catch { badge.textContent = 'version unknown'; }
}

function start() {
  document.getElementById('loginForm').addEventListener('submit', e => {
    e.preventDefault();
    if (setErr('login', !value('username') || value('password') !== DEMO_PASSWORD)) return;
    sessionStorage.setItem('uibankUser', value('username'));
    e.target.reset();
    go('/apply');
  });
  document.getElementById('loanForm').addEventListener('submit', e => {
    e.preventDefault();
    const loan = submitApplication();
    if (!loan) return;
    sessionStorage.setItem('loan-' + loan.id, JSON.stringify(loan));
    e.target.reset();
    go('/result?id=' + loan.id);
  });
  document.querySelectorAll('input, select').forEach(el => el.addEventListener('input', () => {
    const err = document.getElementById(el.id + '-err'); if (err) err.classList.remove('show');
  }));
  window.addEventListener('hashchange', show);
  loadVersion();
  show();
}

function renderResult(id) {
  const loan = JSON.parse(sessionStorage.getItem('loan-' + id) || 'null');
  const status = document.getElementById('loanStatus');
  if (!loan) { status.textContent = 'No application found'; status.className = 'status'; return; }
  status.textContent = loan.approved ? 'Approved' : 'Declined';
  status.className = 'status ' + (loan.approved ? 'approved' : 'declined');
  document.getElementById('resultTable').innerHTML = resultRows(loan)
    .map(([label, val, key]) => `<tr><td>${label}</td><td id="result-${key}">${val}</td></tr>`).join('');
}
