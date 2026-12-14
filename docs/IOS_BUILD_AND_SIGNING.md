# Streambert iOS Port — Build, Signing & Installation Guide

This document describes the iOS Capacitor port of **Streambert 2.7.0**, how to compile `.ipa` builds on macOS or via GitHub Actions from Windows, how to sign and sideload the app, and how GPL-3.0 licensing is preserved.

---

## 1. Architecture Overview

The desktop Electron application (`index.js`, `preload.js`, `src/ipc/*`, `npm start`, `npm run dist:*`) is **preserved untouched**.

The iOS build adds a separate Vite + Capacitor target (`npm run build:ios` / `CAPACITOR_TARGET=ios`) backed by a TypeScript platform abstraction layer:

| Layer | Desktop (Electron) | iOS (Capacitor `WKWebView`) |
| --- | --- | --- |
| App Shell | Electron `BrowserWindow` + custom titlebar | Capacitor 9 iOS (`com.sameer.streambert`) + native `StatusBar` |
| Secure & App Storage | `safeStorage` + `localStorage` | `@capacitor/preferences` (`UserDefaults`) hydration + mirror |
| HTTP / CORS / Referer | Node `https` / `electron.net` | `CapacitorHttp` (`URLSession`) for HiAnime, SubDL & Wyzie |
| Playback | `<webview>` + local Node HLS proxy | `MobileEmbedPlayer` (`hls.js` / native iOS HLS `<video>` + sandboxed `<iframe>` + `@capacitor/browser` fallback) |
| Offline Media | `yt-dlp` / `ffmpeg` / `mpv` / `vlc` | `@capacitor/filesystem` (`Documents/Streambert`) for `.mp4`/`.m4v`/`.mov` & imported local files + inline `MobilePlayer` |
| Subtitles | Node `zlib` ZIP extraction | Pure-JS `fflate` ZIP extraction + SRT/ASS -> WebVTT `<track>` |
| Notifications & Links | Electron `Notification` & `shell.openExternal` | `@capacitor/local-notifications`, `@capacitor/browser`, `@capacitor/share` |
| Responsive UI | Desktop left sidebar (`72px`) | Responsive iOS bottom tab bar, mobile top bar, `env(safe-area-inset-*)`, portrait & landscape |

---

## 2. Building on Windows via GitHub Actions (No Mac Required)

Because Apple's Xcode only runs on macOS, this repository includes [`.github/workflows/ios.yml`](../.github/workflows/ios.yml) to compile the iOS `.ipa` in the cloud on `macos-latest`:

1. Push your changes to GitHub (`main` or an `ios*` branch), or trigger **Actions → Build iOS IPA → Run workflow** manually.
2. The workflow runs:
   - `npm ci`
   - `npm run typecheck`
   - `npm run build:ios`
   - `npx cap sync ios` (generates Swift Package Manager symlinks & `CapApp-SPM/Package.swift` on macOS)
   - `xcodebuild` targeting `generic/platform=iOS` (`Release`)
   - Packages `Payload/Streambert.app` into `Streambert-2.7.0-ios-unsigned.ipa`
3. Download **`streambert-ios-unsigned-ipa`** from the GitHub Actions run **Artifacts** section and extract the `.ipa` file.

> **Note for Windows local development:** Running `npx cap add ios` or `npx cap sync ios` on Windows without Developer Mode enabled may fail on the `CapApp-SPM/symlinks` step with `EPERM: operation not permitted, symlink`. Web asset copying (`npx cap copy ios`) and Vite/TypeScript builds work normally on Windows, and the GitHub Actions macOS runner performs the full `npx cap sync ios` cleanly.

---

## 3. Signing & Installing the `.ipa`

### Option A: AltStore / SideStore / Sideloadly (Recommended on Windows, Free Apple ID)

1. Download `Streambert-2.7.0-ios-unsigned.ipa` from GitHub Actions Artifacts onto your Windows PC or iPhone.
2. Open **AltStore** (with AltServer on Windows), **SideStore**, or **Sideloadly** and select the `.ipa` file.
3. Sign in with your Apple ID — the sideloading tool re-signs the `.ipa` with a free personal provisioning profile and installs **Streambert** onto your iPhone/iPad.
4. On your iOS device, open **Settings → General → VPN & Device Management** and trust your Apple ID developer certificate.
5. **7-day renewal note:** Apps signed with a free Apple ID expire after 7 days; AltStore/SideStore can refresh them automatically over Wi-Fi/VPN before expiry.

### Option B: Xcode Direct Signing & Archive (macOS Only)

1. On macOS, run:
   ```bash
   npm ci
   npm run cap:sync
   npx cap open ios
   ```
2. In Xcode, select the **App** target → **Signing & Capabilities**.
3. Check **Automatically manage signing**, choose your **Team** (free Apple ID or paid Apple Developer Program), and verify the Bundle Identifier (`com.sameer.streambert` or your own unique reverse-DNS ID).
4. To install directly via USB: select your connected iPhone and click **Run (⌘R)**.
5. To export a signed `.ipa` (paid Apple Developer account): select **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App** (Ad Hoc, Development, or TestFlight/App Store).

---

## 4. Known iOS Platform Differences & Limitations

Compared with the Electron desktop version, iOS `WKWebView` enforces platform sandboxing restrictions:

1. **No Electron `<webview>` Ad-Blocker / Frame JS Injection:** iOS does not allow Electron's `webRequest` interception or arbitrary cross-origin `executeJavaScript` inside third-party embed iframes. Embedded providers run inside a sandboxed `<iframe>`, with an **Open in Safari ↗** fallback button (`@capacitor/browser`) if an embed refuses framing. Progress tracking for third-party embeds relies on manual progress markers unless playing a direct HLS/MP4 stream (`MobilePlayer`).
2. **HiAnime CDN Referer Headers:** The HiAnime metadata/embed scraping runs via `CapacitorHttp` (`URLSession`) to bypass CORS, but if a downstream `.m3u8`/segment CDN rejects iOS `<video>` requests lacking a spoofed `Referer` header, `MobileEmbedPlayer` automatically fails over to the next anime-capable embed source.
3. **No `yt-dlp` / `ffmpeg` / `mpv` / `vlc` Subprocesses:** iOS forbids spawning external CLI binaries. HLS `.m3u8` offline muxing and Discord Rich Presence are disabled on iOS. Offline playback supports direct `.mp4` / `.m4v` / `.mov` URLs and local videos imported from the iOS **Files** app, played inline with WebVTT subtitles.
4. **No In-App Binary Auto-Updater:** `UpdateModal` on iOS checks GitHub/Codeberg release tags and opens the release page instead of downloading desktop installers.

---

## 5. GPL-3.0 License Compliance

Streambert is licensed under the **GNU General Public License v3.0** ([`LICENSE`](../LICENSE)).

- The original `LICENSE` file and attribution to `truelockmc` are preserved unchanged.
- Any distributed `.ipa` binary built from this repository constitutes conveying a covered work under GPL-3.0: you **must** keep the GPL-3.0 license notice intact and provide recipients with access to the complete corresponding source code (including any modifications made for iOS) under GPL-3.0.
