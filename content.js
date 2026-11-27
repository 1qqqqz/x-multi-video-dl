(() => {
  const CHANNEL = "X_MULTI_VIDEO_DL_V1";
  const tweetCache = new Map(); // tweetId -> { tweetId, screenName, videos: [...] }
  const thumbCache = new Map(); // thumbKey -> { video, indexInTweet, tweet }
  const pendingFallback = new Map(); // tweetId -> Promise

  let activeMenu = null;

  // Auto-detect UI language: follows X page language first, then browser UI locale (RU vs EN)
  function getLang() {
    const pageLang = (document.documentElement?.lang || "").toLowerCase();
    if (pageLang) {
      if (pageLang.startsWith("ru")) return "ru";
      return "en";
    }
    const uiLang = (
      (typeof chrome !== "undefined" && chrome.i18n?.getUILanguage?.()) ||
      navigator.language ||
      "en"
    ).toLowerCase();
    return uiLang.startsWith("ru") ? "ru" : "en";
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
        const mod10 = n % 10;
        const mod100 = n % 100;
        if (mod10 === 1 && mod100 !== 11) return `${n} твит`;
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} твита`;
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
    },
  };

  function tr() {
    return I18N[getLang()];
  }

  const DOWNLOAD_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
  const CAMERA_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;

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

  function ingestTweets(tweetsObj) {
    if (!tweetsObj || typeof tweetsObj !== "object") return;
    let changed = false;
    for (const [tid, entry] of Object.entries(tweetsObj)) {
      if (!entry || !Array.isArray(entry.videos) || entry.videos.length === 0) continue;
      tweetCache.set(String(tid), entry);
      entry.videos.forEach((v, idx) => {
        if (v.thumbKey) {
          thumbCache.set(v.thumbKey, { video: v, indexInTweet: idx, tweet: entry });
        }
      });
      changed = true;
    }
    if (changed) scheduleScan();
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.data?.source !== CHANNEL) return;
    ingestTweets(event.data.tweets);
  });

  function closeMenu() {
    if (activeMenu) {
      activeMenu.remove();
      activeMenu = null;
    }
  }

  document.addEventListener("click", (e) => {
    if (activeMenu && !activeMenu.contains(e.target)) {
      closeMenu();
    }
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu();
  });

  function showToast(text, isError = false) {
    const existing = document.querySelector(".xmvdl-toast");
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.className = `xmvdl-toast${isError ? " xmvdl-toast-err" : ""}`;
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add("xmvdl-toast-show"), 10);
    setTimeout(() => {
      el.classList.remove("xmvdl-toast-show");
      setTimeout(() => el.remove(), 220);
    }, 2200);
  }

  function extractTweetIdFromLink(href) {
    const m = String(href || "").match(/\/status\/(\d+)/);
    return m ? m[1] : "";
  }

  function getArticleTweetId(article) {
    // Prefer the main tweet timestamp link (not inside a quoted card [role="link"])
    const timeLinks = article.querySelectorAll('a[href*="/status/"]');
    for (const a of timeLinks) {
      if (a.querySelector("time") && !a.closest('[role="link"]')) {
        const id = extractTweetIdFromLink(a.getAttribute("href"));
        if (id) return id;
      }
    }
    // Single-tweet detail page fallback: URL itself
    const pageId = extractTweetIdFromLink(window.location.pathname);
    if (pageId && article.querySelector('a[href*="/analytics"], a[href*="/likes"], a[href*="/retweets"]')) {
      return pageId;
    }
    for (const a of timeLinks) {
      const id = extractTweetIdFromLink(a.getAttribute("href"));
      if (id) return id;
    }
    return pageId || "";
  }

  function getContainerThumbKeys(videoElContainer) {
    const keys = [];
    const video = videoElContainer.querySelector("video");
    if (video?.poster) {
      const k = normalizeThumbKey(video.poster);
      if (k) keys.push(k);
    }
    const imgs = videoElContainer.querySelectorAll('img[src*="pbs.twimg.com"]');
    for (const img of imgs) {
      const k = normalizeThumbKey(img.src);
      if (k && !keys.includes(k)) keys.push(k);
    }
    return keys;
  }

  function fetchFallbackTweet(tweetId) {
    if (!tweetId) return Promise.resolve(null);
    if (tweetCache.has(tweetId)) return Promise.resolve(tweetCache.get(tweetId));
    if (pendingFallback.has(tweetId)) return pendingFallback.get(tweetId);

    const p = new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "FETCH_FALLBACK", tweetId }, (res) => {
        pendingFallback.delete(tweetId);
        if (res?.ok && res.tweets) {
          ingestTweets(res.tweets);
          resolve(tweetCache.get(tweetId) || Object.values(res.tweets)[0] || null);
        } else {
          resolve(null);
        }
      });
    });
    pendingFallback.set(tweetId, p);
    return p;
  }

  function resolveVideoForPlayer(playerEl) {
    // 1. Exact 1-to-1 match by video poster / thumbnail URL (works in 4-video grids & quotes!)
    const thumbKeys = getContainerThumbKeys(playerEl);
    for (const k of thumbKeys) {
      if (thumbCache.has(k)) {
        return thumbCache.get(k);
      }
    }

    // 2. Ordinal match within the same article (excluding quoted tweets if player is outside quote)
    const article = playerEl.closest('article[data-testid="tweet"]');
    if (!article) return null;
    const tweetId = getArticleTweetId(article);
    const tweet = tweetCache.get(tweetId);
    if (!tweet || tweet.videos.length === 0) return null;

    const isInsideQuote = Boolean(playerEl.closest('[role="link"]'));
    const allPlayers = Array.from(article.querySelectorAll('[data-testid="videoComponent"]')).filter(
      (el) => Boolean(el.closest('[role="link"]')) === isInsideQuote
    );
    const idx = allPlayers.indexOf(playerEl);
    if (idx >= 0 && idx < tweet.videos.length) {
      return { video: tweet.videos[idx], indexInTweet: idx, tweet };
    }
    return { video: tweet.videos[0], indexInTweet: 0, tweet };
  }

  function buildFilename(tweet, video, idx, variant) {
    const user = (tweet?.screenName || video?.screenName || "x").replace(/[^a-zA-Z0-9_-]/g, "");
    const tid = tweet?.tweetId || video?.tweetId || Date.now();
    const total = tweet?.videos?.length || 1;
    const suffix = total > 1 ? `_v${idx + 1}` : "";
    const q = variant?.shortLabel ? `_${variant.shortLabel}` : "";
    return `x_${user}_${tid}${suffix}${q}.mp4`;
  }

  function triggerDownload(url, filename) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "DOWNLOAD_VIDEO", url, filename }, (res) => {
        resolve(Boolean(res?.ok));
      });
    });
  }

  async function downloadSingleVideo(resolved, variantIndex = 0) {
    const t = tr();
    if (!resolved || !resolved.video) {
      showToast(t.videoNotLoaded, true);
      return;
    }
    const variant = resolved.video.variants[variantIndex] || resolved.video.variants[0];
    const filename = buildFilename(resolved.tweet, resolved.video, resolved.indexInTweet, variant);
    const ok = await triggerDownload(variant.url, filename);
    if (ok) {
      showToast(t.downloadingFile(filename));
    } else {
      showToast(t.downloadFailed, true);
    }
  }

  function openQualityMenu(anchorEl, resolved) {
    closeMenu();
    const t = tr();
    const menu = document.createElement("div");
    menu.className = "xmvdl-menu";

    const title = document.createElement("div");
    title.className = "xmvdl-menu-title";
    const total = resolved.tweet?.videos?.length || 1;
    title.textContent =
      total > 1
        ? t.videoOf(resolved.indexInTweet + 1, total)
        : resolved.video.isGif
          ? t.downloadGif
          : t.chooseQuality;
    menu.appendChild(title);

    resolved.video.variants.forEach((variant, vIdx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "xmvdl-menu-item";
      btn.innerHTML = `<span>${variant.label}</span><span class="xmvdl-badge">${vIdx === 0 ? "MAX" : "MP4"}</span>`;
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        downloadSingleVideo(resolved, vIdx);
      });
      menu.appendChild(btn);
    });

    positionMenu(menu, anchorEl);
  }

  function openMultiTweetMenu(anchorEl, tweet) {
    closeMenu();
    const t = tr();
    const menu = document.createElement("div");
    menu.className = "xmvdl-menu";

    const header = document.createElement("div");
    header.className = "xmvdl-menu-title";
    header.textContent = t.videosInPost(tweet.videos.length);
    menu.appendChild(header);

    // Download ALL button
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "xmvdl-menu-item xmvdl-menu-primary";
    allBtn.innerHTML = `<span>${t.downloadAllMax(tweet.videos.length)}</span><span class="xmvdl-badge">ALL</span>`;
    allBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      let okCount = 0;
      for (let i = 0; i < tweet.videos.length; i++) {
        const v = tweet.videos[i];
        const best = v.variants[0];
        const fn = buildFilename(tweet, v, i, best);
        const ok = await triggerDownload(best.url, fn);
        if (ok) okCount++;
        await new Promise((r) => setTimeout(r, 180));
      }
      showToast(tr().startedDownloads(okCount, tweet.videos.length));
    });
    menu.appendChild(allBtn);

    const sep = document.createElement("div");
    sep.className = "xmvdl-menu-sep";
    menu.appendChild(sep);

    tweet.videos.forEach((v, idx) => {
      const best = v.variants[0];
      const dur = v.durationMs ? ` · ${Math.round(v.durationMs / 1000)}${t.secUnit}` : "";
      const row = document.createElement("button");
      row.type = "button";
      row.className = "xmvdl-menu-item";
      row.innerHTML = `<span>${t.videoRow(idx + 1, dur)}</span><span class="xmvdl-badge">${best.shortLabel}</span>`;
      row.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        downloadSingleVideo({ video: v, indexInTweet: idx, tweet }, 0);
      });
      menu.appendChild(row);
    });

    positionMenu(menu, anchorEl);
  }

  function positionMenu(menu, anchorEl) {
    document.body.appendChild(menu);
    const rect = anchorEl.getBoundingClientRect();
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 160;

    let left = rect.right - mw;
    if (left < 10) left = Math.max(10, rect.left);
    if (left + mw > window.innerWidth - 10) left = window.innerWidth - mw - 10;

    let top = rect.bottom + 6;
    if (top + mh > window.innerHeight - 10) {
      top = Math.max(10, rect.top - mh - 6);
    }

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    activeMenu = menu;
  }

  // Inject floating [↓] + [▾] overlay button directly on EVERY video player
  function ensurePlayerButton(playerEl) {
    if (playerEl.querySelector(":scope > .xmvdl-overlay")) return;

    // Ensure positioning context without breaking X layout
    const style = window.getComputedStyle(playerEl);
    if (style.position === "static") {
      playerEl.style.position = "relative";
    }

    const wrap = document.createElement("div");
    wrap.className = "xmvdl-overlay";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "xmvdl-btn";
    dlBtn.title = tr().playerDlTitle;
    dlBtn.innerHTML = DOWNLOAD_SVG;

    const qualityBtn = document.createElement("button");
    qualityBtn.type = "button";
    qualityBtn.className = "xmvdl-btn xmvdl-btn-caret";
    qualityBtn.title = tr().playerQualityTitle;
    qualityBtn.textContent = "▾";

    const resolveWithFallback = async () => {
      let resolved = resolveVideoForPlayer(playerEl);
      if (!resolved) {
        const article = playerEl.closest('article[data-testid="tweet"]');
        const tid = article ? getArticleTweetId(article) : extractTweetIdFromLink(window.location.pathname);
        if (tid) {
          await fetchFallbackTweet(tid);
          resolved = resolveVideoForPlayer(playerEl);
        }
      }
      return resolved;
    };

    const stopAll = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    dlBtn.addEventListener("pointerdown", stopAll);
    dlBtn.addEventListener("mousedown", stopAll);
    dlBtn.addEventListener("click", async (e) => {
      stopAll(e);
      dlBtn.classList.add("xmvdl-busy");
      const resolved = await resolveWithFallback();
      dlBtn.classList.remove("xmvdl-busy");
      await downloadSingleVideo(resolved, 0);
    });
    dlBtn.addEventListener("contextmenu", async (e) => {
      stopAll(e);
      const resolved = await resolveWithFallback();
      if (resolved) openQualityMenu(dlBtn, resolved);
    });

    qualityBtn.addEventListener("pointerdown", stopAll);
    qualityBtn.addEventListener("mousedown", stopAll);
    qualityBtn.addEventListener("click", async (e) => {
      stopAll(e);
      qualityBtn.classList.add("xmvdl-busy");
      const resolved = await resolveWithFallback();
      qualityBtn.classList.remove("xmvdl-busy");
      if (resolved) {
        openQualityMenu(qualityBtn, resolved);
      } else {
        showToast(tr().streamNotFound, true);
      }
    });

    wrap.appendChild(dlBtn);
    wrap.appendChild(qualityBtn);
    playerEl.appendChild(wrap);
  }

  function extractArticleAuthor(article) {
    const userLink = article.querySelector('[data-testid="User-Name"] a[href^="/"]');
    const href = userLink?.getAttribute("href") || "";
    const m = href.match(/^\/([A-Za-z0-9_]+)/);
    return m ? m[1] : "x";
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function captureVisibleTab() {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "CAPTURE_VISIBLE_TAB" }, (res) => {
        if (res?.ok && res.dataUrl) resolve(res.dataUrl);
        else reject(new Error(res?.error || "captureVisibleTab failed"));
      });
    });
  }

  function waitFrames(ms = 70) {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ms))));
  }

  function isOpaqueColor(colorStr) {
    if (!colorStr || colorStr === "transparent") return false;
    const m = colorStr.match(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return true;
    return m[1] === undefined ? true : parseFloat(m[1]) > 0.05;
  }

  function getMainAvatar(article) {
    const avatars = article.querySelectorAll('[data-testid="Tweet-User-Avatar"]');
    for (const av of avatars) {
      if (!av.closest('[role="link"]')) return av;
    }
    return avatars[0] || null;
  }

  // Detect X's vertical 2px thread connector line above/below the tweet's main avatar
  function getThreadConnectors(article) {
    const avatar = getMainAvatar(article);
    if (!avatar) return { hasUp: false, hasDown: false };
    const avRect = avatar.getBoundingClientRect();
    if (avRect.width < 10 || avRect.height < 10) return { hasUp: false, hasDown: false };
    const avCenterX = (avRect.left + avRect.right) / 2;
    const scope = article.closest('[data-testid="cellInnerDiv"]') || article;

    let hasUp = false;
    let hasDown = false;
    const candidates = scope.querySelectorAll("div, span");
    for (const el of candidates) {
      if (avatar.contains(el) || el.contains(avatar)) continue;
      if (el.closest('[role="link"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.width > 5 || r.height < 8) continue;
      const cx = (r.left + r.right) / 2;
      if (Math.abs(cx - avCenterX) > 10) continue;

      const st = window.getComputedStyle(el);
      const visibleLine =
        isOpaqueColor(st.backgroundColor) ||
        (parseFloat(st.borderLeftWidth) >= 1 && isOpaqueColor(st.borderLeftColor)) ||
        (parseFloat(st.borderRightWidth) >= 1 && isOpaqueColor(st.borderRightColor));
      if (!visibleLine) continue;

      if (r.top >= avRect.bottom - 8) hasDown = true;
      if (r.bottom <= avRect.top + 8) hasUp = true;
      if (hasUp && hasDown) break;
    }
    return { hasUp, hasDown };
  }

  function getTimelineCellArticle(cell) {
    if (!cell || cell.getAttribute?.("data-testid") !== "cellInnerDiv") return null;
    return cell.querySelector('article[data-testid="tweet"]');
  }

  // Collect all contiguous tweets connected to `article` via vertical thread lines
  function getConnectedThreadArticles(article) {
    const cell = article?.closest('[data-testid="cellInnerDiv"]');
    if (!cell) return article ? [article] : [];

    const chain = [article];

    // Walk UP through previous timeline cells
    let curCell = cell;
    let curConn = getThreadConnectors(article);
    for (let steps = 0; steps < 40; steps++) {
      const prevCell = curCell.previousElementSibling;
      const prevArt = getTimelineCellArticle(prevCell);
      if (!prevArt) break;
      const prevConn = getThreadConnectors(prevArt);
      if (!curConn.hasUp && !prevConn.hasDown) break;
      chain.unshift(prevArt);
      curCell = prevCell;
      curConn = prevConn;
    }

    // Walk DOWN through next timeline cells
    curCell = cell;
    curConn = getThreadConnectors(article);
    for (let steps = 0; steps < 40; steps++) {
      const nextCell = curCell.nextElementSibling;
      const nextArt = getTimelineCellArticle(nextCell);
      if (!nextArt) break;
      const nextConn = getThreadConnectors(nextArt);
      if (!curConn.hasDown && !nextConn.hasUp) break;
      chain.push(nextArt);
      curCell = nextCell;
      curConn = nextConn;
    }

    return chain;
  }

  function openScreenshotMenu(anchorEl, singleTarget, threadArticles) {
    closeMenu();
    const t = tr();
    const menu = document.createElement("div");
    menu.className = "xmvdl-menu";

    const count = threadArticles.length;
    const header = document.createElement("div");
    header.className = "xmvdl-menu-title";
    header.textContent = t.shotThreadTitle(count);
    menu.appendChild(header);

    const makeRow = (label, badgeText, isPrimary, onCopy, onSave) => {
      const row = document.createElement("div");
      row.className = "xmvdl-menu-row";

      const mainBtn = document.createElement("button");
      mainBtn.type = "button";
      mainBtn.className = `xmvdl-menu-item${isPrimary ? " xmvdl-menu-primary" : ""}`;
      mainBtn.innerHTML = `<span>${label}</span><span class="xmvdl-badge">${badgeText}</span>`;
      mainBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        onCopy();
      });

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

      row.appendChild(mainBtn);
      row.appendChild(dlBtn);
      return row;
    };

    menu.appendChild(
      makeRow(
        t.fullThread(count),
        t.clipboardBadge,
        true,
        () => captureScreenshotTargets(threadArticles, false, true),
        () => captureScreenshotTargets(threadArticles, true, true)
      )
    );

    const sep = document.createElement("div");
    sep.className = "xmvdl-menu-sep";
    menu.appendChild(sep);

    menu.appendChild(
      makeRow(
        t.onlyThisTweet,
        t.clipboardBadge,
        false,
        () => captureScreenshotTargets([singleTarget], false, false),
        () => captureScreenshotTargets([singleTarget], true, false)
      )
    );

    positionMenu(menu, anchorEl);
  }

  // Pixel-perfect single tweet, quote-tweet, long X Article, or full multi-tweet thread screenshot!
  async function captureScreenshotTargets(targetsInput, saveToDisk = false, isThreadMode = false) {
    const initialTargets = (Array.isArray(targetsInput) ? targetsInput : [targetsInput]).filter(Boolean);
    if (initialTargets.length === 0) return;

    closeMenu();
    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;

    // Temporarily hide sticky bars, floating Grok/DM widgets, and our own buttons so nothing photobombs the capture
    const hiddenNodes = [];
    const hideEl = (el) => {
      if (!el || el.dataset.__xmvdlHidden) return;
      hiddenNodes.push([el, el.style.visibility]);
      el.dataset.__xmvdlHidden = "1";
      el.style.visibility = "hidden";
    };

    const hideChromeOverlays = (activeTargets) => {
      document.querySelectorAll(".xmvdl-overlay, .xmvdl-action-btn, .xmvdl-shot-btn, .xmvdl-toast, .xmvdl-menu").forEach(hideEl);
      document.querySelectorAll('[data-testid="DMDrawer"], [data-testid="GrokDrawer"], [data-testid="chat-drawer-root"], [data-testid="BottomBar"]').forEach(hideEl);
      const primary = document.querySelector('[data-testid="primaryColumn"]');
      if (primary) {
        for (const el of primary.querySelectorAll("div")) {
          const st = window.getComputedStyle(el);
          if (st.position === "sticky" || st.position === "fixed") {
            const r = el.getBoundingClientRect();
            const overlapsTarget = activeTargets.some((t) => el.contains(t) || t.contains(el));
            if (r.top <= 10 && r.height > 20 && r.height < 140 && !overlapsTarget) {
              hideEl(el);
            }
          }
        }
      }
      for (const el of document.querySelectorAll("body > div div")) {
        const st = window.getComputedStyle(el);
        if (st.position === "fixed") {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.width < 220 && r.height > 0 && r.height < 220 && r.right > window.innerWidth - 120 && r.bottom > window.innerHeight - 200) {
            hideEl(el);
          }
        }
      }
    };

    try {
      const targets = [...initialTargets];
      hideChromeOverlays(targets);

      const dpr = window.devicePixelRatio || 1;
      const pageBg = window.getComputedStyle(document.body).backgroundColor || "#000000";
      const padCss = 14;
      const MAX_CANVAS_H = 30000;

      // Measure initial bounding region in document coordinates
      let docLeft = Infinity;
      let docRight = -Infinity;
      let docTop = Infinity;
      let docBottom = -Infinity;
      for (const t of targets) {
        const r = t.getBoundingClientRect();
        docLeft = Math.min(docLeft, r.left);
        docRight = Math.max(docRight, r.right);
        docTop = Math.min(docTop, r.top + window.scrollY);
        docBottom = Math.max(docBottom, r.bottom + window.scrollY);
      }

      const totalCssW = Math.max(1, Math.ceil(docRight - docLeft));
      let totalCssH = Math.max(1, Math.ceil(docBottom - docTop));
      let outScale = Math.min(dpr, MAX_CANVAS_H / Math.max(1, totalCssH + padCss * 2));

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

      const firstTarget = targets[0];
      const author = extractArticleAuthor(firstTarget);
      const tid = getArticleTweetId(firstTarget) || Date.now();
      const isLongArticle =
        !isThreadMode &&
        (totalCssH > 2200 ||
          Boolean(firstTarget.querySelector('[data-testid="twitterArticleReadView"], [data-testid="longformRichTextComponent"]')));

      const vh = window.innerHeight;
      const marginTop = 10;

      let capturedCssY = 0;
      let sliceIndex = 0;
      let lastCapturedEnd = -1;

      while (capturedCssY < totalCssH) {
        const targetScrollY = Math.max(0, Math.floor(docTop + capturedCssY - marginTop));
        window.scrollTo({ left: origScrollX, top: targetScrollY, behavior: "instant" });
        // Respect Chrome's captureVisibleTab 2 calls/sec throttle on multi-slice captures
        await waitFrames(sliceIndex === 0 ? 100 : 580);

        // If capturing a long thread, X may mount additional connected tweets below as we scroll down
        if (isThreadMode) {
          let lastArt = targets[targets.length - 1];
          if (lastArt && lastArt.isConnected) {
            let curCell = lastArt.closest('[data-testid="cellInnerDiv"]');
            let curConn = getThreadConnectors(lastArt);
            while (curCell && targets.length < 40) {
              const nextCell = curCell.nextElementSibling;
              const nextArt = getTimelineCellArticle(nextCell);
              if (!nextArt || targets.includes(nextArt)) break;
              const nextConn = getThreadConnectors(nextArt);
              if (!curConn.hasDown && !nextConn.hasUp) break;
              targets.push(nextArt);
              const nr = nextArt.getBoundingClientRect();
              const newBottom = nr.bottom + window.scrollY;
              if (newBottom > docBottom) {
                docBottom = newBottom;
                growCanvasIfNeeded(Math.ceil(docBottom - docTop));
              }
              curCell = nextCell;
              curConn = nextConn;
            }
          }
          // Re-hide any freshly mounted extension buttons on newly rendered thread tweets
          hideChromeOverlays(targets);
        }

        // Compute current viewport position of the capture region (resilient if top tweet unmounts in virtualized list)
        let regionTopInViewport;
        let regionLeftInViewport = docLeft;
        if (!isThreadMode && firstTarget.isConnected) {
          const curRect = firstTarget.getBoundingClientRect();
          regionTopInViewport = curRect.top;
          regionLeftInViewport = curRect.left;
        } else {
          regionTopInViewport = docTop - window.scrollY;
          const liveTarget = targets.find((t) => t.isConnected);
          if (liveTarget) {
            regionLeftInViewport = liveTarget.getBoundingClientRect().left;
          }
        }

        const visibleTopInEl = Math.max(0, -regionTopInViewport);
        const startInEl = Math.max(capturedCssY, visibleTopInEl);
        const viewportY = regionTopInViewport + startInEl;
        const maxDrawH = Math.min(totalCssH - startInEl, vh - viewportY);

        if (maxDrawH <= 1 || startInEl + maxDrawH <= lastCapturedEnd) break;

        const dataUrl = await captureVisibleTab();
        const img = await loadImage(dataUrl);
        const scaleX = img.naturalWidth / window.innerWidth;
        const scaleY = img.naturalHeight / window.innerHeight;

        const sx = Math.max(0, Math.round(regionLeftInViewport * scaleX));
        const sy = Math.max(0, Math.round(viewportY * scaleY));
        const sw = Math.min(img.naturalWidth - sx, Math.round(totalCssW * scaleX));
        const sh = Math.min(img.naturalHeight - sy, Math.round(maxDrawH * scaleY));

        const dx = Math.round(padCss * outScale);
        const dy = Math.round((padCss + startInEl) * outScale);
        const dw = Math.round(totalCssW * outScale);
        const dh = Math.round(maxDrawH * outScale);

        ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);

        lastCapturedEnd = startInEl + maxDrawH;
        capturedCssY = lastCapturedEnd;
        sliceIndex++;
        if (sliceIndex >= 80) break;
      }

      for (const [el, prev] of hiddenNodes) {
        el.style.visibility = prev;
        delete el.dataset.__xmvdlHidden;
      }
      window.scrollTo({ left: origScrollX, top: origScrollY, behavior: "instant" });

      const filename = isThreadMode
        ? `x_thread_${author}_${tid}_${targets.length}tweets.png`
        : `x_${isLongArticle ? "article" : "shot"}_${author}_${tid}.png`;

      const t = tr();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error(t.pngBuildFailed);

      const kindLabel = isThreadMode ? t.kindThread(targets.length) : t.kindShot;

      if (saveToDisk) {
        const pngDataUrl = canvas.toDataURL("image/png");
        const ok = await triggerDownload(pngDataUrl, filename);
        showToast(ok ? t.savedPng(kindLabel, canvas.width, canvas.height, filename) : t.savePngFailed, !ok);
      } else {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          showToast(
            isThreadMode
              ? t.copiedThread(kindLabel, canvas.width, canvas.height, sliceIndex)
              : t.copiedSingle(canvas.width, canvas.height, sliceIndex)
          );
        } catch {
          const pngDataUrl = canvas.toDataURL("image/png");
          await triggerDownload(pngDataUrl, filename);
          showToast(t.fallbackSavedPng(canvas.width, canvas.height, filename));
        }
      }
    } catch (err) {
      for (const [el, prev] of hiddenNodes) {
        el.style.visibility = prev;
        delete el.dataset.__xmvdlHidden;
      }
      window.scrollTo({ left: origScrollX, top: origScrollY, behavior: "instant" });
      showToast(tr().shotError(err?.message || err), true);
    }
  }

  function findTweetActionBar(container) {
    const groups = Array.from(container.querySelectorAll('[role="group"]'));
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      if (
        g.querySelector('[data-testid="reply"], [data-testid="like"], [data-testid="unlike"], [data-testid="retweet"], [data-testid="unretweet"], [data-testid="bookmark"], [data-testid="removeBookmark"]')
      ) {
        return g;
      }
    }
    return groups[groups.length - 1] || null;
  }

  function injectShotButton(actionBar, captureTarget, isArticle = false) {
    if (!actionBar || actionBar.querySelector(".xmvdl-shot-btn")) return;
    const shotBtn = document.createElement("button");
    shotBtn.type = "button";
    shotBtn.className = "xmvdl-shot-btn";
    shotBtn.title = isArticle ? tr().shotArticleTitle : tr().shotTweetTitle;
    shotBtn.innerHTML = CAMERA_SVG;

    shotBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isArticle && captureTarget.matches?.('article[data-testid="tweet"]')) {
        const thread = getConnectedThreadArticles(captureTarget);
        if (thread.length > 1) {
          openScreenshotMenu(shotBtn, captureTarget, thread);
          return;
        }
      }
      await captureScreenshotTargets([captureTarget], e.shiftKey, false);
    });
    shotBtn.addEventListener("contextmenu", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isArticle && captureTarget.matches?.('article[data-testid="tweet"]')) {
        const thread = getConnectedThreadArticles(captureTarget);
        if (thread.length > 1) {
          openScreenshotMenu(shotBtn, captureTarget, thread);
          return;
        }
      }
      await captureScreenshotTargets([captureTarget], true, false);
    });

    actionBar.appendChild(shotBtn);
  }

  // Inject native-looking buttons into tweet action bar (Screenshot on ALL tweets + Video download on video tweets)
  function ensureArticleActionButton(article) {
    const actionBar = findTweetActionBar(article);
    if (!actionBar) return;

    const hasLongArticle = Boolean(
      article.querySelector('[data-testid="twitterArticleReadView"], [data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"]')
    );
    injectShotButton(actionBar, article, hasLongArticle);

    // Video download button on tweets with videos
    const players = article.querySelectorAll('[data-testid="videoComponent"]');
    if (players.length === 0) return;

    const tid = getArticleTweetId(article);
    const cached = tweetCache.get(tid);
    const count = cached?.videos?.length || players.length;

    let btn = actionBar.querySelector(".xmvdl-action-btn");
    if (btn) {
      const badge = btn.querySelector(".xmvdl-action-count");
      if (badge) badge.textContent = count > 1 ? String(count) : "";
      return;
    }

    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xmvdl-action-btn";
    btn.title = count > 1 ? tr().actionDlMulti(count) : tr().actionDlSingle;
    btn.innerHTML = `${DOWNLOAD_SVG}<span class="xmvdl-action-count">${count > 1 ? count : ""}</span>`;

    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const tweetId = getArticleTweetId(article);
      let tweet = tweetCache.get(tweetId);
      if (!tweet && tweetId) {
        btn.classList.add("xmvdl-busy");
        tweet = await fetchFallbackTweet(tweetId);
        btn.classList.remove("xmvdl-busy");
      }
      if (!tweet || tweet.videos.length === 0) {
        showToast(tr().videoNotInCache, true);
        return;
      }
      if (tweet.videos.length === 1) {
        await downloadSingleVideo({ video: tweet.videos[0], indexInTweet: 0, tweet }, 0);
      } else {
        openMultiTweetMenu(btn, tweet);
      }
    });

    actionBar.appendChild(btn);
  }

  // Handle standalone X Article views that may sit outside article[data-testid="tweet"]
  function ensureStandaloneArticleButton() {
    document.querySelectorAll('[data-testid="twitterArticleReadView"]').forEach((view) => {
      const outerArticle = view.closest('article[data-testid="tweet"]');
      const captureTarget = outerArticle || view;
      // Find ALL action bars inside the article (top bar under title + bottom bar at end of article)
      const groups = Array.from(captureTarget.querySelectorAll('[role="group"]'));
      for (const g of groups) {
        if (g.querySelector('[data-testid="reply"], [data-testid="like"], [data-testid="unlike"], [data-testid="bookmark"], [data-testid="removeBookmark"]')) {
          injectShotButton(g, captureTarget, true);
        }
      }
    });
  }

  function scanDom() {
    document.querySelectorAll('[data-testid="videoComponent"]').forEach(ensurePlayerButton);
    document.querySelectorAll('article[data-testid="tweet"]').forEach(ensureArticleActionButton);
    ensureStandaloneArticleButton();
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanDom();
    }, 180);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scanDom();
})();
