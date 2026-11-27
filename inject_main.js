(() => {
  const CHANNEL = "X_MULTI_VIDEO_DL_V1";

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

  function extractResolution(url, bitrate, isGif) {
    if (isGif) return "GIF";
    const m = String(url || "").match(/\/(\d{3,4})x(\d{3,4})\//);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      const shortSide = Math.min(w, h);
      return `${shortSide}p (${w}×${h})`;
    }
    if (bitrate) {
      return `${Math.round(bitrate / 1000)} kbps`;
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
      if (!m || (m.type !== "video" && m.type !== "animated_gif")) continue;
      const isGif = m.type === "animated_gif";
      const rawVariants = Array.isArray(m.video_info?.variants) ? m.video_info.variants : [];
      const mp4s = rawVariants
        .filter((v) => v && v.url && (v.content_type === "video/mp4" || v.url.includes(".mp4")))
        .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))
        .map((v) => ({
          url: v.url,
          bitrate: Number(v.bitrate) || 0,
          label: extractResolution(v.url, v.bitrate, isGif),
          shortLabel: shortQualityLabel(v.url, isGif),
        }));

      if (mp4s.length === 0) continue;

      const poster = m.media_url_https || m.media_url || "";
      videos.push({
        tweetId: String(tweetId),
        screenName,
        mediaKey: String(m.media_key || m.id_str || videos.length),
        thumbKey: normalizeThumbKey(poster),
        poster,
        isGif,
        durationMs: Number(m.video_info?.duration_millis) || 0,
        variants: mp4s,
      });
    }
    return videos;
  }

  function collectFromPayload(root) {
    const tweets = {};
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
      const legacy = candidate.legacy;
      const tweetId = candidate.rest_id || legacy?.id_str;

      if (tweetId && legacy && Array.isArray(legacy.extended_entities?.media)) {
        const screenName = extractScreenName(candidate);
        const vids = parseMediaArray(legacy.extended_entities.media, tweetId, screenName);
        if (vids.length > 0) {
          const existing = tweets[String(tweetId)];
          if (!existing || vids.length >= existing.videos.length) {
            tweets[String(tweetId)] = {
              tweetId: String(tweetId),
              screenName,
              videos: vids,
            };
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
    return tweets;
  }

  function emitTweets(tweets) {
    const keys = Object.keys(tweets);
    if (keys.length === 0) return;
    window.postMessage({ source: CHANNEL, tweets }, "*");
  }

  function tryParseText(text) {
    if (!text || text.length < 40) return;
    if (!text.includes("video_info") && !text.includes("extended_entities")) return;
    try {
      const json = JSON.parse(text);
      const tweets = collectFromPayload(json);
      emitTweets(tweets);
    } catch {
      // ignore non-JSON responses
    }
  }

  // Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        if (url.includes("/graphql/") || url.includes("/i/api/")) {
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
    if (this.__xmvdl_url && (this.__xmvdl_url.includes("/graphql/") || this.__xmvdl_url.includes("/i/api/"))) {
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
