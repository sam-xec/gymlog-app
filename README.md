# Gym Log

An offline-first gym and body-weight tracker that installs on your phone's home screen.
Log every set, track your weight, see your progress, and get a weekly review from an AI coach.
No server, no account, no fees: your data stays on your device.

**Live demo:** https://sam-xec.github.io/gymlog-app/
Add `?demo` to the end of the address to explore with sample data (nothing is saved in demo mode).

## Features

- **Train:** Upper A / Lower A / Upper B / Lower B with your program preloaded.
  - Log each set (weight × reps) with a tap on ✓. Empty boxes use a grey suggestion from your last session.
  - A **Previous** column shows each set's result from last time.
  - Progression hints ("go 82.5 kg today"), PR tags with confetti, supersets and pull-up stages.
  - A session clock starts with your first logged set.
  - A rest timer with a beep and vibration when it ends (+/−15 s). Sound and vibration can be turned off, and **Test sound** checks your phone isn't muted.
- **Weigh-in:** a daily weight, weekly Mon–Sun averages, change versus last week, a rate check (on track / slow / too fast), a goal ETA and a 12-week chart.
- **Log:** a month calendar coloured by session, with expandable session details and delete.
- **Progress:** a weight summary, weekly table, streaks, PRs, a lift chart (estimated 1RM) and personal bests.
- **AI coach:** a plain-English weekly review of your weight, training and notes. It uses your own Gemini API key (see Privacy below).
- **Plan:** edit sets, rep ranges, rest times, increments and alternatives. Settings cover your name, goal weight, target loss per week and sessions per week.
- **Backups:** export JSON or CSV, import a backup (including the old Gym Log server's `db.json`), and an optional Google Drive backup.
- **Works offline** once it has loaded, and installs as a home-screen app.

## Built with

- Plain HTML, CSS and JavaScript. No framework, no bundler, no dependencies.
- IndexedDB for storage, with a localStorage fallback.
- A service worker for offline caching (cache-first, with background refresh).
- Hand-drawn SVG charts.
- Web Audio for the rest-over sound, the Vibration API, and the Screen Wake Lock API.
- A web app manifest for installation.

## Privacy

- Your log is stored only on the device you use. Export a backup now and then.
- **AI coach:** a review sends your full history (weigh-ins, sessions, sets and notes) from your device to Google's Gemini API, using a key you provide. The key is stored only on your device and is left out of backups.
  - On Google's **free tier**, Google's terms allow it to use this data to improve its products, and human reviewers may read it.
  - Google excludes paid usage with billing enabled from that.
  - Don't use the AI coach if that's a problem for you.

## Run it locally

```bash
cd gymlog-app
python3 -m http.server 8080
# open http://localhost:8080          (your data)
# open http://localhost:8080/?demo    (sample data)
```

## Deploy to GitHub Pages (free)

1. Create a GitHub repo and push these files to the `main` branch, at the root.
2. Go to **Settings → Pages**, choose *Deploy from a branch*, then `main` / `(root)`, and save.
3. After about a minute the app is live at `https://<your-username>.github.io/<repo-name>/`.
4. On an iPhone, open that link in **Safari → Share → Add to Home Screen**, and open the app from its icon.

When you change the code, bump `VERSION` in `sw.js`. Phones only fetch the new files when the version changes.

## Your data

- Stored only on the device you log on. Use **Plan → Export backup** now and then and keep the file safe.
- Use the home-screen app rather than a Safari tab. Safari can clear the data of sites you haven't opened in a while.

## Google Drive backup (optional)

The app saves `gymlog-backup.json` (plus one snapshot per week, last 8 kept) in a hidden app folder in **your** Drive. It uses the `drive.appdata` permission, so it can only see its own files.

### One-time setup (about 10 minutes, free)

1. Go to **console.cloud.google.com** and create a project, e.g. `Gym Log`.
2. **APIs & Services → Library**: search for **Google Drive API** and enable it.
3. **Google Auth Platform** (OAuth consent screen), then **Get started**:
   - App name `Gym Log`, your Gmail as support email, Audience **External**, your Gmail as contact. Create.
   - **Audience**: under *Test users*, add your own Gmail.
   - **Data access**: *Add or remove scopes*, tick `.../auth/drive.appdata`, Update, Save.
4. **Clients → Create client**, type **Web application**:
   - *Authorized JavaScript origins*: `https://<your-username>.github.io`
   - *Authorized redirect URIs*: your app's exact address, e.g. `https://<your-username>.github.io/<repo-name>/`. The app shows this under **Plan → Google Drive backup** with a Copy button. It must match exactly, trailing slash included.
   - Create, then copy the **Client ID** (`…apps.googleusercontent.com`). It isn't a secret.
5. In the app (opened from the home-screen icon): **Plan → Google Drive backup**, paste the Client ID, Save, then **Connect Google Drive**. Google may say the app is unverified or in testing. It's your own app, so tap Continue.

### How it behaves

- **Auto-backup** runs after every finished session, weigh-in, deletion and plan change, while connected.
- Google sign-ins last about **one hour** in a browser. After that, changes wait and the card says so. Tap **Connect** to back up again.
- **Restore from Drive** merges: it adds any sessions or weigh-ins the phone is missing and never deletes anything. On a new phone, add the Client ID and then restore.
- The app won't overwrite a Drive backup that has more sessions than the phone without asking first.
- While the project is in *Testing*, Google may ask you to re-approve about once a week. Publish the app (Audience → Publish app) to stop that. `drive.appdata` doesn't need Google verification.

## Files

| File | What it is |
| --- | --- |
| `index.html` | App shell and opening animation |
| `styles.css` | Theme and layout |
| `app.js` | All app logic: storage, plan, views, timer, charts, AI coach, export/import, Drive |
| `sw.js` | Offline cache |
| `manifest.webmanifest`, `icon*.png`, `icon.svg` | Home-screen install |
| `LICENSE` | MIT licence |
