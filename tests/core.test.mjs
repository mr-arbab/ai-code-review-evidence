import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inspectEvidence, validateEvidence, parseEvidenceText, sanitizeText, classifyPath, renderMarkdown, renderText,
  EvidenceError, STATUS, LIMITS, DEMO_EVIDENCE,
} from '../docs/core.mjs';

const C = '9f3c2a1e5b';
const OLD = '1111111aaa';
const ev = (o = {}) => ({
  commit: C,
  claims: [{ id: 'c1', type: 'tests', text: 'tests pass' }],
  tests: [{ id: 't1', commit: C, exitCode: 0, total: 5, passed: 5, failed: 0, skipped: 0 }],
  requirements: [{ id: 'r1', type: 'tests', text: 'tests', mandatory: true }],
  ...o,
});
const claim = (r, id) => r.claims.find((c) => c.id === id).classification;

test('supported and unsupported claims', () => {
  const r = inspectEvidence(ev({ claims: [{ id: 'c1', type: 'tests', text: 'x' }, { id: 'c2', type: 'build', text: 'y' }] }));
  assert.equal(claim(r, 'c1'), 'supported');
  assert.equal(claim(r, 'c2'), 'unsupported');
  assert.equal(r.claims[0].provenance, 'user-reported');
  assert.match(r.limitations.join(' '), /not independently verified/);
});

test('failed tests are contradicted and BLOCKED', () => {
  const r = inspectEvidence(ev({ tests: [{ id: 't1', commit: C, exitCode: 1, total: 5, passed: 4, failed: 1 }] }));
  assert.equal(claim(r, 'c1'), 'contradicted');
  assert.equal(r.status, STATUS.BLOCKED);
  assert.ok(r.blockers.some((b) => b.origin === 'derived'));
});

test('contradictory exit code and counts', () => {
  assert.equal(claim(inspectEvidence(ev({ tests: [{ id: 't1', commit: C, exitCode: 0, failed: 2, passed: 3, total: 5 }] })), 'c1'), 'contradicted');
  const r = inspectEvidence(ev({ tests: [{ id: 't1', commit: C, exitCode: 0, total: 9, passed: 5, failed: 0 }] }));
  assert.equal(claim(r, 'c1'), 'contradicted');
  assert.notEqual(r.status, STATUS.COMPLETE);
});

test('stale evidence from an older commit', () => {
  const r = inspectEvidence(ev({ tests: [{ id: 't1', commit: OLD, exitCode: 0, total: 5, passed: 5, failed: 0 }] }));
  assert.equal(claim(r, 'c1'), 'stale');
  assert.equal(r.staleEvidence.length, 1);
  assert.equal(r.status, STATUS.REVIEW);
});

test('missing tests and untied evidence', () => {
  const r = inspectEvidence(ev({ tests: [] }));
  assert.equal(claim(r, 'c1'), 'unsupported');
  assert.equal(r.requirements[0].status, 'unsupported');
  assert.equal(r.status, STATUS.REVIEW);
  assert.equal(claim(inspectEvidence(ev({ tests: [{ id: 't1', exitCode: 0, total: 1, passed: 1, failed: 0 }] })), 'c1'), 'unknown');
  assert.equal(claim(inspectEvidence(ev({ tests: [{ id: 't1', commit: C, exitCode: 0, total: 0, passed: 0, failed: 0 }] })), 'c1'), 'unsupported');
});

test('unverified build and browser claims', () => {
  const r = inspectEvidence(ev({
    claims: [{ id: 'b', type: 'build', text: 'b' }, { id: 'w', type: 'browser', text: 'w' }],
    build: [{ id: 'b1', commit: C }], browser: [{ id: 'w1', commit: C, verified: false }],
  }));
  assert.equal(claim(r, 'b'), 'unsupported');
  assert.equal(claim(r, 'w'), 'unsupported');
  assert.equal(claim(inspectEvidence(ev({ claims: [{ id: 'b', type: 'build', text: 'b' }], build: [{ id: 'b1', commit: C, exitCode: 2 }] })), 'b'), 'contradicted');
});

test('missing coverage is never inferred', () => {
  const r = inspectEvidence(ev({ claims: [{ id: 'cv', type: 'coverage', text: '90%' }], requirements: [{ id: 'r', type: 'coverage', text: 'cov' }] }));
  assert.equal(claim(r, 'cv'), 'unsupported');
  assert.match(r.limitations.join(' '), /No coverage measurement/);
  const low = inspectEvidence(ev({ claims: [{ id: 'cv', type: 'coverage', text: '90%' }], coverage: [{ id: 'k', commit: C, measured: true, percent: 40, threshold: 80 }] }));
  assert.equal(claim(low, 'cv'), 'contradicted');
  const good = inspectEvidence(ev({ claims: [{ id: 'cv', type: 'coverage', text: 'x' }], coverage: [{ id: 'k', commit: C, measured: true, percent: 85, threshold: 80 }] }));
  assert.equal(claim(good, 'cv'), 'supported');
});

test('readiness: complete, partial and empty requirements', () => {
  const full = inspectEvidence(ev());
  assert.equal(full.status, STATUS.COMPLETE);
  assert.deepEqual(full.completeness, { supported: 1, applicable: 1, percent: 100 });
  const partial = inspectEvidence(ev({ requirements: [{ id: 'a', type: 'tests', text: 'a' }, { id: 'b', type: 'build', text: 'b' }, { id: 'c', type: 'browser', text: 'c' }, { id: 'd', type: 'coverage', text: 'd', applicable: false }] }));
  assert.deepEqual(partial.completeness, { supported: 1, applicable: 3, percent: 33.3 });
  const empty = inspectEvidence({ commit: C });
  assert.deepEqual(empty.completeness, { supported: 0, applicable: 0, percent: null });
  assert.equal(empty.status, STATUS.REVIEW);
  assert.equal(inspectEvidence({}).status, STATUS.REVIEW);
  assert.equal(JSON.stringify(inspectEvidence(ev())), JSON.stringify(inspectEvidence(ev())));
});

test('completion claims, blockers and dirty tree prevent complete', () => {
  const comp = (o) => inspectEvidence(ev({ claims: [{ id: 'done', type: 'completion', text: 'done' }], ...o }));
  assert.equal(comp({}).status, STATUS.COMPLETE);
  assert.equal(claim(comp({}), 'done'), 'supported');
  const b = comp({ blockers: [{ id: 'x', text: 'open issue' }] });
  assert.equal(b.status, STATUS.BLOCKED);
  assert.equal(claim(b, 'done'), 'contradicted');
  assert.equal(comp({ blockers: [{ id: 'x', text: 'minor', severity: 'low' }] }).status, STATUS.REVIEW);
  assert.equal(comp({ blockers: [{ id: 'x', text: 'gone', resolved: true }] }).status, STATUS.COMPLETE);
  assert.equal(comp({ git: { head: C, clean: false } }).status, STATUS.REVIEW);
  assert.equal(comp({ git: { head: OLD, clean: true } }).status, STATUS.REVIEW);
  assert.equal(claim(comp({ tests: [] }), 'done'), 'unsupported');
});

test('invalid schema is rejected with clear errors', () => {
  const bad = (o, re) => assert.throws(() => validateEvidence(o), (e) => e instanceof EvidenceError && re.test(e.message));
  bad([], /root must be/);
  bad({ schema: 'other/v9' }, /schema must be/);
  bad({ commit: 'zzz' }, /hex commit/);
  bad({ tests: {} }, /tests must be an array/);
  bad({ tests: [{ id: 't', exitCode: 'x' }] }, /exitCode/);
  bad({ tests: [{ id: 'a' }, { id: 'a' }] }, /duplicated/);
  bad({ claims: [{ id: 'c' }] }, /text is required/);
  bad({ coverage: [{ id: 'c', percent: 120 }] }, /0 to 100/);
  bad({ git: 'x' }, /git must be an object/);
  assert.throws(() => parseEvidenceText('{nope'), /not valid JSON/);
});

test('input size, depth and key limits', () => {
  assert.throws(() => parseEvidenceText('x'.repeat(LIMITS.maxBytes + 1)), /exceeds/);
  let deep = { v: 1 };
  for (let i = 0; i < 20; i++) deep = { n: deep };
  assert.throws(() => validateEvidence({ extra: deep }), /nesting deeper/);
  assert.throws(() => validateEvidence({ claims: new Array(LIMITS.maxArray + 1).fill({}) }), /longer than/);
  assert.throws(() => validateEvidence({ objective: 'x'.repeat(LIMITS.maxString + 1) }), /string longer/);
  assert.throws(() => validateEvidence(JSON.parse('{"__proto__":{"polluted":true}}')), /forbidden key/);
  assert.equal({}.polluted, undefined);
});

test('sensitive change indicators are path-based', () => {
  const cat = (p) => classifyPath(p);
  assert.ok(cat('src/auth/login.js').includes('authentication'));
  assert.ok(cat('src/rbac/policy.ts').includes('authorization'));
  assert.ok(cat('lib/billing/stripe.py').includes('payments'));
  assert.ok(cat('db/migrations/001_init.sql').includes('database-migration'));
  assert.ok(cat('package-lock.json').includes('dependencies'));
  assert.ok(cat('.github/workflows/ci.yml').includes('configuration'));
  assert.ok(cat('certs/server.pem').includes('security'));
  assert.deepEqual(cat('docs/readme.md'), []);
  const r = inspectEvidence(ev({ git: { head: C, clean: true, changedFiles: ['README.md', 'src/auth/login.js'] } }));
  assert.deepEqual(r.reviewIndicators.map((i) => i.path), ['src/auth/login.js']);
  assert.match(renderText(r), /not confirmed vulnerabilities/);
});

test('credential and path redaction (synthetic secrets)', () => {
  const secrets = [
    'AKIA' + 'ABCDEFGHIJKLMNOP', 'ghp_' + 'a'.repeat(30), 'sk-' + 'b'.repeat(24), 'xoxb-' + '1234567890-abc',
    'eyJ' + 'abcdefghij.' + 'abcdefghij.' + 'abcdefgh',
  ];
  for (const s of secrets) assert.ok(!sanitizeText(`value ${s} end`).includes(s), s);
  assert.equal(sanitizeText('password=hunter2'), 'password=[REDACTED]');
  assert.equal(sanitizeText('API_KEY: "abc123"'), 'API_KEY: [REDACTED]');
  assert.ok(!sanitizeText('postgres://user:pw123@db/x').includes('pw123'));
  assert.ok(!sanitizeText('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----').includes('MIIabc'));
  assert.equal(sanitizeText('see /Users/jane/project/a.js now'), 'see [REDACTED_PATH] now');
  assert.equal(sanitizeText('C:\\Users\\jane\\x.txt'), '[REDACTED_PATH]');
  assert.equal(sanitizeText('src/Users/list.js'), 'src/Users/list.js');
  const r = inspectEvidence(ev({ objective: 'token=abc123 in /home/dev/app', git: { head: C, changedFiles: ['/Users/jane/secret/auth.js'] } }));
  const out = JSON.stringify(r) + renderMarkdown(r) + renderText(r);
  assert.ok(!/abc123|\/home\/dev|\/Users\/jane/.test(out));
});

test('malicious input stays inert text', () => {
  const marker = join(mkdtempSync(join(tmpdir(), 'rev-inj-')), 'pwned');
  const r = inspectEvidence(ev({
    objective: '<script>alert(1)</script> [x](javascript:alert(1)) | col',
    tests: [{ id: 't1', commit: C, exitCode: 0, total: 1, passed: 1, failed: 0, command: `touch ${marker}`, run: `touch ${marker}` }],
    claims: [{ id: 'c1', type: 'tests', text: '$(touch ' + marker + ') `touch ' + marker + '`' }],
  }));
  assert.equal(existsSync(marker), false);
  const md = renderMarkdown(r);
  assert.ok(!md.includes('<script>'));
  assert.ok(!md.includes('[x](javascript'));
  assert.ok(!JSON.stringify(r).includes('"command"'));
});

test('demo is deterministic and matches the example file', async () => {
  const { readFileSync } = await import('node:fs');
  const file = JSON.parse(readFileSync(new URL('../examples/evidence.json', import.meta.url), 'utf8'));
  assert.deepEqual(file, JSON.parse(JSON.stringify(DEMO_EVIDENCE)));
  const r = inspectEvidence(DEMO_EVIDENCE);
  assert.equal(r.status, STATUS.REVIEW);
  assert.equal(r.completeness.percent, 50);
});
