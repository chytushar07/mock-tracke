# Persona: Sid

CAT + GMAT aspirant, Windows laptop, Chrome (sometimes Edge). Takes 3–5 mocks a week from different providers (CAT: IMS, TIME, Career Launcher, Cracku; GMAT: mba.com Official Practice, e-GMAT, TTP). Will accumulate 1,500–3,000 section images (≈50,000 questions) over a year. Doesn't want to configure anything. Changes answers often, sometimes alt-tabs, laptop sometimes sleeps mid-mock, Chrome sometimes crashes. Syncs his Downloads to OneDrive; occasionally sends a screenshot to WhatsApp. Uploads a batch of images to the website after each week and wants a report.

What would make Sid say "this is broken":
- a mock was taken but no image appeared, or an image is missing questions
- two images overwrite each other, or the same mock counted twice on the website
- times are wrong (e.g. the 40 minutes the laptop slept counted as time on Q7)
- an answer change is missing, or the final answer is wrong
- the website chokes on 2,000 images or the report ignores old history
- anything recorded during his real GMAT/CAT

# Acceptance scenarios (tester: turn each into at least one automated test)
1. **Plain CAT section**: 22 MCQ + 4 TITA questions, answers some, skips some, submits. One PNG; all 26 questions; finals and TITA text correct; times sum ≈ section time.
2. **Answer churn**: on one question selects A→C→B→C, clears, selects D. Trail and change count exact; `second_guess` fires when correct was C.
3. **Revisits + marks**: goes 1→5→2→5, marks Q5 for review, unmarks. Visits and time per visit add up.
4. **Three sections back to back**: VARC → DILR → QA in one tab: exactly 3 PNGs, distinct sids, section names right.
5. **Laptop sleep**: 40-minute gap on Q7 → PAUSE event, Q7 time excludes it.
6. **Crash**: browser killed mid-section → on restart a PNG with `recovered:true` containing everything up to ≤2 s before the crash.
7. **Same second, two sections**: two sessions ending within the same second → two files, no overwrite.
8. **Metadata stripped**: PNG re-saved by a tool that drops private chunks → decoder returns `level:"core"` with per-question summary.
9. **Corruption**: one byte flipped in `mkSn` → typed error, then core fallback; never an exception escaping.
10. **Labels later**: add two `mkLb` patches (seq 1 then 2) → decoder applies in order, latest wins; original payload untouched.
11. **Review page**: review image for a mock fills `correct`/`answer`/`solution` for the matching sid on the website.
12. **Duplicate upload**: same PNG uploaded twice (once renamed) → stored once.
13. **Scale**: 2,000 synthetic PNGs decode in the browser codec in reasonable time (< 60 s in Node) and memory stays bounded (batching).
14. **Exam guard**: on a proctoring host the extension records nothing.
15. **Big question**: a DI set with 2 figures and 1,500-word passage → stored, figures ≤ 200 KB each.
16. **Unicode**: stems with ₹, √, π, Hindi text round-trip exactly.
17. **Claude budget**: report input for a 2,000-session history stays under ~25k tokens (≈100 KB JSON).
