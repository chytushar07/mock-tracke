# Mock Tracker: the hand-off (single source of truth)

Last updated: 2026-12-13 · Extension **v0.6.8** (self-updating) · Drive script **v4** (live) · Site settings (`adapters.json`) **v8** · 195 module tests + 35 browser tests passing.

This document explains **what the product is, how every piece works, every decision taken and why, where everything lives, how to get access to all of it (§12), and how to operate, change and debug it**. It is the first thing to read. `AGENTS.md` is the dated, per-change log (append to it with every commit). `SPEC.md` is the format contract. This file ties them together.

---

## 0. In one minute

- **Who:** Tushar (GitHub `chytushar07`, the owner/developer) and his friend Siddhi. Both prepare for GMAT (and CAT) on Windows laptops, practising in Chrome or Edge, mostly on **GMAT Club**. They **share one Google account and one Claude account**.
- **What:** a browser extension records *everything* about every practice question: time, reading time, every answer change, revisits, focus loss, idle time, option hovering, cursor, the question itself (picture + text + HTML), the official answer and the explanation. It saves all of it **inside PNG images**, which back up to **Google Drive** by themselves. A **website** turns them into a history, a question bank and Claude analysis, separately for each person.
- **Where:**
  - Repo: https://github.com/chytushar07/mock-tracke (public)
  - Website: https://chytushar07.github.io/mock-tracke/ (GitHub Pages, served straight from `main`)
  - claude.ai copy of the website: https://claude.ai/artifact/AjiYFic6mzQ58P74X1FKD8 (slug `4ed915e4-0463-48cd-a968-ea62f9ab7bf7`, private to the owner)
  - Drive script (Google Apps Script web app): `https://script.google.com/macros/s/AKfycbw1OXOoM5x3dkpJZS2DHXxbrklM1y8PQuCyMx1PgDsaSuGbSa3wjBDN5koAKL0V5mQ7Vw/exec`
  - Drive: `My Drive / MockTracker / <Name> / …` in the shared Google account
- **Golden rules:** the images are the record. Never defeat screen-capture blocking. Never record real proctored exams. Never commit user data to the public repo. Spec first, then code, then tests. Everything has to *just run* for the owner.

---

## 1. The people and how they use it

| | Tushar | Siddhi |
|---|---|---|
| Role | Owner, developer, pushes updates | User |
| Laptop | Windows, user folder `C:\Users\astro` | Windows (separate laptop) |
| Recordings on the laptop | `Downloads\MockTracker\` (older files at the top level, newer ones in `Tushar\`) | `Downloads\MockTracker\` (older files at the top level, newer ones in `Siddhi\`) |
| Extension folder | `Downloads\mock-tracke-main\extension` (Claude can write updates here) | Her own copy from the GitHub zip (she updates by hand) |
| Drive folder | `MockTracker/Tushar/` | `MockTracker/Siddhi/` |
| Website sign-in | name + 4-digit passcode | name + 4-digit passcode |

Passcodes exist **only to stop the two of them mixing up files**. They are not security: the repo is public and stores SHA-256 hashes of 4-digit codes. The owner explicitly accepted this. The owners know the codes, and they are deliberately not written in this document.

**Daily flow:** turn the extension on, practise on GMAT Club as usual, and each section is saved and backed up by itself. Open the website to see the history and question bank, and to ask Claude for reports.

---

## 2. Architecture

```
 GMAT Club page ──► Extension (content.js: detects question, options, answers, events)
                         │
                         ▼
               background.js (service worker)
       journal ─► finalize ─► section PNG + question PNGs + answer JPGs + index.html + links.txt
                         │                              │
                 chrome.downloads                  outbox (IndexedDB)
                         │                              │  every section + every 5 min
                         ▼                              ▼
    Downloads/MockTracker/<Name>/YYYY/MM/…      Drive script (Apps Script, runs as the owner)
                         │                              │
       website folder sync (Chrome/Edge)                ▼
                         └──────────────►   Drive: MockTracker/<Name>/…  + index/<YYYY-MM>.json
                                                         │
     Website (GitHub Pages): sign in ► laptop folder first ► browser copy ► Drive (list/get) ► History ► dashboard
                                                         │
                                         dashboard-state.json (topics, answer checks, reports), merged
```

Code layout:

| Path | What it is |
|---|---|
| `codec/` | The shared heart. `mtpng.js` (PNG format: encode/decode, pixel fallback, file names, question images), `metrics.js` (per-question numbers and error patterns), `events.js` (event types), `history.js` (in-memory history, aggregates, labels, `tidy`, `isNoise`). **Edit here only**, then run `node scripts/sync-codec.mjs`, which copies it to `extension/codec/` and `web/codec/` and builds `extension/adapters.js` from `adapters.json`. CI checks the copies match. |
| `extension/` | MV3 extension: `manifest.json`, `content.js` (page side), `background.js` (service worker), `popup.html/js`, `guard.js` (exam guard), `adapters.json` (site settings, data only, also fetched daily from GitHub), `README-adapters.md`. |
| `site/` | **The website's source** (since 16 Dec 2026): React 19 + Motion + Tailwind v4, real components from motion-primitives (copied into `site/src/components/motion-primitives`, MIT) and animate-ui (`@animate-ui/react` from npm). `src/core/core.js` = all data logic (folder sync, Drive, Claude, scores, laptops); `src/core/derive.js` = what each screen shows; `src/screens/*` = Today, Sessions, Questions, Insights, Coach, Settings, SignIn; `src/components/Cat.tsx` (the cat), `Celebration.tsx`, `StreakCard.tsx`. `npm run build` writes `web/index.html` + `web/assets/`. |
| `web/` | The website as served: built `index.html` + `assets/` (from `site/`), plus the modules the build bundles and tests import: `profiles.js` (sign-in), `names.js` (file name rules), `uploader.js` (send to the Drive script), `drivestore.js` (read from the Drive script), `drive.js` (old Google sign-in path), `drive-config.js` (URLs/IDs), `privacy.html`, `codec/` (copy). |
| `apps-script/` | `Code.gs` (the Drive script) and `README.md` (deploy and update steps). |
| `scripts/` | `sync-codec.mjs`, `export.mjs` (developer export to CSV/JSONL), `skeleton-to-html.mjs` (diagnostic outline → HTML). |
| `test/` | `unit/`, `independent/` (black-box tests written by a separate tester agent from SPEC only), `e2e/` (real Chrome with the real extension, the website, a fake Drive), `fake-site/` (fake mock pages incl. a GMAT Club clone under `gc/`), `fixtures/sites/`. |
| `docs/` | `HANDOFF.md` (this file), `FIXER.md` (daily auto-fixer rules), `FIXER-LOG.md`, `STORE.md` (store publishing). |
| Root | `AGENTS.md` (log; read first), `CLAUDE.md` (points to AGENTS.md), `SPEC.md` (contract), `README.md` (shareable intro), `index.html` (redirects to `web/`), `.nojekyll`. |

---

## 3. What gets recorded, and where it is stored

### 3.1 Per section: the section image `…_<sid8>.png` (MTPNG v1, `SPEC.md` §2)
A valid PNG whose pixels show a summary card. Private chunks carry the data:
- `mkSn`: `"MKT1"`, version, SHA-256, then deflate of: **meta** JSON, **questions** JSON, **events** (binary: type, dt, question, arg), **cursor** (binary zigzag deltas, normalised 0..10000).
- `mkLb`: append-only label patches. `mkRv`: review image (answer keys for other sections).
- A bottom pixel strip `MKP1` holds a "core" copy that survives metadata stripping (not JPEG).
- Every image is decoded again after encoding and compared before it is saved.

**meta** includes: `sid`, `exam`, `platform`, `mock`, `section`, `startUtc`, `tzOffsetMin`, `durationMs`, `deviceId`, `ext` (version), `adapter`, `endReason` (`paused`, `page-closed`, `idle`, `manual`, …), `recovered`, **`person`** (since v0.6.0).

**questions** include: `i`, `label`, `fp` (fingerprint), `stem`, `options`, `type` (`mcq`/`tita`), `final`, `correct`, `answer` (official key), `answerSource`, `solution` (explanation posts, ≤12k chars), `title`, `url`, `topic`, `subtopic`, `difficulty`, `level` (e.g. 705-805), `tags`, `previous` ("correct last time"), `prefilled`.

**events** (`SPEC.md` §2): 1 enter, 2 leave, 3 select, 4 clear, 5 text, 6 mark, 7 unmark, 8 focus lost, 9 focus gained, 10 idle start, 11 idle end, 12 hover option ≥300 ms, 13 scroll, 14 submit, 15 pause (sleep gap), 16 calculator.

**Derived metrics** (`codec/metrics.js`): time, reading time before the first answer, visits, changes, answer trail (e.g. C>D>E>D), hovered options, focus-lost time, idle time, marked, patterns (skipped, fast lucky guess, time sink, rushed and wrong, second guess…).

### 3.2 Per question: `…_<sid8>/Q<label>.png`
One image per question: the **picture of just the question element**, a text strip and a JSON chunk `mkQn` = `{meta, i, question, metrics, events, qid, html}`.
- **Picture:** the question element is rendered itself (clone + computed styles → SVG foreignObject → canvas), like "inspect element", including parts below the screen. Fallback order: site setting `question` selector → box learned from where the student clicks (remembered per site) → cropped screenshot → full screenshot. No pictures are taken after the answer is revealed, so they never spoil it.
- **HTML "stencil"** (v0.6.0): `html.question` (before answering) and `html.answer` (after reveal). Scripts, frames and event handlers are removed, MathJax source is kept, links are made absolute, ticked and typed state is kept, capped at 300 KB.
- **Answer picture** `Q<label>-answer.jpg` (JPEG since v0.5.2, PNG if JPEG fails): the same box after Submit/Show answer. It's plain, carries no data, and sits behind "Show answer".
- `index.html` per section: an offline review page (picture, options, "Show answer" dropdown with the key, answer picture and explanation, a link to the original page, every number). `links.txt`: label, title, URL.

### 3.3 File names (never collide, sort by time)
```
MockTracker/[<Name>/]YYYY/MM/YYYY-MM-DD_HHMMSS_<EXAM>_<platform>_<mock>_<section>_<sid8>.png
MockTracker/[<Name>/]YYYY/MM/<same name without .png>/Q<label>.png | Q<label>-answer.jpg | index.html | links.txt
MockTracker/[<Name>/]diagnostics/YYYY-MM-DD….json
```
- `YYYY/MM` is **year/month** (e.g. `2026/12` = December). The day is in the file name. The owner first read "12" as the 12th day; it's the month.
- The time in the name is **local time when recording started**. Drive's "Modified" column shows the upload time; the website uses the time stored inside the image.
- `<Name>/` is added when a person is chosen in the extension (v0.6.0+). Older files sit straight in `MockTracker/`.
- Chrome may add ` (1)` for duplicates; this is allowed.
- The **identity is the `sid` inside**, never the file name.
- Allowed names are checked by `web/names.js` and the same regexes in `apps-script/Code.gs` (a unit test keeps them identical).

### 3.4 Size (measured on real files)
About 133 KB per question with PNG answer pictures. With JPEG answer pictures it's about 7 GB a year at 300 questions a day. The free 15 GB is shared with Gmail and Photos. As of 2026-12-12 the account had used 46 MB.

---

## 4. The extension (v0.6.2)

**Install/update:** in `chrome://extensions` (or `edge://extensions`), turn on Developer mode, click Load unpacked, and choose the `extension` folder. Then double-click `extension\updater\install.cmd` once: from then on new releases install themselves (SPEC §8.2; log in `%LOCALAPPDATA%\MockTracker\updater.log`). Without it: replace the folder and click ↻ reload.

**Popup:** ▶ Start / ⏸ Pause (a real on/off switch kept in storage), with Alt+Shift+M as a shortcut. The badge shows REC / ✓ / II / OFF / ASK.
- "Back up to Google Drive": choose the name + passcode, which is checked against the Drive script. The status line says "☁ Backing up to <Name>'s Google Drive · N waiting / all sent".
- Under "More": Copy full log, save the last 30 days again, open the folder.

**On the page:** a small pill (in a closed shadow DOM, `[data-mock-tracker]`): "● Recording · section · Q · mm:ss", with a Pause button. Toasts appear for started and saved. The pill hides while pictures are taken.

**Detection:**
- A generic detector looks for question number + options/text box.
- Per-site **adapters** in `adapters.json` (data only, fetched daily from GitHub `main`, bundled copy as fallback):

  | Field | Meaning |
  |---|---|
  | `question` | selector for the question element |
  | `stem` | the question text |
  | `options`, `selected` | the answer options, and how a chosen one is marked |
  | `answerAttr` | where the official answer lives |
  | `previous` | "Correct last time" |
  | `mockName` | fixed name for the session |
  | `labelFromTitle` | one question per page, named by its title |
  | `pageFacts` | type, difficulty and tags read from page text **and the page title** |
  | `continueAcrossPages` | one session across Next-Next-Next, with 90 s grace |
  | `noSubmitEnd` | Submit answers one question; it doesn't end the session |
  | `solutions` | explanation posts |
  | `pictureHide` | toolbars to drop from pictures |
  | `parts` | multi-part answers (Data Insights drop-downs and Yes/No grids), recorded as "D,E" |
  | `answerRegex` | patterns for the answer key |

- **GMAT Club** (real markup checked in the owner's Chrome):
  - question element `.gc-q-item`; official answer `data-official='{"1":{"s1":"B"}}'`
  - stem `.gc-q-stimulus`; options `label.gc-q-option`; "Correct last time" `.gc-qw-last`
  - replies `#posts .post-wrapper.post-separator .item.text` (quotes and VerbalBot removed)
  - type: the title "… : Critical Reasoning (CR)", or "Sentence Correction (SC)", "Problem Solving (PS)" …, mapped to Verbal / Quant / Data Insights
- Also handled: shadow DOM, split frames (shared labels), prefilled answers (GMAT Club re-ticks your old answer: stored as `prefilled`, not as a choice), resume after reload/update, sleep → PAUSE, crash recovery from a journal.

**Not saved as a recording (logged as `skip`), but kept for 14 days** (popup More → Save skipped sections saves them anyway):
- pages with no real question
- recordings where nothing was answered and either it lasted under 60 s **or it had ≤2 questions** (v0.6.2: a tab left open was being re-recorded at every pause)
- review images with no answers

**Never watched:** a built-in list (claude.ai, **\*.claudeusercontent.com**, ChatGPT, Gmail, Docs, GitHub, github.io, YouTube, WhatsApp, Notion, Reddit, Outlook), non-http pages (`about:blank`), plus `ignoreHosts` from `adapters.json`.

**Exam guard (`guard.js`):**
- Hard list: real proctored exam software and hosts. Nothing ever records there, and site settings can never loosen it.
- Soft list: asks before recording, and logs every place it stopped itself.

**Saving:**
- Every file goes through `quietDownload()`, which hides the download bubble, puts the file in the person's folder, queues it for Drive in the **outbox**, and retries a failed download twice before logging an error.
- Section images also get a 30-day safety copy in IndexedDB ("save my last 30 days again").

**Drive outbox (v0.6.0):** IndexedDB `mt` v3, store `outbox`, keyed by Drive path, holding base64 + SHA-256. It's sent in bundles (≤10 files or 6 MB) to the script's `put`, right after each section and on the `outbox` alarm every 5 minutes. A file leaves only when Drive confirms it. While offline it just waits (logged once per 30 minutes). `uploadUrl` can be overridden from `adapters.json`.

**Pulse (v0.6.6):** every 5 minutes, after each save and on Pause/Start, the laptop writes `MockTracker/<Name>/pulse/<device>.json` through the Drive script: version, on/paused, open and kept-skipped sections, files waiting, last Drive error, recent saves, last 200 log lines. Read it with the script's `getPulse`, or on the website under Settings & help → Laptops. A laptop that stops pulsing is off, offline, or Chrome is closed.

**Folder listing (v0.6.7):** each pulse also lists the laptop's MockTracker folder as Chrome's download records know it: every file the extension saved, with size, time, finished/failed, and whether it's still on disk (failed and missing files listed separately).

**Progress saves (v0.6.7):** in a long run, after 15 answered questions or 30 minutes (site settings `checkpointAnswers`, `checkpointMinutes`), the section is saved when moving to a new question and recording carries on in a new section (`endReason: checkpoint`).

**Data Insights on GMAT Club (v0.6.6–v0.6.8):** graphs (drop-downs), tables (Yes/No grid), Two-part Analysis (two columns A–E) and Multi-Source Reasoning are recorded. Part answers are saved as text "D,E" ("-" for a blank part), and the official key the same way. A Multi-Source box holds several questions (q1, q2…, one shown at a time); each is recorded separately as "<title> · Q1", "· Q2" with its own key and fingerprint.

**Internet drops:** a section cut off by a dropped connection is saved as soon as the page comes back, and Pause saves every open section.

**Logs:** `chrome.storage.local.log` (last 500 entries). The popup shows recent ones, and "Copy full log" copies everything with the version and outbox state.

---

## 5. The Drive script (`apps-script/Code.gs`, v4 — live since 13 Dec 2026)

A Google Apps Script web app that **runs as the owner** ("Execute as: Me", "Who has access: Anyone"). Nobody signs in to Google. Every request is a `text/plain` POST, which avoids a CORS preflight that Apps Script can't answer, carrying `{name, code, action, …}`. The name + passcode must match a hash in `PEOPLE`.

| Action | Does |
|---|---|
| `list {known:{month:rev}}` | Returns `revs` plus only the months whose revision differs (`{path, sha256, size, version}`). First checks Drive's bin (one `searchFiles('trashed = true')`, each binned file looked at once via `bin-seen.json`) and marks binned files as `removed`. |
| `have {files:[{path,sha256}]}` | Which of these Drive already has, counting files you removed in Drive, so they aren't sent again. |
| `put {files:[{path,sha256,data}]}` | Saves a bundle (≤ ~10 MB). Per-file results: `new`, `updated`, `skipped`, or an error ("not a Mock Tracker file name", "file arrived damaged"). A changed file moves its old copy to `_versions/<name> (vN date)`. The log is written once per bundle. |
| `get {paths}` | Returns files as base64, up to ~20 MB per call. Files deleted by hand are reported as `gone` and forgotten. |
| `getState` / `putState` | `dashboard-state.json`: topic labels, answer-key verdicts, reports. **Merged**, never overwritten, so two devices can't wipe each other. |
| `upload` / bare `{path,…}` | v1 compatibility (one file per request). |
| `docPut {key, doc}` / `docGet {key}` / `docList {prefix}` | General JSON documents in `MockTracker/<Name>/data/<key>.json`, plus an `extra/…` file area for put/get, so new features never need a redeploy (v4). |
| `pulse {device, data}` / `getPulse` | A laptop's status file `pulse/<device>.json`, overwritten each time (no versions, not in the log) / all of a person's pulses. |
| `GET` | `{ok:true, app:'mock-tracker-uploader', v:3}` (health check). |

**Drive layout** for each person: `MockTracker/<Name>/YYYY/MM/…` (same as the laptop) plus:
- `index/<YYYY-MM>.json` (`{files:{path:{id,sha,size,version,at}}, removed:{path:sha}}`)
- `index/revs.json`
- `dashboard-state.json`
- `_versions/`

`MockTracker/bin-seen.json` is shared. The old v1 single `sync-index.json` migrates by itself and is renamed `sync-index (moved to index folder).json`.

**It can't delete anything**, by design. Clean up junk by moving it to the bin in Drive; the script notices and remembers.

**Updating the script:** script.google.com → the project → paste the new `Code.gs` → Save → **Deploy → Manage deployments → ✎ → Version: New version → Deploy**. The URL stays the same. Changing passcodes means editing `PEOPLE` here **and** `web/profiles.js`.

**Verified live (2026-12-12):** ping returned v2, a wrong passcode was refused, both people's folders exist, the browser permission header is present, the migration happened (`index/2026-12.json`), and Tushar's 13 real files went up and a re-sync uploaded nothing.

---

## 6. The website

### 6.1 Two copies
- **GitHub Pages** (main use): folder sync, Drive (via the script), profiles, Claude through an Anthropic API key pasted under Settings (kept in this browser, sent only to api.anthropic.com) or "Copy prompt".
- **claude.ai copy** (artifact): Claude through the user's claude.ai account (`sample` capability), history in the artifact database (`db`, collection `data/users/<uid>` for Tushar, `data/users/<uid>/people/<name>` for others). It **can't** read local folders or reach Google (sandbox), so you add images by hand there. Republish with `publish_files` (mode `replace`) from `web/`: `index.html` and every file in `web/assets/` (hashed names change each build).

### 6.2 Sign-in ("Who's studying?")
- Shown on first visit, after a cache clear and after **Switch user**. The name + passcode are checked by SHA-256 in `web/profiles.js`, then remembered in `localStorage['mt-profile']`.
- Everything is per person:
  - IndexedDB/localStorage keys prefixed `<Name>:` (**Tushar keeps the old unprefixed keys** so his earlier history stayed)
  - the Drive folder
  - the activity log
  - the browser's Drive copy
- Unnamed older files (top level of `MockTracker/`) belong to **the first person who syncs on that computer** (`localStorage['mt-unnamed-owner']`), so later users of the same computer never take them. The owner asked for this instead of a question.

### 6.3 Where data comes from (fastest first)
1. **This laptop's folder** (remembered with the File System Access API; Chrome/Edge on a computer only). Rescanned every 5 minutes while the tab is open, plus **Sync now**. A folder is accepted only if it looks like MockTracker. **Change folder** is always available.
2. **This browser's copy** of earlier Drive downloads (IndexedDB `mocktracker-drive`).
3. **Drive**: section images now (they hold all the numbers); **question pictures only when their card comes on screen**, 20 at a time, with a grey shimmer while loading. A brand-new device downloads about 0.5 GB per year of history, not about 5.5 GB.
4. A progress bar shows: moving while Drive is asked, filling while files download.

Folder sync also uploads new and changed files to Drive, through `uploader.js`.

**Guards:**
- A file Mock Tracker didn't make stops sync with a **big red box** listing the files (rename, remove, or "Skip these files"). `desktop.ini`, `Thumbs.db` and part-downloads are ignored.
- Another person's folder is never synced into yours.

### 6.4 What the page shows (screens, since 16 Dec 2026)
Separate screens with a floating dock at the bottom (animate-ui BottomNavigation) and an animated hand-over between them (motion-primitives TransitionPanel). The screen is in the address (`#today`, `#sessions`, `#questions`, `#insights`, `#coach`, `#settings`). Light/dark follows the computer, with a sun/moon button in the top bar (remembered as `mt-theme`).
- **Sign-in:** the waving cat over a glowing card, names with a sliding highlight, a 4-box passcode (animate-ui input-otp).
- **Today:** greeting, red/amber alerts (files Mock Tracker didn't make; laptop problems), streak card (sliding number, border light while alive, 14-day bars), stats (counting numbers, tooltips), section chips, **What to work on next**, **Redo your mistakes** (SPEC §13.1: every wrong question comes back after 1, 3, 7, 21 days until right on four later days; 10 a day with a link to its page; worked out from the recordings, so redoing it with the extension on ticks it off), **Practice test scores** (projection, chart, add/delete, target), **Your recordings** (folder, Drive, add images by hand).
- **Sessions:** pick a session; one tile per question (result, answer → key, time bar, changes); the question's full story in a side panel (desktop) or a dialog (phone), with "Save topic".
- **Questions:** the question bank: search + filters (Radix selects), cards that morph into the detail view (motion-primitives MorphingDialog); pictures load from Drive as cards come near the screen; 24 per page.
- **Insights:** section tabs (gliding highlight), sortable/filterable topics table (Marks lost, Why wrong), time per question, common mistakes, weekly trend, problems in recordings.
- **Coach:** Claude's report for a session (copy prompt / write), earlier reports; topic labelling and answer-key checks.
- **Settings:** accordion: Recordings & Drive (+ pages the extension couldn't read), Laptops (fetched each time it opens), Claude key, Ask for a change, Activity log, Account.
- **Celebration:** every 100 new questions since the last one (per person, per browser: `mt:celebrated:<name>`), a dialog with the animated cat (CSS-only SVG), a counting "+N", confetti, totals and streak. `?celebrate` in the address previews it.
- Size: first visit ≈ 242 KB compressed (React DOM and Motion are most of it); the other screens load on first open (3–5 KB each).

- **Pace warning (extension, v0.7.1, SPEC §13.2):** on GMAT Quant/Verbal/DI questions the Recording label turns amber past the exam's pace (129/117/135 s) and shows the time on the question; past 1.5 × (+90 s with a passage) a card says "m:ss on this question … pick your best guess and move on" once. Popup switch; log `kind: pace`. Siddhi's data (22 Dec): 93 % of her answers are within pace, so it rarely shows. A "keep your first answer" nudge was considered and **not built**: her changed answers went wrong → right 65 times and right → wrong once.

### 6.5 Making the numbers right (learned from Siddhi's real data, 2026-12-12)
- **Junk is left out** (`History.isNoise`, applied when the website reads images and on load from the claude.ai database): the tracker's own pages, blank frames, and recordings with ≤2 questions and nothing answered (unless stopped by hand). Pictures of skipped questions *inside* real sessions are kept.
- **`History.tidy`** (in the codec; runs before compacting and again on records saved earlier):
  - GMAT type from a cut-off title (": Sentenc…"), Sentence Correction tags, or the subtopic alone
  - section filled from its questions when blank
  - a forum profile box ("Kudos:", "Joined:", "Expert … GMAT") is not a passage

  It does not drop anything, so the codec contract (independent tests) still holds.
- **Reading Comprehension wording** (v0.7.0, SPEC §12): the question's wording and options are saved as `prompt`/`options` (the passage stays in `stem`), and older recordings get them from their question pictures' page copies. `History.rcType` turns the wording into a type (Inference, Detail, Main idea / Purpose, …), which becomes the RC sub-topic. A "passage" that was GMAT Club's menu bar or a forum post is dropped.
- The audit: the truth from her raw images vs the dashboard before and after.

  | | Truth | Dashboard before | Dashboard after |
  |---|---|---|---|
  | Sessions | 19 | 37 | 19 |
  | Attempts | 208 | 226 | 208 |
  | Questions | 203 | 212 | 203 |
  | Answered | 199 (151 right, 48 wrong, all keyed) | | |
  | Quant | 56 | | 56 |
  | Verbal | 152 (95 CR + 57 SC) | | 152 |
  | Sentence Correction label | — | "na · Unlabeled" | Sentence Correction |
  | Accuracy | 76% | 76% | 76% |

### 6.6 Claude features
- Topic classification in batches. Sets (RC passages) are labelled together. Labels carry a confidence and a source, ranked **user > claude-strong > claude**. Low-confidence labels are rechecked with the strong model.
- Answer-key check: a confident "disagree" marks the key **disputed** and leaves it out of accuracy.
- Coach's report per section.
- Claude only ever sees compact JSON, never raw images or cursor streams, to keep token use low.

---

## 7. Developer workflows

### 7.1 Tests (run browser files one at a time; in parallel they slow each other down)
```
node scripts/sync-codec.mjs
node --test test/unit/*.test.mjs test/independent/*.test.mjs            # 184, about 1 min
node --test test/e2e/web.test.mjs test/e2e/uploader.test.mjs test/e2e/drive.test.mjs   # website, fake Drive
node --test test/e2e/ext-drive.test.mjs                                 # extension → Drive outbox
node --test test/e2e/e2e.test.mjs test/e2e/sites.test.mjs               # extension basics, site settings
node --test test/e2e/e2e-v2.test.mjs                                    # extension v0.2+ (about 10 min)
```
- Browser tests use Chrome for Testing at `/usr/bin/google-chrome` and Playwright at `/opt/npm-tools/node_modules/playwright`.
- `test/e2e/fake-gas.mjs` runs the **real `Code.gs`** on a fake Drive.
- `test/independent/` is written by a separate tester agent from `SPEC.md` + `persona/PERSONA.md` only. Don't edit it to fit the code: fix the code, or change the spec deliberately.

### 7.2 Shipping a change (every time)
1. Spec (if it's behaviour) → code → tests. Edit `codec/` only at the source, then run `sync-codec`.
2. Bump `extension/manifest.json` if the extension changed. Bump `adapters.json` `version` if site settings changed.
3. Update `AGENTS.md` **Status and Log** (required by `CLAUDE.md`).
4. Commit with the attribution lines and push to `main`. Pages updates in about a minute.
5. Extension: nothing to copy. Both laptops pull the new release themselves (SPEC §8.2).
6. Website: `cd site && npm ci && npm run build` (writes `web/`), commit `web/` too (CI fails if it's out of date), then republish the claude.ai copy.
7. If `Code.gs` changed, ask the owner to paste and deploy a **New version**.

### 7.3 Reading the data yourself
Download `MockTracker/<Name>` from Drive as a zip, unzip it, and run `node scripts/export.mjs <folder>`. You get `_export/`:
- `attempts.csv` (one row per attempt with every metric, the website's topic `topicBy`, and the answer check `keyCheck`)
- `events.csv` (every event with its time)
- `sessions.csv`
- `questions.jsonl` (text, options, key, explanation, link, **saved HTML**)
- `skipped.txt`

Claude can also read a person's Drive through the script (`list`/`get` with that person's name + passcode). That's how the 2026-12-12 audit was done.

### 7.4 Recovering attempts the extension missed
From GMAT Club's Error Log (the signed-in account's attempts: question, category, difficulty, right/wrong, date): put the rows in a JSON file and run `node scripts/recover-gmatclub.mjs rows.json <Name> --upload <script URL> <passcode>`. Each day and section becomes one recovered section (no timing; counted in accuracy, not in time averages). Running it twice changes nothing.

### 7.5 Debugging an upload problem
1. Website → Settings & help → Activity log → **Copy log**.
2. Extension popup → More → **Copy full log**.
3. A GET to the script URL should return `v:2`.
4. `list` with the person's name + passcode shows what Drive holds.

---

## 8. Automation
- **Fixer** (scheduled Claude task `trig_01HwCejdrU1HnFHb8KZDKene`, "Mock Tracker fixer (runs only when asked)", auto mode). Since 2026-12-13 it has **no daily schedule**: the owner asked for it to run only after he presses Send on the website's "Ask for a change". The website can't start it (it's public and can't hold a key to the Claude account), so the owner says "run the fixer" in a Claude chat and the agent calls `fire_trigger` with that id. Its only planned run is 2027-12-31, a placeholder that keeps it stored; move it before then if needed. When it runs it follows `docs/FIXER.md`:
  - `diagnostic` issues → it may only change `adapters.json` (+ fixtures, logs) on `main`, after every test passes
  - `feature`/`bug` issues → it works on branch `auto/issue-<n>` and never merges to `main`
  - it logs to `docs/FIXER-LOG.md`
- **CI:** `.github/workflows/tests.yml` (module tests + the codec copy check) and `browser-tests.yml` (every browser test file, one at a time, in Chrome for Testing). `release.yml` (version bump → tests → zip → GitHub Release → store upload when secrets exist; see `docs/STORE.md`).
- **Site settings** reach installed extensions within a day (the daily fetch from GitHub raw).

---

## 9. Decisions and why (the important ones)

| Decision | Why |
|---|---|
| Data inside PNG images, with a pixel fallback | The owner wanted images as the record. They open anywhere, survive copying, and can be rebuilt from scratch. |
| Never defeat screen-capture blocking or DRM; never record proctored exams (hard list, can't be loosened remotely) | Ethics and terms. Capture goes through the page itself, review pages, or photos. |
| Extension, no desktop app | Everything needed (DOM, downloads, screenshots) is available to an extension. Nothing to install. |
| Pictures of the question element, not full screenshots | The owner found full screenshots full of noise. Element pictures go beyond the screen. Learned from clicks, screenshots as the fallback. |
| No pictures after the answer is revealed; the answer picture sits behind "Show answer" | Pictures mustn't spoil revision. |
| Answer pictures as JPEG | They carry no data and were 85% of the space: about 14.5 GB → about 7 GB a year. |
| HTML stencil saved too | A third copy of the question (after picture and text), so anything missed can be re-read later. |
| Real Pause switch | The old toggle restarted itself a second later. |
| Quiet downloads | The download bubble for every image annoyed the owner. |
| Drive through Apps Script, not Google sign-in | The owner didn't want anyone signing in. The script runs as the owner. Free. |
| Extension backs up by itself (outbox) | Before this, nothing reached Drive unless the website was open: a real data-loss risk. |
| Monthly Drive logs, bundled uploads, browser keeps old months | One growing log would have reached about 16 MB a year and slowed every load and upload. |
| Laptop first, then browser copy, then Drive; pictures on scroll | The owner: "if it's not in local, pull from Drive". Keeps a new device's first load small. |
| Drive is the record; the laptop folder is a drop-off | The owner: "local only temporary storage". |
| Profiles with 4-digit passcodes (hashed) | Two friends on shared accounts mustn't mix data. Not security; the owner accepted this. |
| Unnamed old files go to the first person who syncs on that computer | The owner: the signed-in person already says whose they are. Avoids asking. |
| Files you bin in Drive stay removed | So junk doesn't come back from the laptop. |
| Strict file-name rule + red box | The owner wanted anything not made by Mock Tracker flagged loudly. |
| Junk filtered in the website, not in the codec | The independent tests allow short unanswered sessions; the junk rule belongs to the product layer. |
| Labels: user > claude-strong > claude; small topics shrunk toward the average | The owner's corrections always win; one bad question shouldn't top the list. |
| Auto-fixer may only touch `adapters.json` on `main`; code goes on branches | Safe automation. Code changes are reviewed by the owner. |
| Folder = year/month | Kept after discussion (2026-12-12); the owner said it's fine. |

---

## 10. Known limits and open items

**Not captured:**
- on-screen calculator, scratchpad or highlighter use
- video explanations (link only)
- images inside a question exist in the picture but only as links in the HTML
- sites that block screenshots get text + HTML only
- questions never opened in a section

**Other limits:**
- The claude.ai copy can't read folders or reach Drive (sandbox).
- The folder sync only works in Chrome/Edge on a computer, and while the tab is open. The extension's own backup covers the rest.
- Chrome sometimes asks again before reading a folder ("Allow on every visit" helps). Until then the site loads from Drive.
- Data Insights on GMAT Club: drop-downs and Yes/No grids are supported (v0.6.6). Multi-Source Reasoning tabs and Two-Part Analysis haven't been seen on a real page yet.
- The CAT sites have no adapter yet (they need a page's HTML from a real CAT mock).

**Open items:**
- **Extension auto-update:** chosen: GitHub Release + PowerShell pull + self-reload (SPEC §8.2), for speed (no store review). Confirmed on the owner's laptop 2026-12-12.
- The website shows a banner when a laptop's pulse shows a problem (silent for a day, files waiting, failed or missing files, kept-skipped sections, older version).
- Tushar's Drive still holds 5 junk recordings uploaded by mistake on 2026-12-12 (`…013521_OTHER…`, `…013521_GMAT…`, `…013519_GMAT…`, `…012908_GMAT…`, `…021205_REVIEW…`). Move them to the bin in Drive; keep `…021104…` and `…021140…`.
- Consider: a compact data pack for brand-new devices (worth it after about 6 months of data); a CAT adapter; calculator/scratchpad events.

---

## 11. Timeline (short; details in `AGENTS.md` Log)
- **12-10:** spec, persona, codec, extension v0.1–0.2, independent tests, website, GitHub Pages, daily fixer.
- **12-11:** first real GMAT Club sessions → v0.3–0.5:
  - prefilled answers, real stem, official key from `data-official`
  - quiet downloads, on-page pill, real Pause
  - element pictures + answer pictures, explanations, links, 90 s grace
- **12-12:**
  - profiles; Apps Script Drive (deployed by the owner)
  - Drive is the record; laptop first; JPEG answers
  - v0.6.0 audit fixes (extension outbox, per-person folders, HTML stencil, monthly logs, retries, export)
  - activity logs; change folder; unnamed-file rule
  - Siddhi data audit → v0.6.2 + numbers corrected
  - layout clean-up; this document

---

## 12. Access: how a new agent gets everything the previous one had

The private details (passcodes, ready-to-run commands, the laptop's device name) are on a **private page in the owner's Claude account**: **"Mock Tracker access (private)"**, https://claude.ai/artifact/X6yKbcZEKpDhSvA8cL6mEg (slug `f3c79664-ac5a-43d4-8706-b00969338e61`). Only the owner's account can open it. A Claude session on that account reads it with the artifacts tool `read_artifact`, or finds it with `list_artifacts` and the query "Mock Tracker access". **Never copy anything from it into this repo**, an issue, a commit message or a public page.

| Access | What it lets you do | How a new agent gets it | Check |
|---|---|---|---|
| **Drive (through the Drive script)** | List, read and add each person's files and dashboard state, with no Google login | Script URL (§0) + the person's name and passcode, from the private page | `GET` the URL → `"v":2`; `list` for both people → `ok:true` |
| **Drive script code** | Change `Code.gs` behaviour | Edit `apps-script/Code.gs` in the repo; **the owner** pastes it and deploys a New version (an agent can't log in to Google) | Health call shows the new `v` |
| **GitHub** (`chytushar07/mock-tracke`) | Push code, Pages deploy, issues | Repo tool `add_repo` (owner `chytushar07`, repo `mock-tracke`, access `push`) → clone → `register_repo_root`. If refused, the Claude GitHub App needs access to the repo (claude.ai → Settings → Connectors) | `git push` works; tests pass |
| **Owner's laptop** (desktop bridge) | Put extension updates in his extension folder; read recordings to check them (ask first) | Only in a chat opened from the **Claude desktop app** on that laptop with `Downloads\MockTracker` and `Downloads\mock-tracke-main` added (+ menu → Add folder). Device name and paths are on the private page | `get_device_info` lists both folders |
| **Owner's Chrome** (Claude in Chrome) | Inspect a mock site's real page markup to write an adapter | The owner's Chrome with the extension connected; ask before using it | Tabs list returns |
| **claude.ai copy of the website** | Republish `web/` there | Same Claude account; artifacts tools, slug in §0 | `get_artifact` shows a version |
| **Mock Tracker MCP** (`mcp/`) | Claude reads both people's questions and numbers from any claude.ai chat | Owner deploys on Render (`render.yaml`, `mcp/README.md`) and adds `https://<service>.onrender.com/mcp/<MCP_TOKEN>` as a custom connector; the URL and token go on the private page, never in the repo | `GET /health` → `ok:true`; `overview` for Siddhi answers |
| **Fixer scheduled task** (runs only when asked) | Run the fixer after a request is sent; change or pause it | Scheduling tools on the same account, id `trig_01HwCejdrU1HnFHb8KZDKene`; change it only when the owner asks | `list_triggers` shows it |
| **Siddhi's laptop** | None directly | She updates the extension from the GitHub zip; her data is reachable through the Drive script | Her Drive `list` shows recent files |
| **Anthropic API key** (GitHub copy's Claude features) | Topic labels and reports outside claude.ai | Kept only in each person's browser; ask the person | — |

**First five minutes for a new agent:** read this file and `AGENTS.md` → open the private access page → run its access check (health, `list` for both people, `add_repo` + tests, `get_artifact`, `list_triggers`, and the bridge only if needed) → tell the owner anything that didn't answer and what he needs to do (usually: open the chat in the desktop app and add the two folders, or redeploy the script).

---

## 13. Glossary
- **Section / session:** one practice run, saved as one section image. On GMAT Club, one run of Next-Next-Next.
- **sid:** unique session id inside the image; `sid8` is its first 8 characters, used in file names.
- **fp:** fingerprint of a question; the same question across attempts.
- **Adapter / site settings:** per-site selectors in `adapters.json`.
- **Outbox:** the extension's queue of files waiting for Drive.
- **Stencil:** the question's cleaned HTML saved inside its image.
- **Junk / noise:** recordings that aren't practice (see 6.5).
- **Tidy:** filling in type and section, and dropping a fake passage (see 6.5).
- **Record everything (extension v0.8.0, SPEC §15):** on a test screen it doesn't know, the extension asks "Record everything?" and keeps every screen, picture, selection and click; Drive gets `data/raw-<rid>.json` (+ `rawimg-…` pictures). The website's Today card "Recordings to work out" has Claude turn them into normal sessions (`codec/raw.js`). Nothing is asked on proctored or ignored sites or while paused.
