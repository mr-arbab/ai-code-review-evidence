#!/usr/bin/env node
// PhynixClub — AI Code Review Evidence CLI. Read-only Git metadata + shared engine.
import { readFileSync, statSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { SCHEMA, LIMITS, STATUS, EvidenceError, parseEvidenceText, inspectEvidence, renderText } from '../docs/core.mjs';

const HELP = `AI Code Review Evidence - Don't trust AI-generated code. Verify it.

Usage:
  review-evidence inspect <evidence.json> [--json] [--strict] [--min <0-100>]
  review-evidence capture --repo <dir> --base <commit>
  review-evidence --help

inspect  Evaluate a structured evidence file. Executes nothing from the file.
capture  Print read-only Git metadata (paths only, no contents or diffs) as JSON.
         --repo must be the repository root; --base is required.
--strict Exit 1 unless status is EVIDENCE COMPLETE.
--min N  Exit 1 unless evidence completeness is at least N percent.

Exit codes: 0 completed, 1 readiness threshold failed, 2 invalid input or error.
`;

class UsageError extends Error {}

function parseArgs(argv) {
  const pos = []; const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opt.help = true;
    else if (a === '--json') opt.json = true;
    else if (a === '--strict') opt.strict = true;
    else if (a === '--repo' || a === '--base' || a === '--min') {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${a} requires a value`);
      opt[a.slice(2)] = v;
    } else if (a.startsWith('-')) throw new UsageError(`unknown option ${a}`);
    else pos.push(a);
  }
  return { pos, opt };
}

const GIT_ENV = { PATH: process.env.PATH, HOME: process.env.HOME, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
function git(repo, args) {
  // Fixed argument vector, no shell. Only read-only subcommands are used.
  return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', repo, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: GIT_ENV,
  });
}

export function captureGit(repo, base) {
  if (!repo || !base) throw new UsageError('capture requires explicit --repo and --base');
  if (base.startsWith('-')) throw new UsageError('--base must not start with "-"');
  const dir = resolve(repo);
  let top;
  try { top = git(dir, ['rev-parse', '--show-toplevel']).trim(); } catch { throw new Error('--repo is not a readable Git repository'); }
  if (realpathSync(top) !== realpathSync(dir)) throw new UsageError('--repo must be the repository root, not a subdirectory');
  let baseSha;
  try { baseSha = git(dir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]).trim(); } catch { throw new Error('--base does not resolve to a commit'); }
  const head = git(dir, ['rev-parse', '--verify', 'HEAD']).trim();
  let branch;
  try { branch = git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']).trim(); } catch { branch = 'HEAD (detached)'; }
  const split = (s) => s.split('\0').filter(Boolean);
  const committed = split(git(dir, ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', baseSha, head]));
  const uncommitted = split(git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])).map((e) => e.slice(3));
  const uniq = (a) => [...new Set(a)].sort();
  return {
    schema: SCHEMA, commit: head,
    git: { source: 'machine-observed', head, branch, base: baseSha, clean: uncommitted.length === 0, changedFiles: uniq([...committed, ...uncommitted]), uncommittedFiles: uniq(uncommitted) },
  };
}

function main(argv) {
  const { pos, opt } = parseArgs(argv);
  if (opt.help || pos.length === 0) { process.stdout.write(HELP); return 0; }
  const cmd = pos[0];
  if (cmd === 'capture') {
    if (pos.length > 1) throw new UsageError('capture takes no positional arguments');
    process.stdout.write(JSON.stringify(captureGit(opt.repo, opt.base), null, 2) + '\n');
    return 0;
  }
  if (cmd === 'inspect') {
    if (pos.length !== 2) throw new UsageError('inspect requires exactly one evidence file');
    let min = null;
    if (opt.min !== undefined) {
      min = Number(opt.min);
      if (!Number.isFinite(min) || min < 0 || min > 100) throw new UsageError('--min must be a number from 0 to 100');
    }
    const file = resolve(pos[1]);
    const st = statSync(file);
    if (!st.isFile()) throw new UsageError('evidence path is not a file');
    if (st.size > LIMITS.maxBytes) throw new EvidenceError([`file exceeds ${LIMITS.maxBytes} bytes`]);
    const report = inspectEvidence(parseEvidenceText(readFileSync(file, 'utf8')));
    process.stdout.write(opt.json ? JSON.stringify(report, null, 2) + '\n' : renderText(report));
    const failStrict = opt.strict && report.status !== STATUS.COMPLETE;
    const failMin = min !== null && (report.completeness.percent === null || report.completeness.percent < min);
    return failStrict || failMin ? 1 : 0;
  }
  throw new UsageError(`unknown command "${cmd}"`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`error: ${e instanceof EvidenceError ? e.message : e.code === 'ENOENT' ? 'file not found' : e.message}\n`);
    process.exitCode = 2;
  }
}
