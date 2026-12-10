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
- Unit tests: `node --test test/`
- End-to-end: `node test/e2e.mjs` (needs Google Chrome + playwright)

## Working method
Builder writes code against `SPEC.md`. A separate tester agent, which only reads `SPEC.md` + `persona/PERSONA.md` (not the implementation), writes adversarial tests in `test/independent/`. Builder fixes until all pass.

## Status
(see Log; newest first)

## Log
- 2026-12-10 — Repo created. Spec, persona and agent context written. Next: codec, extension, website, independent tests. Push to GitHub blocked until the Claude GitHub App has access to `chytushar07/mock-tracke`.
