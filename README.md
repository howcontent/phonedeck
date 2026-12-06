# PhoneDeck

**Turn the phone you already have into a Stream Deck for your computer.** No app to install: scan a QR code, add it to your home screen, done.

Works with any mix of iPhone / Android and macOS / Windows / Linux. The phone runs a web app (PWA), the computer runs one small server, and they talk over your Wi-Fi.

[한국어 README](README.ko.md)

```
┌─ Phone (iPhone / Android) ────┐               ┌─ Computer (macOS / Windows / Linux) ─┐
│ Deck on the home screen (PWA) │◀─ WebSocket ─▶│ phonedeck server                    │
│ iOS Shortcuts · Siri · Action │── HTTP POST ─▶│  ├ key id → configured action        │
└───────────────────────────────┘               │  ├ macOS: osascript · Shortcuts      │
                                                │  ├ Windows: PowerShell               │
                                                │  └ editor (this computer only)       │
                                                └──────────────────────────────────────┘
```

## Install

Requires [Node.js](https://nodejs.org) 18+ on the computer.

```bash
npx phonedeck
```

That runs it without installing. To use it often, or to have it start at login, install it:

```bash
npm install -g phonedeck
```

> Homebrew and winget packages are planned – see `packaging/`.

## Quick start

1. **Computer**: run `phonedeck`. A QR code appears in the terminal and the key editor opens in your browser.
2. **Phone**: point the camera at the QR code and tap the link. The phone must be on the same Wi-Fi as the computer.
3. **Add to home screen**: follow the on-screen guide.
   - iPhone: Safari Share (inside ⋯ on iOS 26) → **Add to Home Screen** → Add
   - Android (Chrome): ⋮ → **Add to Home screen** → Add

After that, just tap the **PhoneDeck** icon.

### Permissions on first run

| | What | Why |
|---|---|---|
| macOS | System Settings → Privacy & Security → **Accessibility**: enable your terminal (or node) | hotkeys, typing, media keys |
| macOS | "wants to control System Events" → Allow | hotkeys |
| Windows | Firewall prompt → allow on **Private networks** | phone access |
| Windows | Wi-Fi network profile = **Private** | Public blocks the phone |

`phonedeck doctor` checks permissions, firewall and network and tells you how to fix each one.

## Commands

```
phonedeck                 start the server and show the QR code
phonedeck qr              show the QR code again
phonedeck edit            open the key editor
phonedeck doctor          check permissions, firewall, network
phonedeck service install start at login (uninstall / status)
phonedeck token reset     new pairing key (disconnects all phones)
phonedeck stop            stop the server

--port <n>   port (default 7777)
--dry-run    log key presses without running them (for testing)
```

## Editing keys

`phonedeck edit` opens the editor in your computer's browser.

- Click a key to edit it and drag to reorder. Changes show up on the phone **instantly**.
- **⏺ Record** captures a key combo.
- **▶ Test on this computer** runs a key without the phone.
- On macOS, **⚡ Import Mac Shortcuts** turns the Shortcuts you already have into keys.

Config lives in `~/.phonedeck/config.yaml`. Hand edits are picked up live too.

### Actions

| type | example | macOS | Windows | Linux |
|---|---|:-:|:-:|:-:|
| `hotkey` | `{ keys: "cmd+shift+4" }`, `mod+c` (mod = cmd on macOS, ctrl elsewhere) | ✓ | ✓ | ✓ xdotool |
| `text` | `{ text: "Hello" }` (pasted via clipboard: any language works) | ✓ | ✓ | ✓ |
| `app` | `{ name: "Safari" }` | ✓ | ✓ | ✓ |
| `url` | `{ url: "https://…" }`, `zoommtg://…` | ✓ | ✓ | ✓ |
| `shell` | `{ command: "open ~/Downloads", wait: true }` | ✓ | ✓ cmd | ✓ |
| `media` | `{ key: playpause \| next \| prev }` | ✓ | ✓ | ✓ |
| `volume` | `{ op: up \| down \| mute }` | ✓ | ✓ | ✓ pactl |
| `mic` | toggle mic mute, live state on the phone | ✓ | – | ✓ pactl |
| `shortcut` | `{ name: "My Shortcut" }` (macOS Shortcuts) | ✓ | – | – |
| `page` | `{ page: "work" }` switch page on the phone | ✓ | ✓ | ✓ |
| `multi` | `{ steps: [ …, { type: delay, ms: 300 }, … ] }` | ✓ | ✓ | ✓ |

## iPhone Shortcuts, Siri, Action button, NFC

Every key can also be pressed over HTTP. In the editor, select a key and open **"Use from iPhone Shortcuts, Siri or the Action button"** to copy its address.

1. Shortcuts app → new shortcut → **Get Contents of URL**
2. Paste the address and set the method to **POST**
3. Attach the shortcut to the **Action button**, **Control Center**, **Back Tap**, an **NFC** automation or **Siri**.

You can now control the computer from the lock screen without opening the deck. Works with Windows PCs too.
On Android, the open-source HTTP Shortcuts app gives you home-screen widgets and Quick Settings tiles.

## Troubleshooting

| Problem | Fix |
|---|---|
| Phone keeps saying "Looking for your computer…" | Check you're on the same Wi-Fi. Office/café Wi-Fi often blocks device-to-device traffic (client isolation): **join the computer to your phone's hotspot**. |
| Windows: phone can't connect | Set the Wi-Fi network profile to **Private** (`phonedeck doctor`). |
| macOS: hotkeys do nothing | Check Accessibility. When running as a service, grant it to **node**, not the terminal. |
| Home-screen icon stopped working | The computer's IP probably changed. iPhone + Mac switch to the `.local` name automatically. Otherwise reserve the IP in your router (DHCP reservation) or rescan with `phonedeck qr`. |
| "The pairing key changed" | After `phonedeck token reset`, scan the new QR code; removing and re-adding the home-screen icon is the surest fix. |

## Security

PhoneDeck runs commands on your computer, so it's locked down from the start:

- **Pairing token**: the QR code carries a random 144-bit key. Without it, devices on the same Wi-Fi get nothing. Rotate it any time with `phonedeck token reset`.
- **The phone only sends a key id**: commands live in the config on the computer and are never sent to the phone. A lost phone can't run anything you didn't configure.
- **Editing is local-only**: the editor and config API answer only on `localhost`, with a Host-header check and a custom header against DNS rebinding and CSRF.
- Token and config are stored in `~/.phonedeck` readable only by you.

## Platform status (v0.1)

| | Status |
|---|---|
| macOS server | Developed and verified on macOS 26: pairing, editor, command execution, state reading. |
| Windows server | Implemented, **not yet tested on real hardware**. Reports welcome. |
| Linux server | Implemented, **not yet tested on real hardware** (X11 + xdotool). |
| iPhone Safari / Android Chrome | Checked at phone size in a browser; haptics and keep-awake vary by device. |

## Development

```bash
git clone https://github.com/howcontent/phonedeck.git && cd phonedeck
npm install
npm run dev            # build, then run in dry-run mode (presses are logged, not executed)
PHONEDECK_HOME=/tmp/pd node dist/cli.js --port 7788   # keep test config separate
```

- `src/` – server and CLI (TypeScript; dependencies: `ws`, `yaml`, `qrcode`)
- `src/actions/` – per-OS executors (`mac.ts`, `windows.ts`, `linux.ts`)
- `web/` – phone deck (`index.html`, `app.js`) and editor (`edit.html`, `edit.js`), plain JS with no build step
- The build bundles `web/` into `src/generated/assets.ts`, so the output is self-contained.

## Roadmap

- [ ] Switch pages automatically based on the frontmost app
- [ ] More live key states (OBS recording, now playing, timers)
- [ ] Plugins (OBS WebSocket, Spotify, Home Assistant, Claude Code hooks)
- [ ] Single-binary releases + Homebrew tap + winget
- [ ] Sliders/dials, long-press actions
- [ ] Remote access option (Tailscale)

## License

MIT
