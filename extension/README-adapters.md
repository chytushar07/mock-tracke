# Site adapters (data, not code)

`adapters.json` is fetched daily from `main` on GitHub, so a fix pushed here reaches every installed extension within a day, with no reinstall. Only CSS selectors and regex strings: no code.

| Field | Meaning |
|---|---|
| `id` | short name, saved in each image's `meta.adapter` |
| `hosts` | regex strings matched against `location.hostname` |
| `exam` | `"CAT"`/`"GMAT"` to force, or null to infer |
| `question` | container of the current question |
| `label` | element whose text holds the question number |
| `stem` | question text element |
| `options` | each answer option element |
| `selected` | selector an option matches when chosen (default `:checked` inside it) |
| `tita` | type-in answer input |
| `section` | element with the active section name |
| `mock` | element with the mock's name |
| `mark` | element present only when the question is marked for review |
| `submit` | buttons that end a section |
| `labelFromTitle` | one question per page; the page title names it |
| `pageFacts` | read question type, difficulty, tags and official answer from the page text |
| `continueAcrossPages` | consecutive question pages on this host form one session |
| `noSubmitEnd` | Submit answers a single question and does not end the session |
| `answerRegex` | regex strings; group 1 = answer letter. `Official…` patterns are trusted at once, others need 2 matching votes |
| `answerAttr` | `{sel, attr}`: attribute holding the official answer, e.g. GMAT Club `.gc-q-item[data-official]` |
| `previous` | element saying "Correct/Wrong last time" (the site's own history) |
| `mockName` | fixed session name, e.g. "GMAT Club practice" |
| `solutions` | `{post, body, strip, skip, max}`: reply posts whose text (quotes removed) is saved as the explanation |
| `pictureHide` | selectors left out of the question picture (e.g. timer toolbar) |
| `prompt` | the active question's wording on a page whose passage is shared by several questions (RC, MSR) |
| `promptOptions` | that question's answer texts |
| `passage` | the shared passage; with site settings and no match, no passage is guessed |
| `review` | solutions page: `item` (one per question), `label`, `correct`, `yours`, `time`, `solution` |

Rules: keep JSON valid (CI parses it), test with a page outline from `diagnostics/` as a fixture, and never remove a site from `softGuard`/`extraHardGuard` without the owner's say-so.
