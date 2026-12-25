<div align="center">

<img src="build/icons/128x128.png" width="112" alt="FR Downloader icon" />

# FR Downloader

**Search a game or paste a repack page. Get every part, at full speed.**

A free desktop app that finds all the FuckingFast parts of a repack, gets their direct links and downloads them for you, with pause, resume and auto-retry. Or it just gives you the links for JDownloader, IDM or aria2.

[![Latest release](https://img.shields.io/github/v/release/csdgamage/FitGirl-Repacks-Downloader?style=for-the-badge&color=6366f1&label=Download)](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/csdgamage/FitGirl-Repacks-Downloader/total?style=for-the-badge&color=22b8ee)](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-8b5cf6?style=for-the-badge)](LICENSE)

![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2B%20Intel-000000?style=flat-square&logo=apple&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-AppImage%20%2F%20.deb-FCC624?style=flat-square&logo=linux&logoColor=black)

<img src="docs/screenshots/downloads.png" alt="The download queue, grouped by game, with a daily data limit" width="860" />

</div>

## Features

- 🔎 **Search or paste.** Type a game name to search the repack site (with covers and sizes), or paste a repack page. Copied a repack link? The app offers to load it.
- 📏 **Size up front.** See how many GB you need before you start, plus the repack's details (original size, size after install, install time). You get a warning if the drive is too small.
- 🎮 **One row per game.** The queue is grouped by game, with progress and finish time for each. Pause, remove or reorder games, or download one first.
- ⏯️ **Pause, resume, retry.** Downloads continue where they stopped, even after a restart. Failed parts retry by themselves and expired links are renewed.
- 📶 **Speed and data limits.** Cap the speed (MB/s) or the GB downloaded per day.
- 🌙 **Download schedule.** Download only between set hours, for example when your data is free at night.
- 🔗 **Links only.** Copy the direct links or save them as `.txt` for your own download manager.
- 🗔 **Runs in the tray**, updates itself, and works on Windows, macOS and Linux. No account, no ads, no tracking.

<table>
  <tr>
    <td><img src="docs/screenshots/search.png" alt="Search results with covers and sizes" /></td>
    <td><img src="docs/screenshots/files.png" alt="File list with the repack's details and the download size" /></td>
  </tr>
  <tr>
    <td align="center"><b>Search by game name</b></td>
    <td align="center"><b>Pick the parts, see the size</b></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/settings.png" alt="Download settings with speed and daily data limits" /></td>
    <td><img src="docs/screenshots/schedule.png" alt="Schedule settings: download from 12:00 AM to 7:00 AM every day" /></td>
  </tr>
  <tr>
    <td align="center"><b>Speed and data limits</b></td>
    <td align="center"><b>Download schedule</b></td>
  </tr>
</table>

## Download

Get the latest version from the **[Releases page](https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases/latest)**:

| System | File |
|---|---|
| **Windows** 10 / 11 | `FR-Downloader-Setup-x.y.z.exe` (installer) or `…-portable.exe` (no install) |
| **macOS** Apple Silicon (M1 and newer) | `FR-Downloader-x.y.z-mac-arm64.dmg` |
| **macOS** Intel | `FR-Downloader-x.y.z-mac-x64.dmg` |
| **Linux** (any distro) | `FR-Downloader-x.y.z-linux-x86_64.AppImage` |
| **Linux** Debian / Ubuntu / Mint | `FR-Downloader-x.y.z-linux-amd64.deb` |

The app is not code-signed, so your system warns you the first time:

- **Windows:** on *"Windows protected your PC"*, click **More info** → **Run anyway**.
- **macOS:** drag the app into Applications, then **right-click** it → **Open** → **Open**. If it says the app *"is damaged"*, run `xattr -cr "/Applications/FR Downloader.app"` in Terminal.
- **Linux:** make the AppImage executable (`chmod +x FR-Downloader-*.AppImage`). If it won't start on Ubuntu 22.04+, install `libfuse2` (`libfuse2t64` on 24.04).

## How to use

1. **Find the game.** Type its name and press **Enter**, then pick a result. Or paste the repack page address (e.g. `https://fitgirl-repacks.site/game-name/`).
2. **Choose the parts.** Required parts are ticked for you; open an optional group (languages, videos, bonus content) to add it. The total size and your free space show at the bottom.
3. **Click Download.** The **Downloads** tab shows each game with its parts, speed and time left. Use the buttons on a game or a part to pause, resume, reorder or remove it.
4. **Install.** When every part shows **Completed**, open the folder and run `setup.exe` (on Linux or macOS, through Wine, Bottles, Lutris, CrossOver or Proton). Don't extract the `.rar` parts yourself.

> 💡 You can close the app at any time. It keeps downloading in the tray, and unfinished downloads continue next time you open it.

**Prefer your own download manager?** Switch to **Links only** at the top, choose the parts and click **Get direct links**. Then copy them or save them as `.txt`. Direct links expire after a while, so use them soon. JDownloader also accepts the **page links** (**Copy page links**), which never expire.

<p align="center"><img src="docs/screenshots/links-ready.png" alt="The direct links, ready to copy" width="640" /></p>

**"Verify you are human" window:** sometimes the file hoster wants a real click. Click the box or the DOWNLOAD button and the window closes by itself. It's usually needed only once.

## Settings

Open **Settings** with the gear button at the top right.

| Tab | What you can change |
|---|---|
| **General** | What the app does on startup, the download folder, a folder per game, offering links from the clipboard, keep running in the tray |
| **Downloads** | Downloads at once (1–8), connections per file (1–8), link lookups at once (1–4), **speed limit** (MB/s), **daily data limit** (GB from midnight), keep the computer awake |
| **Schedule** | Download only between a start and a stop time, on the days you pick. Outside those hours downloads wait; press **Download now** to skip the wait once |
| **About** | Your version, update check, troubleshooting logs |

When the daily limit is used up, downloads wait for the next day; press **Download anyway** to go past it for today. With a schedule or a daily limit, the time left tells you *when* the game will be done.

## FAQ

<details>
<summary><b>"Timed out waiting for the download link"</b></summary>

Usually a check window opened and nobody clicked it, or the connection was slow. Click **Retry** on the part. If it keeps failing, open **Settings → About → Troubleshooting** and attach the newest files to a [new issue](https://github.com/csdgamage/FitGirl-Repacks-Downloader/issues/new).
</details>

<details>
<summary><b>"Hoster rate limit"</b></summary>

The hoster limits how many files you can request at once. Wait 5–15 minutes and press **Resume all**. Setting **Link lookups at once** to 1 helps avoid it.
</details>

<details>
<summary><b>"No FuckingFast links were found on that page"</b></summary>

Make sure you opened the **game's page**, not the site's home page. Some games only have other mirrors; the app supports FuckingFast links only. You can also paste `fuckingfast.co/…` links directly, one per line.
</details>

<details>
<summary><b>Downloads are slow</b></summary>

The hoster limits the speed of each connection, so the app opens several per file. In **Settings → Downloads**, raise **Connections per file** or **Downloads at once**, and check that no **speed limit** is set. A VPN can help if your provider throttles the hoster.
</details>

<details>
<summary><b>Is it safe? Does it collect data?</b></summary>

The app is open source and the installers are built by GitHub Actions straight from this repository. The system warning only appears because the app isn't code-signed. There are no accounts, analytics or ads: the app only talks to the repack site and the file hoster.
</details>

<details>
<summary><b>Where are my settings stored?</b></summary>

Windows: `%APPDATA%\FR Downloader` · macOS: `~/Library/Application Support/FR Downloader` · Linux: `~/.config/FR Downloader`
</details>

Found a bug? [Open an issue](https://github.com/csdgamage/FitGirl-Repacks-Downloader/issues/new) with your system, the app version and what happened.

## Disclaimer

FR Downloader is an independent, unofficial tool. It is **not affiliated with** FitGirl Repacks, FuckingFast or any game publisher, and hosts no files. You are responsible for what you download and for following the copyright laws of your country. If you enjoy a game, please support its developers by buying it.

## License

[MIT](LICENSE)
