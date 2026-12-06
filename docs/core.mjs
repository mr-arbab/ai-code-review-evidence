// PhynixClub — AI Code Review Evidence — shared deterministic engine.
// Runs unchanged in Node 20+ and browsers. No imports, no I/O, no command execution.
export const VERSION = '0.1.0';
export const SCHEMA = 'ai-code-review-evidence/v1';
export const STATUS = { COMPLETE: 'EVIDENCE COMPLETE', REVIEW: 'REVIEW REQUIRED', BLOCKED: 'BLOCKED' };
export const LIMITS = { maxBytes: 1000000, maxDepth: 8, maxArray: 2000, maxString: 4000, maxNodes: 50000 };

const KINDS = ['tests', 'build', 'browser', 'coverage'];
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const COMMIT_RE = /^[0-9a-f]{7,40}$/i;
const LABEL = {
  supported: 'Supported by supplied evidence', unsupported: 'Unsupported',
  contradicted: 'Contradicted', stale: 'Stale', unknown: 'Unknown',
};

export class EvidenceError extends Error {
  constructor(errors) {
    super('Invalid evidence: ' + errors.join('; '));
    this.name = 'EvidenceError';
    this.errors = errors;
  }
}

/* ---------- sanitization (best-effort) ---------- */
const P = '[^\\s"\'`<>)\\]]*';
const REDACTIONS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED_PRIVATE_KEY]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED_CREDENTIAL]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED_CREDENTIAL]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED_CREDENTIAL]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED_CREDENTIAL]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED_CREDENTIAL]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[REDACTED_CREDENTIAL]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[REDACTED_CREDENTIAL]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED_CREDENTIAL]'],
  [/(:\/\/)[^\s/@:]+:[^\s/@]+@/g, '$1[REDACTED_CREDENTIAL]@'],
  [/\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*)(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&]+)/gi, '$1$2[REDACTED]'],
  [new RegExp('(?<![\\w.~-])/(?:Users|home|root|var|private|tmp|opt|etc|mnt|Volumes|srv)/' + P, 'g'), '[REDACTED_PATH]'],
  [new RegExp('\\b[A-Za-z]:\\\\' + P, 'g'), '[REDACTED_PATH]'],
  [new RegExp('(?<![\\w.])~/' + P, 'g'), '[REDACTED_PATH]'],
];

export function sanitizeText(s) {
  if (typeof s !== 'string') return s;
  let out = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  for (const [re, rep] of REDACTIONS) out = out.replace(re, rep);
  return out;
}
export function sanitizeDeep(v) {
  if (typeof v === 'string') return sanitizeText(v);
  if (Array.isArray(v)) return v.map(sanitizeDeep);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = sanitizeDeep(v[k]);
    return o;
  }
  return v;
}

/* ---------- path-based review indicators (not vulnerabilities) ---------- */
const DEP_FILES = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements[^/]*\.txt|pipfile(\.lock)?|poetry\.lock|pyproject\.toml|go\.(mod|sum)|cargo\.(toml|lock)|gemfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|composer\.(json|lock))$/;
const CATEGORY_RULES = [
  ['authentication', /(auth|login|logout|signin|signup|oauth|saml|sso|session|jwt|password|passwd|credential|token)/],
  ['authorization', /(authoriz|permission|policy|policies|rbac|acl|access[-_]?control|(^|[/_.-])roles?([/_.-]|$)|guard)/],
  ['payments', /(payment|billing|checkout|invoice|stripe|paypal|charge|subscription|refund)/],
  ['database-migration', /(migrat|alembic|flyway|liquibase|schema\.(sql|prisma)|\.sql$)/],
  ['dependencies', DEP_FILES],
  ['configuration', /(\.env|(^|[/_.-])config|settings|\.ya?ml$|\.toml$|\.ini$|dockerfile|docker-compose|\.github\/workflows|\.tf$|terraform|nginx|k8s)/],
  ['security', /(secur|crypto|encrypt|cert|\.pem$|\.key$|csp|cors|sanitiz|firewall|secret)/],
];
export function classifyPath(path) {
  const p = String(path).replace(/\\/g, '/').toLowerCase();
  return CATEGORY_RULES.filter(([, re]) => re.test(p)).map(([c]) => c);
}

/* ---------- validation ---------- */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function structural(root) {
  let nodes = 0;
  const walk = (x, d, p) => {
    if (++nodes > LIMITS.maxNodes) return `input has more than ${LIMITS.maxNodes} values`;
    if (d > LIMITS.maxDepth) return `nesting deeper than ${LIMITS.maxDepth} levels at ${p}`;
    if (typeof x === 'string') return x.length > LIMITS.maxString ? `string longer than ${LIMITS.maxString} characters at ${p}` : null;
    if (Array.isArray(x)) {
      if (x.length > LIMITS.maxArray) return `array longer than ${LIMITS.maxArray} items at ${p}`;
      for (let i = 0; i < x.length; i++) { const e = walk(x[i], d + 1, `${p}[${i}]`); if (e) return e; }
    } else if (x && typeof x === 'object') {
      for (const k of Object.keys(x)) {
        if (FORBIDDEN.has(k)) return `forbidden key "${k}" at ${p}`;
        const e = walk(x[k], d + 1, `${p}.${k}`); if (e) return e;
      }
    }
    return null;
  };
  return walk(root, 0, '$');
}

export function parseEvidenceText(text) {
  if (typeof text !== 'string') throw new EvidenceError(['input must be text']);
  if (text.length > LIMITS.maxBytes) throw new EvidenceError([`input exceeds ${LIMITS.maxBytes} characters`]);
  try { return JSON.parse(text.replace(/^﻿/, '')); } catch { throw new EvidenceError(['input is not valid JSON']); }
}

export function validateEvidence(input) {
  if (!isObj(input)) throw new EvidenceError(['root must be a JSON object']);
  const se = structural(input);
  if (se) throw new EvidenceError([se]);
  const errs = [];
  const str = (o, k, p) => { const v = o[k]; if (v == null) return null; if (typeof v !== 'string') { errs.push(`${p}.${k} must be a string`); return null; } return v; };
  const bool = (o, k, p, def) => { const v = o[k]; if (v == null) return def; if (typeof v !== 'boolean') { errs.push(`${p}.${k} must be a boolean`); return def; } return v; };
  const nint = (o, k, p) => { const v = o[k]; if (v == null) return null; if (!Number.isInteger(v) || v < 0) { errs.push(`${p}.${k} must be a non-negative integer`); return null; } return v; };
  const anyint = (o, k, p) => { const v = o[k]; if (v == null) return null; if (!Number.isInteger(v)) { errs.push(`${p}.${k} must be an integer`); return null; } return v; };
  const pct = (o, k, p) => { const v = o[k]; if (v == null) return null; if (typeof v !== 'number' || !(v >= 0 && v <= 100)) { errs.push(`${p}.${k} must be a number from 0 to 100`); return null; } return v; };
  const commit = (o, k, p) => { const v = o[k]; if (v == null) return null; if (typeof v !== 'string' || !COMMIT_RE.test(v)) { errs.push(`${p}.${k} must be a 7-40 character hex commit id`); return null; } return v.toLowerCase(); };
  const oneOf = (o, k, p, vals, def) => { const v = o[k]; if (v == null) return def; if (!vals.includes(v)) { errs.push(`${p}.${k} must be one of: ${vals.join(', ')}`); return def; } return v; };
  const strList = (o, k, p) => { const v = o[k]; if (v == null) return []; if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) { errs.push(`${p}.${k} must be an array of strings`); return []; } return v; };
  const source = (o, p) => oneOf(o, 'source', p, ['user-reported', 'machine-observed'], 'user-reported');
  const list = (key, fn) => {
    const a = input[key];
    if (a == null) return [];
    if (!Array.isArray(a)) { errs.push(`${key} must be an array`); return []; }
    const seen = new Set();
    return a.map((o, i) => {
      const p = `${key}[${i}]`;
      if (!isObj(o)) { errs.push(`${p} must be an object`); return null; }
      const id = o.id == null ? `${key}-${i + 1}` : o.id;
      if (typeof id !== 'string' || !id || id.length > 100) { errs.push(`${p}.id must be a non-empty string`); return null; }
      if (seen.has(id)) errs.push(`${p}.id "${id}" is duplicated`);
      seen.add(id);
      return fn(o, p, id);
    }).filter(Boolean);
  };

  if (input.schema != null && input.schema !== SCHEMA) errs.push(`schema must be "${SCHEMA}"`);
  const out = {
    objective: str(input, 'objective', '$'),
    commit: commit(input, 'commit', '$'),
    git: null,
  };
  if (input.git != null) {
    const g = input.git;
    if (!isObj(g)) errs.push('git must be an object');
    else {
      const uncommitted = strList(g, 'uncommittedFiles', 'git');
      let clean = bool(g, 'clean', 'git', null);
      if (uncommitted.length) clean = false;
      out.git = {
        source: source(g, 'git'), head: commit(g, 'head', 'git'), base: commit(g, 'base', 'git'),
        branch: str(g, 'branch', 'git'), clean, changedFiles: strList(g, 'changedFiles', 'git'), uncommittedFiles: uncommitted,
      };
    }
  }
  out.claims = list('claims', (o, p, id) => {
    const text = str(o, 'text', p);
    if (!text) errs.push(`${p}.text is required`);
    return { id, text: text || '', type: oneOf(o, 'type', p, [...KINDS, 'completion', 'other'], 'other'), evidenceRefs: strList(o, 'evidenceRefs', p) };
  });
  out.tests = list('tests', (o, p, id) => ({
    id, source: source(o, p), commit: commit(o, 'commit', p), exitCode: anyint(o, 'exitCode', p),
    total: nint(o, 'total', p), passed: nint(o, 'passed', p), failed: nint(o, 'failed', p), skipped: nint(o, 'skipped', p),
  }));
  out.build = list('build', (o, p, id) => ({ id, source: source(o, p), commit: commit(o, 'commit', p), exitCode: anyint(o, 'exitCode', p) }));
  out.browser = list('browser', (o, p, id) => ({ id, source: source(o, p), commit: commit(o, 'commit', p), verified: bool(o, 'verified', p, null) }));
  out.coverage = list('coverage', (o, p, id) => ({
    id, source: source(o, p), commit: commit(o, 'commit', p), measured: bool(o, 'measured', p, null),
    percent: pct(o, 'percent', p), threshold: pct(o, 'threshold', p),
  }));
  out.blockers = list('blockers', (o, p, id) => ({
    id, text: str(o, 'text', p) || '', severity: oneOf(o, 'severity', p, ['critical', 'high', 'medium', 'low'], 'critical'), resolved: bool(o, 'resolved', p, false),
  }));
  out.requirements = list('requirements', (o, p, id) => ({
    id, text: str(o, 'text', p) || id, type: oneOf(o, 'type', p, [...KINDS, 'custom'], 'custom'),
    mandatory: bool(o, 'mandatory', p, true), applicable: bool(o, 'applicable', p, true), claimIds: strList(o, 'claimIds', p),
  }));
  if (errs.length) throw new EvidenceError([...new Set(errs)].slice(0, 25).map((e) => e.slice(0, 200)));
  return out;
}

/* ---------- evaluation ---------- */
const short = (c) => (c ? c.slice(0, 7) : 'none');
const same = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
const R = (state, reason, critical = false) => ({ state, reason, critical });

function evalItem(kind, it, cur) {
  if (!it.commit) return R('unknown', 'Evidence is not tied to a commit.');
  if (!cur) return R('unknown', 'No current commit supplied to compare against.');
  if (!same(it.commit, cur)) return R('stale', `Recorded for ${short(it.commit)}; current commit is ${short(cur)}.`);
  if (kind === 'tests') {
    const { exitCode: x, total: t, passed: p, failed: f, skipped: s } = it;
    if (x === null && f === null) return R('unsupported', 'No exit code or failure count supplied.');
    if (f > 0) return R('contradicted', `${f} failed test(s) reported${x === 0 ? ' despite exit code 0' : ''}.`, true);
    if (x !== null && x !== 0) return R('contradicted', `Non-zero exit code ${x}.`, true);
    if (t !== null && p !== null && f !== null && p + f + (s || 0) !== t) return R('contradicted', 'Test counts do not add up (passed + failed + skipped differs from total).');
    if (t === 0 || p === 0 || (t === null && p === null)) return R('unsupported', 'No executed tests reported (zero, all skipped or unknown count).');
    return R('supported', `${p ?? t} test(s) reported passing, exit code ${x ?? 'not supplied'}.`);
  }
  if (kind === 'build') {
    if (it.exitCode === null) return R('unsupported', 'No build exit code supplied.');
    return it.exitCode === 0 ? R('supported', 'Build exit code 0.') : R('contradicted', `Non-zero build exit code ${it.exitCode}.`, true);
  }
  if (kind === 'browser') return it.verified === true ? R('supported', 'Browser verification reported.') : R('unsupported', 'Browser verification not reported as performed.');
  if (it.measured !== true || it.percent === null) return R('unsupported', 'No coverage measurement supplied.');
  if (it.threshold !== null && it.percent < it.threshold) return R('contradicted', `Coverage ${it.percent}% is below threshold ${it.threshold}%.`);
  return R('supported', `Coverage ${it.percent}% reported.`);
}

const ORDER = ['contradicted', 'supported', 'stale', 'unknown', 'unsupported'];
const prov = (m) => {
  const s = [...new Set(m.map((x) => x.source).filter(Boolean))];
  return s.length === 0 ? null : s.length > 1 ? 'mixed' : s[0];
};
function combine(list, none) {
  if (!list.length) return { state: 'unsupported', reason: none, critical: false, provenance: null };
  for (const st of ORDER) {
    const m = list.filter((x) => x.state === st);
    if (m.length) return { state: st, reason: m.slice(0, 3).map((x) => `${x.id}: ${x.reason}`).join('; '), critical: m.some((x) => x.critical), provenance: prov(m) };
  }
}
function combineAll(list, none) {
  if (!list.length) return { state: 'unsupported', reason: none, critical: false, provenance: null };
  for (const st of ['contradicted', 'unsupported', 'stale', 'unknown']) {
    const m = list.filter((x) => x.state === st);
    if (m.length) return { state: st, reason: m.slice(0, 3).map((x) => `${x.id}: ${x.reason}`).join('; '), critical: false, provenance: null };
  }
  return { state: 'supported', reason: `${list.length} linked claim(s) supported.`, critical: false, provenance: prov(list) };
}

export function inspectEvidence(input) {
  const d = validateEvidence(input);
  const cur = d.git?.head || d.commit || null;
  const flags = [];
  if (d.commit && d.git?.head && !same(d.commit, d.git.head)) flags.push(`Declared commit ${short(d.commit)} differs from Git HEAD ${short(d.git.head)}.`);
  if (!cur) flags.push('No commit supplied; evidence cannot be aligned to a commit.');
  if (d.git?.clean === false) flags.push('Working tree is dirty: evidence may not describe uncommitted changes.');

  const items = {};
  for (const k of KINDS) items[k] = d[k].map((it) => ({ id: it.id, kind: k, source: it.source, commit: it.commit, ...evalItem(k, it, cur) }));

  const claimRes = new Map();
  for (const c of d.claims) {
    if (c.type === 'completion') continue;
    let res;
    if (KINDS.includes(c.type)) {
      let list = items[c.type];
      if (c.evidenceRefs.length) list = list.filter((x) => c.evidenceRefs.includes(x.id));
      res = c.evidenceRefs.length && !list.length
        ? { state: 'unknown', reason: 'Referenced evidence ids were not found.', provenance: null }
        : combine(list, `No ${c.type} evidence supplied.`);
    } else {
      const list = KINDS.flatMap((k) => items[k]).filter((x) => c.evidenceRefs.includes(x.id));
      res = list.length ? combine(list) : { state: 'unknown', reason: 'No evidence referenced for this claim.', provenance: null };
    }
    claimRes.set(c.id, { id: c.id, ...res });
  }

  const reqs = d.requirements.map((r) => {
    const base = { id: r.id, text: r.text, type: r.type, mandatory: r.mandatory, applicable: r.applicable };
    if (!r.applicable) return { ...base, status: 'not-applicable', reason: 'Marked not applicable.', provenance: null };
    let res;
    if (KINDS.includes(r.type)) res = combine(items[r.type], `No ${r.type} evidence supplied.`);
    else {
      const linked = r.claimIds.map((id) => {
        const c = d.claims.find((x) => x.id === id);
        if (!c) return { id, state: 'unknown', reason: 'Claim not found.' };
        if (c.type === 'completion') return { id, state: 'unknown', reason: 'Completion claims cannot satisfy requirements.' };
        return claimRes.get(id);
      });
      res = combineAll(linked, 'No claimIds linked to this requirement.');
    }
    return { ...base, status: res.state, reason: res.reason, provenance: res.provenance };
  });
  const applicable = reqs.filter((r) => r.applicable);
  const supported = applicable.filter((r) => r.status === 'supported').length;
  const percent = applicable.length ? Math.round((supported / applicable.length) * 1000) / 10 : null;
  const unmetMandatory = applicable.filter((r) => r.mandatory && r.status !== 'supported');
  const openBlockers = d.blockers.filter((b) => !b.resolved);
  const hardBlockers = openBlockers.filter((b) => b.severity === 'critical' || b.severity === 'high');
  const critical = KINDS.flatMap((k) => items[k]).filter((x) => x.state === 'contradicted' && x.critical);

  for (const c of d.claims) {
    if (c.type !== 'completion') continue;
    let res;
    if (hardBlockers.length) res = { state: 'contradicted', reason: `Open blocker(s): ${hardBlockers.map((b) => b.id).join(', ')}.`, provenance: null };
    else if (!applicable.length) res = { state: 'unsupported', reason: 'No applicable requirements were supplied.', provenance: null };
    else if (unmetMandatory.length) {
      res = { state: unmetMandatory.some((r) => r.status === 'contradicted') ? 'contradicted' : 'unsupported', reason: `Mandatory requirement(s) not supported: ${unmetMandatory.map((r) => r.id).join(', ')}.`, provenance: null };
    } else res = { state: 'supported', reason: 'All mandatory requirements are supported by supplied evidence.', provenance: 'derived' };
    claimRes.set(c.id, { id: c.id, ...res });
  }
  const claims = d.claims.map((c) => {
    const r = claimRes.get(c.id);
    return { id: c.id, text: c.text, type: c.type, classification: r.state, label: LABEL[r.state], provenance: r.provenance, reason: r.reason };
  });

  const stale = KINDS.flatMap((k) => items[k]).filter((x) => x.state === 'stale').map((x) => ({ kind: x.kind, id: x.id, evidenceCommit: short(x.commit), currentCommit: short(cur) }));
  const indicators = d.git
    ? [...new Set([...d.git.changedFiles, ...d.git.uncommittedFiles])].sort().map((path) => ({ path, categories: classifyPath(path) })).filter((x) => x.categories.length)
    : [];

  const covMeasured = items.coverage.some((x) => x.state === 'supported' || (x.state === 'contradicted' && !x.critical));
  const limitations = [
    'Passing tests do not prove code correctness.',
    'Completeness is the share of applicable requirements supported by supplied evidence; it is not a probability of correctness, security or production safety.',
    'All imported evidence is untrusted; this tool executed no commands and did not re-run tests or builds.',
    'Path-based review indicators are prompts for human review, not confirmed vulnerabilities.',
  ];
  const allEv = KINDS.flatMap((k) => items[k]);
  if (allEv.some((x) => x.state === 'supported' && x.source === 'user-reported')) limitations.push('Some supporting evidence is user-reported and not independently verified.');
  if (allEv.some((x) => x.source === 'machine-observed')) limitations.push('Items labeled machine-observed are labels in imported JSON; only the CLI capture command collects Git metadata itself.');
  if (!covMeasured) limitations.push('No coverage measurement supplied; coverage is never inferred from test counts or filenames.');
  if (!d.git) limitations.push('No Git metadata supplied; changed files and working-tree state are unknown.');

  const alignmentOk = flags.length === 0;
  const blockers = [
    ...openBlockers.map((b) => ({ origin: 'declared', id: b.id, severity: b.severity, text: b.text })),
    ...critical.map((x) => ({ origin: 'derived', id: x.id, severity: 'critical', text: `${x.kind} evidence failed: ${x.reason}` })),
  ];
  let status;
  if (critical.length || hardBlockers.length) status = STATUS.BLOCKED;
  else if (applicable.length && supported === applicable.length && claims.every((c) => c.classification === 'supported') && !openBlockers.length && alignmentOk) status = STATUS.COMPLETE;
  else status = STATUS.REVIEW;

  const next = [];
  if (critical.length) next.push('Fix the failing tests or build, re-run them on the current commit and supply new evidence.');
  if (openBlockers.length) next.push(`Resolve or formally accept the ${openBlockers.length} open blocker(s).`);
  if (!applicable.length) next.push('Define release requirements so completeness can be computed.');
  if (stale.length) next.push(`Re-collect ${stale.map((s) => `${s.kind} ${s.id}`).join(', ')} on commit ${short(cur)}.`);
  for (const r of unmetMandatory.filter((r) => r.status === 'unsupported' || r.status === 'unknown')) next.push(`Supply evidence for mandatory requirement ${r.id} (${r.type}): ${r.reason}`);
  if (!covMeasured) next.push('Measure coverage with the project\'s own tooling and supply the percentage; do not infer it from test counts.');
  if (flags.some((f) => f.startsWith('Working tree'))) next.push('Commit or stash changes, then re-collect evidence for a clean tree.');
  if (flags.some((f) => f.startsWith('Declared'))) next.push('Reconcile the declared commit with Git HEAD and re-collect evidence.');
  if (claims.some((c) => c.classification === 'contradicted')) next.push('Correct or retract claims classified as Contradicted.');
  if (indicators.length) next.push(`Have a human reviewer inspect the ${indicators.length} flagged path(s) (${[...new Set(indicators.flatMap((i) => i.categories))].join(', ')}).`);
  if (allEv.some((x) => x.state === 'supported' && x.source === 'user-reported')) next.push('Independently re-run user-reported tests/builds before relying on them.');
  if (!next.length) next.push('No further evidence gaps found in the supplied data; a human review is still recommended.');

  const counted = d.tests.filter((t) => same(t.commit, cur));
  const sum = (k) => counted.reduce((a, t) => a + (t[k] || 0), 0);
  const report = {
    tool: 'ai-code-review-evidence', version: VERSION, status,
    completeness: { supported, applicable: applicable.length, percent },
    objective: d.objective, commit: cur ? short(cur) : null,
    claims, requirements: reqs,
    evidence: Object.fromEntries(KINDS.map((k) => [k, items[k].map((x) => ({ id: x.id, state: x.state, reason: x.reason, source: x.source, commit: x.commit ? short(x.commit) : null }))])),
    testTotals: { runsAtCurrentCommit: counted.length, total: sum('total'), passed: sum('passed'), failed: sum('failed'), skipped: sum('skipped') },
    git: d.git ? {
      source: d.git.source, head: d.git.head ? short(d.git.head) : null, base: d.git.base ? short(d.git.base) : null, branch: d.git.branch,
      clean: d.git.clean, changedFileCount: new Set(d.git.changedFiles).size, uncommittedFileCount: new Set(d.git.uncommittedFiles).size,
    } : null,
    staleEvidence: stale, reviewIndicators: indicators, blockers, flags, limitations, nextActions: next,
  };
  return sanitizeDeep(report);
}

/* ---------- rendering ---------- */
const PROV = {
  'user-reported': 'user-reported, not independently verified', 'machine-observed': 'labeled machine-observed in input, not re-run here',
  mixed: 'mixed sources', derived: 'derived from other evidence',
};
const pctText = (c) => (c.percent === null ? 'n/a (no applicable requirements)' : `${c.percent}% (${c.supported}/${c.applicable} applicable requirements supported by supplied evidence)`);

export function renderText(r) {
  const L = [];
  L.push(`AI Code Review Evidence v${r.version} - PhynixClub`, "Don't trust AI-generated code. Verify it.", '');
  L.push(`Status: ${r.status}`, `Evidence completeness: ${pctText(r.completeness)}`, `Commit: ${r.commit ?? 'none'}`);
  if (r.objective) L.push(`Objective: ${r.objective}`);
  L.push('', 'Claims');
  if (!r.claims.length) L.push('  (none supplied)');
  for (const c of r.claims) L.push(`  [${c.label}] ${c.id}: ${c.text}`, `      ${c.reason}${c.provenance && c.classification === 'supported' ? ` (${PROV[c.provenance]})` : ''}`);
  L.push('', 'Requirements');
  if (!r.requirements.length) L.push('  (none supplied)');
  for (const q of r.requirements) L.push(`  [${q.status}] ${q.id}${q.mandatory ? ' (mandatory)' : ''}: ${q.text}`, `      ${q.reason}`);
  L.push('', 'Test & build evidence', `  Test runs at current commit: ${r.testTotals.runsAtCurrentCommit} (total ${r.testTotals.total}, passed ${r.testTotals.passed}, failed ${r.testTotals.failed}, skipped ${r.testTotals.skipped})`);
  for (const k of KINDS) for (const e of r.evidence[k]) L.push(`  ${k} ${e.id} [${e.state}, ${e.source}]: ${e.reason}`);
  L.push('', 'Git evidence');
  if (!r.git) L.push('  (none supplied)');
  else L.push(`  head ${r.git.head ?? 'n/a'}, branch ${r.git.branch ?? 'n/a'}, base ${r.git.base ?? 'n/a'}, working tree ${r.git.clean === null ? 'unknown' : r.git.clean ? 'clean' : 'dirty'}, ${r.git.changedFileCount} changed file(s), ${r.git.uncommittedFileCount} uncommitted`);
  L.push('', 'Review indicators (path-based; not confirmed vulnerabilities)');
  if (!r.reviewIndicators.length) L.push('  (none)');
  for (const i of r.reviewIndicators) L.push(`  ${i.path}: ${i.categories.join(', ')}`);
  L.push('', 'Stale evidence');
  if (!r.staleEvidence.length) L.push('  (none)');
  for (const s of r.staleEvidence) L.push(`  ${s.kind} ${s.id}: recorded for ${s.evidenceCommit}, current ${s.currentCommit}`);
  L.push('', 'Blockers');
  if (!r.blockers.length) L.push('  (none)');
  for (const b of r.blockers) L.push(`  [${b.severity}] ${b.id}: ${b.text}`);
  for (const f of r.flags) L.push(`  [flag] ${f}`);
  L.push('', 'Recommended next actions');
  r.nextActions.forEach((a, i) => L.push(`  ${i + 1}. ${a}`));
  L.push('', 'Limitations');
  for (const l of r.limitations) L.push(`  - ${l}`);
  return L.join('\n') + '\n';
}

const md = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/&/g, '&amp;').replace(/[\\`*_{}\[\]<>()#+!|~]/g, '\\$&');
export function renderMarkdown(r) {
  const L = ['# AI Code Review Evidence report', '', `**Status:** ${r.status}`, `**Evidence completeness:** ${md(pctText(r.completeness))}`, `**Commit:** ${md(r.commit ?? 'none')}`, ''];
  if (r.objective) L.push(`**Objective:** ${md(r.objective)}`, '');
  L.push('## Claims', '');
  if (!r.claims.length) L.push('_None supplied._');
  else { L.push('| Claim | Classification | Reason |', '| --- | --- | --- |'); for (const c of r.claims) L.push(`| ${md(c.id)}: ${md(c.text)} | ${md(c.label)}${c.provenance && c.classification === 'supported' ? ` (${md(PROV[c.provenance])})` : ''} | ${md(c.reason)} |`); }
  L.push('', '## Requirements', '');
  if (!r.requirements.length) L.push('_None supplied._');
  else { L.push('| Requirement | Status | Reason |', '| --- | --- | --- |'); for (const q of r.requirements) L.push(`| ${md(q.id)}${q.mandatory ? ' (mandatory)' : ''}: ${md(q.text)} | ${md(q.status)} | ${md(q.reason)} |`); }
  L.push('', '## Test and build evidence', '', `Test runs at current commit: ${r.testTotals.runsAtCurrentCommit} (total ${r.testTotals.total}, passed ${r.testTotals.passed}, failed ${r.testTotals.failed}, skipped ${r.testTotals.skipped})`, '');
  for (const k of KINDS) for (const e of r.evidence[k]) L.push(`- ${k} ${md(e.id)} (${md(e.state)}, ${md(e.source)}): ${md(e.reason)}`);
  L.push('', '## Git evidence', '');
  L.push(r.git ? `Head ${md(r.git.head ?? 'n/a')}, branch ${md(r.git.branch ?? 'n/a')}, base ${md(r.git.base ?? 'n/a')}, working tree ${r.git.clean === null ? 'unknown' : r.git.clean ? 'clean' : 'dirty'}, ${r.git.changedFileCount} changed file(s).` : '_None supplied._');
  L.push('', '## Review indicators (path-based; not confirmed vulnerabilities)', '');
  if (!r.reviewIndicators.length) L.push('_None._');
  for (const i of r.reviewIndicators) L.push(`- ${md(i.path)}: ${md(i.categories.join(', '))}`);
  L.push('', '## Stale evidence', '');
  if (!r.staleEvidence.length) L.push('_None._');
  for (const s of r.staleEvidence) L.push(`- ${md(s.kind)} ${md(s.id)}: recorded for ${md(s.evidenceCommit)}, current ${md(s.currentCommit)}`);
  L.push('', '## Blockers', '');
  if (!r.blockers.length && !r.flags.length) L.push('_None._');
  for (const b of r.blockers) L.push(`- [${md(b.severity)}] ${md(b.id)}: ${md(b.text)}`);
  for (const f of r.flags) L.push(`- Flag: ${md(f)}`);
  L.push('', '## Recommended next actions', '');
  r.nextActions.forEach((a, i) => L.push(`${i + 1}. ${md(a)}`));
  L.push('', '## Limitations', '');
  for (const l of r.limitations) L.push(`- ${md(l)}`);
  L.push('', `_Generated by AI Code Review Evidence v${r.version} (PhynixClub). Secret redaction is best-effort._`);
  return L.join('\n') + '\n';
}

/* ---------- synthetic demo ---------- */
export const DEMO_EVIDENCE = {
  schema: SCHEMA,
  objective: 'Add a password-reset flow to a demo web app (synthetic example)',
  commit: '9f3c2a1e5b',
  git: {
    source: 'machine-observed', head: '9f3c2a1e5b', branch: 'feature/password-reset', base: '1a2b3c4d5e', clean: false,
    changedFiles: ['src/auth/reset.js', 'src/auth/session.js', 'db/migrations/0007_reset_tokens.sql', 'package.json', 'config/mail.yml', 'tests/reset.test.js', 'README.md'],
    uncommittedFiles: ['src/auth/session.js'],
  },
  claims: [
    { id: 'c1', type: 'tests', text: 'All tests pass.' },
    { id: 'c2', type: 'build', text: 'The production build succeeds.' },
    { id: 'c3', type: 'browser', text: 'Password reset was verified in the browser.' },
    { id: 'c4', type: 'coverage', text: 'Coverage is above 80%.' },
    { id: 'c5', type: 'completion', text: 'The feature is complete and ready to release.' },
  ],
  tests: [{ id: 't1', source: 'user-reported', commit: '9f3c2a1e5b', exitCode: 0, total: 42, passed: 42, failed: 0, skipped: 0 }],
  build: [{ id: 'b1', source: 'machine-observed', commit: '9f3c2a1e5b', exitCode: 0 }],
  browser: [{ id: 'w1', source: 'user-reported', commit: '5d4e3f2a1b', verified: true }],
  coverage: [],
  blockers: [],
  requirements: [
    { id: 'r1', type: 'tests', text: 'Test suite passes on the release commit', mandatory: true },
    { id: 'r2', type: 'build', text: 'Build succeeds on the release commit', mandatory: true },
    { id: 'r3', type: 'browser', text: 'Browser verification on the release commit', mandatory: true },
    { id: 'r4', type: 'coverage', text: 'Coverage measured on the release commit', mandatory: false },
  ],
};
