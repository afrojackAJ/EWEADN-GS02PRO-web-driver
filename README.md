# EWEADN GS02 PRO — WebHID Web Driver

Zero-build static WebHID configurator for the **EWEADN GS02 PRO** (`0xA8A4:2255` wired USB & `0xA8A5:2255` 2.4G dongle). Works on **Windows, macOS, and Linux** in **Chrome, Edge, Brave, or Opera** — no downloads or installs needed.

## Features
- **Lighting:** Wave, Neon Cycle, Touring Flash, Yo-Yo Multicolor, Unidirectional Scan, Circular Breathing, Off, plus `"Keep light on while moving"` (wired only).
- **Performance:** 6-stage DPI cards with physical indicator colors, `1..6` stage count, stepper + presets, polling rate (`125–1000 Hz`), LOD, idle sleep timer, debounce, wake mode, reverse scroll, angle snapping, and motion sync.
- **Key Remapping:** Remap buttons 2–5 (`Left Click` locked for safety) with Mouse/DPI, Media/System, Shortcuts, and custom Keyboard (`Press Any Key` capture).
- **Live Status:** Battery `%` + icon, Wired / 2.4G / Disconnected (`0xED` RF-link tracking).
- **Backup & Restore:** Export/import JSON backups compatible with `GS02PRO.exe`.
- **Demo Mode:** Try the full interface without plugging in the mouse.


## Unit Tests
```bash
node --test tests/protocol.test.mjs
```
