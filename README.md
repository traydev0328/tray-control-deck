# TRAY CONTROL DECK

<p>
  <a href="https://tray-control-deck.pages.dev"><b>Official site →</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/traydev0328/tray-control-deck/releases/latest">Download latest release →</a> &nbsp;·&nbsp;
  <a href="docs/README_EN.md">User guide (EN)</a> &nbsp;·&nbsp;
  <a href="docs/README_KO.md">사용 설명서 (KO)</a> &nbsp;·&nbsp;
  <a href="https://tray0328.github.io">Work hub</a> &nbsp;·&nbsp;
  <a href="https://www.youtube.com/@tray-t1j">YouTube</a>
</p>

**English** · [한국어 (README.ko.md)](README.ko.md)

<p>
  <a href="https://tray-control-deck.pages.dev"><img src="https://raw.githubusercontent.com/traydev0328/tray-control-deck-website/main/public/images/screens/en/deck-main.webp" alt="Tablet deck screen" width="32%"></a>
  <a href="https://tray-control-deck.pages.dev"><img src="https://raw.githubusercontent.com/traydev0328/tray-control-deck-website/main/public/images/screens/en/deck-gauges.webp" alt="PC live gauges" width="32%"></a>
  <a href="https://tray-control-deck.pages.dev"><img src="https://raw.githubusercontent.com/traydev0328/tray-control-deck-website/main/public/images/screens/en/deck-editor.webp" alt="Variable-grid editor" width="32%"></a>
</p>

Turn a Windows 11 PC into a **Stream Deck and live system monitor** for an Android tablet or phone.
The two devices talk to each other directly over your own LAN with TLS — **no account, no vendor server, no cloud dependency**.
Since v2.2.0 the deck can also be reached from outside the LAN: P2P first (public STUN + one-time QR invite, UDP hole punching),
falling back to an account-free Cloudflare Quick Tunnel, with end-to-end encryption between the PC and the deck.

## Install in 30 seconds

1. Run `TRAY_Control_Deck_Setup.exe` from [Releases › Latest](https://github.com/traydev0328/tray-control-deck/releases/latest).
   The build is not code-signed, so Windows SmartScreen may warn → **More info → Run**.
2. Install `TRAY_Control_Deck_Tablet.apk` (tablet) or `TRAY_Control_Deck_Phone.apk` (phone) on Android 10+.
3. In the PC app open **QR pairing** and scan it with the device app. On the same LAN they connect over TLS immediately.
4. Pick a deck page on the tablet and edit buttons and themes in **Studio**. Full walkthrough: [user guide](docs/README_EN.md) · [사용 설명서](docs/README_KO.md).

| What | File | Target |
|---|---|---|
| Windows installer | `TRAY_Control_Deck_Setup.exe` (`_EN` = English UI) | Windows 10/11 x64 |
| Tablet app | `TRAY_Control_Deck_Tablet.apk` (`_EN`) | Android 10+ tablet |
| Phone app | `TRAY_Control_Deck_Phone.apk` (`_EN`) | Android 10+ phone |
| Linux / macOS engine | `TRAY_Control_Deck_Linux_x64.tar.gz`, `TRAY_Control_Deck_macOS_arm64.tar.gz` | Browser deck only |
| OTA web bundle | `tray-deck-web-bundle-2.2.1.zip` | In-app update |
| Source | `TRAY_Control_Deck_Source_v2.2.1.zip` | Build and audit yourself |

Verify integrity against the `SHA256SUMS.txt` published with each release. The Windows EXE is unsigned; the APKs are
signed with a developer release key (RSA-4096).

## What it does

**Deck (v2.2.1)** — the v2.2.0 QR/E2EE connection fix (any supported encryption suite the device offers is negotiated, and
a refused handshake stops instead of looping), plus the remote access card with P2P / tunnel state, X25519 → HKDF →
AES-256-GCM end-to-end encryption with a verification code shown on both screens, link badge (LAN direct · P2P · tunnel)
and a remote saver mode (5 fps mini view).

**v2.1.0** — voice commands · gyro air mouse and PPT laser · remote file explorer and PC lock · deck preset marketplace
(8 official presets) · standby clock and Pomodoro · gaming cooldown deck · OBS control center · variable-grid editor ·
charge/battery auto-triggers.

**v2.0.0 — Live PC** — auto-switch deck pages by foreground app · two-way clipboard and image transfer · per-app volume
mixer · trackpad and wireless keyboard · PC screen mini view · one-tap good-night · Wake-on-LAN · gaming gauges ·
plugin SDK.

**v1.7.0** — OTA web bundles, Adaptive FX, automatic profiles, typing-record macros, audio deck, remote deck, PPT remote,
on-device editing, multi-touch gestures, PIN/fingerprint lock, backup/restore, preset store, 60 fps tuning, sound-reactive
themes.

Details: [release notes](RELEASE_NOTES.md) · [CHANGELOG](CHANGELOG.md). What is verified and what is not:
[`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md).

## Build it on this PC

Studio › Settings › **Build this PC from source** downloads the source, compiles it locally, swaps the files and reopens
Studio. When only the web UI or themes changed, the OTA web bundle is faster (no restart). The same build can produce the
tablet/phone APKs (`gradlew assembleTabletRelease / assemblePhoneRelease`) and push them to paired devices.

```bash
scripts/build-all.sh   # tests → win-x64 publish → NSIS → Android test/lint/assembleRelease → interop → SHA256SUMS
```

APK release signing needs `signing/keystore.properties` + `signing/tray-release.jks`, which are **not** in this
repository. Keep that key safe — a different key cannot update an installed app.

## Repository layout

```
windows/   TrayControlDeck.sln — Core (cross-platform engine) · Platform.Windows · Engine (tray) · Studio (WPF) · SensorHelper · DevHost · tests
android/   Gradle 8.14.3, app (Kotlin/Compose, com.tray.controldeck)
protocol/  JSON Schema + shared fixtures (parsed by both .NET and Kotlin tests)
installer/ setup.nsi (NSIS 3)
scripts/   build-all.sh, interop-test.sh, Windows build contracts (*.ps1)
docs/      user guide (EN/KO), architecture, protocol, threat model, known limitations, plugin SDK, i18n
third_party/presentmon/  PresentMon 2.4.1 (MIT) + provenance
```

## Documentation

- User guide: [`docs/README_EN.md`](docs/README_EN.md) · [`docs/README_KO.md`](docs/README_KO.md)
- Architecture: [`docs/architecture.md`](docs/architecture.md) · protocol: [`docs/protocol.md`](docs/protocol.md) · threat model: [`docs/threat-model.md`](docs/threat-model.md)
- Plugin SDK: [`docs/PLUGIN_SDK.md`](docs/PLUGIN_SDK.md) · theme hub: [`docs/THEME_HUB.md`](docs/THEME_HUB.md) · device compatibility: [`DEVICE_COMPATIBILITY.md`](DEVICE_COMPATIBILITY.md)
- Third-party notices: [`LICENSES/THIRD_PARTY_NOTICES.md`](LICENSES/THIRD_PARTY_NOTICES.md)

## Security model

- The tablet can only trigger button ids the PC approved; arbitrary commands or shell execution are impossible.
- Dangerous actions (shutdown, restart, sleep) require a confirmation and a countdown; *Cancel shutdown* stops them.
- Buttons pressed while disconnected are never stored and never run later on their own.
- Input is never sent to the lock screen or UAC prompts.
- The IP alone is never trusted: pairing pins a security fingerprint, and a changed key rejects the connection.
- v2.2.0 remote links are end-to-end encrypted; the relay or tunnel can forward ciphertext but not read it.

## License

MIT — Copyright (c) 2026 TRAY. See [`LICENSE`](LICENSE).
