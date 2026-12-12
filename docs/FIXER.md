# Auto-fixer (scheduled Claude task, runs only when asked)

Runs when the owner asks for it after sending a request from the website (no daily schedule since 2026-12-13). Turns "Report on GitHub" issues (label `diagnostic`, created from the website's Health panel) into site-setting fixes.

## Procedure
1. Attach `chytushar07/mock-tracke` with push access, clone it, read `AGENTS.md` and `extension/README-adapters.md`.
2. `curl -s 'https://api.github.com/repos/chytushar07/mock-tracke/issues?labels=diagnostic&state=open&per_page=10'`. None → stop without committing.
3. For each issue (at most 5 per run): take the JSON object with `"kind":"mocktracker-diagnostic"` from the body. Work out CSS selectors from the outline (`t` tag, `id`, `c` class, `a` attributes, `x` short text, `k` children): question-number element, option elements and how a chosen option is marked, type-in box, active section tab, submit buttons, and for solutions pages the `review` fields.
4. Allowed changes only:
   - `extension/adapters.json`: add or correct one adapter for the host; bump `version` by 1.
   - `test/fixtures/sites/<host>-<issue>.json`: the outline plus an `expect` block (see `test/e2e/sites.test.mjs`).
   - `docs/FIXER-LOG.md` and the Log in `AGENTS.md`.
   Never edit any `.js` file, never remove or weaken `softGuard`/`extraHardGuard`, never commit question text or user data.
5. Run, all must pass:
   `node scripts/sync-codec.mjs && node --test 'test/unit/*.test.mjs' 'test/independent/*.test.mjs' && node --test test/e2e/sites.test.mjs && node --test --test-concurrency=1 --test-timeout=100000 test/e2e/e2e.test.mjs test/e2e/e2e-v2.test.mjs`
6. Pass → commit `Site settings for <host> (fixes #N)` and push to `main`; installed extensions pick it up within a day. GitHub closes the issue from the commit message.
7. Not confident or a test fails → do not change `adapters.json`; append the issue number and reason to `docs/FIXER-LOG.md`, commit only that, so the owner can see why.

## Feature requests and bug reports (labels `feature`, `bug`)
Created from the website's "Ask for a change" box (message, optional screen recording and files attached to the issue).
1. Read the issue and its attachments (videos: extract frames with ffmpeg to see them).
2. Implement on a branch `auto/issue-<n>` (never on `main`): spec first (`SPEC.md`), then code, then tests, then `AGENTS.md` Log.
3. Run every test command from step 5 above. Push the branch only if all pass.
4. Open a pull request if the session has a GitHub tool for it; otherwise the pushed branch is the hand-off. Add a line to `docs/FIXER-LOG.md` either way.
5. Never merge to `main` yourself: the owner reviews and merges code changes. Only `adapters.json` fixes (above) go straight to `main`.
