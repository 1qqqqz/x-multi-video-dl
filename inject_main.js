(() => {
  if (window.__xmvdlMainHooked) return;
  window.__xmvdlMainHooked = true;

  const CHANNEL = "X_MULTI_VIDEO_DL_V1";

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

  function isMp4Variant(v) {
    if (!v || typeof v !== "object" || typeof v.url !== "string" || !v.url) return false;
    if (v.content_type === "video/mp4") return true;
    if (v.content_type && v.content_type !== "video/mp4") return false;
    return /\.mp4(?:$|[?#])/i.test(v.url);
  }

  function extractResolution(url, bitrate, isGif) {
    if (isGif) return "GIF";
    const m = String(url || "").match(/\/(\d{3,4})x(\d{3,4})\//);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      const shortSide = Math.min(w, h);
      return `${shortSide}p (${w}×${h})`;
    }
    const br = safeBitrate(bitrate);
    if (br) {
      return `${Math.round(br / 1000)} kbps`;
    }
    return "MP4";
  }

  function shortQualityLabel(url, isGif) {
    if (isGif) return "GIF";
    const m = String(url || "").match(/\/(\d{3,4})x(\d{3,4})\//);
    if (m) return `${Math.min(Number(m[1]), Number(m[2]))}p`;
    return "MP4";
  }

  function extractScreenName(tweetObj) {
    const userRes = tweetObj?.core?.user_results?.result;
    return (
      userRes?.core?.screen_name ||
      userRes?.legacy?.screen_name ||
      tweetObj?.legacy?.screen_name ||
      "x"
    );
  }

  function parseMediaArray(mediaList, tweetId, screenName) {
    const videos = [];
    if (!Array.isArray(mediaList)) return videos;

    for (const m of mediaList) {
      if (!m || typeof m !== "object" || (m.type !== "video" && m.type !== "animated_gif")) continue;
      const isGif = m.type === "animated_gif";
      const rawVariants = Array.isArray(m.video_info?.variants) ? m.video_info.variants : [];
      const mp4s = rawVariants
        .filter(isMp4Variant)
        .sort((a, b) => safeBitrate(b.bitrate) - safeBitrate(a.bitrate))
        .map((v) => ({
          url: v.url,
          bitrate: safeBitrate(v.bitrate),
          label: extractResolution(v.url, v.bitrate, isGif),
          shortLabel: shortQualityLabel(v.url, isGif),
        }));

      if (mp4s.length === 0) continue;

      const poster = typeof m.media_url_https === "string"
        ? m.media_url_https
        : typeof m.media_url === "string"
          ? m.media_url
          : "";
      const dur = Number(m.video_info?.duration_millis);
      videos.push({
        tweetId: String(tweetId),
        screenName,
        mediaKey: String(m.media_key || m.id_str || videos.length),
        thumbKey: normalizeThumbKey(poster),
        poster,
        isGif,
        durationMs: Number.isFinite(dur) && dur > 0 ? dur : 0,
        variants: mp4s,
      });
    }
    return videos;
  }

  function videoListQualityScore(vids) {
    let variantsCount = 0;
    let maxBitrate = 0;
    for (const v of vids) {
      variantsCount += v.variants.length;
      if (v.variants[0]?.bitrate > maxBitrate) maxBitrate = v.variants[0].bitrate;
    }
    return { videos: vids.length, variants: variantsCount, maxBitrate };
  }

  function isRicherVideoList(nextVids, prevVids) {
    const a = videoListQualityScore(nextVids);
    const b = videoListQualityScore(prevVids);
    if (a.videos !== b.videos) return a.videos > b.videos;
    if (a.variants !== b.variants) return a.variants > b.variants;
    return a.maxBitrate > b.maxBitrate;
  }

  function collectMediaCandidates(candidate, legacy) {
    const lists = [
      candidate?.media_entities2,
      candidate?.media_entities,
      candidate?.extended_entities?.media,
      legacy?.extended_entities?.media,
      legacy?.entities?.media,
    ];
    const combined = [];
    const seen = new Set();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const m of list) {
        if (!m || typeof m !== "object") continue;
        const key = String(m.media_key || m.id_str || m.media_url_https || "");
        if (key && seen.has(key)) continue;
        if (key && (m.video_info || m.type === "video" || m.type === "animated_gif")) seen.add(key);
        combined.push(m);
      }
    }
    return combined;
  }

  function collectFromPayload(root) {
    const tweetsMap = new Map();
    const visited = new Set();

    function walk(node) {
      if (!node || typeof node !== "object") return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i]);
        return;
      }

      // Unwrap TweetWithVisibilityResults if present
      const candidate = node.tweet && typeof node.tweet === "object" ? node.tweet : node;
      const legacy = candidate.legacy && typeof candidate.legacy === "object" ? candidate.legacy : null;
      const rawTweetId = candidate.rest_id || legacy?.id_str;
      const tweetId = rawTweetId !== undefined && rawTweetId !== null ? String(rawTweetId) : "";

      if (tweetId) {
        const mediaList = collectMediaCandidates(candidate, legacy);
        if (mediaList.length > 0) {
          const screenName = extractScreenName(candidate);
          const vids = parseMediaArray(mediaList, tweetId, screenName);
          if (vids.length > 0) {
            const existing = tweetsMap.get(tweetId);
            if (!existing || isRicherVideoList(vids, existing.videos)) {
              tweetsMap.set(tweetId, {
                tweetId,
                screenName,
                videos: vids,
              });
            }
          }
        }
      }

      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        const v = node[keys[i]];
        if (v && typeof v === "object") walk(v);
      }
    }

    walk(root);
    const tweets = Object.create(null);
    for (const [k, v] of tweetsMap.entries()) {
      tweets[k] = v;
    }
    return tweets;
  }

  function emitTweets(tweets) {
    const keys = Object.keys(tweets);
    if (keys.length === 0) return;
    window.postMessage({ source: CHANNEL, tweets }, "*");
  }

  function tryParseText(text) {
    if (!text || text.length < 40) return;
    if (
      !text.includes("video_info") &&
      !text.includes("extended_entities") &&
      !text.includes("media_entities")
    ) {
      return;
    }
    try {
      const json = JSON.parse(text);
      const tweets = collectFromPayload(json);
      emitTweets(tweets);
    } catch {
      // ignore non-JSON responses
    }
  }

  function isApiUrl(url) {
    if (!url || typeof url !== "string") return false;
    return url.includes("/graphql/") || url.includes("/i/api/") || url.includes("api.x.com/");
  }

  // Extract SSR-hydrated Relay GraphQL payloads embedded in TanStack Start <script> tags
  function scanSsrScripts() {
    try {
      const scripts = document.querySelectorAll("script");
      for (const sc of scripts) {
        const txt = sc.textContent || "";
        if (txt.length < 100 || !txt.includes("video_info")) continue;
        // TanStack Start serializes Relay responses as JSON strings containing escaped JSON ("{\"data\":...}")
        const re = /"(\{\\"data\\":\{[\s\S]*?\})"/g;
        let m;
        while ((m = re.exec(txt)) !== null) {
          if (!m[1].includes("video_info")) continue;
          try {
            const unescaped = JSON.parse(`"${m[1]}"`);
            tryParseText(unescaped);
          } catch {
            // ignore malformed literal
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", scanSsrScripts, { once: true });
    } else {
      scanSsrScripts();
    }
  }

  // Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        if (isApiUrl(url)) {
          res.clone().text().then(tryParseText).catch(() => {});
        }
      } catch {
        // never break X fetch
      }
      return res;
    };
  }

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__xmvdl_url = typeof url === "string" ? url : "";
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (isApiUrl(this.__xmvdl_url)) {
      this.addEventListener("load", () => {
        try {
          if (typeof this.responseText === "string") {
            tryParseText(this.responseText);
          }
        } catch {
          // ignore
        }
      });
    }
    return origSend.apply(this, args);
  };
})();
