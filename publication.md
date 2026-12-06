# Don't Trust AI-Generated Code. Verify It.

*PhynixClub · AI Code Review Evidence v0.1.0*

An AI assistant finishes a change and says: "All tests pass, the build succeeds, verified in the browser, ready to release." That is four claims. How many can you check?

Most review failures are not caused by bad code. They are caused by claims nobody tied to evidence. AI Code Review Evidence is a small, offline toolkit that asks one question of every claim: what supplied evidence supports this, for this commit?

## A synthetic review

Take a synthetic password-reset change. The assistant reports five claims. The evidence file contains one test run, one build, one browser check and no coverage data.

| Claim | Result | Why |
| --- | --- | --- |
| All tests pass | Supported by supplied evidence | One run, exit code 0, 42 passed. User-reported, not independently verified. |
| Build succeeds | Supported by supplied evidence | Exit code 0 for the current commit. Labeled machine-observed in the file, but the tool did not re-run it. |
| Verified in the browser | Stale | The check was recorded for an earlier commit. |
| Coverage above 80% | Unsupported | No measurement was supplied. Test counts are never used to guess coverage. |
| Ready to release | Unsupported | A mandatory requirement (browser verification on this commit) is not met. |

Result: **REVIEW REQUIRED**, 50% evidence completeness (2 of 4 applicable requirements). The Git metadata adds context: the working tree is dirty, and changed paths include `src/auth/`, a database migration, `package.json` and a config file. Those are review indicators. They are prompts for a human, not findings of vulnerabilities.

Next actions the report produces: re-collect the browser check on the current commit, measure coverage with the project's own tooling, commit or stash the dirty file, review the flagged paths, and independently re-run the user-reported tests.

## What the tool refuses to do

- It never treats self-reported test success as verified execution.
- It never claims passing tests prove correctness.
- It never reads file contents or diffs, never runs commands found in evidence, and never uploads anything.
- It never presents completeness as a probability of correctness, security or production safety.

## Try it

```sh
node bin/review-evidence.mjs capture --repo . --base main > evidence.json
# add claims, test/build/browser/coverage results and requirements, then:
node bin/review-evidence.mjs inspect evidence.json --strict
```

The same engine powers a static browser inspector that runs entirely on your machine. Secret redaction in exports is best-effort, so review a report before sharing it.

Verification is a habit, not a score. Make every "done" show its evidence.

[GitHub repository](https://github.com/mr-arbab/ai-code-review-evidence) · [Online inspector](https://mr-arbab.github.io/ai-code-review-evidence/) · [Agent Skill](https://github.com/mr-arbab/ai-code-review-evidence/blob/main/skills/ai-code-review-evidence/SKILL.md)
