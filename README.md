# AI Code Review Evidence

**Don't trust AI-generated code. Verify it.**

A zero-dependency, deterministic toolkit from [PhynixClub](https://joinphynixclub.com) that checks whether AI-generated coding and release claims are supported by the evidence you actually supply. One shared engine (`docs/core.mjs`) powers both the CLI and a static browser inspector. No AI APIs, backend, database or network calls. Version 0.1.0, MIT, Node.js 20+.

[Online inspector](https://mr-arbab.github.io/ai-code-review-evidence/) · [Agent Skill](https://github.com/mr-arbab/ai-code-review-evidence/blob/main/skills/ai-code-review-evidence/SKILL.md) · [PhynixClub Resource](https://joinphynixclub.com/explore/p/67bd1c43-353b-4f48-9550-2efd95e678a4)

## Quick start

```sh
node bin/review-evidence.mjs inspect examples/evidence.json            # text report
node bin/review-evidence.mjs inspect examples/evidence.json --json     # JSON report
node bin/review-evidence.mjs inspect examples/evidence.json --strict   # exit 1 unless EVIDENCE COMPLETE
node bin/review-evidence.mjs capture --repo . --base HEAD              # read-only Git metadata as JSON
npm test                                                               # offline test suite
```

Browser inspector: serve `docs/` (for example GitHub Pages from `/docs`) or open `docs/index.html` through any static server. It accepts pasted JSON only and never inspects a local repository itself.

Exit codes: `0` completed, `1` readiness threshold failed (`--strict` or `--min <percent>`), `2` invalid input or error.

## Real example

`node bin/review-evidence.mjs inspect examples/evidence.json` (synthetic data; abridged):

```
Status: REVIEW REQUIRED
Evidence completeness: 50% (2/4 applicable requirements supported by supplied evidence)

Claims
  [Supported by supplied evidence] c1: All tests pass.
      t1: 42 test(s) reported passing, exit code 0. (user-reported, not independently verified)
  [Supported by supplied evidence] c2: The production build succeeds.
      b1: Build exit code 0. (labeled machine-observed in input, not re-run here)
  [Stale] c3: Password reset was verified in the browser.
      w1: Recorded for 5d4e3f2; current commit is 9f3c2a1.
  [Unsupported] c4: Coverage is above 80%.
  [Unsupported] c5: The feature is complete and ready to release.
      Mandatory requirement(s) not supported: r3.

Review indicators (path-based; not confirmed vulnerabilities)
  db/migrations/0007_reset_tokens.sql: authentication, database-migration
  package.json: dependencies
  src/auth/reset.js: authentication
  ...
Recommended next actions
  1. Re-collect browser w1 on commit 9f3c2a1.
  2. Measure coverage with the project's own tooling and supply the percentage; ...
  3. Commit or stash changes, then re-collect evidence for a clean tree.
```

## Evidence model

Input is one JSON object (schema `ai-code-review-evidence/v1`):

| Field | Meaning |
| --- | --- |
| `objective`, `commit` | Project goal and the commit the evidence should describe. |
| `git` | `head`, `base`, `branch`, `clean`, `changedFiles`, `uncommittedFiles`, `source`. Paths only. |
| `claims[]` | `id`, `text`, `type` (`tests` `build` `browser` `coverage` `completion` `other`), optional `evidenceRefs`. |
| `tests[]` | `id`, `commit`, `exitCode`, `total`, `passed`, `failed`, `skipped`, `source`. |
| `build[]` | `id`, `commit`, `exitCode`, `source`. |
| `browser[]` | `id`, `commit`, `verified`, `source`. |
| `coverage[]` | `id`, `commit`, `measured`, `percent`, `threshold`, `source`. |
| `blockers[]` | `id`, `text`, `severity` (`critical` default, `high`, `medium`, `low`), `resolved`. |
| `requirements[]` | `id`, `text`, `type` (kinds above or `custom` with `claimIds`), `mandatory`, `applicable`. |

`source` is `user-reported` (default) or `machine-observed`. Both are labels inside imported JSON: the engine never re-runs anything, so neither counts as independent verification. Only `capture` collects Git metadata itself.

Claim classifications: **Supported by supplied evidence**, **Unsupported**, **Contradicted** (failed tests, non-zero exit codes, counts that do not add up, coverage below threshold, completion claimed despite blockers), **Stale** (evidence recorded for another commit), **Unknown** (no commit or no referenced evidence).

Status:
- `BLOCKED`: failing tests or build at the current commit, or an open `critical`/`high` blocker.
- `EVIDENCE COMPLETE`: every applicable requirement and every claim supported, no open blockers, commit aligned, clean tree if Git metadata was supplied.
- `REVIEW REQUIRED`: everything else, including missing mandatory evidence and empty requirements.

## Scoring formula

```
completeness % = supported applicable requirements / total applicable requirements × 100
```

Rounded to one decimal. With no applicable requirements the value is `n/a` and the status cannot be complete. This is the share of requirements backed by supplied evidence. It is **not** a probability of correctness, security or production safety.

## Git capture

`capture` runs fixed `git` argument vectors (no shell) and only reads: `rev-parse`, `symbolic-ref`, `status --porcelain`, `diff --name-only`. It needs an explicit `--repo` (the repository root) and `--base`. It collects HEAD, branch, working-tree status and changed paths (committed since base plus uncommitted and untracked). It never collects file contents or diffs and never modifies the repository.

## Privacy and limitations

- Everything is local. No tracking, persistence, external scripts or uploads.
- Imported evidence is untrusted. Commands inside it are never executed; input is limited to 1,000,000 characters, 8 nesting levels, 2,000 items per array and 4,000 characters per string. Browser output is rendered as text.
- Exported reports redact absolute local paths and likely credentials. **Secret detection is best-effort**; review exports before sharing.
- Path-based indicators (authentication, authorization, payments, migrations, dependencies, configuration, security) are review prompts, not confirmed vulnerabilities, and keyword matching has false positives and negatives.
- Passing tests do not prove correctness. Coverage is never inferred from test counts.
- The tool cannot detect forged evidence. It reports consistency between claims and what was supplied.

## Layout

`docs/` shared engine and static app · `bin/` CLI · `examples/` synthetic evidence · `tests/` native Node tests · `skills/ai-code-review-evidence/SKILL.md` portable agent skill · `publication.md`, `distribution.md` release notes.
