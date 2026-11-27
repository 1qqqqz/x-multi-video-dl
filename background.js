function normalizeThumbKey(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const u = new URL(rawUrl);
    const cleanPath = u.pathname.replace(/\.(jpg|jpeg|png|webp)$/i, "");
    return `${u.hostname}${cleanPath}`.toLowerCase();
  } catch {
    return rawUrl.split("?")[0].replace(/\.(jpg|jpeg|png|webp)$/i, "").toLowerCase();
  }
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
  if (bitrate) return `${Math.round(bitrate / 1000)} kbps`;
  return "MP4";
}

function parseFxTweet(tweetObj) {
  if (!tweetObj) return null;
  const tweetId = String(tweetObj.id || "");
  const screenName = tweetObj.author?.screen_name || "x";
  const rawVideos = Array.isArray(tweetObj.media?.videos) ? tweetObj.media.videos : [];
  const videos = [];

  for (let i = 0; i < rawVideos.length; i++) {
    const v = rawVideos[i];
    const isGif = v.type === "gif";
    const formats = Array.isArray(v.formats) ? v.formats : [];
    const mp4s = formats
      .filter((f) => f && f.url && (f.container === "mp4" || f.url.includes(".mp4")))
      .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))
      .map((f) => ({
        url: f.url,
        bitrate: Number(f.bitrate) || 0,
        label: fullQualityLabel(f.url, f.bitrate, isGif),
        shortLabel: shortQualityLabel(f.url, isGif),
      }));

    if (mp4s.length === 0 && v.url) {
      mp4s.push({
        url: v.url,
        bitrate: 0,
        label: fullQualityLabel(v.url, 0, isGif),
        shortLabel: shortQualityLabel(v.url, isGif),
      });
    }
    if (mp4s.length === 0) continue;

    const poster = v.thumbnail_url || "";
    videos.push({
      tweetId,
      screenName,
      mediaKey: `fx_${tweetId}_${i}`,
      thumbKey: normalizeThumbKey(poster),
      poster,
      isGif,
      durationMs: Math.round((Number(v.duration) || 0) * 1000),
      variants: mp4s,
    });
  }

  return { tweetId, screenName, videos };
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

  if (msg.type === "DOWNLOAD_VIDEO") {
    const safeName = String(msg.filename || "x_video.mp4").replace(/[<>:"/\\|?*]+/g, "_");
    chrome.downloads.download(
      {
        url: msg.url,
        filename: safeName,
        conflictAction: "uniquify",
        saveAs: false,
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ ok: true, downloadId });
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
