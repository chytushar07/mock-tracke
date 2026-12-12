# Drive uploader (no Google sign-in for anyone)

A small script that runs in your Google account and saves Mock Tracker files into your Drive.
The website sends it files with the person's name and passcode. Nobody has to sign in to Google.

## Set it up once (about 3 minutes)
1. Open https://script.google.com while signed in to the Google account that should hold the files. Click **New project**.
2. Delete what is there and paste everything from `Code.gs` in this folder. Click **Save**.
3. Click **Deploy > New deployment**. Click the gear and choose **Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Click **Deploy**, then **Authorize access**, and choose your account. Google warns that the app is unverified, because it's your own script: click **Advanced > Go to project (unsafe) > Allow**.
5. Copy the **Web app URL** (it ends in `/exec`) and send it to Claude, or put it in `web/drive-config.js` as `UPLOAD_URL`.

## Updating it (when Claude changes Code.gs)
1. Open the project on https://script.google.com, select everything in `Code.gs`, and paste the new `Code.gs` over it. Click **Save**.
2. Click **Deploy > Manage deployments**, then the pencil, then **Version: New version > Deploy**. The link stays the same.

## What it does
- **Log per month:** `MockTracker/<Name>/index/<YYYY-MM>.json` plus `index/revs.json`. A device downloads only months that changed. An upload rewrites only its own month, so it stays fast after years of use. The old single `sync-index.json` moves in by itself the first time.
- **Backups come straight from the extension** after every section, and every 5 minutes if Drive was unreachable. The website doesn't need to be open. Choose who is recording in the extension's popup.
- Files go to `Drive/MockTracker/<Name>/<year>/<month>/…`, with the same layout as the folder on your laptop.
- It checks content by SHA-256, so the same file is never stored twice.
- A changed file keeps its old copy in `MockTracker/<Name>/_versions/`.
- It only accepts file names that Mock Tracker itself creates.
- The website loads each person's history back from Drive (after the right passcode), so the laptop folder is only a drop-off. What the website works out (topics, answer checks, reports) is saved in `dashboard-state.json`.
- Nothing can be deleted through it. A file you move to Drive's bin disappears from the website.

To change the passcodes, edit `PEOPLE` here and in `web/profiles.js`, then use **Deploy > Manage deployments > Edit > New version**.
