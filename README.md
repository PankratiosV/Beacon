# Beacon — Live Laser Status App for LightBurn - BETA

🌐 **Website: [beaconlaserapp.com](https://beaconlaserapp.com)** — screenshots, features, hardware kit and FAQ.

## ⬇️ Download

<!-- The Windows link points at the newest release: when the version changes, update the
     file name to match what's attached to it. The Mac links point at the v2.1.0 release,
     the newest one with Mac files; switch them back to releases/latest/download/... (with
     the new file names) once a release carries a new .pkg and .dmg. -->
| | |
|---|---|
| **Windows 10/11** | **[Download Beacon for Windows](https://github.com/PankratiosV/Beacon/releases/latest/download/Beacon-Setup-2.2.0.exe)** (.exe installer) |
| **Mac** (Apple Silicon or Intel, macOS 12.3+) | **[Download Beacon for Mac](https://github.com/PankratiosV/Beacon/releases/download/v2.1.0/Beacon-2.1.0.pkg)** (.pkg installer) · [.dmg](https://github.com/PankratiosV/Beacon/releases/download/v2.1.0/Beacon-2.1.0.dmg) · version 2.1.0 |
| **Android** (8.0+, a phone or tablet on the same Wi-Fi) | **[Download the Beacon app](https://github.com/PankratiosV/Beacon/releases/download/v2.2.0/Beacon-Android-1.0.0.apk)** (.apk) · alerts with the phone locked and live status in the notification bar. Open it on the phone and allow *Install unknown apps*. |

All versions and release notes: **[Releases](https://github.com/PankratiosV/Beacon/releases/latest)**.
Installation help is under [Install](#install) below.

Beacon watches [LightBurn](https://lightburnsoftware.com) and shows what your laser is doing —
**Running, Paused, Framing, Ready or Disconnected** — in a small window or floating pill, on a
USB or Wi-Fi **stack light**, and on your phone. It also times every job and keeps statistics.
Beacon allows for integrating Arduino hardware into your laser workflows, allowing nearly unlimited ways to interact with your lasers. 

**MUST HAVE LIGHTBURN LASER WINDOW OPEN IF THE VERSION IS LOWER THAN 2.2; IN VERSION 2.2 LIGHTBURN CAN BE MINIMIZED. Both old and new versions will work with Beacon minimized. Reason - OCR needs screen to be open, and 2.2 version uses API, which allows the LightBurn application to be minimized. 
**
Windows 10/11 (64-bit) and macOS 12.3 or newer. Free for personal and business use — see [License](#license).

## Features

- **Reads LightBurn three ways:** the screen (any LightBurn version), LightBurn's REST API
  (LightBurn 2.2+, works while LightBurn is minimised), or **both** together for the fastest,
  most accurate times.
- **Stack light, buzzer and relays** on an Arduino Uno (USB) or an ESP32 (Wi-Fi): red while
  running, green when ready, beeps when a job finishes, relay buttons for a fan or air assist.
  Beacon puts its program on a new Arduino Uno itself (*Settings › Arduino light › Install on
  Arduino*), with no Arduino IDE needed. The ESP32 is still set up with the Arduino IDE.
- **Safety inputs:** fire/smoke (the board alarms on its own, even with the PC off),
  temperature, lid and exhaust/coolant flow sensors.
- **Notifications:** Windows, Telegram (with commands like `/status`), Discord, Pushover, email
  and SMS; hourly, daily and weekly usage reports.
- **Statistics:** run time per day and week, jobs, customers and materials, cost per job,
  a quote calculator and maintenance reminders; PDF/Excel monthly reports.
- **Web app** for phones and PCs on your Wi-Fi: live status, all the statistics, relay and
  conveyor buttons and a sound when a job finishes, behind one shared password.
- **Follow mode:** a second PC shows another Beacon's status with its own stack light.
- **Conveyor control** for a stepper conveyor (`conveyor_line/`), a detection-accuracy log,
  and more.

> **Safety:** Beacon is a convenience, **not a safety device**. Never leave a running laser
> unattended. See [docs/hardware-kit.md](docs/hardware-kit.md) before wiring anything.

## Install

**Windows:** download **Beacon-Setup-x.y.z.exe** from the [Releases](../../releases) page and
run it. Windows may warn that the installer isn't signed: choose *More info › Run anyway*.

**Mac** (Apple Silicon or Intel): download **Beacon-x.y.z.pkg** and double-click it. The
installer walks you through a few pages, puts Beacon in Applications and opens it. Everything
Beacon needs is included. If you prefer, download **Beacon-x.y.z.dmg** instead, open it and drag
**Beacon** onto **Applications**.

If the installer isn't signed, macOS blocks it the first time. Open *System Settings › Privacy &
Security*, scroll down, choose *Open Anyway*, then open the installer again. Beacon then asks
for:

- **Screen Recording**: needed to read LightBurn's window. It isn't needed in API-only mode.
- **Local Network**: needed for the Wi-Fi light, smart plugs, the web app and Follow mode.
- **Notifications**: needed for pop-up alerts.

## Run from the source

1. Install [Python 3.10+](https://www.python.org/downloads/) (tick *Add Python to PATH*).
2. Double-click **`Install requirements.bat`** (once).
3. Double-click **`Start Laser Status.bat`**, or run `pythonw laser_status_app.py`.

On a Mac, install Python 3.12 or 3.13 from python.org. Double-click
**`Install requirements (Mac).command`** once, then **`Start Beacon (Mac).command`**. You can
also run `python3 laser_status_app.py` instead of the second file.

### Dev mode

`python laser_status_app.py --dev` runs a separate **Beacon DEV** with its own settings
(in `.devdata/`), hotkey and ports, so it can run next to an installed Beacon.
`python make_shortcut.py --dev` makes a Start-menu shortcut for it. The bundled `.exe` ignores
`--dev`.

### Build the installer

First, after any change to `laser_stack_light.ino`, run `installer/build_firmware.sh` (on a Mac
or Linux) and commit the `firmware/` folder it updates. Those are the ready-compiled files that
*Install on Arduino* uploads. The script downloads Arduino's command-line compiler into `build/`.

Windows needs [Inno Setup 6](https://jrsoftware.org/isinfo.php) and Python 3.11+. Run
`installer\build_installer.bat`; it bundles the app with PyInstaller (in its own environment,
with the versions in `installer/build-requirements.txt`) and writes
`installer/Output/Beacon-Setup-<version>.exe`. Optional code signing is described at the top of
the script.

To build the Mac version, you need Python 3.12 or 3.13 from python.org and the Xcode Command
Line Tools (`xcode-select --install`). Run `installer/build_mac.sh`. It writes two files to
`installer/Output/`:

- `Beacon-<version>.pkg`: an installer with welcome, license and setup pages
- `Beacon-<version>.dmg`: a disk image to drag Beacon into Applications

The app is universal: it runs natively on both Apple Silicon and Intel Macs, whichever kind you
build on. Signing and notarizing with an Apple Developer ID is optional and described at the top
of the script.

Without a Developer ID, the script signs Beacon with a self-signed certificate called
**Beacon Self-Signed**, if it's in your keychain. That keeps the app's identity the same from
build to build, so users don't have to allow Screen Recording again after every update.
Every release must be signed with the same certificate:

- Keep a backup of its `.p12` file and password somewhere safe and private.
- Never commit them; `.gitignore` excludes them.
- To build on another Mac, double-click the `.p12` there to add it to that Mac's keychain.

## Project layout

| Path | What |
|---|---|
| `laser_status_app.py` | The app: LightBurn readers, window, pill, settings, statistics |
| `beacon/` | Modules: LightBurn API client, notifications, smart plugs, exports, web app server, conveyor link, built-in sounds, updater, Windows and macOS integration, detection log |
| `webapp/` | The web app (phones and PCs on the Wi-Fi) |
| `android/` | The Android app (shows the web app, plus alerts and live status in the notification bar) |
| `conveyor_line/` | Arduino sketch for the stepper conveyor (TB6600 driver) |
| `laser_stack_light/` | Arduino Uno sketch (stack light, buzzer, relays, safety inputs) |
| `esp32_stack_light/` | ESP32 Wi-Fi version of the same |
| `docs/hardware-kit.md` | Parts list, wiring and safety notes |
| `installer/` | Inno Setup script and Windows build script, `build_mac.sh` for the Mac .dmg / .pkg, installer license text |

## License

Copyright (c) 2026 the Beacon project. Licensed under the
[PolyForm Internal Use License 1.0.0](LICENSE.md), with an extra permission for personal use:
you may use Beacon at home or **in your business**, and read and change the source for your own
use. **Selling, reselling or redistributing Beacon is not allowed.**

LightBurn is a trademark of LightBurn Software, LLC. Beacon is an independent project and is not
affiliated with, endorsed or sponsored by LightBurn Software, LLC.
