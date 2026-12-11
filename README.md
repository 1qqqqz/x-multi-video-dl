<p align="right">
  <strong>English</strong> | <a href="README.ru.md">Русский</a>
</p>

# X Multi-Video & Screenshot

Chromium Manifest V3 extension for X (`x.com`) that downloads every video/GIF at maximum bitrate directly in the feed and captures clean, auto-stitched screenshots of tweets, quote-tweets, full threads, and long X Articles — 100% locally, with zero external sites and zero tracking.

<p align="center">
  <img src="docs/demo.gif" alt="X Multi-Video & Screenshot demo" width="860" />
</p>

<p align="center">
  <a href="https://github.com/1qqqqz/x-multi-video-dl/releases/latest">Watch full 1080p 60fps MP4 &amp; download latest release ZIP</a>
</p>

---

## What it does

- **Direct video & GIF downloads (`[↓ | ▾]`):** overlays a minimal glass pill on every video player — including **2–4 video grids** and **quoted tweets** — with 1-click highest-bitrate MP4 download and a quality picker menu.
- **Batch download (`↓ N`):** when a post has multiple videos, adds a native action-bar button to grab all of them at max resolution in one click.
- **Clean single-tweet, thread & X Article screenshots (`📷`):**
  - Automatically detects connected threads via X's vertical avatar connector and prompts **Full thread (N)** vs **This tweet only** (copy to clipboard or save PNG).
  - Auto-scrolls and stitches long tweets, threads, and X Articles seamlessly while temporarily hiding sticky headers, Grok/DM drawers, and extension overlays.
  - Left-click copies directly to clipboard; right-click or `Shift+Click` saves a PNG file.
- **Auto language detection (EN / RU):** automatically matches your X page or browser locale.
- **100% local:** intercepts X's own GraphQL media metadata in-page with a Syndication fallback — no third-party downloader sites, no telemetry, no remote servers.

## Install (Chromium / Helium / Chrome / Brave / Edge)

1. Download and unzip the latest release from [Releases](https://github.com/1qqqqz/x-multi-video-dl/releases/latest) (or clone this repo).
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `x-multi-video-dl` folder.
4. Refresh `x.com`.

## Architecture

| File | Role |
| :--- | :--- |
| `inject_main.js` | Runs in `MAIN` world at `document_start`; hooks `fetch`/`XHR` to extract direct MP4 variant URLs from X GraphQL responses and posts them to the content script. |
| `content.js` | Runs in `ISOLATED` world; injects `[↓ \| ▾]`, action-bar batch downloader, and `📷` screenshot controls; implements thread-connector detection and virtualization-safe scroll-stitching. |
| `background.js` | MV3 service worker handling `chrome.downloads`, `captureVisibleTab`, and Syndication API fallback when tweets aren't in the live GraphQL cache. |
| `styles.css` | Native X dark-mode styling for overlays, popups, and toasts. |

## License

[MIT](LICENSE)
