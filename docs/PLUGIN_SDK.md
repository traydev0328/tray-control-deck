# TRAY Control Deck — plugin SDK

A plugin is a folder with one `plugin.json` manifest. It adds buttons to the deck's **플러그인 / Plugins** sheet
without touching the app, the profile or the OTA bundle. Plugins never get network, file or clipboard access of their
own: every button is a short list of steps that the deck runs through the same audited path a normal button uses, so
the PC still sees one command at a time and the audit log still records it.

```
plugins/
  sample-focus/
    plugin.json
```

## Manifest

```json
{
  "schemaVersion": 1,
  "id": "sample-focus",
  "version": "1.0.0",
  "author": "TRAY",
  "license": "MIT",
  "names":        { "ko": "집중 세트", "en": "Focus Set", "ja": "集中セット", "zh-CN": "专注组合" },
  "descriptions": { "ko": "…", "en": "…", "ja": "…", "zh-CN": "…" },
  "buttons": [
    {
      "id": "start",
      "icon": "clock",
      "labels": { "ko": "집중 시작", "en": "Start focus", "ja": "集中開始", "zh-CN": "开始专注" },
      "steps": [
        { "action": "audio.master.set", "args": { "value": 30 } },
        { "action": "deck.page", "args": { "pageId": "media" } }
      ]
    }
  ]
}
```

| Field | Required | Notes |
|---|---|---|
| `schemaVersion` | yes | `1` |
| `id` | yes | lowercase, `a-z0-9-`, unique per bundle |
| `version` | yes | semver text, shown in the sheet |
| `names` | yes | at least `ko` and `en`; missing languages fall back to `en` |
| `descriptions` | no | same shape as `names` |
| `buttons` | yes | 1–24 buttons, each 1–12 steps |
| `buttons[].icon` | no | any `builtin:*` icon name (`clock`, `volume`, `mute`, `power`, `zap`, `record`, `monitor`, `globe`, …) |
| `buttons[].labels` | yes | at least `ko` and `en` |

### Steps

| Step | Effect |
|---|---|
| `{ "action": "…", "args": { … } }` | Runs an engine action through the same whitelist as `action.invoke` (see `catalog/actions.json`). Actions with a risk class above `medium` are refused by the engine unless a profile tile is bound to them. |
| `{ "page": "media" }` | Moves the deck to that page on the tablet. |
| `{ "text": "…" }` | Puts the text on the PC clipboard (≤ 64 KiB). |
| `{ "wait": 250 }` | Pauses 0–5000 ms between steps. |

Steps run in order and stop at the first failure; the sheet reports which step failed and the engine code. A plugin
cannot loop, spawn processes, read files, reach the network beyond the actions you listed, or run while the PC is
offline (the deck reports the failure instead of queueing it).

### Safe-by-default actions for plugins

`audio.master.set`, `audio.master.step`, `audio.master.mute`, `audio.mic.mute`, `audio.app.set`, `audio.app.mute`,
`media.toggle|play|pause|next|previous|seek`, `keyboard.hotkey`, `keyboard.text`, `mouse.click`, `mouse.scroll`,
`display.brightness`, `pc.lock`, `pc.abort`, `deck.page`, `deck.ambient`, `url.open` (`http`/`https` only),
`system.goodnight`. Anything that shuts down, restarts, kills a process, runs a script or launches a program needs a
normal deck button with its confirmation/PIN gate, so a plugin cannot do it silently.

## Build

The deck runs with `connect-src 'none'`, so the manifests are compiled into one ES module at build time:

```
python3 scripts/plugins-build.py            # writes android/app/src/main/assets/ui/plugins.js
python3 scripts/plugins-build.py --check    # fails when the folder and the generated module differ
python3 scripts/plugins-build.py --validate # manifest/schema check only (used by CI)
```

The generated `plugins.js` is part of the OTA web bundle, so shipping a new plugin only needs a new bundle — no APK.
Chapter-level distribution rules: a plugin folder is copied as-is; a manifest that fails validation is skipped and
reported in the sheet (`n plugins ignored`) instead of breaking the deck.

## Sample

`plugins/sample-focus` lowers the PC volume to 30 %, moves the deck to the media page, and restores 60 % on the second
button. Copy the folder, change `id`/`names`, and run `plugins-build.py` to see it in the sheet.
