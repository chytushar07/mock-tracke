# Store listing (one-time setup by the owner, then updates are automatic)

## Why a store
Unpacked ("Developer mode") extensions never update themselves. A store copy updates automatically, and the extension never applies an update while a section is being recorded (SPEC §8).

## Edge Add-ons (free) — recommended
1. Sign in at https://partner.microsoft.com/dashboard/microsoftedge with a Microsoft account, register as a developer (free).
2. **New extension** → upload the zip from the latest GitHub Release (`mock-tracker-x.y.z.zip`).
3. Visibility: **Hidden** (only people with the link can install). Fill the listing from the text below. Privacy policy URL: https://chytushar07.github.io/mock-tracke/web/privacy.html
4. Submit. Review usually takes a few days. Install it from the listing link in Edge, then remove the unpacked copy (your images are in Downloads and are not affected).
5. For automatic publishing: Partner Center → Publish API → create API credentials. Add repo secrets `EDGE_PRODUCT_ID`, `EDGE_CLIENT_ID`, `EDGE_API_KEY`.

## Chrome Web Store (US$5 once) — optional
Same listing text; visibility **Unlisted**. For automatic publishing add `CWS_EXTENSION_ID`, `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` (see the chrome-webstore-upload-cli docs).

## How releases happen
Bump `version` in `extension/manifest.json` → push to main → `.github/workflows/release.yml` runs the tests, builds the zip, creates a GitHub Release, and uploads to each store that has secrets.
Site-setting fixes do NOT need a release: they go in `extension/adapters.json` and reach every copy within a day.

## Listing text
**Name:** Mock Tracker
**Short description:** Records your CAT/GMAT practice mocks — time per question, answer changes, questions — into one image per section for later analysis.
**Description:** A personal study tool. While you take a practice mock in your browser, Mock Tracker records time per question, reading vs solving time, every answer change, revisits and review marks, plus the question text and figures. Each section is saved as a PNG in Downloads/MockTracker. Drop the folder into the companion website for topic accuracy, error patterns, trends and an AI coaching report. Real proctored exams are never recorded. Nothing is sent to any server.
**Permission justifications:**
- Host access (all sites): mock-test providers use many different domains; the recorder only activates on pages that show a question number with answer options.
- downloads: saves one image per section to your Downloads folder.
- downloads.ui: hides the download bubble while Mock Tracker saves its own images (switched back on right after).
- storage / unlimitedStorage: crash-safe journal of the section being recorded and a 30-day safety copy.
- tabs, scripting: resume recording in already-open tabs after an update; know which tab a section belongs to.
- alarms: finish abandoned sections and refresh site settings daily.
**Single purpose:** record the user's own practice-test activity for self-analysis.
