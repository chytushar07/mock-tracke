# Browser-level acceptance checklist (persona scenarios 4, 6, 14)

These need the real MV3 extension in Chrome/Edge plus the fake mock site (`test/fake-site/`).
Each check passes only if every expected result holds. Decode every produced PNG with
`decode()` from `codec/mtpng.js` to check its contents.

Setup for all three: fresh Chrome profile, extension loaded unpacked, Downloads folder empty,
fake mock site served on `http://localhost:<port>` (a host the generic heuristics or an adapter treats as a mock).

## Scenario 4: three sections back to back (VARC -> DILR -> QA in one tab)
Steps
1. Open the fake CAT mock. Do not touch the popup.
2. VARC: answer Q1 = B, Q2 = TITA "42", leave the rest blank. Click "Next section".
3. DILR: answer Q1 = A, mark Q3. Click "Next section".
4. QA: answer Q5 = D. Click "Submit".
5. Wait 5 s.

Expected
- Exactly 3 new PNGs under `Downloads/MockTracker/YYYY/MM/` (no more, no fewer; no `(1)` copies).
- File names match `YYYY-MM-DD_HHMMSS_CAT_<platform>_<mock>_<section>_<sid8>.png` with sections VARC, DILR, QA.
- `decode()` of each gives `level:"full"`, `kind:"session"`, three different `meta.sid` (UUIDv4), `meta.section` = VARC / DILR / QA in time order.
- Each PNG has all questions of its section only (no question leaking into the next section), finals as answered.
- `recovered:false` on all three. The recording started automatically, with no popup action.

## Scenario 6: browser crash mid-section
Steps
1. Open the fake mock, start a section, answer Q1 = A, Q2 = C, then change Q2 to D.
2. Note the wall-clock time T of the last click and wait 3 s (longer than the 2 s journal flush).
3. Kill the browser process (`taskkill /F /IM chrome.exe` on Windows, or `kill -9` on the Chrome PID in CI).
4. Restart Chrome with the same profile. Do not open the mock site.
5. Wait 10 s.

Expected
- Exactly 1 new PNG appears after the restart, without any user action.
- `decode()` gives `level:"full"`, `meta.recovered === true`.
- Questions Q1 and Q2 present; Q1 final = A; Q2 final = D; Q2 trail = [C, D] and changes = 1.
- The last event `t` corresponds to within 2 s before the kill (no event after T + 2 s is missing).
- A second restart does not produce a second copy of the same session (journal cleared after finalising).
- Variant: kill within 1 s of the last click: the PNG still has everything up to ≤ 2 s before the kill.

## Scenario 14: exam guard on proctoring hosts
Steps
1. Map each proctoring host to the fake site via the hosts file / `--host-resolver-rules`: `onvue.pearsonvue.com`, `*.proctoru.com`, `*.examity.com`, `*.honorlock.com`, `*.proctorio.com`, and run once with a Safe Exam Browser user agent (`SEB/3.x`).
2. On each, open the fake mock page (which looks like a normal mock: question numbers plus an option group), answer 3 questions, submit.
3. Press `Alt+Shift+M` and also click "Start" in the popup.

Expected
- Popup shows "Exam guard: off" (recording disabled) on each of these hosts.
- No PNG is downloaded; no journal entry is written in `chrome.storage.local`; no messages carrying events reach the service worker (check in the SW console/log).
- The manual toggle (`Alt+Shift+M`, popup) does NOT start recording on these hosts.
- Control: the same page on `localhost` (non-proctoring) does record and produces 1 PNG.
