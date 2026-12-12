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

## What it does
- Files go to `Drive/MockTracker/<Name>/<year>/<month>/…`, with the same layout as the folder on your laptop.
- It checks content by SHA-256, so the same file is never stored twice.
- A changed file keeps its old copy in `MockTracker/<Name>/_versions/`.
- It only accepts file names that Mock Tracker itself creates.
- It can only **add** files. It can't read, list or delete anything for the website.

To change the passcodes, edit `PEOPLE` here and in `web/profiles.js`, then use **Deploy > Manage deployments > Edit > New version**.
