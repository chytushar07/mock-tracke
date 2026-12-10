# Mock Tracker

Records everything you do in a CAT / GMAT practice mock and saves it as one image per section. Drop the images into the website to get topic accuracy, error patterns, trends and a Claude-written coaching report.

## Install (Windows, Chrome or Edge) — 2 minutes, once
Best: install from the Edge Add-ons store once it's listed (updates itself; see `docs/STORE.md`). Until then:
1. On this GitHub page: **Code → Download ZIP**, then extract it (e.g. to `Documents\mock-tracker`).
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder inside the extracted folder.
4. Pin **Mock Tracker** to the toolbar.
5. In Chrome settings → Downloads, make sure **"Ask where to save each file"** is **off** (otherwise Chrome asks for every image).

## Use
- Just take mocks. Recording starts by itself when a question appears; each section is saved to `Downloads\MockTracker\YYYY\MM\` when you submit it.
- After a mock, open the solutions page and click the toolbar icon → **Capture review page**. That saves the answer key and solutions as a small review image.
- If a site isn't detected, press **Alt+Shift+M** to start recording manually.
- Once a week (or after every mock), open the website and drop the whole `MockTracker` folder in. Already-uploaded images are skipped.

Website (two copies of the same page):
- **https://chytushar07.github.io/mock-tracke/** — always available, even years later. Drop your folder in; for Claude reports paste an Anthropic API key under "Claude access" (kept in your browser only), or press **Copy prompt** and paste into claude.ai.
- https://claude.ai/artifact/AjiYFic6mzQ58P74X1FKD8 — uses your Claude account directly and remembers your history (private to you).

Never recorded: real proctored exams (Pearson OnVUE, ProctorU, Examity, Safe Exam Browser, …).

## For developers / agents
Start with `AGENTS.md` (context + hand-over log) and `SPEC.md` (the contract).
