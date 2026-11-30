[![Downloads@latest](https://img.shields.io/github/downloads/Awu05/streambert/latest/total?style=for-the-badge)](https://github.com/Awu05/streambert/releases/latest)
[![Release Version Badge](https://img.shields.io/github/v/release/Awu05/streambert?style=for-the-badge)](https://github.com/Awu05/streambert/releases)
[![Issues Badge](https://img.shields.io/github/issues/Awu05/streambert?style=for-the-badge)](https://github.com/Awu05/streambert/issues)
[![Closed Issues Badge](https://img.shields.io/github/issues-closed/Awu05/streambert?color=%238256d0&style=for-the-badge)](https://github.com/Awu05/streambert/issues?q=is%3Aissue+is%3Aclosed)<br>

[![GitHub](https://img.shields.io/badge/GitHub-Awu05%2Fstreambert-181717?style=for-the-badge&logo=github)](https://github.com/Awu05/streambert)
[![Docker](https://img.shields.io/badge/Docker-ghcr.io%2Fawu05%2Fstreambert-2496ED?style=for-the-badge&logo=docker)](docker/README.md)
# Streambert
Stream and download any Movie, TV Series or Anime in the World. Zero Ads and Tracking[*](#privacy-disclaimer)

Streambert runs as a desktop app on Windows, macOS and Linux, as a self-hosted web app (Docker) that you use from any browser, phone or TV, and as an Android and Android TV app that connects to that web app.

**[Installation](#installation)** · [Windows](#windows) · [macOS](#macos) · [Linux](#linux-manual-deb--rpm--appimage--pacman) · [Docker](#self-hosted-web-app-docker) · [Android](#android--android-tv) · [Requirements](#requirements) · [Build from source](#building-from-source)

![Logo](public/logo.svg)


## Why Streambert?
- 🎦 **Streaming:** Stream any Movie, Anime or TV Series from around the World.
- 📥 **Downloading:** Download anything you want to watch.
- 📃 **Subtitles:** Download and manage Subtitles.
- 📺 **Any screen:** Desktop app, browser, phone, Android TV, with TV remote and gamepad navigation.
- 👪 **Profiles:** In the web app, everyone in the household gets their own library and history, with PINs and Kids profiles.
- ⚙️ **Customizability:** Customize the Interface, the Home page and the list of streaming sources.
- 📚 **Library:** Track what you watched, keep a Watchlist and pick up where you left off.
- ✨ **Discover:** Trending, New Episodes of the shows you follow, recommendations, anime rows and a search with filters.
- 🛡️ **Privacy:** Completely Ads and Tracker free, forever.
- ⚡ **Speed:** Stream faster than any Browser can, download with multithreading.

![Explore new Stuff](screenshots/trending.png)
![Watch TV Series](screenshots/series.png)
![Watch Movies](screenshots/movie.png)
![Watch Anime](screenshots/anime.png)
![Without any Ads or Trackers](screenshots/adblock.png)
![Customize](screenshots/customize-1.png)
![Customize](screenshots/customize-2.png)
![Download Subtitles](screenshots/subs.png)
![Download Everything](screenshots/download.png)

---
## Streaming
The App gets video streams from third-party hosters/aggregators. It comes with a built-in list of sources, and you decide which ones it uses.

In **Settings → Sources** you can reorder, edit, add and delete sources, test one or all of them against sample titles, and export or import the list. The web app finds each source's stream (HLS, MP4 or DASH) and plays it in its own player, without the provider's page.

Information, images, search and the Home page come from [TMDB](https://www.themoviedb.org/).

---

## Watching
- **Continue Watching:** a card opens the title and starts playing where you left off.
- **New Episodes:** shows from your Continue Watching, Watchlist and the shows you recently caught up on that aired a new episode in the last two weeks. A card plays that episode; if you haven't watched the episodes before it, Streambert first asks whether to pick up where you left off or play the newest one.
- **Autoplay:** the next episode starts after a short countdown (configurable in Settings).
- **Intro and ending skipping** for anime (from [AniSkip](https://aniskip.com/)).
- **Picture-in-picture** with subtitles, in the web app's player.
- **Title pages** show the cast, the rest of a movie's collection, "More like this" and details such as director, studios, budget and box office.

## Discover
- **Home rows:** Continue Watching, New Episodes, Recommended for You, Trending Movies, Trending Series, Trending Anime, Recommended Anime and Top Rated. Reorder or hide them and pick carousel or list view in Settings. Carousels can be dragged or swiped.
- **Search with filters:** narrow search results, or browse without typing anything, by type, category (live action, anime, cartoon, donghua, documentary, kids & family, reality & talk shows, K-drama, Indian cinema), genre, original language, release years and minimum rating, sorted the way you want. Filters are remembered until you reset them.
- **Library:** Continue Watching, your Watchlist (with a Completed list) and your watch history.
- **Age ratings:** set an age limit and titles above it are hidden or locked.

## TVs, phones and controllers
- **TV remote / keyboard mode:** move around with the arrow keys and OK, and use Back to close dialogs and pages. On Android TV it is on by default.
- **Gamepad navigation** with a controller.
- **Phones:** the web app switches to a phone layout with a bottom tab bar and touch-friendly controls.
- **Other players:** the web app can open a stream in VLC, Infuse or another app.

## Profiles (web app)
The web app asks **Who's watching?** after sign-in. Each profile has its own history, Continue Watching, library and preferences, and can have a four-digit PIN. Kids profiles get a rating limit chosen by the main profile. The main profile manages the other profiles, the sources and the household settings, and can see and clean up everyone's downloads. See the [Docker guide](docker/README.md#profiles).

---

## Downloading
You can download those Video Streams because the Program finds the links to their playlist files ([similar to this Browser Extension](https://addons.mozilla.org/en-US/firefox/addon/m3u8-link-finder/)). <br></br>
Once you click 'Download' these Links are used to download the Full Movie/TV Episode using [this Program](https://github.com/truelockmc/vid-dl-cli-only). You can then watch them In-App or take the Files on any Storage Medium you want.

In the web app, downloads belong to the profile that started them, and watched downloads can be deleted automatically after a set number of days or when a space limit is reached.

---

## Anime
The App checks whether a Movie or Series is an Anime (animation from Japan). For anime, it uses [AniList](https://anilist.co/) to match TMDB's seasons and episodes to the way the anime is actually released, and plays it from an anime source, with subtitles and a dub option. Anime can be downloaded like any other content.

---

## Requirements

- [Node.js](https://nodejs.org/) (>=22.12.0) installed (only if you aren't using [prebuilt Binaries](https://github.com/Awu05/streambert/releases/latest))
- A free TMDB API Read Access Token ([Guide on how to get one](tmdb-tutorial.md))
- For downloading on the desktop app, [this Program](https://github.com/truelockmc/vid-dl-cli-only/releases/latest) somewhere on your PC and [ffmpeg](https://ffmpeg.org/download.html) installed (the Docker image includes both)
- Optional: a free Wyzie key to search for more subtitles ([Guide](wyzie-tutorial.md))

---
## Installation
On first launch you'll be prompted to enter your TMDB API key. ([Guide on how to get one](tmdb-tutorial.md))
It's saved locally, you only need to do this once.

Desktop installers are attached to each [release](https://github.com/Awu05/streambert/releases/latest). They aren't code-signed, so Windows and macOS warn the first time you open them (see below). Once installed, the app updates itself from new releases.

### Self-hosted web app (Docker)

Run Streambert on a server and use it from any browser, phone or TV. Images for `linux/amd64` and `linux/arm64` are published to `ghcr.io/awu05/streambert` with each release. You need [Docker](https://docs.docker.com/get-docker/) with Docker Compose.

**1. Get the compose file and settings template.** Clone this repository, or download [`docker-compose.yml`](docker-compose.yml) and [`.env.example`](.env.example) into a folder of their own.

**2. Create your settings.** Copy the template and set a password:
```bash
cp .env.example .env
# edit .env and set STREAMBERT_PASSWORD
```

**3. Start it:**
```bash
docker compose pull      # the published image
docker compose up -d     # or `docker compose up -d --build` to build from source
```

**4. Sign in.** Open `http://<server-ip>:8080`, sign in with your password, choose a profile, and enter your TMDB read access token when asked ([guide](tmdb-tutorial.md)). For access away from home, use Tailscale or a reverse proxy with HTTPS, and keep the port off the public internet.

To update, run `docker compose pull && docker compose up -d`. Your data stays in `./config`.

#### Environment variables

Set these in `.env`, then run `docker compose up -d` again to apply them.

| Variable | Default | What it does |
| --- | --- | --- |
| `STREAMBERT_PASSWORD` | **Required** | The password you sign in with. Changing it signs every device out. |
| `STREAMBERT_WEB_PORT` | `8080` | Port on the host for `http://<server>:<port>`. |
| `STREAMBERT_MAX_HIDDEN_PAGES` | `2` | How many streams can be looked up at once; more requests wait their turn. `2` suits a Raspberry Pi; raise it on a bigger server. |
| `STREAMBERT_LOW_RAM` | `1` | `1` limits memory use. Set `0` if you raise `STREAMBERT_MAX_HIDDEN_PAGES` above `2`. |
| `STREAMBERT_RESET_MAIN_PIN` | `0` | Set to `1` for one start to remove a forgotten main-profile PIN, then remove it again. |
| `PUID` / `PGID` | `1000` | User and group that own `./config` and `./downloads` on the host (`id -u`, `id -g`). |
| `TZ` | `Etc/UTC` | Server time zone, e.g. `Europe/Berlin`. |

| Folder on the host | In the container | Holds |
| --- | --- | --- |
| `./config` | `/config` | Profiles, libraries, watch history, credentials and app data. |
| `./downloads` | `/config/Downloads` | Downloads. The downloader and ffmpeg are included in the image. |

<details>
<summary>Without Docker Compose</summary>

```bash
docker run -d --name streambert --restart unless-stopped \
  --shm-size=1g \
  -p 8080:8080 \
  -e STREAMBERT_PASSWORD='choose-a-password' \
  -e PUID="$(id -u)" -e PGID="$(id -g)" -e TZ=Etc/UTC \
  -v "$PWD/config:/config" \
  -v "$PWD/downloads:/config/Downloads" \
  ghcr.io/awu05/streambert:latest
```
`--shm-size=1g` is required: the server runs Chromium, which needs more shared memory than Docker's default.
</details>

Profiles, playback on phones and TVs, Raspberry Pi notes and building the image yourself are covered in the [Docker guide](docker/README.md).

### Android / Android TV

The Android app connects to your self-hosted Streambert web server and supports TV remotes, phones, and tablets. Android releases include a signed APK when the app changes, and the app can update itself. See the [Android guide](android/README.md) for installation, setup, and builds.

### Linux, Manual (.deb / .rpm / .AppImage / .pacman)

Download the latest `.deb`, `.rpm`, `.pacman` or `.AppImage` from the [Releases](https://github.com/Awu05/streambert/releases/latest) page.
```bash
# .deb
sudo dpkg -i streambert_*.deb

# Fedora / openSUSE (.rpm)
sudo rpm -i streambert-*.rpm

# Arch Linux (.pacman)
sudo pacman -U streambert-*.pacman

# .AppImage (you can also do it with Gearlever)
chmod +x Streambert-*.AppImage && ./Streambert-*.AppImage
```

### Windows

Download the latest `Streambert.Setup.*.exe` from the [Releases](https://github.com/Awu05/streambert/releases/latest) page and run it. If SmartScreen warns you, choose **More info → Run anyway**.

### macOS
Download the latest `Streambert-*-universal.dmg` from the [Releases](https://github.com/Awu05/streambert/releases/latest) page, open it and drag Streambert to your Applications folder. It runs on Intel and Apple Silicon Macs. The first time, right-click Streambert and choose **Open**.

---


## Building from Source
1. Install dependencies:
```bash
npm install
```
2. Build
```bash
npm run dist:win   
```
or
```bash
npm run dist:linux 
```
or (for Arch Linux)
```bash
npm run dist:arch
```
or (for an AppImage only)
```bash
npm run dist:appimage
```
or (for a .deb only)
```bash
npm run dist:deb
```
or (for a .rpm only)
```bash
npm run dist:rpm
```
or (for macOS)
```bash
npm run dist:mac
```
or (build all platforms at once)
```bash
npm run dist
```

To run the tests, use `npm test`. The Docker image is built with `docker compose up -d --build` (see the [Docker guide](docker/README.md#releases-and-building)) and the Android app as described in the [Android guide](android/README.md#build-with-docker).

> [!IMPORTANT]
> If you are building/installing on Arch Linux and encounter errors, you may need these libraries:
> - **libcrypt.so.1 error:** `sudo pacman -S libxcrypt-compat`
> - **http-parser dependency error:** `yay -S http-parser` (from AUR)

## License
This project is open-source software licensed under the GNU General Public License v3.0 [(GPL-3.0)](LICENSE).

Forks may be created but they MUST stay open-sourced.

## Contributing
Everyone is welcome to contribute to this project.
Before contributing please make sure to read the [Contributing Guidelines](CONTRIBUTING.md) and act accordingly.

## Privacy Disclaimer
Streambert itself does not collect ANY data. There is no centralized service which the app relies on.
However, the streaming sources and github (for downloading updates in-app) may still collect your data.

Streambert has built-in tracker/- and adblocking, but obviously that is not perfect.

## Legal Disclaimer

**IMPORTANT: This application is for educational and personal use only.**

- Streambert does not host, store, or distribute any copyrighted content
- All content is sourced from third-party providers and websites
- Users are solely responsible for ensuring they have legal rights to access any content
- The developer does not endorse or encourage copyright infringement
- Users must comply with all applicable laws in their jurisdiction
- Any legal issues should be directed to the actual content providers
- This app functions as a search engine aggregator only
- No copyrighted material is stored on my side

## Legal Notice

This application is provided "as is" for educational purposes. The developer:
- Does not claim ownership of any content
- Does not profit from copyrighted material in any way
- Does not control third-party content providers
- Encourages users to support content creators through legal means

<details>
    <summary>Project Structure</summary>

```
Project Root
├── index.js                 Electron main process (also the web app's server)
├── preload.js, popout-preload.js   Preload bridges
├── index.html, vite.config.js
├── Dockerfile, docker-compose.yml, .env.example   Docker image and its settings
├── public/                  Icons and logo
├── screenshots/             README and guide images
├── docker/                  Docker guide and container files
├── android/                 Android / Android TV app (connects to the web app)
├── .github/workflows/       Tests, desktop installers, Docker images, Android APK
├── tests/                   Unit tests (npm test) and manual runtime checks
└── src
    ├── App.jsx, main.jsx
    ├── components/          UI pieces: players, carousels, search, dialogs, settings
    ├── pages/               Home, Movie, TV, Library, Downloads, Settings
    ├── ipc/                 Desktop features: downloads, player, stream proxy, anime, subtitles
    ├── server/              Web app server: sign-in, profiles, stream resolving, files, downloads
    ├── web/                 Browser-side code for the web app and Android app
    ├── shared/              Code used by both, such as the streaming source list
    ├── utils/               Data, storage, TMDB/AniList, navigation, ratings, search, Home rows
    ├── locales/             Translations
    └── styles/              CSS and fonts
```
</details>
