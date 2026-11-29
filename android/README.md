# Beacon for Android

The Android app shows Beacon's web app (status, stats, appearance) and adds
what a web page can't do: **an alert sound the moment a job finishes, even
with the phone locked**. Everything stays on the shop's Wi-Fi: the app talks
only to the Beacon it's connected to, with no Google services, accounts or
internet.

## What it does

- **Connect**: find Beacon on the Wi-Fi, scan the QR code Beacon shows
  (Settings › Phone & Wi-Fi), or type the address; then the web app password.
- **Main screen**: Beacon's own web app, logged in with the app's session.
  The web app's sound settings are hidden there (the app's Alerts do that).
- **Alerts**: a foreground service listens to Beacon's `/api/events` and plays
  one of Beacon's five sounds (Chime, Bell, Ding-dong, Beeps, Alarm) when a job
  finishes, optionally even in silent mode. Like the web app, only live events
  count: a job that finished while the phone was away stays silent. It comes
  back on after the phone restarts.

## Building

Run `build_apk.bat` (Windows). It writes `dist\Beacon-Android-<version>.apk`.

Tools it uses, all in your user folder (no system install):

| What | Where |
| --- | --- |
| Java 17 (Temurin) | `%LOCALAPPDATA%\Android\jdk17` |
| Android SDK (platform 35, build-tools 35.0.0) | `%LOCALAPPDATA%\Android\Sdk` |
| Gradle 8.11.1 | `%LOCALAPPDATA%\Android\gradle-8.11.1` |
| Signing key | `%USERPROFILE%\BeaconAndroidKey` |

**Back up `%USERPROFILE%\BeaconAndroidKey`.** Every update must be signed
with that same key; without it, users would have to uninstall and reinstall.
It is never stored in this repository.

Before each release, raise `versionCode` (and `versionName`) in
`app/build.gradle.kts`.

## Installing on a phone (APK)

Send the APK (e.g. by email or USB). On the phone: open it, allow
"Install unknown apps" for the app you opened it with when Android asks, then
Install. Later the same APK can go to the Play Store.
