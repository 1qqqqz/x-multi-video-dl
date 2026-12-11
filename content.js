(() => {
  const CHANNEL = "X_MULTI_VIDEO_DL_V1";
  const INSTANCE_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const UI_SELECTOR = ".xmvdl-overlay, .xmvdl-action-btn, .xmvdl-shot-btn, .xmvdl-menu";
  const ACTION_BAR_SEL = [
    '[data-testid="reply"]',
    '[data-testid="like"]',
    '[data-testid="unlike"]',
    '[data-testid="retweet"]',
    '[data-testid="unretweet"]',
    '[data-testid="bookmark"]',
    '[data-testid="removeBookmark"]',
    '[data-engagement-action="reply"]',
    '[data-engagement-action="like"]',
    '[data-engagement-action="retweet"]',
    '[data-engagement-action="bookmark"]',
    '[data-engagement-action="share"]',
  ].join(", ");

  const tweetCache = new Map();
  const thumbCache = new Map();
  const pendingFallback = new Map();
  const activeTimers = new Set();

  let activeMenu = null;
  let observer = null;
  let scanTimer = null;
  let tornDown = false;

  if (document.documentElement) document.documentElement.dataset.xmvdlInstance = INSTANCE_ID;

  function trackTimer(fn, ms) {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      if (!tornDown) fn();
    }, ms);
    activeTimers.add(id);
    return id;
  }

  function clearTrackedTimer(id) {
    if (!id) return;
    clearTimeout(id);
    activeTimers.delete(id);
  }

  function getLang() {
    const pageLang = (document.documentElement?.lang || "").toLowerCase();
    if (pageLang) return pageLang.startsWith("ru") ? "ru" : "en";
    let chromeUiLang = "";
    try {
      chromeUiLang = (typeof chrome !== "undefined" && chrome?.i18n?.getUILanguage?.()) || "";
    } catch {}
    return (chromeUiLang || navigator.language || "en").toLowerCase().startsWith("ru") ? "ru" : "en";
  }

  const I18N = {
    en: {
      videoNotLoaded: "Video isn't loaded yet — try again in a second",
      downloadingFile: (fn) => `Downloading: ${fn}`,
      downloadFailed: "Failed to start download",
      videoOf: (idx, total) => `Video #${idx} of ${total}`,
      downloadGif: "Download GIF (MP4)",
      chooseQuality: "Choose quality",
      videosInPost: (n) => `Videos in post: ${n}`,
      downloadAllMax: (n) => `Download all (${n}) in MAX`,
      startedDownloads: (ok, total) => `Started downloads: ${ok} of ${total}`,
      secUnit: "s",
      videoRow: (idx, dur) => `Video #${idx}${dur}`,
      playerDlTitle: "Download this video in max quality (right-click for quality picker)",
      playerQualityTitle: "Choose quality",
      streamNotFound: "Could not find video stream for this post",
      pluralTweets: (n) => `${n} ${n === 1 ? "tweet" : "tweets"}`,
      shotThreadTitle: (n) => `Screenshot · thread (${I18N.en.pluralTweets(n)})`,
      savePngTitle: "Save PNG to disk",
      fullThread: (n) => `Full thread (${n})`,
      onlyThisTweet: "This tweet only",
      clipboardBadge: "Copy",
      pngBuildFailed: "Failed to build PNG",
      kindThread: (n) => `Thread (${I18N.en.pluralTweets(n)})`,
      kindShot: "Screenshot",
      savedPng: (kind, w, h, fn) => `${kind} saved (${w}×${h}): ${fn}`,
      savePngFailed: "Failed to save PNG",
      copiedThread: (kind, w, h, slices) =>
        `${kind} (${w}×${h}, ${slices} ${slices === 1 ? "frame" : "frames"}) copied to clipboard`,
      copiedSingle: (w, h, slices) =>
        `Screenshot (${w}×${h}, ${slices} ${slices === 1 ? "frame" : "frames"}) copied — right-click 📷 to save PNG`,
      fallbackSavedPng: (w, h, fn) => `Saved PNG (${w}×${h}): ${fn}`,
      shotError: (msg) => `Screenshot error: ${msg}`,
      shotArticleTitle: "Capture full article to clipboard (right-click or Shift+click to save PNG)",
      shotTweetTitle: "Screenshot tweet to clipboard (for threads: choose single or full thread; right-click to save PNG)",
      actionDlMulti: (n) => `Download videos from post (${n})`,
      actionDlSingle: "Download video",
      videoNotInCache: "Video not found in tweet data — try the button on the player itself",
      contextInvalidated: "Extension was reloaded — refresh the tab (F5) and try again",
      retryLabel: "Retry",
      retryTitle: (err) => `${err} — click to retry`,
    },
    ru: {
      videoNotLoaded: "Видео ещё не подгрузилось — попробуй ещё раз через секунду",
      downloadingFile: (fn) => `Скачиваю: ${fn}`,
      downloadFailed: "Не удалось запустить загрузку",
      videoOf: (idx, total) => `Видео #${idx} из ${total}`,
      downloadGif: "Скачать GIF (MP4)",
      chooseQuality: "Выбери качество",
      videosInPost: (n) => `Видео в посте: ${n}`,
      downloadAllMax: (n) => `Скачать все (${n}) в MAX`,
      startedDownloads: (ok, total) => `Запущено скачивание: ${ok} из ${total}`,
      secUnit: "с",
      videoRow: (idx, dur) => `Видео #${idx}${dur}`,
      playerDlTitle: "Скачать это видео в максимальном качестве (ПКМ — выбор качества)",
      playerQualityTitle: "Выбрать качество",
      streamNotFound: "Не удалось найти поток видео для этого поста",
      pluralTweets: (n) => {
        const m10 = n % 10;
        const m100 = n % 100;
        if (m10 === 1 && m100 !== 11) return `${n} твит`;
        if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} твита`;
        return `${n} твитов`;
      },
      shotThreadTitle: (n) => `Скриншот · тред (${I18N.ru.pluralTweets(n)})`,
      savePngTitle: "Скачать PNG на диск",
      fullThread: (n) => `Весь тред (${n})`,
      onlyThisTweet: "Только этот твит",
      clipboardBadge: "Буфер",
      pngBuildFailed: "Не удалось сформировать PNG",
      kindThread: (n) => `Тред (${I18N.ru.pluralTweets(n)})`,
      kindShot: "Скрин",
      savedPng: (kind, w, h, fn) => `${kind} сохранён (${w}×${h}): ${fn}`,
      savePngFailed: "Не удалось сохранить PNG",
      copiedThread: (kind, w, h, slices) => `${kind} (${w}×${h}, ${slices} кадр.) скопирован в буфер`,
      copiedSingle: (w, h, slices) =>
        `Скрин (${w}×${h}, ${slices} кадр.) скопирован в буфер — ПКМ по 📷 скачать PNG`,
      fallbackSavedPng: (w, h, fn) => `Сохранён PNG (${w}×${h}): ${fn}`,
      shotError: (msg) => `Ошибка скриншота: ${msg}`,
      shotArticleTitle: "Длинный скрин всей статьи в буфер (ПКМ или Shift+клик — скачать PNG)",
      shotTweetTitle:
        "Скрин твита в буфер (для треда — выбор: этот твит или весь тред; ПКМ — скачать PNG)",
      actionDlMulti: (n) => `Скачать видео из поста (${n} шт.)`,
      actionDlSingle: "Скачать видео",
      videoNotInCache: "Видео не найдено в данных твита — попробуй кнопку на самом плеере",
      contextInvalidated: "Расширение было перезагружено — обнови вкладку (F5) и попробуй снова",
      retryLabel: "Повтор",
      retryTitle: (err) => `${err} — нажми для повтора`,
    },
  };

  const tr = () => I18N[getLang()];

  const DOWNLOAD_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
  const CAMERA_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
  const SPINNER_SVG = `<svg class="xmvdl-spin" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
  const CHECK_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const RETRY_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>`;

  const realSizeCache = new Map();

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1024) return `${n}B`;
    if (n < 1048576) return `${Math.round(n / 1024)}KB`;
    return `${(n / 1048576).toFixed(1)}MB`;
  }

  function knownVideoSizeLabel(variant) {
    const known = variant?.url ? realSizeCache.get(variant.url) : 0;
    return known > 0 ? formatBytes(known) : variant?.shortLabel || "";
  }

  function flashPress(btn) {
    if (!btn) return;
    btn.classList.add("xmvdl-pressed");
    clearTrackedTimer(btn._pressTimer);
    btn._pressTimer = trackTimer(() => btn.classList.remove("xmvdl-pressed"), 90);
  }

  function setBtnState(btn, state, opts = {}) {
    if (!btn || tornDown) return;
    clearTrackedTimer(btn._resetTimer);
    btn._resetTimer = null;
    btn._xmvdlState = state;
    btn.dataset.xmvdlState = state;
    btn.dataset.xmvdlLabel = opts.label || "";
    btn.classList.remove("xmvdl-busy", "xmvdl-state-busy", "xmvdl-state-done", "xmvdl-state-err");
    btn._retryFn = state === "err" ? opts.retryFn || null : null;

    const overlay = btn.closest?.(".xmvdl-overlay");
    if (overlay) {
      if (state === "idle") overlay.classList.remove("xmvdl-active");
      else overlay.classList.add("xmvdl-active");
    }

    if (state === "idle") {
      btn.title = btn._idleTitle || "";
      btn.innerHTML = typeof btn._idleHtml === "function" ? btn._idleHtml() : btn._idleHtml || "";
      return;
    }

    const lbl = opts.label ? `<span class="xmvdl-btn-lbl">${opts.label}</span>` : "";
    if (state === "busy") {
      btn.classList.add("xmvdl-busy", "xmvdl-state-busy");
      btn.innerHTML = `${SPINNER_SVG}${lbl}`;
    } else if (state === "done") {
      btn.classList.add("xmvdl-state-done");
      btn.innerHTML = `${CHECK_SVG}${lbl}`;
      btn._resetTimer = trackTimer(() => setBtnState(btn, "idle"), opts.resetMs || 2200);
    } else if (state === "err") {
      btn.classList.add("xmvdl-state-err");
      btn.title = opts.title || tr().retryTitle(opts.error || tr().downloadFailed);
      btn.innerHTML = `${RETRY_SVG}<span class="xmvdl-btn-lbl">${opts.label || tr().retryLabel}</span>`;
      btn._resetTimer = trackTimer(() => setBtnState(btn, "idle"), opts.resetMs || 8000);
    }
  }

  function initBtn(btn, idleTitle, idleHtml) {
    btn.type = "button";
    btn._idleTitle = idleTitle;
    btn._idleHtml = idleHtml;
    btn._xmvdlState = "idle";
    btn.title = idleTitle;
    btn.innerHTML = typeof idleHtml === "function" ? idleHtml() : idleHtml;
    return btn;
  }

  function tryRunRetry(btn) {
    if (btn?._xmvdlState === "err" && typeof btn._retryFn === "function") {
      const fn = btn._retryFn;
      btn._retryFn = null;
      return Promise.resolve(fn());
    }
    return null;
  }

  function normalizeThumbKey(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    const trimmed = rawUrl.trim();
    if (!trimmed) return "";
    try {
      const u = new URL(trimmed);
      return `${u.hostname}${u.pathname.replace(/\.(jpg|jpeg|png|webp)$/i, "")}`.toLowerCase();
    } catch {
      return trimmed.split(/[?#]/)[0].replace(/\.(jpg|jpeg|png|webp)$/i, "").toLowerCase();
    }
  }

  function ingestTweets(tweetsObj) {
    if (!tweetsObj || typeof tweetsObj !== "object") return;
    let changed = false;
    for (const [tid, entry] of Object.entries(tweetsObj)) {
      if (!entry || !Array.isArray(entry.videos) || entry.videos.length === 0) continue;
      tweetCache.set(String(tid), entry);
      entry.videos.forEach((v, idx) => {
        if (v.thumbKey) thumbCache.set(v.thumbKey, { video: v, indexInTweet: idx, tweet: entry });
      });
      changed = true;
    }
    if (changed) scheduleScan();
  }

  function isContextAlive() {
    if (tornDown) return false;
    if (document.documentElement?.dataset?.xmvdlInstance !== INSTANCE_ID) return false;
    try {
      return Boolean(
        typeof chrome !== "undefined" &&
          chrome?.runtime?.id &&
          typeof chrome.runtime.sendMessage === "function"
      );
    } catch {
      return false;
    }
  }

  function removeStaleUi() {
    document.querySelectorAll(`${UI_SELECTOR}, .xmvdl-toast`).forEach((el) => {
      if (el.dataset.xmvdlInstance !== INSTANCE_ID) el.remove();
    });
  }

  function teardown() {
    if (tornDown) return;
    tornDown = true;
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    for (const id of activeTimers) clearTimeout(id);
    activeTimers.clear();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    window.removeEventListener("message", onWindowMessage);
    document.removeEventListener("click", onDocClick, true);
    document.removeEventListener("keydown", onDocKeydown);
    closeMenu();
    document.querySelectorAll(`${UI_SELECTOR}, .xmvdl-toast`).forEach((el) => {
      if (el.dataset.xmvdlInstance === INSTANCE_ID) el.remove();
    });
  }

  function sendRuntimeMessage(payload) {
    return new Promise((resolve, reject) => {
      if (!isContextAlive()) {
        teardown();
        reject(new Error(tr().contextInvalidated));
        return;
      }
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          let lastErr = null;
          try {
            lastErr = chrome?.runtime?.lastError || null;
          } catch {
            lastErr = { message: "Extension context invalidated" };
          }
          if (lastErr) {
            const msg = String(lastErr.message || lastErr);
            if (/context invalidated|receiving end does not exist/i.test(msg)) {
              if (!isContextAlive()) teardown();
              reject(new Error(tr().contextInvalidated));
            } else {
              reject(new Error(msg));
            }
            return;
          }
          resolve(res);
        });
      } catch (err) {
        const msg = String(err?.message || err);
        if (/context invalidated|sendMessage/i.test(msg) || !isContextAlive()) {
          teardown();
          reject(new Error(tr().contextInvalidated));
        } else {
          reject(err instanceof Error ? err : new Error(msg));
        }
      }
    });
  }

  function onWindowMessage(event) {
    if (!isContextAlive()) return teardown();
    if (event.source !== window || event.data?.source !== CHANNEL) return;
    ingestTweets(event.data.tweets);
  }
  window.addEventListener("message", onWindowMessage);

  function closeMenu() {
    if (!activeMenu) return;
    activeMenu.remove();
    activeMenu = null;
  }

  function onDocClick(e) {
    if (!isContextAlive()) return teardown();
    if (activeMenu && !activeMenu.contains(e.target)) closeMenu();
  }
  document.addEventListener("click", onDocClick, true);

  function onDocKeydown(e) {
    if (!isContextAlive()) return teardown();
    if (e.key === "Escape") closeMenu();
  }
  document.addEventListener("keydown", onDocKeydown);

  function showToast(text, isError = false) {
    if (!document.body || tornDown) return;
    document.querySelector(".xmvdl-toast")?.remove();
    const el = document.createElement("div");
    el.className = `xmvdl-toast${isError ? " xmvdl-toast-err" : ""}`;
    el.dataset.xmvdlInstance = INSTANCE_ID;
    el.textContent = text;
    document.body.appendChild(el);
    trackTimer(() => el.classList.add("xmvdl-toast-show"), 10);
    trackTimer(() => {
      el.classList.remove("xmvdl-toast-show");
      trackTimer(() => el.remove(), 200);
    }, 2200);
  }

  function extractTweetIdFromLink(href) {
    const m = String(href || "").match(/\/status\/(\d+)/);
    return m ? m[1] : "";
  }

  function isInsideQuote(el, outerArticle) {
    if (!el) return false;
    const frame = el.closest?.('[data-slot="embedded-tweet-frame"]');
    if (frame && (!outerArticle || (frame !== outerArticle && outerArticle.contains(frame)))) return true;
    if (outerArticle) {
      const innerArt = el.closest?.("article");
      if (innerArt && innerArt !== outerArticle && outerArticle.contains(innerArt)) return true;
      const roleLink = el.closest?.('[role="link"]');
      if (roleLink && roleLink !== outerArticle && outerArticle.contains(roleLink)) return true;
      return false;
    }
    const roleLink = el.closest?.('[role="link"]');
    if (!roleLink) return false;
    const enclosingArt = el.closest?.("article");
    return Boolean(enclosingArt && enclosingArt.contains(roleLink));
  }

  function getQuoteFrame(el, outerArticle) {
    if (!el) return null;
    const frame = el.closest?.('[data-slot="embedded-tweet-frame"]');
    if (frame && (!outerArticle || (frame !== outerArticle && outerArticle.contains(frame)))) return frame;
    if (outerArticle) {
      const innerArt = el.closest?.("article");
      if (innerArt && innerArt !== outerArticle && outerArticle.contains(innerArt)) return innerArt;
      const roleLink = el.closest?.('[role="link"]');
      if (roleLink && roleLink !== outerArticle && outerArticle.contains(roleLink)) return roleLink;
    }
    return null;
  }

  function isTopLevelTweetArticle(art) {
    if (!art || art.tagName !== "ARTICLE") return false;
    if (art.getAttribute?.("data-testid") === "tweet") return true;
    if (art.closest?.('[data-slot="embedded-tweet-frame"]')) return false;
    if (art.parentElement?.closest?.("article")) return false;
    return Boolean(
      art.querySelector(ACTION_BAR_SEL) ||
        art.querySelector('[data-post-avatar="true"], a[href*="/status/"]') ||
        art.closest?.('[data-href*="/status/"]')
    );
  }

  function findTweetArticles(root = document) {
    const out = [];
    const seen = new Set();
    const candidates = root.querySelectorAll('article[data-testid="tweet"], article');
    for (const art of candidates) {
      if (seen.has(art)) continue;
      if (isTopLevelTweetArticle(art)) {
        seen.add(art);
        out.push(art);
      }
    }
    return out;
  }

  function getClosestTweetArticle(el) {
    let cur = el?.closest?.("article");
    while (cur) {
      if (isTopLevelTweetArticle(cur)) return cur;
      cur = cur.parentElement?.closest?.("article") || null;
    }
    return null;
  }

  function findVideoPlayers(root = document) {
    const out = [];
    const seen = new Set();
    const add = (el) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      out.push(el);
    };
    root.querySelectorAll('[data-testid="videoComponent"]').forEach(add);
    root.querySelectorAll("video").forEach((video) => {
      if (video.closest?.('[data-testid="videoComponent"]')) return;
      const host =
        video.closest?.('[data-press-control][role="group"]') ||
        video.closest?.('[role="group"][aria-label]') ||
        video.parentElement;
      if (host) add(host);
    });
    root.querySelectorAll('[data-press-control][role="group"]').forEach((group) => {
      if (group.closest?.('[data-testid="videoComponent"]')) return;
      if (group.querySelector('video, svg[data-icon="icon-player-play"], img[src*="video_thumb"]')) {
        add(group);
      }
    });
    return out;
  }

  function getQuoteTweetId(quoteEl) {
    if (!quoteEl) return "";
    const fromDataHref = extractTweetIdFromLink(quoteEl.getAttribute?.("data-href") || "");
    if (fromDataHref) return fromDataHref;
    const holder = quoteEl.closest?.('[data-href*="/status/"]');
    if (holder) {
      const id = extractTweetIdFromLink(holder.getAttribute?.("data-href") || "");
      if (id) return id;
    }
    for (const a of quoteEl.querySelectorAll('a[href*="/status/"]')) {
      const id = extractTweetIdFromLink(a.getAttribute("href"));
      if (id) return id;
    }
    return "";
  }

  function getArticleTweetId(article) {
    if (!article) return extractTweetIdFromLink(window.location.pathname);
    const timeLinks = article.querySelectorAll('a[href*="/status/"]');
    for (const a of timeLinks) {
      if (a.querySelector("time") && !isInsideQuote(a, article)) {
        const id = extractTweetIdFromLink(a.getAttribute("href"));
        if (id) return id;
      }
    }
    const wrapperHref = article.closest?.('[data-href*="/status/"]')?.getAttribute?.("data-href");
    if (wrapperHref) {
      const id = extractTweetIdFromLink(wrapperHref);
      if (id) return id;
    }
    const sibLink = article.parentElement?.querySelector?.(':scope > a[href*="/status/"]');
    if (sibLink) {
      const id = extractTweetIdFromLink(sibLink.getAttribute("href"));
      if (id) return id;
    }
    for (const a of timeLinks) {
      if (isInsideQuote(a, article)) continue;
      const href = a.getAttribute("href") || "";
      if (/\/(?:photo|video|analytics|likes|retweets|quotes)\b/.test(href)) continue;
      const id = extractTweetIdFromLink(href);
      if (id) return id;
    }
    const pageId = extractTweetIdFromLink(window.location.pathname);
    if (pageId && article.querySelector('a[href*="/analytics"], a[href*="/likes"], a[href*="/retweets"]')) {
      return pageId;
    }
    for (const a of timeLinks) {
      if (isInsideQuote(a, article)) continue;
      const id = extractTweetIdFromLink(a.getAttribute("href"));
      if (id) return id;
    }
    return pageId || "";
  }

  function getContainerThumbKeys(container) {
    const keys = [];
    const video = container.querySelector("video");
    if (video?.poster) {
      const k = normalizeThumbKey(video.poster);
      if (k) keys.push(k);
    }
    for (const img of container.querySelectorAll('img[src*="pbs.twimg.com"]')) {
      const k = normalizeThumbKey(img.src);
      if (k && !keys.includes(k)) keys.push(k);
    }
    return keys;
  }

  function fetchFallbackTweet(tweetId) {
    if (!tweetId) return Promise.resolve(null);
    if (tweetCache.has(tweetId)) return Promise.resolve(tweetCache.get(tweetId));
    if (pendingFallback.has(tweetId)) return pendingFallback.get(tweetId);
    const p = sendRuntimeMessage({ type: "FETCH_FALLBACK", tweetId })
      .then((res) => {
        if (res?.ok && res.tweets) {
          ingestTweets(res.tweets);
          return tweetCache.get(tweetId) || Object.values(res.tweets)[0] || null;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => pendingFallback.delete(tweetId));
    pendingFallback.set(tweetId, p);
    return p;
  }

  function resolveVideoForPlayer(playerEl) {
    for (const k of getContainerThumbKeys(playerEl)) {
      if (thumbCache.has(k)) return thumbCache.get(k);
    }
    const article = getClosestTweetArticle(playerEl);
    if (!article) return null;
    const qFrame = getQuoteFrame(playerEl, article);
    if (qFrame) {
      const qTid = getQuoteTweetId(qFrame);
      const qTweet = qTid ? tweetCache.get(qTid) : null;
      if (qTweet && qTweet.videos.length > 0) {
        const qPlayers = findVideoPlayers(qFrame);
        const qIdx = qPlayers.indexOf(playerEl);
        return qIdx >= 0 && qIdx < qTweet.videos.length
          ? { video: qTweet.videos[qIdx], indexInTweet: qIdx, tweet: qTweet }
          : { video: qTweet.videos[0], indexInTweet: 0, tweet: qTweet };
      }
    }
    const tweet = tweetCache.get(getArticleTweetId(article));
    if (!tweet || tweet.videos.length === 0) return null;
    const inQuote = Boolean(qFrame);
    const allPlayers = findVideoPlayers(article).filter((el) => isInsideQuote(el, article) === inQuote);
    const idx = allPlayers.indexOf(playerEl);
    return idx >= 0 && idx < tweet.videos.length
      ? { video: tweet.videos[idx], indexInTweet: idx, tweet }
      : { video: tweet.videos[0], indexInTweet: 0, tweet };
  }

  function buildFilename(tweet, video, idx, variant) {
    const user = (tweet?.screenName || video?.screenName || "x").replace(/[^a-zA-Z0-9_-]/g, "");
    const tid = tweet?.tweetId || video?.tweetId || Date.now();
    const suffix = (tweet?.videos?.length || 1) > 1 ? `_v${idx + 1}` : "";
    const q = variant?.shortLabel ? `_${variant.shortLabel}` : "";
    return `x_${user}_${tid}${suffix}${q}.mp4`;
  }

  function triggerDownload(url, filename) {
    return sendRuntimeMessage({ type: "DOWNLOAD_VIDEO", url, filename })
      .then((res) => {
        const bytes = Number(res?.bytes || 0);
        if (bytes > 0 && typeof url === "string" && /^https?:\/\//i.test(url)) {
          realSizeCache.set(url, bytes);
        }
        return { ok: Boolean(res?.ok), error: res?.error || "", bytes };
      })
      .catch((err) => ({ ok: false, error: err?.message || "", bytes: 0 }));
  }

  async function downloadSingleVideo(resolved, variantIndex = 0, feedbackBtn = null, retryFn = null) {
    const t = tr();
    if (!resolved?.video) {
      showToast(t.videoNotLoaded, true);
      if (feedbackBtn && isContextAlive()) {
        setBtnState(feedbackBtn, "err", {
          error: t.videoNotLoaded,
          retryFn: retryFn || (() => downloadSingleVideo(resolved, variantIndex, feedbackBtn, retryFn)),
        });
      }
      return false;
    }
    const variant = resolved.video.variants[variantIndex] || resolved.video.variants[0];
    const filename = buildFilename(resolved.tweet, resolved.video, resolved.indexInTweet, variant);
    const busyLabel = knownVideoSizeLabel(variant);
    if (feedbackBtn) setBtnState(feedbackBtn, "busy", { label: busyLabel || "…" });

    const res = await triggerDownload(variant.url, filename);
    if (res.ok) {
      const doneLabel = res.bytes > 0 ? formatBytes(res.bytes) : knownVideoSizeLabel(variant);
      if (feedbackBtn) setBtnState(feedbackBtn, "done", { label: doneLabel });
      showToast(t.downloadingFile(filename));
      return true;
    }
    const errMsg = res.error || t.downloadFailed;
    showToast(errMsg, true);
    if (feedbackBtn && isContextAlive()) {
      setBtnState(feedbackBtn, "err", {
        error: errMsg,
        retryFn: () => downloadSingleVideo(resolved, variantIndex, feedbackBtn, retryFn),
      });
    }
    return false;
  }

  async function downloadAllTweetVideos(tweet, feedbackBtn) {
    const total = tweet.videos.length;
    let okCount = 0;
    let lastError = "";
    for (let i = 0; i < total; i++) {
      const pct = Math.round((i / total) * 100);
      if (feedbackBtn) setBtnState(feedbackBtn, "busy", { label: `${pct}%` });
      const v = tweet.videos[i];
      const best = v.variants[0];
      const res = await triggerDownload(best.url, buildFilename(tweet, v, i, best));
      if (res.ok) okCount++;
      else if (res.error) lastError = res.error;
      if (feedbackBtn) setBtnState(feedbackBtn, "busy", { label: `${Math.round(((i + 1) / total) * 100)}%` });
      if (i + 1 < total) await new Promise((r) => trackTimer(r, 180));
    }
    if (okCount === 0) {
      const errMsg = lastError || tr().downloadFailed;
      showToast(errMsg, true);
      if (feedbackBtn && isContextAlive()) {
        setBtnState(feedbackBtn, "err", {
          error: errMsg,
          retryFn: () => downloadAllTweetVideos(tweet, feedbackBtn),
        });
      }
      return;
    }
    if (feedbackBtn) setBtnState(feedbackBtn, "done", { label: `${okCount}/${total}` });
    showToast(tr().startedDownloads(okCount, total));
  }

  function createMenu(titleText) {
    closeMenu();
    const menu = document.createElement("div");
    menu.className = "xmvdl-menu";
    const title = document.createElement("div");
    title.className = "xmvdl-menu-title";
    title.textContent = titleText;
    menu.appendChild(title);
    return menu;
  }

  function createMenuBtn(label, badge, primary, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `xmvdl-menu-item${primary ? " xmvdl-menu-primary" : ""}`;
    btn.innerHTML = `<span>${label}</span><span class="xmvdl-badge">${badge}</span>`;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      onClick();
    });
    return btn;
  }

  function addMenuSep(menu) {
    const sep = document.createElement("div");
    sep.className = "xmvdl-menu-sep";
    menu.appendChild(sep);
  }

  function positionMenu(menu, anchorEl) {
    menu.dataset.xmvdlInstance = INSTANCE_ID;
    document.body.appendChild(menu);
    const rect = anchorEl.getBoundingClientRect();
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 160;
    let left = rect.right - mw;
    if (left < 10) left = Math.max(10, rect.left);
    if (left + mw > window.innerWidth - 10) left = window.innerWidth - mw - 10;
    let top = rect.bottom + 6;
    if (top + mh > window.innerHeight - 10) top = Math.max(10, rect.top - mh - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    activeMenu = menu;
  }

  function openQualityMenu(anchorEl, resolved, feedbackBtn = null) {
    const t = tr();
    const total = resolved.tweet?.videos?.length || 1;
    const title =
      total > 1 ? t.videoOf(resolved.indexInTweet + 1, total) : resolved.video.isGif ? t.downloadGif : t.chooseQuality;
    const menu = createMenu(title);
    const rowsByUrl = new Map();
    const uncachedUrls = [];
    resolved.video.variants.forEach((variant, vIdx) => {
      const known = realSizeCache.get(variant.url);
      const labelText = known > 0 ? `${variant.label} · ${formatBytes(known)}` : variant.label;
      const itemBtn = createMenuBtn(labelText, vIdx === 0 ? "MAX" : "MP4", false, () =>
        downloadSingleVideo(resolved, vIdx, feedbackBtn)
      );
      rowsByUrl.set(variant.url, { btn: itemBtn, baseLabel: variant.label });
      if (!known && variant.url) uncachedUrls.push(variant.url);
      menu.appendChild(itemBtn);
    });
    positionMenu(menu, anchorEl);

    if (uncachedUrls.length > 0 && isContextAlive()) {
      sendRuntimeMessage({ type: "PROBE_VIDEO_SIZES", urls: uncachedUrls })
        .then((res) => {
          if (!res?.ok || !res.sizes || activeMenu !== menu) return;
          for (const [u, b] of Object.entries(res.sizes)) {
            const bytes = Number(b);
            if (!Number.isFinite(bytes) || bytes <= 0) continue;
            realSizeCache.set(u, bytes);
            const row = rowsByUrl.get(u);
            const labelSpan = row?.btn?.firstElementChild;
            if (labelSpan) labelSpan.textContent = `${row.baseLabel} · ${formatBytes(bytes)}`;
          }
        })
        .catch(() => {});
    }
  }

  function openMultiTweetMenu(anchorEl, tweet) {
    const t = tr();
    const menu = createMenu(t.videosInPost(tweet.videos.length));
    menu.appendChild(createMenuBtn(t.downloadAllMax(tweet.videos.length), "ALL", true, () => downloadAllTweetVideos(tweet, anchorEl)));
    addMenuSep(menu);
    tweet.videos.forEach((v, idx) => {
      const best = v.variants[0];
      const dur = v.durationMs ? ` · ${Math.round(v.durationMs / 1000)}${t.secUnit}` : "";
      menu.appendChild(
        createMenuBtn(t.videoRow(idx + 1, dur), best.shortLabel, false, () =>
          downloadSingleVideo({ video: v, indexInTweet: idx, tweet }, 0, anchorEl)
        )
      );
    });
    positionMenu(menu, anchorEl);
  }

  function ensurePlayerButton(playerEl) {
    const existing = playerEl.querySelector(":scope > .xmvdl-overlay");
    if (existing) {
      if (existing.dataset.xmvdlInstance === INSTANCE_ID) return;
      existing.remove();
    }
    if (window.getComputedStyle(playerEl).position === "static") playerEl.style.position = "relative";

    const wrap = document.createElement("div");
    wrap.className = "xmvdl-overlay";
    wrap.dataset.xmvdlInstance = INSTANCE_ID;

    const dlBtn = initBtn(document.createElement("button"), tr().playerDlTitle, DOWNLOAD_SVG);
    dlBtn.className = "xmvdl-btn";
    const qualityBtn = initBtn(document.createElement("button"), tr().playerQualityTitle, "▾");
    qualityBtn.className = "xmvdl-btn xmvdl-btn-caret";

    const resolveWithFallback = async () => {
      let resolved = resolveVideoForPlayer(playerEl);
      if (!resolved) {
        const article = getClosestTweetArticle(playerEl);
        const qFrame = article ? getQuoteFrame(playerEl, article) : null;
        const qTid = qFrame ? getQuoteTweetId(qFrame) : "";
        if (qTid) {
          await fetchFallbackTweet(qTid);
          resolved = resolveVideoForPlayer(playerEl);
        }
        if (!resolved) {
          const tid = article ? getArticleTweetId(article) : extractTweetIdFromLink(window.location.pathname);
          if (tid && tid !== qTid) {
            await fetchFallbackTweet(tid);
            resolved = resolveVideoForPlayer(playerEl);
          }
        }
      }
      return resolved;
    };

    const stopAll = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const runDownload = async () => {
      if (dlBtn._xmvdlState === "busy") return;
      setBtnState(dlBtn, "busy");
      const resolved = await resolveWithFallback();
      await downloadSingleVideo(resolved, 0, dlBtn, runDownload);
    };

    dlBtn.addEventListener("pointerdown", (e) => { stopAll(e); flashPress(dlBtn); });
    dlBtn.addEventListener("mousedown", stopAll);
    dlBtn.addEventListener("click", async (e) => {
      stopAll(e);
      flashPress(dlBtn);
      const retry = tryRunRetry(dlBtn);
      if (retry) return retry;
      await runDownload();
    });
    dlBtn.addEventListener("contextmenu", async (e) => {
      stopAll(e);
      if (dlBtn._xmvdlState === "busy") return;
      setBtnState(dlBtn, "busy");
      const resolved = await resolveWithFallback();
      setBtnState(dlBtn, "idle");
      if (resolved) openQualityMenu(dlBtn, resolved, dlBtn);
    });

    qualityBtn.addEventListener("pointerdown", (e) => { stopAll(e); flashPress(qualityBtn); });
    qualityBtn.addEventListener("mousedown", stopAll);
    qualityBtn.addEventListener("click", async (e) => {
      stopAll(e);
      flashPress(qualityBtn);
      if (qualityBtn._xmvdlState === "busy") return;
      setBtnState(qualityBtn, "busy");
      const resolved = await resolveWithFallback();
      setBtnState(qualityBtn, "idle");
      if (resolved) openQualityMenu(qualityBtn, resolved, dlBtn);
      else showToast(tr().streamNotFound, true);
    });

    wrap.appendChild(dlBtn);
    wrap.appendChild(qualityBtn);
    playerEl.appendChild(wrap);
  }

  function extractArticleAuthor(article) {
    if (!article) return "x";
    const legacyHref = article.querySelector('[data-testid="User-Name"] a[href^="/"]')?.getAttribute("href") || "";
    const lm = legacyHref.match(/^\/([A-Za-z0-9_]+)/);
    if (lm) return lm[1];
    const dataHref = article.closest?.('[data-href*="/status/"]')?.getAttribute?.("data-href") || "";
    const dm = dataHref.match(/^\/([A-Za-z0-9_]+)\/status\//);
    if (dm && dm[1] !== "i") return dm[1];
    for (const a of article.querySelectorAll('.x-middot-group a[href^="/"]')) {
      if (isInsideQuote(a, article)) continue;
      const m = (a.getAttribute("href") || "").match(/^\/([A-Za-z0-9_]+)$/);
      if (m && m[1] !== "i") return m[1];
    }
    for (const img of article.querySelectorAll('img[alt^="@"]')) {
      if (isInsideQuote(img, article)) continue;
      const handle = (img.getAttribute("alt") || "").slice(1).replace(/[^A-Za-z0-9_]/g, "");
      if (handle) return handle;
    }
    for (const a of article.querySelectorAll('a[href*="/status/"]')) {
      if (isInsideQuote(a, article)) continue;
      const m = (a.getAttribute("href") || "").match(/^\/([A-Za-z0-9_]+)\/status\//);
      if (m && m[1] !== "i") return m[1];
    }
    return "x";
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  async function captureVisibleTab() {
    const res = await sendRuntimeMessage({ type: "CAPTURE_VISIBLE_TAB" });
    if (res?.ok && res.dataUrl) return res.dataUrl;
    throw new Error(res?.error || "captureVisibleTab failed");
  }

  const waitFrames = (ms = 70) =>
    new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => trackTimer(r, ms))));

  function isOpaqueColor(colorStr) {
    if (!colorStr || colorStr === "transparent") return false;
    const m = colorStr.match(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*([\d.]+))?\s*\)/i);
    return !m || m[1] === undefined ? true : parseFloat(m[1]) > 0.05;
  }

  function getMainAvatar(article) {
    const avatars = article.querySelectorAll('[data-testid="Tweet-User-Avatar"], [data-post-avatar="true"], .x-avatar');
    for (const av of avatars) {
      if (!isInsideQuote(av, article)) return av;
    }
    return avatars[0] || null;
  }

  function getSingleTweetScope(article) {
    if (!article) return null;
    const cell = article.closest?.('[data-testid="cellInnerDiv"]');
    if (cell && findTweetArticles(cell).length === 1) return cell;
    const li = article.closest?.("li");
    if (li && findTweetArticles(li).length === 1) return li;
    return article;
  }

  function getThreadConnectors(article) {
    const avatar = getMainAvatar(article);
    if (!avatar) return { hasUp: false, hasDown: false };
    const avRect = avatar.getBoundingClientRect();
    if (avRect.width < 10 || avRect.height < 10) return { hasUp: false, hasDown: false };
    const artRect = article.getBoundingClientRect();
    const avCenterX = (avRect.left + avRect.right) / 2;
    const scope = getSingleTweetScope(article) || article;

    let hasUp = false;
    let hasDown = false;
    for (const el of scope.querySelectorAll("div, span")) {
      if (avatar.contains(el) || el.contains(avatar) || isInsideQuote(el, article)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.width > 4 || r.height < 10) continue;
      if (Math.abs((r.left + r.right) / 2 - avCenterX) > 7) continue;
      const st = window.getComputedStyle(el);
      const visibleLine =
        isOpaqueColor(st.backgroundColor) ||
        (parseFloat(st.borderLeftWidth) >= 1 && isOpaqueColor(st.borderLeftColor)) ||
        (parseFloat(st.borderRightWidth) >= 1 && isOpaqueColor(st.borderRightColor));
      if (!visibleLine) continue;
      // Downward thread connector starts directly below the avatar and extends toward the bottom of the tweet
      if (r.top >= avRect.bottom - 6 && r.top <= avRect.bottom + 24 && r.bottom >= artRect.bottom - 50) {
        hasDown = true;
      }
      // Upward thread connector ends directly above the avatar and starts near the top of the tweet
      if (r.bottom <= avRect.top + 6 && r.bottom >= avRect.top - 24 && r.top <= artRect.top + 40) {
        hasUp = true;
      }
      if (hasUp && hasDown) break;
    }
    return { hasUp, hasDown };
  }

  function getTimelineScope(article) {
    return (
      article?.closest?.('div[id^="urt:"]') ||
      article?.closest?.("ul") ||
      article?.closest?.('[data-testid="primaryColumn"]') ||
      article?.closest?.("main") ||
      document
    );
  }

  function areVerticallyAdjacentTweets(upperArt, lowerArt) {
    const ur = upperArt.getBoundingClientRect();
    const lr = lowerArt.getBoundingClientRect();
    if (ur.height < 10 || lr.height < 10) return false;
    // Must be in the same vertical column and touch closely (no unrelated spacer/ad between them)
    if (Math.abs(ur.left - lr.left) > 40) return false;
    const gap = lr.top - ur.bottom;
    return gap >= -16 && gap <= 56;
  }

  function walkThreadDir(article, dir, limit = 40, seen = null) {
    const out = [];
    if (!article) return out;
    const list = findTweetArticles(getTimelineScope(article));
    let idx = list.indexOf(article);
    if (idx < 0) return out;
    let curArt = article;
    let curConn = getThreadConnectors(curArt);

    while (out.length < limit) {
      const nextIdx = idx + (dir < 0 ? -1 : 1);
      if (nextIdx < 0 || nextIdx >= list.length) break;
      const adjArt = list[nextIdx];
      if (!adjArt || (seen && seen.includes(adjArt))) break;

      const upper = dir < 0 ? adjArt : curArt;
      const lower = dir < 0 ? curArt : adjArt;
      if (!areVerticallyAdjacentTweets(upper, lower)) break;

      const adjConn = getThreadConnectors(adjArt);
      // Strict thread invariant: the UPPER tweet must draw a downward connector below its avatar
      const upperConn = dir < 0 ? adjConn : curConn;
      if (!upperConn.hasDown) break;

      out.push(adjArt);
      idx = nextIdx;
      curArt = adjArt;
      curConn = adjConn;
    }
    return out;
  }

  function getConnectedThreadArticles(article) {
    if (!article) return [];
    return [...walkThreadDir(article, -1).reverse(), article, ...walkThreadDir(article, 1)];
  }

  function openScreenshotMenu(anchorEl, singleTarget, threadArticles) {
    const t = tr();
    const count = threadArticles.length;
    const menu = createMenu(t.shotThreadTitle(count));
    const makeRow = (label, primary, onCopy, onSave) => {
      const row = document.createElement("div");
      row.className = "xmvdl-menu-row";
      row.appendChild(createMenuBtn(label, t.clipboardBadge, primary, onCopy));
      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.className = "xmvdl-menu-icon-btn";
      dlBtn.title = t.savePngTitle;
      dlBtn.innerHTML = DOWNLOAD_SVG;
      dlBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        onSave();
      });
      row.appendChild(dlBtn);
      return row;
    };
    menu.appendChild(
      makeRow(
        t.fullThread(count),
        true,
        () => captureScreenshotTargets(threadArticles, false, true, anchorEl),
        () => captureScreenshotTargets(threadArticles, true, true, anchorEl)
      )
    );
    addMenuSep(menu);
    menu.appendChild(
      makeRow(
        t.onlyThisTweet,
        false,
        () => captureScreenshotTargets([singleTarget], false, false, anchorEl),
        () => captureScreenshotTargets([singleTarget], true, false, anchorEl)
      )
    );
    positionMenu(menu, anchorEl);
  }

  async function captureScreenshotTargets(targetsInput, saveToDisk = false, isThreadMode = false, feedbackBtn = null) {
    const initialTargets = (Array.isArray(targetsInput) ? targetsInput : [targetsInput]).filter(Boolean);
    if (initialTargets.length === 0) return;

    closeMenu();
    if (feedbackBtn) setBtnState(feedbackBtn, "busy", { label: "0%" });

    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;
    const hiddenNodes = [];
    const hideEl = (el) => {
      if (!el || el.dataset.__xmvdlHidden) return;
      hiddenNodes.push([el, el.style.visibility, el.style.opacity]);
      el.dataset.__xmvdlHidden = "1";
      el.style.visibility = "hidden";
      el.style.opacity = "0";
    };
    const restorePage = () => {
      while (hiddenNodes.length > 0) {
        const [el, prevVis, prevOp] = hiddenNodes.pop();
        el.style.visibility = prevVis ?? "";
        el.style.opacity = prevOp ?? "";
        el.dataset.__xmvdlHidden = "";
      }
      window.scrollTo({ left: origScrollX, top: origScrollY, behavior: "instant" });
    };

    const getTargetBottomDocY = (target, isLong) => {
      const r = target.getBoundingClientRect();
      let bottom = r.bottom + window.scrollY;
      if (!isLong) {
        const bar = findTweetActionBar(target);
        if (bar) {
          const br = bar.getBoundingClientRect();
          // On focal status pages X can embed "Relevant / View quotes" & "Post your reply" inside <article> below the action bar
          if (br.height > 0 && r.bottom - br.bottom > 24) {
            bottom = br.bottom + 12 + window.scrollY;
          }
        }
      }
      return bottom;
    };

    const hideChromeOverlays = (activeTargets) => {
      document.querySelectorAll(`${UI_SELECTOR}, .xmvdl-toast`).forEach(hideEl);
      document
        .querySelectorAll(
          '[data-testid="DMDrawer"], [data-testid="GrokDrawer"], [data-testid="chat-drawer-root"], [data-testid="BottomBar"], [data-slot="xds-dock-window"], [data-base-ui-portal]'
        )
        .forEach(hideEl);

      let colLeft = Infinity;
      let colRight = -Infinity;
      for (const t of activeTargets) {
        if (!t?.isConnected) continue;
        const trRect = t.getBoundingClientRect();
        if (trRect.width > 0) {
          colLeft = Math.min(colLeft, trRect.left);
          colRight = Math.max(colRight, trRect.right);
        }
      }
      const hasColBounds = Number.isFinite(colLeft) && Number.isFinite(colRight);
      const overlapsTargetDom = (el) => activeTargets.some((t) => el.contains(t) || t.contains(el));

      // Hide XDS sticky page headers (.x-page-header) and sticky tablist bars ("For you / Following / ...")
      document.querySelectorAll('[class*="x-page-head"], [role="tablist"]').forEach((el) => {
        let cur = el;
        for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
          if (overlapsTargetDom(cur)) break;
          const st = window.getComputedStyle(cur);
          if (st.position === "sticky" || st.position === "fixed") {
            hideEl(cur);
            break;
          }
          if (depth === 0 && (cur.className || "").toString().includes("x-page-head")) {
            hideEl(cur);
            break;
          }
          cur = cur.parentElement;
        }
      });

      // Hide any sticky/fixed top bar overlapping the tweet column (whether inside or outside <main>)
      const rootScope = document.body || document.documentElement;
      if (rootScope) {
        for (const el of rootScope.querySelectorAll("div, header, nav, section")) {
          if (el.dataset.__xmvdlHidden) continue;
          const st = window.getComputedStyle(el);
          if (st.position !== "sticky" && st.position !== "fixed") continue;
          const r = el.getBoundingClientRect();
          if (r.height <= 15 || r.height >= 180) continue;
          if (r.top > 120 || r.bottom <= 0) continue;
          if (overlapsTargetDom(el)) continue;
          if (!hasColBounds || (r.right > colLeft + 20 && r.left < colRight - 20)) {
            hideEl(el);
          }
        }
      }

      for (const el of document.querySelectorAll("body > div div")) {
        if (el.dataset.__xmvdlHidden) continue;
        if (window.getComputedStyle(el).position !== "fixed") continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.width < 220 && r.height > 0 && r.height < 220 && r.right > window.innerWidth - 120 && r.bottom > window.innerHeight - 200) {
          hideEl(el);
        }
      }
    };

    try {
      const targets = [...initialTargets];
      const firstTarget = targets[0];
      const author = extractArticleAuthor(firstTarget);
      const tid = getArticleTweetId(firstTarget) || Date.now();
      const hasExplicitArticleDom = Boolean(
        firstTarget.querySelector('[data-testid="twitterArticleReadView"], [data-testid="longformRichTextComponent"]') ||
          window.location.pathname.includes("/article/")
      );

      hideChromeOverlays(targets);

      const dpr = window.devicePixelRatio || 1;
      const pageBg = window.getComputedStyle(document.body).backgroundColor || "#000000";
      const padCss = 14;
      const MAX_CANVAS_H = 30000;

      let docLeft = Infinity;
      let docRight = -Infinity;
      let docTop = Infinity;
      let docBottom = -Infinity;
      const targetMeta = [];
      for (const t of targets) {
        const r = t.getBoundingClientRect();
        const tTop = r.top + window.scrollY;
        const tBottom = getTargetBottomDocY(t, hasExplicitArticleDom);
        docLeft = Math.min(docLeft, r.left);
        docRight = Math.max(docRight, r.right);
        docTop = Math.min(docTop, tTop);
        docBottom = Math.max(docBottom, tBottom);
        targetMeta.push({ el: t, offsetTop: 0, height: Math.max(1, tBottom - tTop) });
      }
      for (const m of targetMeta) {
        m.offsetTop = Math.max(0, m.el.getBoundingClientRect().top + window.scrollY - docTop);
      }

      const totalCssW = Math.max(1, Math.ceil(docRight - docLeft));
      let totalCssH = Math.max(1, Math.ceil(docBottom - docTop));
      const isLongArticle = !isThreadMode && (hasExplicitArticleDom || totalCssH > 2200);
      const outScale = Math.min(dpr, MAX_CANVAS_H / Math.max(1, totalCssH + padCss * 2));

      let canvas = document.createElement("canvas");
      canvas.width = Math.round((totalCssW + padCss * 2) * outScale);
      canvas.height = Math.round((totalCssH + padCss * 2) * outScale);
      let ctx = canvas.getContext("2d");
      ctx.fillStyle = pageBg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const growCanvasIfNeeded = (newTotalCssH) => {
        if (newTotalCssH <= totalCssH) return;
        const clampedH = Math.min(newTotalCssH, Math.floor(MAX_CANVAS_H / outScale) - padCss * 2);
        if (clampedH <= totalCssH) return;
        const nextCanvas = document.createElement("canvas");
        nextCanvas.width = canvas.width;
        nextCanvas.height = Math.round((clampedH + padCss * 2) * outScale);
        const nextCtx = nextCanvas.getContext("2d");
        nextCtx.fillStyle = pageBg;
        nextCtx.fillRect(0, 0, nextCanvas.width, nextCanvas.height);
        nextCtx.drawImage(canvas, 0, 0);
        canvas = nextCanvas;
        ctx = nextCtx;
        totalCssH = clampedH;
      };

      const findLiveAnchor = () => {
        for (let i = 0; i < targetMeta.length; i++) {
          const m = targetMeta[i];
          if (m.el?.isConnected) {
            const r = m.el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) return { meta: m, rect: r };
          }
        }
        return null;
      };

      const getLiveRegionBounds = () => {
        const anchor = findLiveAnchor();
        if (anchor) {
          return {
            topInVp: anchor.rect.top - anchor.meta.offsetTop,
            leftInVp: anchor.rect.left,
            live: true,
          };
        }
        return {
          topInVp: docTop - window.scrollY,
          leftInVp: docLeft,
          live: false,
        };
      };

      const vh = window.innerHeight;
      let capturedCssY = 0;
      let sliceIndex = 0;
      let lastCapturedEnd = -1;

      // Fast path: if the entire tweet/thread already fits inside the viewport, NEVER scroll (avoids XDS virtualizer jumps)
      const initialLive = getLiveRegionBounds();
      const fitsInPlace =
        initialLive.live &&
        initialLive.topInVp >= 0 &&
        initialLive.topInVp + totalCssH <= vh;

      while (capturedCssY < totalCssH) {
        if (!fitsInPlace) {
          const pre = getLiveRegionBounds();
          const liveDocTop = pre.topInVp + window.scrollY;
          const desiredScrollY = Math.max(0, Math.floor(liveDocTop + capturedCssY - 10));
          window.scrollTo({ left: origScrollX, top: desiredScrollY, behavior: "instant" });
          await waitFrames(sliceIndex === 0 ? 100 : 580);

          // Correct for XDS virtualizer height re-measurements that shift live element Y after scrolling
          const after = getLiveRegionBounds();
          if (after.live) {
            const actualStartInVp = after.topInVp + capturedCssY;
            const targetStartInVp = 10;
            const drift = actualStartInVp - targetStartInVp;
            if (Math.abs(drift) > 20 && window.scrollY + drift >= 0) {
              window.scrollTo({ left: origScrollX, top: Math.max(0, Math.floor(window.scrollY + drift)), behavior: "instant" });
              await waitFrames(80);
            }
          }
        } else {
          await waitFrames(40);
        }

        if (isThreadMode && !fitsInPlace) {
          const lastArt = targets[targets.length - 1];
          if (lastArt?.isConnected) {
            const liveBaseDocTop = getLiveRegionBounds().topInVp + window.scrollY;
            for (const nextArt of walkThreadDir(lastArt, 1, 40 - targets.length, targets)) {
              targets.push(nextArt);
              const nr = nextArt.getBoundingClientRect();
              const nTop = nr.top + window.scrollY;
              const newBottom = getTargetBottomDocY(nextArt, false);
              targetMeta.push({
                el: nextArt,
                offsetTop: Math.max(0, nTop - liveBaseDocTop),
                height: Math.max(1, newBottom - nTop),
              });
              const nextTotalH = Math.ceil(newBottom - liveBaseDocTop);
              if (nextTotalH > totalCssH) {
                docBottom = newBottom;
                growCanvasIfNeeded(nextTotalH);
              }
            }
          }
        }
        hideChromeOverlays(targets);

        const curBounds = getLiveRegionBounds();
        const regionTopInViewport = curBounds.topInVp;
        const regionLeftInViewport = curBounds.leftInVp;

        const startInEl = Math.max(capturedCssY, Math.max(0, -regionTopInViewport));
        const viewportY = regionTopInViewport + startInEl;
        const maxDrawH = Math.min(totalCssH - startInEl, vh - viewportY);
        if (maxDrawH <= 1 || startInEl + maxDrawH <= lastCapturedEnd) break;

        const img = await loadImage(await captureVisibleTab());
        const scaleX = img.naturalWidth / window.innerWidth;
        const scaleY = img.naturalHeight / window.innerHeight;
        const sx = Math.max(0, Math.round(regionLeftInViewport * scaleX));
        const sy = Math.max(0, Math.round(viewportY * scaleY));
        const sw = Math.min(img.naturalWidth - sx, Math.round(totalCssW * scaleX));
        const sh = Math.min(img.naturalHeight - sy, Math.round(maxDrawH * scaleY));
        ctx.drawImage(
          img,
          sx,
          sy,
          sw,
          sh,
          Math.round(padCss * outScale),
          Math.round((padCss + startInEl) * outScale),
          Math.round(totalCssW * outScale),
          Math.round(maxDrawH * outScale)
        );

        lastCapturedEnd = startInEl + maxDrawH;
        capturedCssY = lastCapturedEnd;
        sliceIndex++;
        if (feedbackBtn) {
          setBtnState(feedbackBtn, "busy", { label: `${Math.min(99, Math.round((capturedCssY / totalCssH) * 100))}%` });
        }
        if (sliceIndex >= 80) break;
      }

      restorePage();
      if (feedbackBtn) setBtnState(feedbackBtn, "busy", { label: "PNG" });

      const filename = isThreadMode
        ? `x_thread_${author}_${tid}_${targets.length}tweets.png`
        : `x_${isLongArticle ? "article" : "shot"}_${author}_${tid}.png`;

      const t = tr();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error(t.pngBuildFailed);
      const sizeStr = formatBytes(blob.size);
      const kindLabel = isThreadMode ? t.kindThread(targets.length) : t.kindShot;

      let ok = true;
      let errMsg = "";
      if (saveToDisk) {
        const res = await triggerDownload(canvas.toDataURL("image/png"), filename);
        ok = res.ok;
        errMsg = res.error || t.savePngFailed;
        showToast(ok ? t.savedPng(kindLabel, canvas.width, canvas.height, filename) : errMsg, !ok);
      } else {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          showToast(
            isThreadMode
              ? t.copiedThread(kindLabel, canvas.width, canvas.height, sliceIndex)
              : t.copiedSingle(canvas.width, canvas.height, sliceIndex)
          );
        } catch {
          const res = await triggerDownload(canvas.toDataURL("image/png"), filename);
          ok = res.ok;
          errMsg = res.error || t.savePngFailed;
          showToast(ok ? t.fallbackSavedPng(canvas.width, canvas.height, filename) : errMsg, !ok);
        }
      }
      if (feedbackBtn && isContextAlive()) {
        if (ok) setBtnState(feedbackBtn, "done", { label: sizeStr });
        else {
          setBtnState(feedbackBtn, "err", {
            error: errMsg,
            retryFn: () => captureScreenshotTargets(initialTargets, saveToDisk, isThreadMode, feedbackBtn),
          });
        }
      }
    } catch (err) {
      restorePage();
      const msg = String(err?.message || err);
      showToast(tr().shotError(msg), true);
      if (feedbackBtn && isContextAlive()) {
        setBtnState(feedbackBtn, "err", {
          error: msg,
          retryFn: () => captureScreenshotTargets(initialTargets, saveToDisk, isThreadMode, feedbackBtn),
        });
      }
    }
  }

  function findTweetActionBar(container) {
    const groups = Array.from(container.querySelectorAll('[role="group"]'));
    for (let i = groups.length - 1; i >= 0; i--) {
      if (isInsideQuote(groups[i], container)) continue;
      if (groups[i].querySelector(ACTION_BAR_SEL)) return groups[i];
    }
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i].hasAttribute?.("data-press-control")) continue;
      if (!isInsideQuote(groups[i], container)) return groups[i];
    }
    return null;
  }

  function injectShotButton(actionBar, captureTarget, isArticle = false) {
    if (!actionBar) return;
    const existing = actionBar.querySelector(".xmvdl-shot-btn");
    if (existing) {
      if (existing.dataset.xmvdlInstance === INSTANCE_ID) return;
      existing.remove();
    }
    const shotBtn = initBtn(
      document.createElement("button"),
      isArticle ? tr().shotArticleTitle : tr().shotTweetTitle,
      CAMERA_SVG
    );
    shotBtn.className = "xmvdl-shot-btn";
    shotBtn.dataset.xmvdlInstance = INSTANCE_ID;

    const handleShot = async (e, forceSave) => {
      e.preventDefault();
      e.stopPropagation();
      flashPress(shotBtn);
      if (shotBtn._xmvdlState === "busy") return;
      if (!forceSave) {
        const retry = tryRunRetry(shotBtn);
        if (retry) return retry;
      }
      const liveTarget = !isArticle ? getClosestTweetArticle(shotBtn) || captureTarget : captureTarget;
      if (!isArticle && isTopLevelTweetArticle(liveTarget)) {
        const thread = getConnectedThreadArticles(liveTarget);
        if (thread.length > 1) return openScreenshotMenu(shotBtn, liveTarget, thread);
      }
      await captureScreenshotTargets([liveTarget], forceSave || e.shiftKey, false, shotBtn);
    };

    shotBtn.addEventListener("pointerdown", () => flashPress(shotBtn));
    shotBtn.addEventListener("click", (e) => handleShot(e, false));
    shotBtn.addEventListener("contextmenu", (e) => handleShot(e, true));
    actionBar.appendChild(shotBtn);
  }

  function ensureArticleActionButton(article) {
    const actionBar = findTweetActionBar(article);
    if (!actionBar) return;

    const hasLongArticle = Boolean(
      article.querySelector('[data-testid="twitterArticleReadView"], [data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"]') ||
        window.location.pathname.includes("/article/")
    );
    injectShotButton(actionBar, article, hasLongArticle);

    const players = findVideoPlayers(article);
    if (players.length === 0) return;

    const cached = tweetCache.get(getArticleTweetId(article));
    const count = cached?.videos?.length || players.length;

    let btn = actionBar.querySelector(".xmvdl-action-btn");
    if (btn) {
      if (btn.dataset.xmvdlInstance === INSTANCE_ID) {
        btn._count = count;
        if (btn._xmvdlState === "idle") {
          const badge = btn.querySelector(".xmvdl-action-count");
          if (badge) badge.textContent = count > 1 ? String(count) : "";
        }
        return;
      }
      btn.remove();
    }

    btn = document.createElement("button");
    btn.className = "xmvdl-action-btn";
    btn.dataset.xmvdlInstance = INSTANCE_ID;
    btn._count = count;
    initBtn(
      btn,
      count > 1 ? tr().actionDlMulti(count) : tr().actionDlSingle,
      () => `${DOWNLOAD_SVG}<span class="xmvdl-action-count">${btn._count > 1 ? btn._count : ""}</span>`
    );

    const runAction = async () => {
      if (btn._xmvdlState === "busy") return;
      const tweetId = getArticleTweetId(article);
      let tweet = tweetCache.get(tweetId);
      if (!tweet && tweetId) {
        setBtnState(btn, "busy", { label: "…" });
        tweet = await fetchFallbackTweet(tweetId);
      }
      if (!tweet || tweet.videos.length === 0) {
        // Check if video belongs to a quoted tweet inside this article
        const firstPlayer = findVideoPlayers(article)[0];
        if (firstPlayer) {
          const qFrame = getQuoteFrame(firstPlayer, article);
          const qTid = qFrame ? getQuoteTweetId(qFrame) : "";
          if (qTid) {
            tweet = tweetCache.get(qTid) || (await fetchFallbackTweet(qTid));
          }
        }
      }
      if (!tweet || tweet.videos.length === 0) {
        showToast(tr().videoNotInCache, true);
        if (isContextAlive()) setBtnState(btn, "err", { error: tr().videoNotInCache, retryFn: runAction });
        return;
      }
      if (tweet.videos.length === 1) {
        await downloadSingleVideo({ video: tweet.videos[0], indexInTweet: 0, tweet }, 0, btn, runAction);
      } else {
        setBtnState(btn, "idle");
        openMultiTweetMenu(btn, tweet);
      }
    };

    btn.addEventListener("pointerdown", () => flashPress(btn));
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      flashPress(btn);
      const retry = tryRunRetry(btn);
      if (retry) return retry;
      await runAction();
    });
    actionBar.appendChild(btn);
  }

  function ensureStandaloneArticleButton() {
    document.querySelectorAll('[data-testid="twitterArticleReadView"]').forEach((view) => {
      const captureTarget = getClosestTweetArticle(view) || view;
      for (const g of captureTarget.querySelectorAll('[role="group"]')) {
        if (g.querySelector(ACTION_BAR_SEL)) injectShotButton(g, captureTarget, true);
      }
    });
  }

  function scanDom() {
    if (!isContextAlive()) return teardown();
    findVideoPlayers(document).forEach(ensurePlayerButton);
    findTweetArticles(document).forEach(ensureArticleActionButton);
    ensureStandaloneArticleButton();
  }

  function scheduleScan() {
    if (!isContextAlive()) return teardown();
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanDom();
    }, 180);
  }

  removeStaleUi();
  observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scanDom();
})();
