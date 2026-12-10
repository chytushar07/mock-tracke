# Spec ambiguities found by the independent tester

Each item gives the interpretation the tests in this folder assume. If the builder picks otherwise, change SPEC.md first (AGENTS.md rule 4), then the test.

1. **Question index base.** `i` is the 0-based position in `questions[]` and event `q` refers to `i`. `label` is the 1-based display text ("Q7" is `i=6`).
2. **Event `q` for non-question events** (SUBMIT, PAUSE, FOCUS_*, IDLE_*): the tests use the current question. A PAUSE between visits must not be subtracted from the question named in its `q`.
3. **Sleep timeline.** Absolute `t` includes the sleep gap (wall-clock), and PAUSE is emitted at resume with `arg` = gap in seconds. If `performance.now()` does not advance during sleep, `t` would not include the gap and subtracting `arg` would double-count. The spec should say which applies.
4. **readMs and pauses/revisits.** The spec says "first enter -> first SELECT/TEXT". The tests require `readMs <= timeMs` (pauses excluded) and use `null` when there is no answer. Open question: does time spent on other questions between visits count?
5. **changes / trail with CLEAR.** `trail` lists answers only (option index for MCQ, string value for TITA, not the strings index), and CLEAR is not an entry. `changes` counts moves to a different answer, so A→C→B→C→clear→D gives 4. Re-selecting the same option is 0. Select then clear gives 0 changes, final null, `unattempted` and no `second_guess`.
6. **Section median** for rush/sink/lucky: unclear whether unattempted or unvisited questions count. The fixtures keep the median the same either way. The `<` / `>` boundaries are untested.
7. **"wrong"** for `rush`: tests assume `correct === false` only (an unattempted question is not wrong).
8. **timeMs and focus/idle:** only PAUSE is subtracted. FOCUS_LOST and IDLE time still count in timeMs.
9. **Open visit at end** (no LEAVE before SUBMIT, or a recovered journal): undefined. The tests only require a finite time between the last answer and SUBMIT.
10. **Decoded event/cursor shape:** assumed to be the same as the encode input (`{t,type,q,arg}` / `{t,x,y}` with absolute `t`).
11. **Out-of-order events/cursor at encode:** the spec says `t` is monotonic but not what happens otherwise. Tests accept a thrown Error or stored-sorted, but not silent corruption.
12. **"deflate"** can mean zlib-wrapped or raw (CompressionStream `deflate` vs `deflate-raw`). The tests accept both.
13. **Varint** is assumed to be unsigned LEB128 without 32-bit overflow (dt ≥ 2^31 tested). Zigzag is the standard one.
14. **Pixel core:** endianness of the u32 length/CRC is not stated (both accepted). It is unclear whether RGBA alpha is skipped and what format the core uses. The core question field names for time and changes are not specified (`timeMs`/`time`, `changes` assumed).
15. **Duplicate mkSn:** "exactly 1" has no error code. The tests require the anomaly to be reported in `errors` (codes from the fixed list), and data may still be recovered. Two *different* mkSn payloads must not decode silently as `full`.
16. **No-mkSn file:** it is unclear whether a stripped PNG reports `NO_PAYLOAD` at level core. The tests don't require it at core, but require `NO_PAYLOAD` or `BAD_CORE` at level `none`.
17. **fileName timestamp:** start or end time? UTC or local (`tzOffsetMin`, and which sign: JS `getTimezoneOffset` is −330 for IST)? Tests accept any. Folder `YYYY/MM` is assumed to match the file date.
18. **fileName sanitising:** replacement char for disallowed chars, and whether `_` inside a part is allowed (it is in `[A-Za-z0-9._-]` but is also the separator). Leading `.`/`..` are assumed to be forbidden in the base name.
19. **Label patch scope:** a patch for a non-existent `q` may be rejected at write time or ignored at decode. Labels must not change `i`, `fp` or `sid`.
20. **mkLb `seq`:** assumed to be max(seq)+1, not chunk count. Chunk order in the file is irrelevant (seq decides). The `at` type (ISO string or epoch ms) is not specified.
21. **Review application:** History docs are assumed to expose `correct`, `answer` and `solution` per question after a review (the spec says the compact doc holds "metrics", the persona says these fields get filled). Patterns are assumed to be recomputed once the answer key arrives. A review uploaded *before* its session is assumed to be held and applied later. The `ingest` return value in that case is unspecified.
22. **Duplicate vs patched:** for the same sid with new labels or a stripped copy, the tests accept `duplicate` or `patched` but not `added`. Core-then-full of the same sid should keep the full data.
23. **History doc shape:** not specified. Tests look for `doc.sid ?? doc.meta.sid` and `doc.questions ?? doc.metrics`.
24. **unlabeled():** questions that already have a `topic` (from capture or mkLb) are assumed not to be queued, and the same fp across sessions is queued once.
25. **History.fromJSON** is assumed to take the parsed object from `toJSON()`, not a string.
26. **hoverOpts shape** (list of option indices vs map option→count/ms): tests accept either.
27. **Sync vs async:** the spec says "async functions return Promises" but not which ones are async (SHA-256 in the browser is async). Tests `await` every call.
28. **Figures > 200 KB at codec level:** it is unclear whether the codec enforces the limit or only the extension does. The tests only check that ≤ 200 KB figures round-trip.
29. **Memory "bounded":** no number is given. Tests use < 400 MB heap growth for 2,000 sessions and < 1 GB peak.

## Round 2 (SPEC §8.1)

30. **Where the passage lives.** §2's question schema has no `passage` field; tests put it on the question object (`questions[i].passage`) at encode time.
31. **Short passages and `set`.** §8.1 says questions sharing a passage get the same `set`, but gives no minimum length. The implementation seems to return `set: null` for a shared passage under 200 chars (for example a "Directions:" line). Tests only require that the same short passage gives an equal value (null allowed) and that it never shares a set with a different, long passage. Is the same passage in another session or section the same set? Tests assume yes.
32. **claude-strong vs claude.** Only "user is never replaced by non-user" is stated. Tests accept either outcome for claude-strong followed by claude, but `lowConfidence` must match the label that was kept. Tests assume the later label wins for claude→claude-strong, claude→claude and user→user.
33. **Label with no `confidence`.** Tests read "`confidence < below`" literally: a claude label without confidence is not low-confidence. (Verdicts state "missing counts as 1"; labels don't.)
34. **lowConfidence item shape.** "fps whose label…" could mean strings or objects. Tests accept both (`x.fp ?? x`).
35. **"Not yet verified".** Tests assume that any verdict (agree/disagree/unsure, at any confidence) removes the fp from `toVerify`.
36. **toVerify for an fp seen several times.** Which session's `yours`/`key` is reported isn't stated. Tests check it only when exactly one session is wrong.
37. **`disputed` count unit.** Questions or fingerprints? This only differs when a disputed fp appears in several sessions, and the tests avoid that case.
38. **Topic with zero judged questions.** The formula gives `smoothed = (0 + 5p)/5 = p` and `priority = 0`. Tests require exactly that. `accuracy` (0/0) may be null in byTopic and in the row. What happens when the exam-section itself has no judged questions (p undefined) is unspecified and untested.
39. **"sorted by priority".** The direction isn't stated. Tests assume descending (most marks lost first). Tie order is untested. Rows are assumed to carry the `byTopic` key, and `n` is assumed to count all questions in the topic, including unattempted ones.
40. **Rounding.** Tests allow ±0.006 on smoothed/priority and accept accuracy as a 0..1 fraction or a percentage.
41. **last 30 days vs before.** Whether `p` and `priority` inside each time-window table use that window's data or all-time data is unspecified. Tests keep every session inside the last 30 days.
