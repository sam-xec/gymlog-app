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

## Next phase (planned)
Google sign-in + automatic backup of a single JSON file to a hidden Google Drive app folder (`appDataFolder`),
then cardio/steps logging and a weekly summary. See the features overview doc.

## Files
| File | What it is |
| --- | --- |
| `index.html` | App shell |
| `styles.css` | Theme and layout |
| `app.js` | All app logic: storage, plan, views, timer, charts, export/import |
| `sw.js` | Offline cache |
| `manifest.webmanifest`, `icon*.png`, `icon.svg` | Home-screen install |
