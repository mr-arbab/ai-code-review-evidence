# Distribution checklist

Status: nothing below has been done. Do not mark an item complete until it is verified. Add real URLs only after they exist.

## GitHub
- [ ] Create the public repository and push `main`.
- [ ] Description: "Don't trust AI-generated code. Verify it." Homepage: https://joinphynixclub.com
- [ ] Topics: `ai-code-review`, `code-review`, `evidence`, `llm`, `agent-skill`, `zero-dependency`.
- [ ] Confirm LICENSE (MIT) is detected and README renders.
- [ ] Tag `v0.1.0` and create a release with a short changelog.

## GitHub Pages
- [ ] Settings → Pages → deploy from branch `main`, folder `/docs`.
- [ ] Open the published page in a real browser: load demo, inspect, copy and export Markdown/JSON, check the console for CSP errors.
- [ ] Record the verified Pages URL here: `<pending>`.

## skills.sh
- [ ] Confirm `skills/ai-code-review-evidence/SKILL.md` has valid frontmatter (`name`, `description`) and is 300 words or fewer.
- [ ] Follow the current skills.sh submission instructions and record the listing URL: `<pending>`.

## Explore
- [ ] Add the project through the PhynixClub Explore process; use the tagline, repository link and Pages link.
- [ ] Record the Explore URL: `<pending>`.

## Sitemap
- [ ] Add the project page to the PhynixClub sitemap after its URL exists.
- [ ] Re-fetch the sitemap and confirm the entry.

## RSS
- [ ] Add an entry for `publication.md` (title, date, canonical link) to the PhynixClub feed once the article URL exists.
- [ ] Validate the feed.

## Final
- [ ] Re-run `npm test` and the CLI smoke check on the release commit.
- [ ] Re-inspect the project's own evidence against the release commit before announcing.
