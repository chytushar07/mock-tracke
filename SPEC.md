# Mock Tracker — Specification (v1)

Goal: record everything a student does in a CAT/GMAT practice mock, store it **losslessly inside one PNG per section**, and let a website turn thousands of those PNGs into Claude-written analysis (topics, trends, error patterns).

Out of scope by design: defeating OS screen-capture blocking/DRM; running during a real proctored exam.

## 1. Components
| Part | Path | Runs on |
|---|---|---|
| Codec (PNG read/write, binary encoding) | `codec/mtpng.js` | browser + Node 18+ (ES module, no deps) |
| Metrics (derived per-question stats, auto error patterns) | `codec/metrics.js` | browser + Node |
| Browser extension (Chrome/Edge, MV3) | `extension/` | user's Windows PC |
| Analysis website | `web/index.html` | Claude artifact page (uses `db` + `sample`) |
| Fake mock site + tests | `test/` | CI / this workspace |

## 2. The PNG ("MTPNG v1")
A normal, valid PNG (opens in any viewer) whose pixels show a summary card, plus private ancillary chunks placed before `IEND`:

| Chunk | Count | Content |
|---|---|---|
| `mkSn` | exactly 1 | Session payload: `magic "MKT1"`, `u8 version`, `32-byte SHA-256 of raw body`, then deflate(raw body) |
| `mkLb` | 0..n | Label patch, append-only. deflate(JSON `{seq, at, by, sid, patches:[{q, set:{...}}]}`); later `seq` wins per field |
| `mkRv` | 0..1 | Marks a *review image*: holds patches for other sessions (`targets:[sid...]`) and no `mkSn` |

Chunk names follow PNG rules: ancillary, private, safe-to-copy — viewers and editors keep or ignore them, never fail.

### Raw body = sections, each `varint length + bytes`
1. **meta** (UTF-8 JSON): `{v:1, sid (UUIDv4), exam:"CAT"|"GMAT"|"OTHER", platform (host), mock, section, startUtc (ISO), tzOffsetMin, durationMs, deviceId, ext (version), adapter, recovered (bool), strings:[...]}`
2. **questions** (UTF-8 JSON array): `{i, label, fp, stem, options[], type:"mcq"|"tita", final (option index | string | null), correct (bool|null), answer (correct key|null), solution, images:[{mime, b64}], topic, subtopic, difficulty, platformTimeMs}`
3. **events** (binary): repeated `u8 type, varint dtMs (since previous event), varint q, varint arg`
4. **cursor** (binary): repeated `varint dtMs, zigzag-varint dx, zigzag-varint dy`; coordinates are viewport-normalised 0..10000, first sample delta from (0,0)

Event types: 1 Q_ENTER, 2 Q_LEAVE, 3 SELECT(arg=option), 4 CLEAR, 5 TEXT(arg=strings index), 6 MARK, 7 UNMARK, 8 FOCUS_LOST, 9 FOCUS_GAIN, 10 IDLE_START, 11 IDLE_END, 12 HOVER_OPT(arg=option, hover ≥300 ms), 13 SCROLL(arg=0..100 %), 14 SUBMIT, 15 PAUSE(arg=sleep gap seconds), 16 CALC(arg 1 open/0 close).

### Pixel layer (fallbacks)
- Top: human/Claude-vision readable summary card (score, pacing bars per question, changes marked).
- Bottom strip: the **core** (meta + per-question summary: label, final, correct, time, changes) written as raw bytes in RGB pixels, prefixed `MKP1 + u32 length + u32 CRC32`. Survives metadata stripping by lossless tools. JPEG-recompression is **not** survivable; the card is the last fallback.

### File naming (never collides, sorts by time)
`MockTracker/YYYY/MM/YYYY-MM-DD_HHMMSS_<EXAM>_<platform>_<mock>_<section>_<sid first 8>.png`
Allowed chars `[A-Za-z0-9._-]`; parts truncated to 24 chars. Downloads use `conflictAction: "uniquify"`. **Identity is the `sid` inside, never the file name.**

### Guarantees
- After encoding, the bytes are decoded again and the SHA-256 + question count compared before the file is saved; on mismatch the encoder retries once from the journal, then saves with `meta.verifyFailed=true`.
- Decoder rejects: bad PNG signature, bad chunk CRC, hash mismatch, unknown major version → typed error, never a crash. It falls back to pixel core, then reports `level: "full"|"core"|"none"`.

## 3. Extension behaviour
- Detects a mock page (adapter config by host, else generic heuristics: question-number text + option group). Starts recording automatically; popup/`Alt+Shift+M` toggles manually.
- **Never records** on proctoring hosts/UA (Pearson OnVUE, ProctorU, Examity, Safe Exam Browser, Honorlock, Proctorio); shows "Exam guard: off".
- Every event goes to the service worker and to a journal in `chrome.storage.local` (flushed ≤2 s). A session ends on section change, submit, tab close, stop, or 15 min of inactivity. Unfinished journals found on startup are finalised with `recovered:true`.
- Time: durations from `performance.now()`; gaps > 60 s with the page hidden or the machine asleep become a PAUSE and are excluded from question time.
- Captures question stem, options and figures from the page DOM (figures ≤ 200 KB each, downscaled to WebP).
- "Capture review page" (popup) builds a review image (`mkRv`) with correct answers, solutions and platform times, keyed to the earlier session(s) of the same mock.

## 4. Metrics (codec/metrics.js) — per question
`timeMs` (sum of enter→leave, minus pauses), `readMs` (first enter → first SELECT/TEXT), `visits`, `changes`, `trail` (ordered answers), `hoverOpts`, `focusLostMs`, `idleMs`, `marked`. Auto patterns:
- `second_guess`: trail contained the correct answer, final is wrong
- `rush`: wrong and `timeMs` < 30 % of the section median
- `sink`: `timeMs` > 2.5 × section median
- `lucky`: correct, `timeMs` < 25 % of median, `readMs` < 15 s
- `unattempted`: no final answer

## 5. Website
- Upload any number of PNGs (files or a whole folder). Decoded in the browser, batches of 25, progress shown. Duplicates (same `sid`) skipped; review images applied as patches.
- Stores per user (private): one compact doc per session (meta, per-question metrics, stem ≤ 600 chars, no cursor, no images) and one label doc per question fingerprint.
- Topic labelling: unlabelled questions sent to Claude 40 at a time; labels cached by fingerprint, never re-asked.
- Report: latest mock in full + history aggregates (per topic/pattern, last 30 days vs before) + last 5 report summaries → Claude → report saved. Input stays under ~25k tokens however big the history.
- The PNGs on the PC remain the master copy; the site can be rebuilt from them at any time.

## 6. Module API (contract for tests)
All functions are ES-module exports; all byte values are `Uint8Array`; all async functions return Promises.

`codec/mtpng.js`
- `encodeSession(session) -> bytes` — `session = {meta, questions, events:[{t, type, q, arg}], cursor:[{t, x, y}]}` where `t` is absolute ms since section start (monotonic), `x,y` 0..10000. Encodes, renders the card + pixel core, verifies by decoding. Missing `meta.sid` → one is generated.
- `decode(bytes) -> {level:"full"|"core"|"none", kind:"session"|"review", meta, questions, events, cursor, labels:[patch...], review, errors:[{code,message}]}`. Never throws. Labels already applied to `questions`. Error codes: `NOT_PNG`, `BAD_CRC`, `HASH_MISMATCH`, `BAD_VERSION`, `NO_PAYLOAD`, `BAD_CORE`.
- `addLabels(bytes, {by, patches:[{q, set}]}) -> bytes` — appends an `mkLb` with the next `seq`; leaves `mkSn` byte-identical.
- `encodeReview({meta, targets:[sid], patches:[{q, set}]}) -> bytes`
- `fileName(meta) -> string` (relative path incl. `MockTracker/YYYY/MM/`)
- `stripPrivateChunks(bytes) -> bytes` (test helper: what a metadata-stripping tool does)
- `EV` — event type constants (names as in §2)

`codec/metrics.js`
- `computeMetrics(decoded) -> [{i, label, timeMs, readMs, visits, changes, trail, hoverOpts, focusLostMs, idleMs, marked, final, correct, patterns:[...]}]`

`codec/history.js` (pure logic used by the website)
- `new History()`; `.ingest(decoded) -> "added"|"duplicate"|"patched"|"rejected"`; `.sessions()`; `.unlabeled(limit) -> [{fp, exam, section, stem}]`; `.setLabels([{fp, topic, subtopic, difficulty}])`
- `.aggregates() -> {byTopic, byPattern, byExamSection, trend}`; `.reportInput(sid) -> object` (JSON size ≤ 100 KB for any history size)
- `.toJSON()` / `History.fromJSON()` for storage

## 7. Decisions on ambiguities (from the independent tester, test/independent/AMBIGUITIES.md)
- `i` is the 0-based question index; event `q` refers to `i`; `q = -1` (stored as varint 0) means "no question"; `arg` is stored as varint `arg+1`, 0 = null.
- `t` is wall-clock ms since section start (`Date.now()` based, clamped to never go backwards), so it **includes** a sleep gap; PAUSE is emitted at resume with `arg` = gap seconds and is subtracted only from the question open at that moment. A pause while no question is open belongs to no question.
- `readMs` = active time on the question (summed over visits) before its first answer, minus pauses; `null` if never answered. Always ≤ `timeMs`.
- `trail` = answers only (option index or TITA string); CLEAR is not an entry and not a change. `changes` = number of moves to a different answer. A→C→B→C→clear→D: trail `[A,C,B,C,D]`, 4 changes.
- Section median uses questions with `timeMs > 0`. "Wrong" means `correct === false`; unattempted is never wrong.
- Only PAUSE is subtracted from `timeMs`; focus-lost and idle time are reported separately but still count.
- Out-of-order events/cursor are sorted (stable) at encode. Duplicate `mkSn`: first valid one is used and `DUPLICATE_PAYLOAD` is reported. Extra error codes: `TRUNCATED`, `DUPLICATE_PAYLOAD`, `BAD_LABEL`, `INTERNAL`.
- "deflate" = zlib-wrapped (RFC 1950), as in PNG. Pixel core: `MKP1`, u32 big-endian length, u32 big-endian CRC-32, then zlib(JSON `{meta, q:[[label, final, correct, timeMs, changes, readMs, visits]...]}`), packed into RGB bytes row-major from x=0 of the strip's first row (alpha, if any, skipped).
- `fileName` uses the **start** time in the user's local time: `startUtc + tzOffsetMin` where `tzOffsetMin` is minutes **east** of UTC (IST = +330). Disallowed characters become `-`; `_` is only the separator.
- `mkLb.seq` = max existing seq + 1; `at` is an ISO string; chunk order in the file is irrelevant. Labels for a missing question are ignored at decode with `BAD_LABEL`.
- History: a review that arrives before its session is held and applied when the session arrives (`ingest` returns `"patched"`). A core-level copy followed by a full copy of the same sid upgrades to full (`"patched"`); anything else with a known sid is `"duplicate"`. `fromJSON` takes the parsed object. Questions with a topic already set are not queued for labelling.
- `hoverOpts` is the ordered list of option indices hovered ≥ 300 ms. Every codec/history function that touches bytes is async; `fileName`, `computeMetrics` and History methods are sync.
- The 200 KB figure limit is enforced by the extension, not the codec.

## 8. v0.2 additions
- **Site settings are data** (`extension/adapters.json`, fetched daily from GitHub `main`; bundled copy in `adapters.js` generated by `scripts/sync-codec.mjs`). Accepted only if valid JSON, every host regex compiles, and `version` ≥ the bundled one. Data only: no code is ever fetched.
- **Guard tiers** (`guard.js`): hard (exam-delivery software, also by user agent) never records and cannot be loosened by remote settings; soft (platforms that also run real exams, e.g. Mettl) waits for the owner's "Record anyway on this site" (remembered per host). Every stop is logged with host + rule.
- **Log**: `chrome.storage.local.log`, last 500 entries `{at, level, kind, host?, msg}`; popup shows stops, errors, updates, recoveries, reviews.
- **Shadow DOM**: all generic queries search open shadow roots. **Frames**: content scripts also run in about:blank/srcdoc frames; a frame showing only the question number shares it (and the section) with the tab's other frames every ≤2 s; the frame with the options records.
- **Diagnostics**: on a page that looks like a test but stays half-detected for 15 s (or on the popup button) a page outline is saved to `MockTracker/diagnostics/*.json`: tags, ids, classes, roles, input states, texts ≤24 chars (longer → `[N chars]`). No question text.
- **Auto review capture**: a page with ≥3 parsed answer keys is captured once, without a click; identical captures within 7 days are ignored.
- **Resume**: a page reload or extension update within 3 min resumes the same section (same sid, `meta.diag.resumed` counts it). A page/frame that disappears without coming back ends its section after 20 s (`endReason: "page-closed"`).
- **Safety copy**: each saved image is also kept in the extension's IndexedDB for 30 days; popup can re-save them. A file saved outside `MockTracker/` raises a warning.
- **Updates** never apply while a section is recording or saving.
- `meta.diag = {cfg, frame, tickErrors, resumed}` in every image.

### 8.1 History API additions (v0.2)
- `.unlabeled(limit)` items also carry `set` (same value for questions sharing an RC passage / DILR set of more than 200 characters, else null), `passage` (≤300 chars), `options` (≤6 × ≤80 chars), `solution` (≤300 chars).
- `.setLabels([{fp, topic, subtopic, difficulty, confidence (0..1), source}])` — `source` ∈ `claude` (default) | `claude-strong` | `user`. Sources rank `user` > `claude-strong` > `claude`; a label is never replaced by one from a lower-ranked source. A label without `confidence` is never "low".
- `.lowConfidence(limit, below = 0.6)` — fps whose label has `source === 'claude'` and `confidence < below`.
- `.toVerify(limit)` — one item per fingerprint for questions answered wrong (`correct === false`) with a known `answer` and a stem, not yet verified: `{fp, exam, section, stem, passage, options, key, yours, solution}`.
- `.setVerdicts([{fp, verdict: 'agree'|'disagree'|'unsure', confidence, claudeAnswer, note}])`. A question is **disputed** when `verdict === 'disagree'` and `confidence ≥ 0.8` (missing confidence counts as 1). Disputed questions count as not judged (`correct` treated as null, `second_guess`/`rush` dropped) in `aggregates()`; `aggregates().disputed` counts them.
- `aggregates().byTopic[k]` adds `smoothed = (correct + 5·p) / (judged + 5)` with `p` = that exam-section's accuracy, `priority = (1 − smoothed) · judged` (estimated marks lost), `lowData = judged < 8`. `smoothed` exists for every topic (with no judged questions it equals `p`). `reportInput` topic rows are sorted by `priority`, highest first, and are `[key, n, accuracy, smoothed, avgTimeS, changesPerQ]`.
- `toJSON`/`fromJSON` keep `verdicts` and label `source`/`confidence`.


### 8.2 Self-update without a store
- `extension/updater/install.cmd` (double-click once, no admin) creates the per-user scheduled task "MockTracker updater", every 5 min, running `update.ps1` hidden. It reads `releases/latest` of the GitHub repo; if newer than the folder's manifest it downloads `mock-tracker-x.y.z.zip`, checks the zip's version equals the tag, copies every file over the extension folder and `manifest.json` last. Log: `%LOCALAPPDATA%\MockTracker\updater.log`. `uninstall.cmd` removes the task.
- The background reads its own `manifest.json` from disk every minute (sweep). When the same newer version is seen on two checks in a row it marks an update pending and reloads with `chrome.runtime.reload()` once no section is recording or saving (§8 Updates). Store installs never see a newer disk version, so this is inert there.
- Shipping = bump `version` in `extension/manifest.json` and push to main; `release.yml` tests and publishes the release. Laptops pick it up in ≤ ~7 min.

## 9. v0.3 additions
- **Question images**: after a section is saved, one PNG per question in `MockTracker/YYYY/MM/questions/`. Picture = page screenshot(s) taken when the question first appears and after each further screen of scrolling (max 3, `chrome.tabs.captureVisibleTab`, only when that tab is the active one, scaled to 1000 px wide), plus a dark strip: label, exam, section, topic, difficulty, RIGHT/WRONG/SKIPPED/KEY PENDING, your answer, key, time, reading time, answer path. Chunk `mkQn` = `"MKQ1"` + SHA-256(body) + zlib(JSON `{v, kind:"question", qid:"<sid>:<i>", meta, i, question, metrics, events}`). `decode()` returns `kind:"question"`, `qdata`.
- **Adapter flags** (data): `labelFromTitle`, `pageFacts` (question type → section: CR/RC/SC Verbal, PS Quant, DS/MSR/TA/GI/TPA Data Insights; difficulty `NNN+ (Hard)`; tags; official answer via `answerRegex`, case-sensitive), `continueAcrossPages` (resume across URLs of the same host within 5 min), `noSubmitEnd`. Adapter `gmatclub` uses all of them.
- **Website**: Question Bank (all questions from section images + question images; filters exam/section/topic/difficulty/result, search, sort, paging 24; detail dialog with screenshot, text, path, key, solution, Claude verdict). "Ask for a change" box → prefilled GitHub issue (label `feature`/`bug`), optional screen recording (GitHub Pages only) and files the owner drags into the issue.

## 10. Score dashboard (website, v0.7)
Shared pure logic in `codec/score.js` (copied to `web/codec/`). Facts used: GMAT Focus total 205–805 in steps of 10 (ends in 5), sections 60–90, Quant/Verbal/Data Insights equally weighted; 45 min per section for 21 / 23 / 20 questions.
- **Mock scores** (typed in by the person): `{id, date: "YYYY-MM-DD", kind: "official"|"other", provider?, total, q?, v?, di?}`. `validScore(s) -> {ok, errors[]}` rejects a total outside 205–805 or not ending in 5, a section outside 60–90 or not whole, a bad date or kind. Stored in History (`scores`, `target`, default target 745), saved with labels/reports (browser, Drive state, claude.ai db doc `scores`).
- `projection(scores, target) -> null | {projected, low, high, n, trendPerMock, gap, weakest, other}`: only `official` scores count. `projected` = mean of the last 3 official totals rounded to the nearest valid score; `low`/`high` = min/max of those; `trendPerMock` = least-squares slope over the last 5 official totals (points per mock, 1 decimal; 0 with one score); `gap = target - projected`; `weakest` = lowest section (`q`/`v`/`di`) of the latest official score that has all three, else null; `other` = count of non-official scores. No official score → null.
- `causes(rows) -> {[topicKey]: {wrong, concept, time, careless}}` over rows `{key, m}`: a wrong answer (`correct === false`) is **time** if its patterns include `sink` or `rush`, else **careless** if `second_guess`, else **concept**; an unattempted question counts as wrong and **time**. Rows not judged are ignored.
- `timing(rows) -> {[exam|section]: {n, medianS, paceS, overPace, fastAcc, slowAcc, sinks, sinkAcc, endAcc, restAcc}}` over rows `{key, sid, i, nInSession, m}`: `paceS` = 2700/21, 2700/23, 2700/20 for GMAT Quant/Verbal/Data Insights, else null; `overPace` = share of questions over 1.5 × pace (null without pace); `fastAcc`/`slowAcc` = accuracy of judged questions at or under pace / over 1.5 × pace; `sinks` = questions with pattern `sink`, `sinkAcc` their accuracy; `endAcc` = accuracy on the last 5 questions of sessions with at least 10 questions, `restAcc` on their other questions. Accuracy is null with no judged questions; shares and accuracies have 3 decimals.
- `nextSteps({topics, timing, hasOfficial, nQuestions}, max = 3) -> [{kind, title, why, todo}]`: up to 2 topics with at least 2 wrong (enough data first, then most marks lost), each with its main reason (concept → review the method and practise 10; time → practise 10 with a timer at GMAT pace; careless → keep your first answer); then one timing item per section (questions over 1.5 × pace right at least 15 points less often than in-time ones, with ≥3 such questions; else last 5 at least 15 points worse than earlier); then "take an official GMAT practice exam" when there is no official score and ≥50 questions practised. The page leaves out GMAT Sentence Correction (not on the current GMAT) and says so; the topic table marks it "no longer on the GMAT".
- **Page order**: header (expected exam score or "needs an official practice exam", questions practised, % right, sessions, one chip per section), "What to work on next", scores + time per question, all topics (+ common mistakes, week by week, problems); folded: a past session question by question, all questions, coach's report; the folder/Drive bar sits on top only until there is data, then at the bottom.
- **Page**: "Score line" (target, projection with range and gap, chart of official totals as a line and other mocks as hollow dots, weakest section, add/delete scores); "Timing" (per section: median vs pace, over-pace share, accuracy fast vs slow, sinks, last 5 vs rest); the topic table gains a "Why wrong" bar (concept / time / careless), a text filter, a section filter, a "main reason wrong" filter, "hide topics with few questions", and sortable columns (click a header; again to reverse). Score line and Timing sit above the Question bank.

## 11. MCP server (`mcp/`, v1)
Read-only MCP tools over each person's Drive history, for claude.ai connectors (HTTP) or the desktop app (stdio). Details and deployment: `mcp/README.md`.
- Data: through the Drive script with `MT_PEOPLE` (name:passcode) — `getState`, `list`, `get` of section/review images (`YYYY/MM/*.png`); question pictures fetched only for `get_question_picture`. Noise rules, tidy, labels, verdicts and scores exactly as the website (`History`, `derive.js`).
- Cached copy: section images as base64 in `MockTracker/<Name>/data/mcp-cache-<n>.json` (`{v:1, files:{path:{sha256,b64}}}`, ≤1.8 MB each), appended only, used after a restart for files whose sha256 matches the listing. `MT_DRIVE_CACHE=off` disables it.
- Freshness: a copy older than 5 min is returned and refreshed in the background; `refresh` waits. A first load longer than 40 s answers an error "Still downloading … try again in a minute" and keeps loading.
- Access: HTTP only at `/mcp/<MCP_TOKEN>` (or `/mcp` with `Authorization: Bearer <MCP_TOKEN>`), token ≥ 24 characters; anything else 404; `/health` is open and holds no data.
- Tools: `overview`, `topics`, `list_sessions`, `get_session`, `search_questions`, `get_question`, `get_question_picture`, `refresh`; each takes `person`; answers are letters, times m:ss, dates the session's local day.

## 12. Question wording on shared-passage pages (v0.7.0)
Pages that show one passage or data set with several questions (GMAT Club Reading Comprehension and Multi-Source Reasoning: `.gc-q-item` with `q1[..]`, `q2[..]`, one `.gc-q-active` at a time) used to save only the passage as `stem`, no options. Now:
- **Question fields:** `prompt` = the active question's wording (≤ 2000 chars), `options` = its answer texts (each ≤ 2000, a leading "A"/"(A)" letter removed), `passage` = the shared passage (same text as `stem`). `stem` stays the passage so old and new recordings of the same question keep the same fingerprint. Answers stay letters as text (`"E"`), as before.
- **Fingerprint:** for a title ending ` · Q<n>`, `fp` = SHA-256 of `stem || "" || q<n>` (options are left out), which equals the old value for every recording made before this change.
- **Adapter fields** (data, `adapters.json` v9): `prompt` — selector of the active question's wording; `promptOptions` — selector of its answer texts; `passage` — selector of the shared passage. When an adapter has a `stem` selector and no `passage` match, no passage is guessed: the page-wide search is only for sites without site settings (it picked up GMAT Club's menu bar or a forum post on 501 of 720 saved questions).
- **Question type** `History.rcType(prompt)`, first match wins: `Strengthen / Weaken` (strengthen, weaken, undermine, cast doubt, "if true", support the claim/argument), `Main idea / Purpose` (primary purpose, main idea/point, primarily concerned, best or appropriate title, topic of the passage, primarily interested in), `Function / Structure` (in order to, serves to, purpose/role of this…, mentions X to illustrate/show/support…, develops the topic, organization or structure, performs a function), `Tone / Attitude` (attitude, tone, regards … as or with, author's view of, expresses uncertainty/doubt/approval), `Application` (analogous, most similar, an example of, would apply, parallel, continue the discussion), `Inference` (infer, imply, suggest, most likely, supported by … passage, the passage supports, provides support for, would (dis)agree, disagrees with, must/could be true, would agree, if the claims, based on information in, meaning of, refers to, in the context of), `Detail` (according to the passage, the passage/author states, mentions, cites, names, expressly, each/all of the following, does not state, designates, on which grounds, in X's view), else `Other`. `History.tidy` sets `subtopic` of a Reading Comprehension question with a `prompt` to its type and keeps the subject (Science, Humanities …) in `tags`.
- **Older recordings:** each question picture keeps the page copy (`html.question`). `promptFromStencil(html)` (codec `stencil.js`) reads the active question's wording and options from it. The website and the MCP server download the pictures of Reading Comprehension / MSR questions that have no `prompt` and fill `prompt` and `options` from them (`History.fillPrompt(qid, {prompt, options})`, then `tidy`). The section images are not changed.
- **Passage clean-up** (`History.tidy`, all recordings): a `passage` that starts with a site menu ("FORUMS … RESOURCES"), or is any passage on a GMAT Club question that isn't Reading Comprehension or Data Insights, is dropped.

## 13. Redo queue and pace warning (v0.7.1)
### 13.1 Redo queue (website, `codec/redo.js`)
Every question got wrong comes back until it has been got right on four later days. Worked out from the recordings only (nothing stored), so redoing a question with the extension on (a new attempt with the same `fp`) is what moves it along.
- **Attempts** of one question: the question bank's rows grouped by `fp` (`groupQuestions`), each `{at: session start, result}`; only `right` and `wrong` count (skipped, no key yet and disputed don't move it).
- `redoState(attempts)`: null if never wrong. After the last wrong attempt, `step` = number of right attempts each made ≥ 12 h after the previous counted attempt (a right answer straight after seeing the explanation is not a redo). A wrong attempt resets `step` to 0. `step` = 4 → `stage: 'learnt'`; else `stage: 'queued'`, `dueDay` = local day of the last counted attempt + `REDO_DAYS[step]` days, `REDO_DAYS = [1, 3, 7, 21]`. Also `wrongs`, `wrongAt`, `lastAt`, `redoneDays` (days with an attempt ≥ 12 h after the previous counted one).
- `redoQueue(items, {now, perDay = 10})` → `{due, upcoming, learnt, today, doneToday, perDay}`: `due` = queued with `dueDay` ≤ today, sorted by `step` (most progress first), then `dueDay`, then `wrongAt`; `upcoming` by `dueDay`; `doneToday` = questions with a redo today; `today` = the first `perDay − doneToday` of `due`.
- Left out: GMAT Sentence Correction (no longer on the GMAT) and questions whose key is disputed.
- **Link**: the question's own page (`q.url`, now kept by `History.compact` and filled in for records stored before), else its picture's, else the section's when it has one question; with none, a web search for the title on gmatclub.com.
- **Page**: Today, card "Redo your mistakes" under "What to work on next": counts (due, in the queue, learnt), "Today: n of goal redone" with a bar (goal = min(10, done today + due)), today's set (section, topic, title, when it went wrong, 4 marks for right redos, "Redo ↗"), "Show all n due". Hidden when nothing was ever wrong.
### 13.2 Pace warning (extension)
On a GMAT question (meta.exam `GMAT`, section Quant / Verbal / Data Insights; pace 2700/21, 2700/23, 2700/20 s):
- Time on the question is counted only while its page is in front, before the answer is shown (Submit / Show answer), and a gap over 60 s between counts (laptop asleep) is not counted. Kept per question label for the page.
- Past the pace, the Recording label turns amber and shows "m:ss on this question" instead of the section time.
- Past 1.5 × the pace (+ 90 s for Reading Comprehension / Multi-Source Reasoning or any question with a passage), once per question: a card above the label "m:ss on this question · GMAT pace is about m:ss. If you are stuck, pick your best guess and move on." for 9 s (click hides it), and a log line `kind: pace`. It lives in the label's box, so it is never in screenshots or saved pages.
- Popup switch "Pace warning when a GMAT question runs long" (`paceOff` in storage; on by default).

## 14. Road to the target (website, Siddhi only, 23 Dec 2026; first "Road to 705", then "Road to 805 pls")
Owner: "how can this application get me 700+", then "this for Siddhi only". A card on Today, above What to work on next, shown only where `site/src/core/features.ts` lists the person (`road705: ['Siddhi']`).
- **Target sum:** section scores that add up to about 705: `sumFor(t) = 180 + ceil((t − 205) · 3 / 20)` → 255 for 705. The target is the one she sets under Practice test scores (`core.target()`, default 745; hers is 805 → 270 = 90 in each section).
- **Section targets** (`sectionTargets`): 85/85/85 with no official exam; with an official exam that has section scores, start from them and raise the lowest first until the sum is reached.
- **Per section, GMAT only, Sentence Correction left out** (counted apart, shown as a note): accuracy on hard questions (GMAT Club level starting at 655 or more, or 705 or more when the target is 755+ (`hardFrom`); last 30 days); share of practice in the last 14 days; average time vs exam pace (last 30 days).
- **Today's mix:** a day = her median questions per practice day over the last 14 days (20–60, to 5). Split by weight: with official section scores, gap + 1; without, max(0.15, ⅔ − share of practice) (pushes toward a third each). Rounding goes to the biggest share. "Focus" = biggest gap, else least-practised section.
- Footer: questions today and what's still to go; "Redo N mistakes today" (the §13.1 queue); "Add an official exam" (none yet, or the last is 21+ days old) opens the score form.
- `site/src/core/road.js` (pure), `site/src/components/Road.tsx`; tests `test/unit/road.test.mjs`, checks in `test/e2e/web.test.mjs` (Siddhi sees it, Tushar doesn't).

## 15. Record everything, work it out later (v0.8.0, owner 26 Dec 2026)

Why: a whole day of GMAT Club Tests (a full mock and three section tests) left no trace, because the test screen
(`gmatclub.com/gmat-focus-tests/`) is unlike the forum pages the gmatclub settings know; the recorder saw a page
with "nothing answered" and dropped it. Owner: "ask if you want to record each and everything … and we do processing later".

**Extension (`extension/raw.js`, a second content script).** Runs only where content.js passed its guards
(`self.MT_RAW`): never on hard-guarded (proctoring) sites, ignored sites, or while paused.
- Asks when: the page looks like a test (URL/title word test|quiz|exam|mock|practice|question|sectional|diagnostic,
  and ≥ 2 choice controls or a clock on screen: any element showing only m:ss or h:mm:ss), the student clicked ≥ 2 times, 8 s passed after the last click, and the
  main recorder saw no answer in the last 10 min. Card: Record everything / Not now / Never on this site
  (`rawSites[host]`: `always` starts without asking next time, `never` never asks). Popup button "Record everything on this tab" starts it by hand.
- Keeps: each screen (visible text ≤ 15 000 chars, same-origin frames included; a new screen = the text changed,
  clock digits ignored, stable for 2 s), a JPEG of the tab (only when it is the visible tab; our own labels hidden),
  what is selected (checked inputs, aria-checked/selected/pressed, drop-downs, typed answers) and clicks (text of the
  clicked control). Never: password, card or CVV fields. A tab moving to the next page carries on the same recording.
- Ends on Stop, pause, 10 min idle, or the tab closed for 2 min. Then Drive: pictures in `rawimg-<rid>-<k>` documents
  (≤ 1.9 MB each), then `raw-<rid>` (screens, events, `processed: null`). The laptop copy is removed once Drive has it;
  without Drive backup it stays on the laptop. Laptop report (pulse) lists them (`raw`, `rawSites`).

**Website (Today → "Recordings to work out").** Lists `raw-*` documents not yet processed. "Work it out" (Claude key)
or "Use claude.ai" (copy prompt, paste the answer). `codec/raw.js`: `rawPrompt` (screens with seconds on screen,
what was selected when leaving, clicks, text; Claude must not solve questions, only read keys a screen shows),
`sessionsFromRaw` (one session per section; time per question = its screens' seconds; sids derive from the
recording, so doing it twice gives the same files; `recoveredFrom: 'record-everything'`). The sessions go to Drive
like the laptop's files, and the document gets `processed: {at, sessions, questions}`.

### 15.1 Paused on a test (v0.8.2)
While paused, the first click on a page where the recorder sees a question (`MT_RAW.seen`) or that looks like a test
shows "Mock Tracker is paused — Start recording / Not now" (raw.js `.z`). Start sends `setPaused false`. Why: on 26 Dec a full mock ran mostly while paused.

### 15.2 GMAT Club Tests results pages (v0.8.2)
`extension/gct.js`: on `gmatclub.com/gmat-focus-tests/results-<id>.html` (not paused, guards passed) it clicks each
section button and "Show all", reads the review table (question ID, topic, right/wrong, difficulty, "your time") plus the
completion time, time used and total, and sends `gct-<id>` to Drive once (`gctDone`; retried from the sweep without
Drive). The website imports unprocessed `gct-*` documents with no click (`core.loadGct` → `codec/gct.js` → Drive files),
skipping sections already there. Session ids are SHA-1 of `gct|<id>|<section>`; `fp: gct:<ID>`. GMAT Club locks the
review once paid access ends, so `History.tidy` links each such question to a search for its public forum thread
(`History.gctLink`). Question text and the chosen option are not in the table.
