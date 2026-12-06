import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureGit } from '../bin/review-evidence.mjs';
import { inspectEvidence } from '../docs/core.mjs';

const BIN = new URL('../bin/review-evidence.mjs', import.meta.url).pathname;
const EXAMPLE = new URL('../examples/evidence.json', import.meta.url).pathname;
const cli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8' });
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'rev-')));
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const put = (d, f, c) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), c); };

function mkRepo() {
  const d = tmp();
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'README.md', 'hello\n');
  put(d, 'src/app.js', 'a\n');
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'one');
  return d;
}

test('git capture: committed, uncommitted and untracked paths; read-only', () => {
  const d = mkRepo();
  const base = git(d, 'rev-parse', 'HEAD').trim();
  put(d, 'src/auth/login.js', 'SECRET_BODY_NOT_COLLECTED\n');
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'two');
  put(d, 'README.md', 'changed\n');
  put(d, 'package.json', '{}\n');
  const before = git(d, 'status', '--porcelain=v1', '-uall');
  const r = captureGit(d, base);
  assert.equal(r.git.head, git(d, 'rev-parse', 'HEAD').trim());
  assert.equal(r.git.base, base);
  assert.equal(r.git.branch, 'main');
  assert.equal(r.git.clean, false);
  assert.deepEqual(r.git.changedFiles, ['README.md', 'package.json', 'src/auth/login.js']);
  assert.deepEqual(r.git.uncommittedFiles, ['README.md', 'package.json']);
  assert.ok(!JSON.stringify(r).includes('SECRET_BODY_NOT_COLLECTED'));
  assert.equal(git(d, 'status', '--porcelain=v1', '-uall'), before);
  assert.equal(readFileSync(join(d, 'README.md'), 'utf8'), 'changed\n');
  const rep = inspectEvidence(r);
  assert.ok(rep.reviewIndicators.some((i) => i.path === 'src/auth/login.js'));
  assert.equal(rep.git.clean, false);
});

test('git capture: clean tree, detached HEAD and rejected inputs', () => {
  const d = mkRepo();
  const head = git(d, 'rev-parse', 'HEAD').trim();
  const clean = captureGit(d, 'HEAD');
  assert.equal(clean.git.clean, true);
  assert.deepEqual(clean.git.changedFiles, []);
  git(d, 'checkout', '-q', '--detach');
  assert.equal(captureGit(d, head).git.branch, 'HEAD (detached)');
  assert.throws(() => captureGit(d, '--output=x'), /must not start/);
  assert.throws(() => captureGit(d, 'no-such-ref'), /does not resolve/);
  assert.throws(() => captureGit(join(d, 'src'), 'HEAD'), /repository root|not a readable/);
  assert.throws(() => captureGit(tmp(), 'HEAD'), /not a readable/);
  assert.throws(() => captureGit(d, ''), /explicit/);
});

test('CLI exit codes', () => {
  assert.equal(cli('--help').status, 0);
  assert.match(cli('--help').stdout, /Usage/);
  const ok = cli('inspect', EXAMPLE);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /REVIEW REQUIRED/);
  assert.equal(cli('inspect', EXAMPLE, '--strict').status, 1);
  assert.equal(cli('inspect', EXAMPLE, '--min', '40').status, 0);
  assert.equal(cli('inspect', EXAMPLE, '--min', '90').status, 1);
  assert.equal(cli('inspect', EXAMPLE, '--min', 'abc').status, 2);
  const j = cli('inspect', EXAMPLE, '--json');
  assert.equal(j.status, 0);
  assert.equal(JSON.parse(j.stdout).completeness.percent, 50);
  assert.equal(cli('inspect', join(tmp(), 'missing.json')).status, 2);
  assert.equal(cli('inspect').status, 2);
  assert.equal(cli('bogus').status, 2);
  assert.equal(cli('inspect', EXAMPLE, '--nope').status, 2);
  const d = tmp();
  put(d, 'bad.json', '{nope');
  put(d, 'schema.json', '{"commit":"zz"}');
  put(d, 'complete.json', JSON.stringify({ commit: '9f3c2a1', tests: [{ id: 't', commit: '9f3c2a1', exitCode: 0, total: 1, passed: 1, failed: 0 }], requirements: [{ id: 'r', type: 'tests', text: 't' }] }));
  const bad = cli('inspect', join(d, 'bad.json'));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(cli('inspect', join(d, 'schema.json')).status, 2);
  assert.equal(cli('inspect', join(d, 'complete.json'), '--strict').status, 0);
});

test('CLI capture requires explicit repo and base; emits inspectable JSON', () => {
  assert.equal(cli('capture').status, 2);
  const d = mkRepo();
  assert.equal(cli('capture', '--repo', d).status, 2);
  const r = cli('capture', '--repo', d, '--base', 'HEAD');
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.git.clean, true);
  const f = join(tmp(), 'cap.json');
  writeFileSync(f, r.stdout);
  assert.equal(cli('inspect', f).status, 0);
  assert.equal(cli('capture', '--repo', d, '--base', '-x').status, 2);
});

test('imported commands are never executed', () => {
  const d = tmp();
  const marker = join(d, 'pwned');
  put(d, 'e.json', JSON.stringify({
    commit: '9f3c2a1', objective: `$(touch ${marker})`,
    tests: [{ id: 't', commit: '9f3c2a1', exitCode: 0, total: 1, passed: 1, failed: 0, command: `touch ${marker}` }],
    claims: [{ id: 'c', type: 'tests', text: `\`touch ${marker}\`; touch ${marker}` }],
  }));
  assert.equal(cli('inspect', join(d, 'e.json')).status, 0);
  assert.equal(existsSync(marker), false);
});
