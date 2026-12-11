function normalizeThumbKey(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    const cleanPath = u.pathname.replace(/\.(jpg|jpeg|png|webp)$/i, "");
    return `${u.hostname}${cleanPath}`.toLowerCase();
  } catch {
    return trimmed.split(/[?#]/)[0].replace(/\.(jpg|jpeg|png|webp)$/i, "").toLowerCase();
  }
}

function safeBitrate(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isMp4Format(f) {
  if (!f || typeof f !== "object" || typeof f.url !== "string" || !f.url) return false;
  if (f.container === "mp4") return true;
  if (f.container && f.container !== "mp4") return false;
  return /\.mp4(?:$|[?#])/i.test(f.url);
}

function shortQualityLabel(url, isGif) {
  if (isGif) return "GIF";
  const m = String(url || "").match(/\/(\d{3,4})x(\d{3,4})\//);
  if (m) return `${Math.min(Number(m[1]), Number(m[2]))}p`;
  return "MP4";
}

function fullQualityLabel(url, bitrate, isGif) {
  if (isGif) return "GIF";
  const m = String(url || "").match(/\/(\d{3,4})x(\d{3,4})\//);
  if (m) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    return `${Math.min(w, h)}p (${w}×${h})`;
  }
  const br = safeBitrate(bitrate);
  if (br) return `${Math.round(br / 1000)} kbps`;
  return "MP4";
}

function parseFxTweet(tweetObj) {
  if (!tweetObj || typeof tweetObj !== "object") return null;
  const tweetId = String(tweetObj.id || "");
  const screenName = tweetObj.author?.screen_name || "x";
  const rawVideos = Array.isArray(tweetObj.media?.videos) ? tweetObj.media.videos : [];
  const videos = [];

  for (let i = 0; i < rawVideos.length; i++) {
    const v = rawVideos[i];
    if (!v || typeof v !== "object") continue;
    const isGif = v.type === "gif";
    const formats = Array.isArray(v.formats) ? v.formats : [];
    const mp4s = formats
      .filter(isMp4Format)
      .sort((a, b) => safeBitrate(b.bitrate) - safeBitrate(a.bitrate))
      .map((f) => ({
        url: f.url,
        bitrate: safeBitrate(f.bitrate),
        label: fullQualityLabel(f.url, f.bitrate, isGif),
        shortLabel: shortQualityLabel(f.url, isGif),
      }));

    if (mp4s.length === 0 && typeof v.url === "string" && v.url) {
      mp4s.push({
        url: v.url,
        bitrate: 0,
        label: fullQualityLabel(v.url, 0, isGif),
        shortLabel: shortQualityLabel(v.url, isGif),
      });
    }
    if (mp4s.length === 0) continue;

    const poster = typeof v.thumbnail_url === "string" ? v.thumbnail_url : "";
    const durSec = Number(v.duration);
    videos.push({
      tweetId,
      screenName,
      mediaKey: `fx_${tweetId}_${i}`,
      thumbKey: normalizeThumbKey(poster),
      poster,
      isGif,
      durationMs: Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : 0,
      variants: mp4s,
    });
  }

  return { tweetId, screenName, videos };
}

const sizeCache = new Map();

async function probeContentLength(url, timeoutMs = 1500) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return 0;
  if (sizeCache.has(url)) return sizeCache.get(url);
  if (typeof fetch !== "function") return 0;
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      method: "HEAD",
      signal: ctrl?.signal,
    });
    if (!res?.ok) return 0;
    const raw = res.headers?.get?.("content-length");
    const bytes = raw ? parseInt(raw, 10) : 0;
    if (Number.isFinite(bytes) && bytes > 0) {
      if (sizeCache.size >= 500) sizeCache.delete(sizeCache.keys().next().value);
      sizeCache.set(url, bytes);
      return bytes;
    }
  } catch {
    // ignore timeout or network failure
  } finally {
    if (timer) clearTimeout(timer);
  }
  return 0;
}

function queryDownloadBytes(downloadId) {
  return new Promise((resolve) => {
    if (!downloadId || typeof chrome?.downloads?.search !== "function") return resolve(0);
    try {
      chrome.downloads.search({ id: downloadId }, (items) => {
        const it = Array.isArray(items) ? items[0] : null;
        const n = Number(it?.totalBytes || it?.fileSize || 0);
        resolve(Number.isFinite(n) && n > 0 ? n : 0);
      });
    } catch {
      resolve(0);
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "CAPTURE_VISIBLE_TAB") {
    const winId = sender?.tab?.windowId ?? null;
    chrome.tabs.captureVisibleTab(winId, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || "captureVisibleTab failed" });
      } else {
        sendResponse({ ok: true, dataUrl });
      }
    });
    return true;
  }

  if (msg.type === "PROBE_VIDEO_SIZES") {
    const urls = Array.isArray(msg.urls) ? msg.urls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)).slice(0, 12) : [];
    Promise.all(urls.map(async (u) => [u, await probeContentLength(u, 2000)]))
      .then((entries) => {
        const sizes = Object.create(null);
        for (const [u, b] of entries) {
          if (b > 0) sizes[u] = b;
        }
        sendResponse({ ok: true, sizes });
      })
      .catch(() => sendResponse({ ok: false, sizes: {} }));
    return true;
  }

  if (msg.type === "DOWNLOAD_VIDEO") {
    const safeName = String(msg.filename || "x_video.mp4").replace(/[<>:"/\\|?*]+/g, "_");
    const sizePromise = probeContentLength(msg.url, 1500);
    chrome.downloads.download(
      {
        url: msg.url,
        filename: safeName,
        conflictAction: "uniquify",
        saveAs: false,
      },
      async (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          let bytes = await sizePromise;
          if (!bytes) bytes = await queryDownloadBytes(downloadId);
          sendResponse({ ok: true, downloadId, bytes });
        }
      }
    );
    return true;
  }

  if (msg.type === "FETCH_FALLBACK") {
    const tweetId = String(msg.tweetId || "").replace(/\D+/g, "");
    if (!tweetId) {
      sendResponse({ ok: false, error: "Invalid tweet ID" });
      return false;
    }
    fetch(`https://api.fxtwitter.com/status/${tweetId}`, {
      headers: { Accept: "application/json" },
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        const result = {};
        const main = parseFxTweet(data?.tweet);
        if (main && main.videos.length > 0) {
          result[main.tweetId] = main;
        }
        const quote = parseFxTweet(data?.tweet?.quote);
        if (quote && quote.videos.length > 0) {
          result[quote.tweetId] = quote;
        }
        sendResponse({ ok: true, tweets: result });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
    return true;
  }

  return false;
});

async function reinjectOpenTabs() {
  if (!chrome.scripting?.executeScript || !chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://x.com/*", "https://twitter.com/*"],
    });
    for (const tab of tabs) {
      if (!tab.id || tab.discarded) continue;
      try {
        await chrome.scripting.insertCSS({
          target: { tabId: tab.id },
          files: ["styles.css"],
        });
      } catch {
        // ignore tabs where CSS injection is disallowed
      }
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["inject_main.js"],
          world: "MAIN",
        });
      } catch {
        // ignore
      }
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content.js"],
          world: "ISOLATED",
        });
      } catch {
        // ignore restricted/closing tabs
      }
    }
  } catch {
    // ignore
  }
}

chrome.runtime.onInstalled.addListener(() => {
  reinjectOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  reinjectOpenTabs();
});
