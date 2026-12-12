// Google OAuth client ID for Drive backup (public by design: it only identifies the site to Google).
// Created by the owner in Google Cloud Console → Credentials → OAuth client ID (Web application,
// authorised JavaScript origin https://chytushar07.github.io). Empty = Drive backup hidden.
export const GOOGLE_CLIENT_ID = '874348922844-8jjciehr7l58um1hun51nj4ikm96mnnj.apps.googleusercontent.com';
export const AUTO_SYNC_MINUTES = 5;
// Apps Script uploader (apps-script/README.md). When set, files go to Drive with no Google sign-in; it wins over GOOGLE_CLIENT_ID.
export const UPLOAD_URL = 'https://script.google.com/macros/s/AKfycbw1OXOoM5x3dkpJZS2DHXxbrklM1y8PQuCyMx1PgDsaSuGbSa3wjBDN5koAKL0V5mQ7Vw/exec';
