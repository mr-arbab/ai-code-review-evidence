// Browser UI. All untrusted content is rendered with textContent / text nodes only.
import { DEMO_EVIDENCE, STATUS, parseEvidenceText, inspectEvidence, renderMarkdown, EvidenceError } from './core.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
let current = null;

function section(title, ...kids) { return el('section', 'block', el('h3', null, title), ...kids); }
function list(items, render, empty = 'None.') {
  if (!items.length) return el('p', 'muted', empty);
  const ul = el('ul');
  for (const i of items) {
    const content = render(i);
    ul.append(el('li', null, ...(Array.isArray(content) ? content : [content])));
  }
  return ul;
}
function badge(text, cls) { return el('span', `badge ${cls}`, text); }

function render(r) {
  const root = $('report');
  const cls = r.status === STATUS.COMPLETE ? 'ok' : r.status === STATUS.BLOCKED ? 'bad' : 'warn';
  const c = r.completeness;
  const bar = el('progress'); bar.max = 100; bar.value = c.percent ?? 0;
  const summary = el('div', 'summary',
    badge(r.status, cls),
    el('p', 'big', c.percent === null ? 'Completeness n/a' : `${c.percent}% evidence completeness`),
    bar,
    el('p', 'muted', c.percent === null ? 'No applicable requirements were supplied.' : `${c.supported} of ${c.applicable} applicable requirements supported by supplied evidence. Not a measure of correctness or safety.`),
    el('p', 'muted', `Commit: ${r.commit ?? 'none'}`));
  const claims = section('Claim-by-claim findings', list(r.claims, (x) => [
    badge(x.label, x.classification === 'supported' ? 'ok' : x.classification === 'contradicted' ? 'bad' : 'warn'),
    el('strong', null, ` ${x.id}: ${x.text}`), el('div', 'muted', x.reason + (x.provenance && x.classification === 'supported' ? ` (${x.provenance === 'user-reported' ? 'user-reported, not independently verified' : x.provenance})` : '')),
  ], 'No claims supplied.'));
  const reqs = section('Requirements', list(r.requirements, (x) => [
    badge(x.status, x.status === 'supported' ? 'ok' : x.status === 'contradicted' ? 'bad' : 'warn'),
    el('strong', null, ` ${x.id}${x.mandatory ? ' (mandatory)' : ''}: ${x.text}`), el('div', 'muted', x.reason),
  ], 'No requirements supplied.'));
  const ev = [];
  for (const k of ['tests', 'build', 'browser', 'coverage']) for (const e of r.evidence[k]) ev.push({ k, ...e });
  const t = r.testTotals;
  const testGit = section('Test and Git evidence',
    el('p', null, `Test runs at current commit: ${t.runsAtCurrentCommit} (total ${t.total}, passed ${t.passed}, failed ${t.failed}, skipped ${t.skipped})`),
    list(ev, (e) => `${e.k} ${e.id} [${e.state}, ${e.source}]: ${e.reason}`, 'No test, build, browser or coverage evidence supplied.'),
    r.git ? el('p', null, `Git (${r.git.source}): head ${r.git.head ?? 'n/a'}, branch ${r.git.branch ?? 'n/a'}, base ${r.git.base ?? 'n/a'}, working tree ${r.git.clean === null ? 'unknown' : r.git.clean ? 'clean' : 'dirty'}, ${r.git.changedFileCount} changed file(s).`) : el('p', 'muted', 'No Git metadata supplied.'),
    el('h4', null, 'Review indicators (path-based; not confirmed vulnerabilities)'),
    list(r.reviewIndicators, (i) => `${i.path}: ${i.categories.join(', ')}`),
    el('h4', null, 'Stale evidence'),
    list(r.staleEvidence, (s) => `${s.kind} ${s.id}: recorded for ${s.evidenceCommit}, current ${s.currentCommit}`));
  const blockers = section('Release blockers', list([...r.blockers.map((b) => `[${b.severity}] ${b.id}: ${b.text}`), ...r.flags.map((f) => `Flag: ${f}`)], (x) => x));
  const next = section('Recommended next actions', list(r.nextActions, (x) => x));
  const lim = section('Limitations', list(r.limitations, (x) => x));
  root.replaceChildren(summary, claims, reqs, testGit, blockers, next, lim);
  $('results').hidden = false;
}

function showError(lines) {
  const box = $('error');
  box.replaceChildren(...lines.map((l) => el('div', null, l)));
  box.hidden = false;
}

function run() {
  $('error').hidden = true;
  try {
    current = inspectEvidence(parseEvidenceText($('input').value));
    render(current);
  } catch (e) {
    current = null;
    $('results').hidden = true;
    showError(e instanceof EvidenceError ? e.errors : ['Unexpected error while inspecting the input.']);
  }
}

async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = el('textarea'); t.value = text; document.body.append(t); t.select();
    try { document.execCommand('copy'); } catch { /* ignore */ }
    t.remove();
  }
  const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = old; }, 1200);
}
function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const md = () => renderMarkdown(current);
const js = () => JSON.stringify(current, null, 2) + '\n';

$('demo').addEventListener('click', () => { $('input').value = JSON.stringify(DEMO_EVIDENCE, null, 2); run(); });
$('inspect').addEventListener('click', run);
$('clear').addEventListener('click', () => { $('input').value = ''; $('error').hidden = true; $('results').hidden = true; current = null; });
$('copy-md').addEventListener('click', (e) => current && copy(md(), e.currentTarget));
$('copy-json').addEventListener('click', (e) => current && copy(js(), e.currentTarget));
$('dl-md').addEventListener('click', () => current && download('review-evidence-report.md', 'text/markdown', md()));
$('dl-json').addEventListener('click', () => current && download('review-evidence-report.json', 'application/json', js()));
