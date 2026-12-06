import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const p = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url));
const read = (f) => readFileSync(p(f), 'utf8');

test('shared engine is browser-compatible (no Node APIs, no imports)', async () => {
  const src = read('docs/core.mjs');
  assert.ok(!/\bimport\s.+from|\brequire\(|node:|\bprocess\.|\bfs\b|child_process|\bfetch\(|XMLHttpRequest|\beval\(|new Function/.test(src));
  const vm = await import('node:vm');
  assert.equal(typeof vm, 'object');
  const m = await import('../docs/core.mjs');
  assert.equal(typeof m.inspectEvidence, 'function');
});

test('static assets exist, are local-only and CSP-clean', () => {
  const html = read('docs/index.html');
  for (const f of ['docs/styles.css', 'docs/app.mjs', 'docs/core.mjs']) assert.ok(existsSync(p(f)), f);
  assert.match(html, /href="styles\.css"/);
  assert.match(html, /<script type="module" src="app\.mjs">/);
  assert.ok(!/<script[^>]+src="https?:/.test(html));
  assert.ok(!/<link[^>]+href="https?:/.test(html));
  assert.ok(!/<script>[\s\S]*?<\/script>/.test(html), 'no inline scripts');
  assert.ok(!/\sstyle="/.test(html), 'no inline styles');
  assert.match(html, /Content-Security-Policy/);
  const app = read('docs/app.mjs');
  assert.match(app, /from '\.\/core\.mjs'/);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|localStorage|sessionStorage|fetch\(|XMLHttpRequest|sendBeacon/.test(app));
  const css = read('docs/styles.css');
  assert.ok(css.includes('#9CDAF9') && css.includes('#FD5603'));
  assert.ok(!/https?:\/\//.test(css));
  assert.equal(spawnSync(process.execPath, ['--check', p('docs/app.mjs')]).status, 0);
});

test('deliverables and skill frontmatter', () => {
  for (const f of ['README.md', 'LICENSE', 'publication.md', 'distribution.md', '.gitignore', 'package.json', 'skills/ai-code-review-evidence/SKILL.md']) assert.ok(existsSync(p(f)), f);
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.equal(pkg.version, '0.1.0');
  const skill = read('skills/ai-code-review-evidence/SKILL.md');
  assert.match(skill, /^---\nname: ai-code-review-evidence\ndescription: .+\n---\n/);
  assert.ok(skill.split(/\s+/).filter(Boolean).length <= 300);
  assert.match(read('.gitignore'), /HANDOFF\.md/);
});
