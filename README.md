# FF Downloader

Desktop app (Windows, Linux, macOS) that takes a repack page URL, finds its **FuckingFast** file links, gets the direct download link for each one, and then either:

- **downloads them itself**, with pause/resume, retries and resume after restart, or
- **gives you the links** to copy or save as `.txt` for JDownloader, IDM, aria2 and similar tools.

On start-up it asks which of the two you want. Tick "Remember my choice" to skip the question. You can change it later in Settings or with the toggle at the top.

## Run

```bash
npm install
npm start
```

## Build installers

```bash
npm run dist:linux   # AppImage + .deb
npm run dist:win     # NSIS installer + portable .exe (needs Wine when built on Linux)
npm run dist:mac     # .dmg + .zip (must be built on a Mac)
```

Output goes to `dist/`. To build all three from one place, use a CI matrix such as GitHub Actions with `ubuntu-latest`, `windows-latest` and `macos-latest`.

## How it works

| Step | File | Notes |
|---|---|---|
| Read the page | `src/main/scraper.js` | Finds `fuckingfast.co/<id>#<filename>` links. `fg-selective-*` and `fg-optional-*` files are grouped as optional and left unticked. You can also paste the hoster links directly. |
| Get the direct link | `src/main/resolver.js` | The hoster is behind Cloudflare, so each page loads in a hidden Chromium window. The app clicks DOWNLOAD (the page sends `POST /f/<id>/go`) and reads the `https://dl.fuckingfast.co/dl/…` link from the `HX-Redirect` reply. The older `window.open("…/dl/…")` layout also still works. If Cloudflare or Turnstile needs a click, or nothing arrives within about 16 s, the window is shown so you can click; the cookie is then reused for the rest of the files. Ad pop-ups and redirects are blocked. A failed lookup saves a screenshot, the HTML and a log in the app-data `debug` folder (Settings → Open troubleshooting folder). |
| Download | `src/main/downloader.js` | Streams to `name.part`, resumes with HTTP `Range`, retries up to 5 times with back-off, gets a new link when the old one expires, and renames to the final name when complete. The queue is saved in the app data folder. |
| UI | `src/renderer/` | Plain HTML/CSS/JS with context isolation and a strict CSP. |

Settings and the queue are kept in the OS app-data folder (`~/.config/FF Downloader`, `%APPDATA%\FF Downloader`, `~/Library/Application Support/FF Downloader`).

## Limits

- If the hoster changes its page layout, look at the files in the `debug` folder and update `DL_SRC` / `CLICK_DOWNLOAD` in `resolver.js`.
- Direct links expire. In "links only" mode, give them to your download manager soon after you get them, or copy the page links instead (JDownloader handles those itself).
- The app does not extract archives. Run the repack's `setup.exe` once all parts are downloaded (on Linux/macOS through Wine, Proton or CrossOver).
