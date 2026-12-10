# Agent context — read this first

This file is the hand-over record. Any agent (Claude or other) picking up this project starts here, and **updates the "Status" and "Log" sections before every commit**.

## Owner and objective
Owner: Sid (GitHub `chytushar07`), preparing for CAT and GMAT, on **Windows**, mocks in Chrome/Edge.
Objective: a background tool that records *everything* about each practice mock (time per question, reading vs solving time, every answer change, revisits, flags, focus loss, idle, cursor path, option hovering, the questions themselves) into **one self-describing PNG per section**, so tens of thousands of images can later be uploaded to a website where Claude produces topic classification, trends and error-pattern reports. The owner does not want to think about internals: it must "just run" and must be well tested.

## Hard rules
1. The PNGs are the master record. Anything else (website db, indexes) must be rebuildable from them.
2. Never defeat OS screen-capture blocking / DRM. Never record on proctored-exam hosts (see `extension/guard.js`). Question capture is via page DOM, review pages, or user phone photos.
3. Never commit user data (PNGs, question text from real mocks) — the repo is public.
4. `SPEC.md` is the contract. Change the spec first, then code, then tests.
5. Keep token use lean: Claude only sees compact JSON summaries, never raw images or cursor streams.

## Layout
- `SPEC.md` — format + behaviour contract
- `codec/` — `mtpng.js` (PNG chunk codec, binary encoding, pixel fallback), `metrics.js` (derived stats, auto patterns)
- `extension/` — MV3 extension (Chrome/Edge)
- `web/` — analysis website (Claude artifact page: `db` + `sample` capabilities)
- `test/` — unit tests (`node --test`), fake mock site, Playwright end-to-end with the real extension
- `persona/PERSONA.md` — the user persona and acceptance scenarios the tester uses

## How to run
- Unit + independent: `node --test 'test/unit/*.test.mjs' 'test/independent/*.test.mjs'`
- End-to-end: `node --test --test-concurrency=1 test/e2e/e2e.test.mjs` (Chrome for Testing at /usr/bin/google-chrome + playwright)
- After editing `codec/`, run `node scripts/sync-codec.mjs` (copies it into `extension/codec/`)

## Working method
Builder writes code against `SPEC.md`. A separate tester agent, which only reads `SPEC.md` + `persona/PERSONA.md` (not the implementation), writes adversarial tests in `test/independent/`. Builder fixes until all pass.

## Status
v0.2: extension (remote site settings, guard tiers, frames/shadow DOM, resume, safety copy, diagnostics), website (confident labels, owner corrections, marks-lost ranking, answer-key checks, health), store release pipeline, daily auto-fixer. Waiting on: owner reinstalling v0.3 and a real GMAT Club session; owner's one-time store sign-up (docs/STORE.md).

## Log
- 2026-12-11 — v0.4.0: owner reported "pausing doesn't stop it". Root cause: the old Start/stop toggle ended the section and the auto-detector started a new one a second later. Now a real on/off switch: `paused` in chrome.storage (survives restarts), separate ▶ Start / ⏸ Pause buttons in the popup, a Pause button on the on-page label, Alt+Shift+M toggles, badge "II" while paused; pausing saves the current section (`endReason: "paused"`). Popup rewritten in plain words; rarely needed tools under "More". Soft-guard test now uses `testpad.local` (mettl.com can be HSTS-forced to https, which made the test flaky).
- 2026-12-11 — v0.3.6 after the owner's first good real session (7 GMAT Club CR questions, index.html correct: answers, keys, metrics). Remaining issues fixed: screenshots taken after Submit / "Show answer" spoiled the answer → no screenshots once a question is revealed; the on-page pill showed up in a screenshot when the capture queue took >3 s → wait up to 8 s; several 1-question "sessions" from just viewing pages → sessions with no answer and under 60 s are not saved (logged as `skip`); the bitmap font lacked `>` (answer path showed `B?C`).
- 2026-12-11 — v0.3.5, from the owner's first real question bank (duplicates, unreadable full-window screenshots, bogus "Skipped" from early versions, messy folders). Owner's goal in his words: every question attempted becomes history + a question bank: (1) the question as on screen, (2) options, (3) answer behind a dropdown/link, (4) all metrics. Changes: screenshots cropped to the question element (`S.qEl` rect → crop in SW); question images in a folder named like their section image (`<section>/Q<n>.png`) plus `<section>/index.html` — an offline review page (screenshot, options, "Show answer" dropdown highlighting the key, link to the original page, every metric); KEY removed from the image strip so the picture doesn't spoil the answer; website bank shows one card per question (grouped by fingerprint/title) with all attempts, early recordings (ext < 0.3.1) hidden behind a checkbox.
- 2026-12-11 — v0.3.3: owner couldn't tell whether recording had started/ended. Added: on-page pill (bottom-left, closed shadow DOM, `[data-mock-tracker]`) "● Recording · section · Q · mm:ss", click to shrink, hidden while screenshots are taken; toasts "Recording started" / "Section saved" / "Saved to Downloads › MockTracker … + N question images"; toolbar badge REC (red) → ✓ (green, 8 s), OFF (exam software) / ASK (soft guard); popup button says Start/Stop according to state.
- 2026-12-11 — v0.3.2: owner found the download bubble popping up for every image annoying. All saves go through `quietDownload()`: `chrome.downloads.setUiOptions({enabled:false})` while our files are written, back on 1.5 s after the last one finishes (permission `downloads.ui`), so the owner's own downloads still show.
- 2026-12-11 — v0.3.1 from the owner's first real GMAT Club images: (1) the site re-ticks your previous answer on load → was recorded as a SELECT 13 ms after entering; now stored as `prefilled` unless the student clicked/typed first; (2) question text was the Submit hint → adapter now uses `.gc-q-stimulus`, and the generic detector climbs to a parent when the text is under 80 chars; (3) official answer lives in `.gc-q-item[data-official]` (JSON) — read via new adapter field `answerAttr`, no click needed. Also `previous` ("Correct last time") and `mockName`. Real markup inspected in the owner's Chrome; `test/fake-site/gc/` mirrors it.
- 2026-12-11 — v0.3 (SPEC §9): one image per question with page screenshots; GMAT Club adapter (owner's screen recording showed one question per page, breadcrumb type, `805+ (Hard) | Assumption` tags, `Answer: (D)` in explanations); website Question Bank + "Ask for a change" box; daily job now also builds `feature`/`bug` issues on `auto/issue-<n>` branches (never main). Fake GMAT Club pages in `test/fake-site/gc/`. All 179 module + 21 browser tests pass.
- 2026-12-10 — v0.2.1: owner saw page-outline JSONs downloaded while on claude.ai (false positive: the chat talks about mock questions). Fix: built-in never-watch list (chat apps, mail, docs, GitHub, video) + `ignoreHosts` in adapters.json; automatic outlines now need visible answer options and are limited to one per site per day. Test added. Shareable README rewritten.
- 2026-12-10 — Independent tester round 2 (`test/independent/v2.test.mjs`, 43 tests, black-box from SPEC §8.1) found 1 real bug: topics with no judged questions had `smoothed = null`; fixed. Label source ranking made strict (user > claude-strong > claude). All 177 module tests + 19 browser tests pass. Daily auto-fixer scheduled (02:17 IST).
- 2026-12-10 — Store + auto-fix plumbing: `.github/workflows/release.yml` (version bump → tests → zip → GitHub Release → Edge/Chrome store upload when secrets exist; see `docs/STORE.md`), privacy page `web/privacy.html`, page-outline → HTML tool `scripts/skeleton-to-html.mjs`, adapter fixture tests `test/e2e/sites.test.mjs` + `test/fixtures/sites/`. Daily scheduled fixer follows `docs/FIXER.md` and logs to `docs/FIXER-LOG.md`.
- 2026-12-10 — Website v0.2: labels carry confidence + source (owner > claude-strong > claude), RC/DILR sets labelled together (`setKey`), low-confidence labels rechecked with the strong tier, owner topic correction UI, topic ranking by shrunk accuracy and estimated marks lost, Claude answer-key check (confident "disagree" = disputed, excluded from accuracy), Health panel (image problems + dropped `diagnostics/*.json` with "Report on GitHub"), remembered folder (File System Access, GitHub Pages only). db docs add `v_<2 hex>` verdict buckets; label buckets now `[topic, sub, diff, confidence, source]`.
- 2026-12-10 — Extension v0.2 (see SPEC §8): remote site settings (data only), guard tiers + log, shadow DOM, split frames, diagnostics outlines, auto review capture, resume after reload/update, safety copy, update deferral. New fake pages: shadow.html, frames.html, canvas-test.html. `test/e2e/e2e-v2.test.mjs` 9/9 pass (run with `--test-timeout=100000`). Next: website v0.2 (labels, ranking, answer-key checks, health/report), store packaging, auto-fix job.
- 2026-12-10 — GitHub Pages is set to "Deploy from a branch" (main, root), so the site is served directly from the repo: root `index.html` redirects to `web/`, `.nojekyll` stops Jekyll. Always run `node scripts/sync-codec.mjs` and commit `web/codec` + `extension/codec` (CI checks they match). The Actions workflow is now tests-only (`tests.yml`).
- 2026-12-10 — Website also deploys to GitHub Pages (`.github/workflows/pages.yml`: runs unit+independent tests, syncs codec, publishes `web/`) at https://chytushar07.github.io/mock-tracke/ . Outside claude.ai the page uses the owner's Anthropic API key (localStorage, sent only to api.anthropic.com) or a "Copy prompt" fallback; labels/reports cached in IndexedDB; sessions are re-read from the dropped folder each visit (images are the record). Pages needs repo Settings → Pages → Source: GitHub Actions if the workflow can't enable it.
- 2026-12-10 — Website built (`web/`, published as a private Claude artifact: https://claude.ai/artifact/AjiYFic6mzQ58P74X1FKD8, slug 4ed915e4-0463-48cd-a968-ea62f9ab7bf7, capabilities db+user+sample). Republish with publish_files from `web/` (index.html, app.js, codec/*). Storage: private db collection `data/users/<id>`: `s_<sid>` session docs, `l_<2 hex>` label buckets (fp → [topic, subtopic, difficulty]), `p_<sid>` pending reviews, `r_<ts>` reports. Website test: `node --test test/e2e/web.test.mjs`. README has the owner's install steps.
  Next: owner installs the extension and runs real mocks; tune `extension/adapters.js` per site from his feedback; verify db + Claude calls live on claude.ai (not testable in this workspace).
- 2026-12-10 — Codec, metrics, history done. Extension (MV3) done: generic detector + adapter config, journal + crash recovery, sleep handling, exam guard, review capture. Tests: 3 unit + 126 independent (black-box, written from the spec by a separate agent) + 7 end-to-end in real Chrome against `test/fake-site` — all passing. Ambiguities resolved in SPEC §7. Next: website.
- 2026-12-10 — Repo created. Spec, persona and agent context written. Next: codec, extension, website, independent tests. Push to GitHub blocked until the Claude GitHub App has access to `chytushar07/mock-tracke`.

## Adapters (how to add a real mock site)
The generic detector handles pages showing "Question No. N" / "Question N of M" text with radio/role=radio/"option"-class choices, or a single text box (TITA). When a real site breaks it, add an entry in `extension/adapters.js` with CSS selectors (fields documented at the top of the file). Ask the owner to send the page's HTML (Ctrl+S) of a question screen and a solutions screen.

## Known limits
- Questions never opened in a section are not in the image (the page never showed them).
- Review matching picks the recorded section whose answers agree most with "Your answer" on the page; per-site adapters make this exact.
- Pixel fallback survives metadata stripping, not JPEG recompression; the summary card is the last fallback.
