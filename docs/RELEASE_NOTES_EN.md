# TRAY Control Deck v2.0.0 — Release Notes

Your Windows 11 PC becomes a wireless stream deck, trackpad and live dashboard for a tablet or phone on the same
Wi-Fi — no account, no cloud, no internet. **v2.0.0 adds nine live-PC features**: foreground app switching,
clipboard and images both ways, a per-app volume mixer, a full-screen trackpad with a wireless keyboard, a PC
screen mini-view, one-tap goodnight, Wake-on-LAN, a gaming dashboard and a plugin SDK. It also adds an OTA card on
the pairing screen, so a fresh install can grab the newest deck UI before it connects to a PC.

- Web bundle: `tray-deck-web-bundle-2.0.0.zip` — 82 files · 793,384 bytes · SHA-256 `417218caf12534e23c874e3e63eab7fb25a387fd9c1abf53e29e8d666e0c73b0`
- Native: `versionCode 11` / `versionName 2.0.0` (v1.7.0 shipped code 9, so 11 installs straight over it)
- Minimum native version for this bundle: **2.0.0** — the new screens call new native bridges (foreground /
  clipboard / mixer / mini-view / trackpad). An older app is told "app v2.0.0 or newer required" and offered the
  installer instead of a broken screen.

## 1. 🪟 Automatic switching to the app in front

- When the window on the PC changes, the top chip shows the new app and the deck slides to the page that matches
  your **auto-switch rules** (keyword → page).
- v1.7 asked the PC every 3 / 6 / 15 seconds and said "no API" when it was missing. The PC now pushes
  `foreground.state` **the moment the window changes**, so there is no visible lag. A pinned page stays put.
- Tapping the chip shows the current app and window title plus a shortcut to the rule editor.

## 2. 📋 Clipboard and images, both directions in one tap

- Text: type on the tablet and **send it to the PC**, or **pull** what you copied on the PC. Received text also
  lands in the tablet clipboard, ready to paste into another app.
- Images: pick a photo and put it on the PC clipboard (up to 4 MB), or pull an image the PC copied and see it as a
  preview.
- If the PC is locked or another program holds the clipboard, the actual reason is shown (up to 6 retries).

## 3. 🎚️ Live per-app volume mixer

- Every app that is playing gets a slider, a mute toggle and a percentage. The values are **re-read from Windows**,
  pushed every 1.5 s, so a change made anywhere else follows along. Sliders move with a 0.5 s easing.
- Master volume and master mute live in the same sheet.

## 4. 🖱️ Trackpad and wireless keyboard

- The whole screen is a trackpad: **one finger to move · tap = click · two-finger tap = right click · two-finger
  drag = scroll · press and move = drag**. The finger trail and tap ripples are drawn.
- On the right: ESC · TAB · WIN · ENTER · Backspace, CTRL/ALT/SHIFT, arrow keys, media keys and a text box. Korean
  and every other script arrive on the PC as Unicode (no IME needed).
- The lock screen and administrator windows (UIPI) refuse input, and the deck says why. Input is capped at 400
  events per second.

## 5. 🖥️ PC screen mini-view

- The PC screen arrives at 1–15 fps and 20–90 % quality in a small window: game loading, render progress, a slide
  you are presenting.
- A locked screen sends no pixels at all. Capture is Windows-only (Linux/macOS hosts answer "unsupported").

## 6. 🌙 One-tap goodnight

- Mute (volume 0 + mute) · monitors off · lock the PC · schedule a shutdown (5/10/30/60 min) — all at once, with any
  step you want to keep switched off.
- The result is reported step by step as `done` / `partly applied`, and a scheduled shutdown shows a **cancel**
  button. `system.goodnight` is in the action catalogue too, so it can be attached to an ordinary button.

## 7. ⚡ Wake-on-LAN

- Wake a powered-off PC on the same network with a magic packet. The MAC and broadcast address are stored
  automatically when the deck connects, or you can type them and keep them on the device (and on the PC, so the
  next run reuses them).
- A wave pulse spreads while sending, and **a wake counts as confirmed only when the authenticated connection comes
  back**. If it does not, the deck says so.

## 8. 📊 PC gaming dashboard

- CPU and GPU load, GPU temperature, RAM, FPS and frame time on six gauges. The needles sweep once when the page
  opens and then follow with an eased motion.
- Below: a frame-time graph, network up/down, VRAM, 1 % low, GPU power, uptime, CPU temperature, disk and the top
  processes.
- FPS appears only when PresentMon has administrator/ETW access; otherwise it says "no FPS data".

## 9. 🧩 Plugin SDK

- One folder per button: `plugins/<id>/plugin.json`. `scripts/plugins-build.py` builds `plugins.js`, which ships in
  the next web bundle — no app reinstall.
- A plugin button may only run **whitelisted engine actions** (volume, media, hotkeys, lock, page moves, goodnight
  …), page moves, clipboard and waits. Killing a process, running a script or launching a program still goes
  through the normal button's confirm/PIN gate, so a plugin cannot do it behind your back.
- Format: `docs/PLUGIN_SDK.md` · schema: `protocol/plugin.schema.json` · sample: `plugins/sample-focus`.

## ➕ Update check and website before you pair

- The pairing screen shows the **app and screen versions**, a `check` button, the version and size of the bundle on
  offer, `apply now` with progress, and links to the website and these notes. A new install can fetch the newest
  deck UI before it ever meets a PC.

## 🎬 Animation

- Tile tap spring and pop, sheet/modal enter and exit, page slides, trackpad trail and ripples, easing mixer bars,
  gauge sweeps, goodnight and Wake-on-LAN pulses. Everything is `transform`/`opacity` only and is switched off by
  `prefers-reduced-motion` or Settings › reduce motion.

## 🔤 Languages

- 한국어 · English · 日本語 · 简体中文. This release adds 145 UI strings and 18 patch-note strings in all four
  languages (2,396 keys per language).

## ✅ Verification (stated honestly)

| Item | Result |
|---|---|
| C# Roslyn compile | `TrayDeck.Core` and the test project — **0 errors** (the two nullable warnings predate v1.6.0) |
| C# unit tests | **173/173 pass**, including the 23 `DeckV18Tests` (goodnight plan, MAC normalisation, WOL packet, clipboard preview, input budget, protocol, catalogue) |
| UI Playwright | v2.0.0 surfaces: 18 desktop + 6 mobile screens, every interaction passed, 0 JS errors; the 16 v1.6.0 regression screens still pass |
| OTA bundle | `build-web-bundle.py --check` matches (82 files · 793,384 bytes · `417218ca…c73b0`) |
| i18n | `i18n-check.py` — 2,396 keys × 4 languages, keys, placeholders, untranslated and generated files all pass |
| APK / EXE | **Not built here.** Only GitHub Actions (`release-build.yml`) produces them |
| Windows / Android devices | **Not verified on hardware** — clipboard, capture, SendInput and Core Audio need a real PC and tablet |

`dotnet restore` stalls in this sandbox at the MSBuild node stage, so the same sources were compiled with
Roslyn (csc) and the test methods were invoked directly. CI runs the ordinary `dotnet test`.

## How to update

1. In the app: Update centre (Settings › app & screen bundle) or `check for screen updates` on the pairing screen,
   then apply the v2.0.0 bundle. If the new screens fail to appear, the app rolls back to the previous bundle.
2. The native features (foreground detection, clipboard, capture, SendInput) need app 2.0.0. Installing the APK or
   Setup from the GitHub release keeps your pairing and settings.
