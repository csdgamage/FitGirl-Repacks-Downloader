<div align="center">

<img src="build/icons/128x128.png" width="112" alt="FR Downloader icon" />

# FR Downloader

**Paste a repack page. Get every part, at full speed.**

FR Downloader is a free desktop app that finds all the FuckingFast parts on a repack page, gets their direct download links and downloads them for you, with pause, resume and auto-retry. Prefer your own download manager? It can also give you the links for JDownloader, IDM or aria2.

[![Latest release](https://img.shields.io/github/v/release/csdgamage/FitGirl-Repacks-Downloader?style=for-the-badge&color=6366f1&label=Download)](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/csdgamage/FitGirl-Repacks-Downloader/total?style=for-the-badge&color=22b8ee)](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-8b5cf6?style=for-the-badge)](LICENSE)

![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2B%20Intel-000000?style=flat-square&logo=apple&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-AppImage%20%2F%20.deb-FCC624?style=flat-square&logo=linux&logoColor=black)

<img src="docs/screenshots/downloads.png" alt="FR Downloader downloading several parts at once" width="860" />

</div>

---

## Contents

- [Features](#features)
- [Download](#download)
- [Install](#install)
- [How to use](#how-to-use)
  - [Download with the app](#option-1-download-with-the-app)
  - [Get the links for another download manager](#option-2-get-the-links-for-another-download-manager)
  - [The "verify you are human" window](#the-verify-you-are-human-window)
  - [After the download](#after-the-download)
- [Settings](#settings)
  - [Running in the tray](#running-in-the-tray)
  - [Download schedule](#download-schedule)
- [Troubleshooting and FAQ](#troubleshooting-and-faq)
- [Build from source](#build-from-source)
- [How it works](#how-it-works)
- [Contributing](#contributing)
- [Disclaimer](#disclaimer)
- [License](#license)

---

## Features

| | |
|---|---|
| 🔎 **One paste, every part** | Paste a repack page URL, or just type a game name to search the repack site, and the app lists every FuckingFast file on it. Required parts are ticked for you; optional extras (videos, languages, bonus content) are grouped and left unticked. Copy a repack link in your browser and the app offers to load it. |
| 📏 **Know the size first** | See how many GB your selection needs before you download, with each optional group sized separately, plus the repack's details (original size, size after install, install time). The app warns you when the download folder's drive doesn't have room. |
| ⚡ **Direct links, automatically** | The app opens each hoster page in a hidden browser, presses DOWNLOAD for you, skips the ad pop-ups and catches the real download link. |
| ⏯️ **Pause, resume, retry** | Downloads continue from where they stopped, even after closing the app or losing your connection. Failed parts retry up to 5 times, and expired links are renewed on their own. |
| 🗔 **Runs in the tray** | Closing the window keeps downloads going in the background. Open, pause, resume or quit from the tray icon. |
| 🌙 **Download schedule** | Download only between set hours, for example when your data plan is free at night (12 AM to 7 AM). Downloads wait, then start and pause by themselves. Time left follows the schedule, so it tells you *when* the game will be done. |
| 📶 **Speed and data limits** | Cap the download speed, or the GB downloaded per day. |
| 🎮 **One row per game** | The queue groups parts by game, with progress and time left for each. Pause, remove or move a game up the queue, or download one game first. |
| 🚀 **Parallel downloads** | Download up to 8 parts at once, with live speed, progress and time left for each part and for the whole game. |
| 🔗 **Links-only mode** | Just want the links? Copy them or save them as a `.txt` for JDownloader, IDM, aria2, Free Download Manager and others. |
| 🗂️ **Tidy folders** | Each game gets its own folder. Unfinished files end in `.part`, so you can always tell what is complete. |
| 🔄 **Automatic updates** | New versions download in the background and install when you restart the app (Windows installer and Linux AppImage). Other builds show a notice with a link to the new version. |
| 🖥️ **Windows, macOS, Linux** | One app, the same features everywhere. No account, no ads, no tracking. |

## Download

Get the latest version from the **[Releases page](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases/latest)**:

| System | File to download | Notes |
|---|---|---|
| **Windows** 10 / 11 | `FR-Downloader-Setup-x.y.z.exe` | Installer (recommended) |
| | `FR-Downloader-x.y.z-portable.exe` | No install, run from anywhere |
| **macOS** Apple Silicon (M1 and newer) | `FR-Downloader-x.y.z-mac-arm64.dmg` | |
| **macOS** Intel | `FR-Downloader-x.y.z-mac-x64.dmg` | |
| **Linux** (any distro) | `FR-Downloader-x.y.z-linux-x86_64.AppImage` | Portable, no install |
| **Linux** Debian / Ubuntu / Mint | `FR-Downloader-x.y.z-linux-amd64.deb` | |

> Not sure which Mac you have? Click the Apple menu → **About This Mac**. "Chip: Apple M…" means Apple Silicon; "Processor: Intel" means Intel.

## Install

The app is free and open source, but it is **not code-signed** (signing certificates cost money every year). Your system will warn you the first time. This is expected; here is how to continue.

<details>
<summary><b>🪟 Windows</b></summary>

1. Run `FR-Downloader-Setup-x.y.z.exe`.
2. If you see **"Windows protected your PC"**, click **More info** → **Run anyway**.
3. Follow the installer. FR Downloader appears in the Start menu and on the desktop.

</details>

<details>
<summary><b>🍎 macOS</b></summary>

1. Open the `.dmg` and drag **FR Downloader** into **Applications**.
2. The first time, **right-click** (or Control-click) the app in Applications → **Open** → **Open**.
3. If macOS says the app **"is damaged and can't be opened"**, open **Terminal** and run:
   ```bash
   xattr -cr "/Applications/FR Downloader.app"
   ```
   Then open the app normally. (This removes the quarantine flag macOS adds to downloaded apps that aren't signed.)

</details>

<details>
<summary><b>🐧 Linux</b></summary>

**AppImage** (works on any distro):
```bash
chmod +x FR-Downloader-*.AppImage
./FR-Downloader-*.AppImage
```
If it doesn't start on Ubuntu 22.04 or newer, install FUSE 2: `sudo apt install libfuse2` (on 24.04: `libfuse2t64`).

**Debian / Ubuntu / Mint:**
```bash
sudo apt install ./FR-Downloader-*.deb
```

</details>

## How to use

When the app opens for the first time, it asks what you want to do. Tick **"Remember my choice"** to skip this question next time. You can switch at any time with the toggle at the top of the window.

<p align="center"><img src="docs/screenshots/choose-mode.png" alt="Choose between downloading in the app or getting links" width="760" /></p>

### Option 1: Download with the app

1. **Copy the address** of the repack page from your browser, e.g. `https://fitgirl-repacks.site/game-name/`.
2. **Paste it** into the box at the top and press **Enter** (or click **Find files**).
3. **Choose the parts.** The required parts are already ticked. Open an optional group (videos, languages, bonus content…) to add it. Use **Required only** or **Select all** for quick choices.
4. Check the **Save to** folder at the bottom. Click it to choose another folder.
5. Click **Download N files**.

<p align="center"><img src="docs/screenshots/files.png" alt="File list with required and optional parts" width="760" /></p>

The app then switches to the **Downloads** tab. It shows each part's progress, speed and time left, plus totals for the whole game. A part's size is only known once it starts, so until then the totals are estimated and marked with **~**. Use the buttons on each row to **pause**, **resume**, **show in folder** or **cancel**; use **Resume all**, **Pause all** and **Clear finished** at the top. The **Files** tab takes you back to the file list, and the Downloads tab shows the overall progress while you're there.

> 💡 You can close the app at any time. Next time you open it, your unfinished downloads are waiting. Press **Resume all** and they continue from where they stopped.

### Option 2: Get the links for another download manager

1. Switch to **Links only** at the top.
2. Paste the page address and press **Enter**, then choose the parts.
3. Click **Get direct links**. A progress bar at the bottom shows how far it has got.
4. When it finishes, a window opens with all the links. Click **Copy all links** or **Save as .txt**.

<p align="center"><img src="docs/screenshots/links-ready.png" alt="Window showing the direct links, ready to copy" width="760" /></p>

Closed the window by accident? Click **View links** in the bottom bar.

**Adding the links to your download manager**

| App | How |
|---|---|
| **JDownloader 2** | Copy the links. JDownloader's LinkGrabber picks them up automatically (or **Add New Links** → paste). JDownloader also understands the **page links**, so **Copy page links** works too and the links never expire. |
| **IDM** | **Tasks** → **Add batch download from clipboard**. |
| **aria2** | Save as `.txt`, then run `aria2c -i links.txt -x 8 -j 3`. |
| **Free Download Manager** | **+** → paste the links. |

> ⏱️ Direct links **expire after a while**. Add them to your download manager soon after getting them. If they stop working, click **Get direct links** again.

### The "verify you are human" window

The file hoster is protected by Cloudflare. Usually the app passes this check on its own and you see nothing. Sometimes Cloudflare wants a real click:

- A small window opens with a **"Verify you are human"** box or a **DOWNLOAD** button.
- **Click it.** The window closes by itself and the app carries on.
- This is normally needed **only once**. The rest of the parts go through on their own.

### After the download

When every part shows **Completed**:

1. Click **Open folder**.
2. Run `setup.exe` from the folder and follow the installer. The installer unpacks the `.rar` parts itself; **do not extract them by hand**.
3. On Linux or macOS, run `setup.exe` through [Wine](https://www.winehq.org/), [Bottles](https://usebottles.com/), [Lutris](https://lutris.net/), [CrossOver](https://www.codeweavers.com/crossover) or Steam's Proton.

> Make sure all parts are complete before running the setup. A file ending in `.part` is still being downloaded.

## Settings

Open **Settings** with the gear button in the top-right corner of the window. Settings are split into tabs:

<p align="center"><img src="docs/screenshots/settings.png" alt="Settings window" width="660" /></p>

| Tab | Setting | What it does | Default |
|---|---|---|---|
| General | **On startup** | Ask every time, always download, or always get links only | Ask every time |
| General | **Download folder** | Where files are saved | `Downloads/FR Downloader` |
| General | **Folder per game** | Put each game in its own sub-folder | On |
| General | **Offer links from the clipboard** | When you switch to the app with a repack link copied, offer to load it | On |
| General | **Keep running when closed** | The close button hides the app to the tray (menu bar on macOS) and downloads keep going. Quit from the tray icon | On |
| Downloads | **Downloads at once** | How many parts download in parallel (1–8) | 3 |
| Downloads | **Link lookups at once** | How many hoster pages are opened in parallel (1–4). Higher is faster but can trigger the hoster's rate limit | 2 |
| Downloads | **Speed limit** | Maximum speed for all downloads together, in MB/s. 0 means no limit | 0 |
| Downloads | **Daily data limit** | GB downloaded per day, counted from midnight. When it's used up, downloads wait for the next day (press **Download anyway** to go past it for today). 0 means no limit | 0 |
| Downloads | **Keep the computer awake** | Stops the computer from sleeping while downloads run or wait for the schedule (the screen can still turn off) | Off |
| Schedule | **Download on a schedule** | Only download between a start and a stop time, on the days you pick | Off |
| About | **Updates** | Shows your version and checks for a new one. Updates are also checked on startup and every 4 hours | |
| About | **Troubleshooting** | Opens the folder with screenshots and logs of failed link lookups | |

### Running in the tray

Closing the window doesn't stop your downloads: the app keeps running as an icon in the system tray (the menu bar on macOS). Click the icon, or open its menu, to:

- **Open FR Downloader** to bring the window back
- see what's happening (for example *Downloading 3 files: 45%, 4.2 MB/s*)
- **Pause all** or **Resume all**
- **Quit FR Downloader** to really exit (unfinished downloads continue next time)

Opening the app again from the Start menu, Dock or app launcher also brings the window back. On GNOME (for example Fedora), tray icons only show with the *AppIndicator* extension; without it, reopen the app from the launcher, or turn off **Keep running when closed**.

### Download schedule

Some mobile and home internet plans have free or unlimited data at night, for example from 12 AM to 7 AM. Turn on **Settings → Schedule → Download on a schedule**, set the start and stop times and pick the days.

<p align="center"><img src="docs/screenshots/schedule.png" alt="Schedule settings: download from 12:00 AM to 7:00 AM every day" width="660" /></p>

- Outside these hours, new downloads wait in the queue and show as **Scheduled**. They start by themselves when the window opens.
- When the window ends, running downloads pause and continue from where they stopped at the next start time.
- A window can cross midnight (for example 11 PM to 6 AM). It counts for the day it starts on.
- Times use your computer's clock. The app has to stay open, so also turn on **Keep the computer awake**.
- To skip the wait once, press **Download now** in the Downloads tab. The schedule takes over again at the next start time.

Settings and the download queue are stored in:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\FR Downloader` |
| macOS | `~/Library/Application Support/FR Downloader` |
| Linux | `~/.config/FR Downloader` |

## Troubleshooting and FAQ

<details>
<summary><b>"Timed out waiting for the download link"</b></summary>

The app could not get the link for that part within its time limit. Common causes:

- **A check window opened and nobody clicked it.** Click **Retry** on the part and complete the check when the window appears.
- **Slow or unstable internet.** Retry the part.
- **The hoster changed its page.** Open **Settings → Troubleshooting → Open folder** and attach the newest `.txt` and `.png` files to a [new issue](https://github.com/csdgamage/FitGirl-Repacks-Downloader/issues/new). They show exactly what the app saw.

</details>

<details>
<summary><b>"Hoster rate limit: wait a few minutes and retry"</b></summary>

The hoster limits how many files you can request in a short time. Wait 5–15 minutes and press **Resume all**. To avoid it, lower **Link lookups at once** to 1 in Settings.

</details>

<details>
<summary><b>"File not found on hoster"</b></summary>

That part has been removed from the hoster. Check the repack page for updated links or another mirror.

</details>

<details>
<summary><b>Downloads are slow</b></summary>

Try raising **Downloads at once** to 4–6 in Settings. Speed also depends on the hoster's servers and your connection; a VPN can help if your provider throttles the hoster.

</details>

<details>
<summary><b>"No FuckingFast links were found on that page"</b></summary>

- Make sure you pasted the **game's page**, not the site's home page or a search page.
- Some games only have other mirrors (torrent, DataNodes…). FR Downloader supports **FuckingFast** links only.
- You can also paste `fuckingfast.co/…` links directly, one per line.

</details>

<details>
<summary><b>Can I close the app while downloading?</b></summary>

Yes. Downloads are paused and kept. Open the app again and press **Resume all**. They continue from the same byte, not from the start.

</details>

<details>
<summary><b>Is it safe? Why does my antivirus or system warn me?</b></summary>

The app is open source: every line of code is in this repository, and the installers are built by GitHub Actions directly from it (see [`.github/workflows/release.yml`](.github/workflows/release.yml)). The warning appears because the app is not code-signed, not because anything harmful was found. If you prefer, you can [build it yourself](#build-from-source).

</details>

<details>
<summary><b>Does the app collect any data?</b></summary>

No. There are no accounts, analytics or ads. The app only talks to the page you paste and to the file hoster.

</details>

## Build from source

Requirements: [Node.js](https://nodejs.org/) 20 or newer and Git.

```bash
git clone https://github.com/csdgamage/FitGirl-Repacks-Downloader.git
cd FitGirl-Repacks-Downloader
npm install
npm start            # build, then run the app
```

The app is written in [TypeScript](https://www.typescriptlang.org/). `npm start` and the `dist` commands compile it into `out/` first, so there's no separate step to remember.

Build installers for your system (output goes to `dist/`):

```bash
npm run dist:win     # Windows: installer + portable .exe
npm run dist:mac     # macOS: .dmg + .zip (must run on a Mac)
npm run dist:linux   # Linux: .AppImage + .deb
```

Other commands:

```bash
npm run build        # compile into out/ without starting the app
npm run typecheck    # check the types without building (also runs before every release)
npm run icons        # regenerate all app icons from scripts/make-icons.js
```

### Publishing a release

Releases are built automatically for all three systems by GitHub Actions:

1. Update `"version"` in `package.json` (e.g. `1.0.1`) and commit.
2. Tag and push:
   ```bash
   git tag v1.0.1
   git push origin main v1.0.1
   ```
3. About 10 minutes later, the installers for Windows, macOS and Linux appear on the [Releases page](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases).

Installed apps find the new version through the `latest.yml`, `latest-mac.yml` and `latest-linux.yml` files attached to the newest release, so keep them in every release.

## How it works

```
Repack page ──► scraper ──► list of fuckingfast.co/<id>#<file> links
                                      │
                                      ▼
          hidden Chromium window (passes Cloudflare, blocks ads)
          clicks DOWNLOAD ──► POST /f/<id>/go ──► HX-Redirect
                                      │
                                      ▼
                    https://dl.fuckingfast.co/dl/<token>
                         │                       │
                  Download here             Links only
          (resumable HTTP Range download)   (copy / save .txt)
```

| Part | File | What it does |
|---|---|---|
| Scraper | [`src/main/scraper.ts`](src/main/scraper.ts) | Reads the page and groups the parts into required and optional. |
| Resolver | [`src/main/resolver.ts`](src/main/resolver.ts) | Opens each hoster page in a hidden window, clicks DOWNLOAD and catches the direct link. Shows the window if a human check is needed, and saves a screenshot and log when something fails. |
| Downloader | [`src/main/downloader.ts`](src/main/downloader.ts) | Download queue: parallel downloads, `.part` files, HTTP Range resume, retries, fresh links when old ones expire, and a queue that survives restarts. |
| Schedule | [`src/main/schedule.ts`](src/main/schedule.ts) | Decides whether the current time is inside the download window, and when it next opens or closes. |
| App shell | [`src/main/main.ts`](src/main/main.ts) | Window, tray, settings, notifications and the bridge to the interface. |
| Bridge | [`src/preload.ts`](src/preload.ts) | Exposes `window.api` to the interface: the only way it can reach the main process. |
| Shared types | [`src/shared/types.d.ts`](src/shared/types.d.ts) | Settings, download tasks, the schedule and every message between the main process and the interface. Both sides are checked against it. |
| Interface | [`src/renderer/`](src/renderer/) | Plain HTML, CSS and TypeScript. No framework. |

Built with [Electron](https://www.electronjs.org/) and packaged with [electron-builder](https://www.electron.build/).

## Contributing

Bug reports, ideas and pull requests are welcome.

- **Found a bug?** [Open an issue](https://github.com/csdgamage/FitGirl-Repacks-Downloader/issues/new) with your system (Windows/macOS/Linux), the app version, what you did and what happened. For link problems, attach the files from **Settings → Troubleshooting**.
- **Want to change something?** Fork the repo, create a branch, make your change, run `npm run typecheck` and `npm start` to check it, and open a pull request.

## Disclaimer

FR Downloader is an independent, unofficial tool. It is **not affiliated with, endorsed by or connected to** FitGirl Repacks, FuckingFast or any game publisher. It hosts no files: it only automates what you could do by hand in a web browser.

You are responsible for what you download and for following the copyright laws of your country. If you enjoy a game, please support its developers by buying it.

## License

[MIT](LICENSE): free to use, change and share.
