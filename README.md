# EWEADN GS02 PRO — WebHID Web Driver

Zero-build static WebHID configurator for the **EWEADN GS02 PRO** (`0xA8A4:2255` wired USB & `0xA8A5:2255` 2.4G dongle). Works on **Windows, macOS, and Linux** in **Chrome, Edge, Brave, or Opera** — no downloads or installs needed.

## Features
- **Lighting:** Wave, Neon Cycle, Touring Flash, Yo-Yo Multicolor, Unidirectional Scan, Circular Breathing, Off, plus `"Keep light on while moving"` (wired only).
- **Performance:** 6-stage DPI cards with physical indicator colors, `1..6` stage count, stepper + presets, polling rate (`125–1000 Hz`), LOD, idle sleep timer, debounce, wake mode, reverse scroll, angle snapping, and motion sync.
- **Key Remapping:** Remap buttons 2–5 (`Left Click` locked for safety) with Mouse/DPI, Media/System, Shortcuts, and custom Keyboard (`Press Any Key` capture).
- **Live Status:** Battery `%` + icon, Wired / 2.4G / Disconnected (`0xED` RF-link tracking).
- **Backup & Restore:** Export/import JSON backups compatible with `GS02PRO.exe`.
- **Demo Mode:** Try the full interface without plugging in the mouse.

> Note: Bluetooth mode connection status detection requires Windows SetupAPI and is available in the desktop `GS02PRO.exe` app only.

## Host on GitHub Pages (No Git Needed)
1. Create a new **public** repository on GitHub (e.g. `gs02-pro-web`).
2. Click **uploading an existing file** and drag the **contents** of this `web/` folder into the repo root (make sure `index.html`, `.nojekyll`, `styles.css`, `js/`, and `assets/` are at the top level).
3. Click **Commit changes**.
4. Go to **Settings → Pages → Build and deployment**:
   - **Source:** Deploy from a branch
   - **Branch:** `main` / `/ (root)`
   - Click **Save**.
5. After ~1 minute, open `https://<your-username>.github.io/<repo-name>/` in Chrome or Edge.

## Host Using Git (Optional)
```bash
git init -b main
git add .
git commit -m "Initial GS02 PRO WebHID driver"
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

## Run Locally
WebHID requires `https://` or `http://localhost`:
```bash
python -m http.server 8080
```
Then open `http://localhost:8080` in Chrome or Edge.

## Unit Tests
```bash
node --test tests/protocol.test.mjs
```
