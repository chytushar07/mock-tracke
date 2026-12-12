# Mock Tracker

**Know exactly where your CAT / GMAT marks go.** Mock Tracker quietly records every practice mock you take in Chrome or Edge, and turns thousands of questions into a clear picture of your weak topics, time sinks and answer-changing habits, with a coaching report from Claude.

## What it records
For every question in every section:
- time spent, split into **reading** (before your first answer) and **solving**
- **every answer change** in order (A → C → B), revisits and review marks
- time away from the window, idle gaps, which options you hovered over
- the question, options, passage and figures; after the mock, the correct answer and solution

Each question is also saved as its own image: a **screenshot of the page as you saw it**, with your time, answer path and result in a strip along the bottom. Each section is saved as **one PNG image** in `Downloads\MockTracker\YYYY\MM\`. The image shows a readable answer-sheet summary, and all the detail is stored inside it. Your images are the whole record: nothing is uploaded anywhere.

## What you get
Drop the folder into the website and you see:
- a **question bank** of every question you've seen, with its screenshot, filterable by exam, section, topic, difficulty and right / wrong / skipped, and searchable
- an **answer sheet** per section: filled bubbles right, crossed wrong, empty skipped, time under each
- **topics ranked by marks lost**, adjusted so one bad question can't top the list
- **error patterns**: second-guessing (changed away from the right answer), rushed mistakes, time sinks, lucky guesses
- a **weekly accuracy trend**
- a **Claude coaching report** for any section, compared with your whole history
- Claude **topic labels** (you can correct any) and a **check of answer keys** for questions you got "wrong"; keys Claude is confident are wrong are marked *disputed* and left out of your accuracy

Website: **https://chytushar07.github.io/mock-tracke/**

## Install (2 minutes)
1. **Code → Download ZIP** on this page, then unzip it.
2. Open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and pick the **`extension`** folder.
3. Pin **Mock Tracker** to the toolbar.
4. In the browser's download settings, turn **"Ask where to save each file"** off.
5. **Turn on auto-update (Windows):** open the `extension\updater` folder and double-click **`install.cmd`**. It ends with "Mock Tracker auto-update is on".

## Updates
After step 5 updates install themselves: every 5 minutes a hidden task checks for a new release and copies it into your `extension` folder, and the extension reloads itself, never during a mock. Nothing to click. The popup shows the version.
- Check it's working: `%LOCALAPPDATA%\MockTracker\updater.log` lists each update.
- Test release: **0.6.5** (12 Dec) changes nothing except the version number. If the popup says *Version 0.6.5* without you clicking anything, auto-update works.
- Turn it off: double-click `extension\updater\uninstall.cmd`.
- Without auto-update: download the new ZIP, replace the `extension` folder, and click ↻ on Mock Tracker in `chrome://extensions`.

## Use
1. **Take a mock as usual.** While Mock Tracker is on (▶ Start), recording starts by itself when a question appears, and a small label in the bottom-left corner shows it. Press **⏸ Pause** (in the toolbar popup or on that label) to stop: it saves what you did and records nothing until you press Start again.
2. **Open the solutions page.** Correct answers are captured automatically.
3. **Open the website**, choose your `MockTracker` folder (it's remembered), and click **Write report**. For Claude features, add an Anthropic API key under *Claude access*, or press **Copy prompt** and paste it into claude.ai.

Alt+Shift+M switches between Pause and Start. Not recorded properly on some site? Use **More → This page isn't recorded properly** in the popup and then **Report on GitHub** from the website's Health panel. Site fixes reach every install automatically within a day.

Want something changed? Use **Ask for a change** at the bottom of the website. Write what you want, optionally record your screen, and it becomes a GitHub issue that the daily Claude job picks up.

## Built to not lose data
- Saves progress every 1.5 seconds, and rebuilds the section after a crash or a closed tab
- Resumes the same section after a page reload or an update, and never updates mid-mock
- Pauses the clock while the laptop sleeps
- Checks every image right after saving it, and keeps a backup copy of the key data in the picture's pixels
- Keeps a 30-day safety copy inside the extension, with a one-click re-save
- Ignores duplicate images when you upload them

## Privacy and fair use
- **Never records real exams.** Proctored exam software (Pearson OnVUE, ProctorU, Examity, Safe Exam Browser and others) is blocked, with no override. Platforms that also host real exams ask before recording.
- **Stays out of the rest of your browsing.** It never runs on chat apps, email, docs, GitHub or video sites.
- **No servers.** The only automatic network request is a daily download of public site settings from this repository. See the [privacy policy](https://chytushar07.github.io/mock-tracke/web/privacy.html).
- It doesn't get around screen-capture protection. It reads what the page shows you, for your own study.

## Limits
- Questions you never open aren't recorded.
- Tests that draw questions as pictures give timing only, plus answers from the solutions page.
- Sending an image through WhatsApp strips the detail. Back up the original folder with OneDrive or Google Drive instead.

## For developers
Start with [`AGENTS.md`](AGENTS.md) (project context and hand-over log) and [`SPEC.md`](SPEC.md) (format and behaviour). Site support is plain data in [`extension/adapters.json`](extension/adapters.json). Tests: `node --test 'test/unit/*.test.mjs' 'test/independent/*.test.mjs'`, plus browser tests in `test/e2e/`.

## Reading the data yourself (developer)
Download `MockTracker/<Name>` from Google Drive as a zip and unzip it. Then run:

    node scripts/export.mjs <unzipped folder>

`_export/` gets `attempts.csv` (one row per question attempt with every metric), `events.csv` (every click, answer change, visit, focus and idle event with its time), `sessions.csv`, `questions.jsonl` (question text, options, answer key, solution, link, and the question's saved HTML before and after the answer was shown) and `skipped.txt`.

## For developers
Everything about how it works, every decision and every runbook: [`docs/HANDOFF.md`](docs/HANDOFF.md).
