# Gym Log v2 (local-first)

A personal gym and body-tracking app that runs in the browser and is installed on your phone's home screen.
No server, no database account, no fees: your data lives on the phone (IndexedDB).

## What's in v2
- **Train:** Upper A / Lower A / Upper B / Lower B with your program preloaded. Log every set (weight × reps), tap ✓ to log.
  Empty boxes take the grey suggestion (the set above, or last session). Progression hints ("go 82.5 kg today"),
  pull-up stages, supersets, PR tags with confetti, rest timer (beep + vibrate, +/−15 s).
- **Weigh-in:** daily weight on the Train screen; weekly Mon–Sun averages, change vs last week, rate check
  (on track / slow / too fast), goal ETA, 12-week chart.
- **Log:** month calendar coloured by session, expandable session details, delete.
- **Progress:** weight hero, weekly table, streaks, PRs, lift chart (estimated 1RM), personal bests.
- **Plan:** edit sets, rep range, rest, increment, alternatives, order; settings (name, goal, rate, sessions/week);
  export JSON/CSV, import (also accepts the old Gym Log server's `db.json`).
- Works offline once loaded (service worker).

Try it with sample data: open the site with `?demo` (or `#demo`) at the end of the address (nothing is saved in demo mode).

## Run it on your laptop
```bash
cd gymlog-app
python3 -m http.server 8080
# open http://localhost:8080          (real app)
# open http://localhost:8080/?demo    (sample data)
```

## Put it on GitHub Pages (free)
1. Create a new GitHub repo, e.g. `gymlog`, and push these files to the `main` branch (files at the repo root).
2. Repo → **Settings → Pages** → Source: *Deploy from a branch* → `main` / `(root)` → Save.
3. After about a minute it's live at `https://<your-username>.github.io/gymlog/`.
4. On your iPhone: open that link in **Safari → Share → Add to Home Screen**. Always open it from the icon.

When you change the code, bump `VERSION` in `sw.js` so phones fetch the new files.

## Your data
- Stored only on the device you log on. Tap **Plan → Export backup** now and then and keep the file (e.g. in Google Drive).
- Use the home-screen app, not a Safari tab: Safari can clear data for sites you haven't opened in a while.

## Google Drive backup (v2.1)
The app saves `gymlog-backup.json` (plus one snapshot per week, last 8 kept) in a hidden app folder in **your** Drive.
It uses the `drive.appdata` permission, so it can only see its own files. No server involved.

### One-time setup (about 10 minutes, free)
1. Go to **console.cloud.google.com** → create a project, e.g. `Gym Log`.
2. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
3. **Google Auth Platform** (OAuth consent screen) → **Get started**:
   - App name `Gym Log`, your Gmail as support email, Audience **External**, your Gmail as contact → Create.
   - **Audience** → under *Test users* add your own Gmail.
   - **Data access** → *Add or remove scopes* → tick `.../auth/drive.appdata` → Update → Save.
4. **Clients → Create client** → type **Web application**:
   - *Authorized JavaScript origins*: `https://<your-username>.github.io`
   - *Authorized redirect URIs*: your app's exact address, e.g. `https://<your-username>.github.io/gymlog/`
     (the app shows this under Plan → Google Drive backup with a Copy button; it must match exactly, trailing slash included).
   - Create → copy the **Client ID** (`…apps.googleusercontent.com`). It isn't a secret.
5. In the app (open it from the home-screen icon): **Plan → Google Drive backup** → paste the Client ID → Save → **Connect Google Drive**.
   Google may say the app is unverified/in testing: that's your own app, tap Continue.

### How it behaves
- **Auto-backup** after every finished session, weigh-in, deletion and plan change while connected.
- Google sign-ins from a browser last about **1 hour**. After that, changes wait and the card says so; tap **Connect** (one tap, no password usually) and it backs up.
- **Restore from Drive** merges: it adds sessions/weigh-ins this phone is missing and never deletes anything. On a new phone, add the Client ID, then Restore.
- Safety: the app won't overwrite a Drive backup that has more sessions than the phone without asking (tap Back up again to confirm).
- While the project is in *Testing*, Google may ask you to re-approve about once a week. To stop that, publish the app (Audience → Publish app); `drive.appdata` doesn't need Google verification.

## Next phase (planned)
Cardio/steps logging and a weekly summary. See the features overview doc.

## Files
| File | What it is |
| --- | --- |
| `index.html` | App shell |
| `styles.css` | Theme and layout |
| `app.js` | All app logic: storage, plan, views, timer, charts, export/import |
| `sw.js` | Offline cache |
| `manifest.webmanifest`, `icon*.png`, `icon.svg` | Home-screen install |
