import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "..");

const MANIFEST_SRC = fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8");
const BG_SRC = fs.readFileSync(path.join(EXT_DIR, "background.js"), "utf8");
const INJECT_SRC = fs.readFileSync(path.join(EXT_DIR, "inject_main.js"), "utf8");
const CONTENT_SRC = fs.readFileSync(path.join(EXT_DIR, "content.js"), "utf8");

// ---------- Deterministic PRNG ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

// ---------- Minimal Spec-Faithful DOM Harness for MV3 Content Scripts ----------
function camelToKebab(s) {
  return s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}
function kebabToCamel(s) {
  return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

class FakeClassList {
  constructor(el) {
    this.el = el;
  }
  _set() {
    return new Set((this.el._attrs.get("class") || "").split(/\s+/).filter(Boolean));
  }
  _save(s) {
    this.el._attrs.set("class", Array.from(s).join(" "));
  }
  add(...names) {
    const s = this._set();
    for (const n of names) if (n) s.add(n);
    this._save(s);
  }
  remove(...names) {
    const s = this._set();
    for (const n of names) s.delete(n);
    this._save(s);
  }
  contains(n) {
    return this._set().has(n);
  }
  toggle(n, force) {
    const s = this._set();
    const shouldAdd = force === undefined ? !s.has(n) : Boolean(force);
    if (shouldAdd) s.add(n);
    else s.delete(n);
    this._save(s);
    return shouldAdd;
  }
}

function matchesSimple(el, sel) {
  sel = sel.trim();
  if (!sel) return false;
  if (sel.startsWith(":scope >")) sel = sel.slice(":scope >".length).trim();
  const tagMatch = sel.match(/^[a-zA-Z0-9_-]+/);
  let rest = sel;
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  const idMatch = rest.match(/#([a-zA-Z0-9_-]+)/);
  if (idMatch) {
    if (el.getAttribute("id") !== idMatch[1]) return false;
    rest = rest.replace(idMatch[0], "");
  }
  const attrRe = /\[([a-zA-Z0-9_-]+)(?:([*^$]?)=["']([^"']*)["'])?(\s+i)?\]/g;
  let am;
  while ((am = attrRe.exec(rest)) !== null) {
    const [, attr, op, val, ci] = am;
    const actual = el.getAttribute(attr);
    if (actual === null) return false;
    if (op !== undefined) {
      const a = ci ? actual.toLowerCase() : actual;
      const b = ci ? val.toLowerCase() : val;
      if (op === "" && a !== b) return false;
      if (op === "*" && !a.includes(b)) return false;
      if (op === "^" && !a.startsWith(b)) return false;
      if (op === "$" && !a.endsWith(b)) return false;
    }
  }
  rest = rest.replace(attrRe, "");
  const classes = rest.match(/\.([a-zA-Z0-9_-]+)/g) || [];
  for (const c of classes) {
    if (!el.classList.contains(c.slice(1))) return false;
  }
  return true;
}

function matchesSelector(el, selectorList) {
  for (const raw of selectorList.split(",")) {
    const s = raw.trim();
    if (!s) continue;
    if (s.includes(" ") && !s.startsWith(":scope >")) {
      const parts = s.split(/\s+/);
      if (!matchesSimple(el, parts[parts.length - 1])) continue;
      let cur = el.parentElement;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, parts[idx])) idx--;
        cur = cur.parentElement;
      }
      if (idx < 0) return true;
    } else if (matchesSimple(el, s)) {
      return true;
    }
  }
  return false;
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this._attrs = new Map();
    this.children = [];
    this.childNodes = this.children;
    this.parentElement = null;
    this.style = { position: "static", visibility: "" };
    this.textContent = "";
    this.innerHTML = "";
    this._listeners = new Map();
    this.classList = new FakeClassList(this);
    this.dataset = new Proxy(
      {},
      {
        get: (_, prop) => {
          if (typeof prop !== "string") return undefined;
          const v = this._attrs.get(`data-${camelToKebab(prop)}`);
          return v === null ? undefined : v;
        },
        set: (_, prop, val) => {
          this._attrs.set(`data-${camelToKebab(String(prop))}`, String(val));
          return true;
        },
        deleteProperty: (_, prop) => {
          this._attrs.delete(`data-${camelToKebab(String(prop))}`);
          return true;
        },
      }
    );
  }
  get className() {
    return this._attrs.get("class") || "";
  }
  set className(v) {
    this._attrs.set("class", String(v || ""));
  }
  get id() {
    return this._attrs.get("id") || "";
  }
  set id(v) {
    this._attrs.set("id", String(v || ""));
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  setAttribute(k, v) {
    this._attrs.set(String(k), String(v));
  }
  getAttribute(k) {
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }
  appendChild(child) {
    if (child.parentElement) child.remove();
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (child.parentElement) child.remove();
    child.parentElement = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentElement) return;
    const arr = this.parentElement.children;
    const idx = arr.indexOf(this);
    if (idx >= 0) arr.splice(idx, 1);
    this.parentElement = null;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matches(sel) {
    return matchesSelector(this, sel);
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSelector(cur, sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const directOnly = sel.trim().startsWith(":scope >");
    if (directOnly) {
      const sub = sel.trim().slice(":scope >".length).trim();
      for (const ch of this.children) {
        if (matchesSimple(ch, sub)) out.push(ch);
      }
      return out;
    }
    const walk = (n) => {
      for (const ch of n.children) {
        if (matchesSelector(ch, sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  getBoundingClientRect() {
    return { left: 10, top: 10, right: 410, bottom: 310, width: 400, height: 300 };
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  async dispatch(type, ev = {}) {
    const event = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...ev,
    };
    const handlers = Array.from(this._listeners.get(type) || []);
    const results = [];
    for (const h of handlers) results.push(await h(event));
    return results;
  }
}

function createFakeDom() {
  const doc = {
    _listeners: new Map(),
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    addEventListener(type, fn) {
      if (!doc._listeners.has(type)) doc._listeners.set(type, new Set());
      doc._listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      doc._listeners.get(type)?.delete(fn);
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel);
    },
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.documentElement.lang = "en";
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function buildSampleTweetDom(doc, { tweetId = "1900000001", videos = 2 } = {}) {
  const article = doc.createElement("article");
  article.setAttribute("data-testid", "tweet");

  const statusLink = doc.createElement("a");
  statusLink.setAttribute("href", `/alice/status/${tweetId}`);
  const timeEl = doc.createElement("time");
  statusLink.appendChild(timeEl);
  article.appendChild(statusLink);

  const players = [];
  for (let i = 0; i < videos; i++) {
    const player = doc.createElement("div");
    player.setAttribute("data-testid", "videoComponent");
    const vid = doc.createElement("video");
    vid.poster = `https://pbs.twimg.com/ext_tw_video_thumb/${tweetId}_${i}/pu/img/thumb_${i}.jpg?name=small`;
    player.appendChild(vid);
    article.appendChild(player);
    players.push(player);
  }

  const group = doc.createElement("div");
  group.setAttribute("role", "group");
  const likeBtn = doc.createElement("button");
  likeBtn.setAttribute("data-testid", "like");
  group.appendChild(likeBtn);
  article.appendChild(group);

  doc.body.appendChild(article);
  return { article, players, group };
}

function loadBackgroundSandbox() {
  const installedListeners = [];
  const startupListeners = [];
  const messageListeners = [];
  const calls = { insertCSS: [], executeScript: [], downloads: [], captures: [] };
  const tabsMock = [
    { id: 10, url: "https://x.com/home", discarded: false },
    { id: 11, url: "https://twitter.com/alice/status/123", discarded: false },
    { id: 12, url: "https://x.com/discarded", discarded: true },
    { id: 13, url: "https://x.com/restricted", discarded: false, failScript: true },
  ];

  const chrome = {
    runtime: {
      lastError: null,
      onInstalled: { addListener: (fn) => installedListeners.push(fn) },
      onStartup: { addListener: (fn) => startupListeners.push(fn) },
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
    },
    tabs: {
      query: async () => tabsMock,
      captureVisibleTab: (winId, opts, cb) => {
        calls.captures.push({ winId, opts });
        cb("data:image/png;base64,AAAA");
      },
    },
    scripting: {
      insertCSS: async (arg) => {
        calls.insertCSS.push(arg);
      },
      executeScript: async (arg) => {
        if (arg.target.tabId === 13) throw new Error("Cannot access contents of url");
        calls.executeScript.push(arg);
      },
    },
    downloads: {
      download: (opts, cb) => {
        calls.downloads.push(opts);
        cb(42);
      },
    },
  };

  const ctx = vm.createContext({
    chrome,
    URL,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    console,
  });
  vm.runInContext(BG_SRC, ctx, { filename: "x-multi-video-dl/background.js" });
  return { ctx, chrome, installedListeners, startupListeners, messageListeners, calls };
}

function loadInjectMainSandbox() {
  const posted = [];
  let fetchHookCount = 0;
  let nextFetchText = "";

  class FakeXHR {
    constructor() {
      this._loadHandlers = [];
      this.responseText = "";
    }
    addEventListener(type, fn) {
      if (type === "load") this._loadHandlers.push(fn);
    }
    open(method, url) {
      this._opened = { method, url };
    }
    send() {
      for (const fn of this._loadHandlers) fn();
    }
  }

  const windowObj = {
    fetch: async (url) => {
      fetchHookCount++;
      const txt = nextFetchText;
      return {
        clone: () => ({ text: async () => txt }),
      };
    },
    postMessage: (msg) => posted.push(msg),
    URL,
  };

  const ctx = vm.createContext({
    window: windowObj,
    XMLHttpRequest: FakeXHR,
    URL,
    console,
  });

  return {
    ctx,
    windowObj,
    FakeXHR,
    posted,
    setNextFetchText: (t) => {
      nextFetchText = t;
    },
    getFetchHookCount: () => fetchHookCount,
    runInject: () => vm.runInContext(INJECT_SRC, ctx, { filename: "x-multi-video-dl/inject_main.js" }),
  };
}

function loadContentSandbox(doc, chromeObj) {
  const winListeners = new Map();
  const observers = [];
  const timeouts = [];

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.cb([]);
    }
  }

  const windowObj = {
    location: { pathname: "/alice/status/1900000001", href: "https://x.com/alice/status/1900000001" },
    innerWidth: 1280,
    innerHeight: 800,
    scrollX: 0,
    scrollY: 0,
    devicePixelRatio: 1,
    scrollTo() {},
    getComputedStyle: (el) => el.style || { position: "static", backgroundColor: "#000000" },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchMessage(data) {
      for (const fn of Array.from(winListeners.get("message") || [])) {
        fn({ source: windowObj, data });
      }
    },
  };

  const sandbox = {
    window: windowObj,
    document: doc,
    navigator: { language: "en-US", clipboard: { write: async () => {} } },
    chrome: chromeObj,
    MutationObserver: FakeMutationObserver,
    URL,
    setTimeout: (fn, ms) => {
      const id = setTimeout(fn, Math.min(ms || 0, 5));
      timeouts.push(id);
      return id;
    },
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    console,
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(CONTENT_SRC, ctx, { filename: "x-multi-video-dl/content.js" });
  return {
    ctx,
    sandbox,
    windowObj,
    winListeners,
    observers,
    cleanup: () => timeouts.forEach(clearTimeout),
  };
}

// =========================================================================
// 1. MV3 ORPHANED CONTENT SCRIPT & REINJECTION INVARIANTS
// =========================================================================

test("MV3 manifest + background.js reinject open X tabs on onInstalled and onStartup", async () => {
  const manifest = JSON.parse(MANIFEST_SRC);
  assert.ok(manifest.permissions.includes("scripting"), "manifest must include scripting permission");
  assert.ok(
    manifest.content_scripts.some((c) => c.world === "MAIN" && c.js.includes("inject_main.js")),
    "manifest must register MAIN world inject_main.js"
  );

  const bg = loadBackgroundSandbox();
  assert.equal(bg.installedListeners.length, 1);
  assert.equal(bg.startupListeners.length, 1);

  await bg.installedListeners[0]();
  await new Promise((r) => setTimeout(r, 15));
  // Tabs 10 and 11 should be injected; tab 12 discarded skipped; tab 13 fails executeScript gracefully
  const injectedIsoTabs = bg.calls.executeScript
    .filter((c) => c.world === "ISOLATED" && c.files.includes("content.js"))
    .map((c) => c.target.tabId);
  const injectedMainTabs = bg.calls.executeScript
    .filter((c) => c.world === "MAIN" && c.files.includes("inject_main.js"))
    .map((c) => c.target.tabId);
  assert.deepEqual(injectedIsoTabs, [10, 11]);
  assert.deepEqual(injectedMainTabs, [10, 11]);

  await bg.startupListeners[0]();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(bg.calls.executeScript.filter((c) => c.world === "ISOLATED").length, 4);
});

test("MV3 inject_main.js is idempotent across repeated reinjections (no double-hooking)", async () => {
  const harness = loadInjectMainSandbox();
  harness.runInject();
  const fetchAfterFirst = harness.windowObj.fetch;
  const xhrOpenAfterFirst = harness.FakeXHR.prototype.open;

  // Reinject a second & third time
  harness.runInject();
  harness.runInject();

  assert.equal(harness.windowObj.__xmvdlMainHooked, true);
  assert.equal(harness.windowObj.fetch, fetchAfterFirst, "window.fetch must not be double-wrapped");
  assert.equal(harness.FakeXHR.prototype.open, xhrOpenAfterFirst, "XHR.open must not be double-wrapped");

  const payload = JSON.stringify({
    rest_id: "999001",
    core: { user_results: { result: { legacy: { screen_name: "alice" } } } },
    legacy: {
      extended_entities: {
        media: [
          {
            type: "video",
            media_key: "7_1",
            media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/1/img/a.jpg",
            video_info: {
              duration_millis: 5000,
              variants: [{ content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/vid/1280x720/a.mp4" }],
            },
          },
        ],
      },
    },
  });
  harness.setNextFetchText(payload);
  await harness.windowObj.fetch("https://x.com/i/api/graphql/abc/TweetDetail");
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(harness.posted.length, 1, "GraphQL payload must emit exactly once, not twice");
});

test("MV3 orphaned content.js never throws sendMessage TypeError across all 4 invalidation modes + clean reinjection", async () => {
  // Static check: only sendRuntimeMessage may invoke chrome.runtime.sendMessage
  const bareSendMatches = CONTENT_SRC.match(/chrome\.runtime\.sendMessage\s*\(/g) || [];
  assert.equal(bareSendMatches.length, 1, "chrome.runtime.sendMessage must only be called inside sendRuntimeMessage()");

  const modes = [
    {
      name: "chrome.runtime becomes undefined (exact wiki bug signature)",
      invalidate: (sb) => {
        sb.chrome.runtime = undefined;
      },
    },
    {
      name: "chrome.runtime.id becomes undefined",
      invalidate: (sb) => {
        sb.chrome.runtime.id = undefined;
      },
    },
    {
      name: "chrome.runtime.sendMessage throws Extension context invalidated",
      invalidate: (sb) => {
        sb.chrome.runtime.sendMessage = () => {
          throw new Error("Extension context invalidated.");
        };
      },
    },
    {
      name: "chrome.runtime.lastError reports Extension context invalidated",
      invalidate: (sb) => {
        sb.chrome.runtime.id = undefined;
        sb.chrome.runtime.sendMessage = (_payload, cb) => {
          sb.chrome.runtime.lastError = { message: "Extension context invalidated." };
          cb(undefined);
        };
      },
    },
  ];

  for (const mode of modes) {
    const doc = createFakeDom();
    const { article, players } = buildSampleTweetDom(doc, { tweetId: "1900000001", videos: 1 });
    const chromeMock = {
      i18n: { getUILanguage: () => "en" },
      runtime: {
        id: "ext-v1",
        lastError: null,
        sendMessage: (_p, cb) => cb({ ok: true, downloadId: 1 }),
      },
    };

    const inst1 = loadContentSandbox(doc, chromeMock);
    const dlBtn = players[0].querySelector(".xmvdl-btn");
    const shotBtn = article.querySelector(".xmvdl-shot-btn");
    const actionBtn = article.querySelector(".xmvdl-action-btn");
    assert.ok(dlBtn && shotBtn && actionBtn, `buttons must exist before invalidation (${mode.name})`);

    // Seed tweet cache so click directly invokes triggerDownload -> sendRuntimeMessage
    inst1.windowObj.dispatchMessage({
      source: "X_MULTI_VIDEO_DL_V1",
      tweets: {
        "1900000001": {
          tweetId: "1900000001",
          screenName: "alice",
          videos: [
            {
              tweetId: "1900000001",
              screenName: "alice",
              thumbKey: "pbs.twimg.com/ext_tw_video_thumb/1900000001_0/pu/img/thumb_0",
              variants: [{ url: "https://video.twimg.com/v/720x1280/a.mp4", bitrate: 2176000, label: "720p", shortLabel: "720p" }],
            },
          ],
        },
      },
    });

    // Invalidate runtime and click every button — must NOT throw!
    mode.invalidate(inst1.sandbox);
    await assert.doesNotReject(() => dlBtn.dispatch("click"), `dlBtn click failed under: ${mode.name}`);
    await assert.doesNotReject(() => actionBtn.dispatch("click"), `actionBtn click failed under: ${mode.name}`);

    assert.equal(inst1.observers[0].disconnected, true, `observer must disconnect on teardown (${mode.name})`);
    assert.equal(inst1.winListeners.get("message")?.size || 0, 0, `window message listener must detach (${mode.name})`);
    assert.equal(doc.querySelectorAll(".xmvdl-overlay").length, 0, `orphaned overlays must be removed (${mode.name})`);
    inst1.cleanup();
  }

  // Test live reinjection: Instance 1 leaves buttons in DOM -> Instance 2 replaces them cleanly
  const doc = createFakeDom();
  const { article, players } = buildSampleTweetDom(doc, { tweetId: "1900000002", videos: 2 });
  const makeChrome = (id) => ({
    i18n: { getUILanguage: () => "en" },
    runtime: { id, lastError: null, sendMessage: (_p, cb) => cb({ ok: true, downloadId: 7 }) },
  });

  const inst1 = loadContentSandbox(doc, makeChrome("ext-1"));
  const id1 = doc.documentElement.dataset.xmvdlInstance;
  assert.equal(doc.querySelectorAll(".xmvdl-overlay").length, 2);

  // Reinject Instance 2 on the exact same DOM
  const inst2 = loadContentSandbox(doc, makeChrome("ext-2"));
  const id2 = doc.documentElement.dataset.xmvdlInstance;
  assert.notEqual(id1, id2);
  assert.equal(doc.querySelectorAll(".xmvdl-overlay").length, 2, "must have strictly 1 overlay per player after reinjection");
  assert.equal(article.querySelectorAll(".xmvdl-shot-btn").length, 1, "must have strictly 1 shot button");
  assert.equal(article.querySelectorAll(".xmvdl-action-btn").length, 1, "must have strictly 1 action button");
  for (const el of doc.querySelectorAll(".xmvdl-overlay, .xmvdl-shot-btn, .xmvdl-action-btn")) {
    assert.equal(el.dataset.xmvdlInstance, id2, "all buttons must belong to fresh instance 2");
  }

  // Old observer firing triggers teardown of Instance 1 without touching Instance 2's DOM
  inst1.observers[0].trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(inst1.observers[0].disconnected, true);
  assert.equal(doc.querySelectorAll(".xmvdl-overlay").length, 2, "Instance 1 teardown must not delete Instance 2 UI");

  inst1.cleanup();
  inst2.cleanup();
});

// =========================================================================
// 2. PROPERTY-BASED FUZZING: GRAPHQL PAYLOADS, BITRATE SORTING, URLS, DOM
// =========================================================================

test("Property fuzz (500 GraphQL payloads): inject_main.js never crashes, selects max MP4 bitrate, rejects m3u8 & prototype-pollution IDs", async () => {
  const rng = mulberry32(0xdeadbeef);
  const harness = loadInjectMainSandbox();
  harness.runInject();

  // Access internal collectFromPayload via fetch hook AND direct JSON responses
  const weirdIds = [
    "1900001", "1900002", "toString", "constructor", "valueOf", "hasOwnProperty", "__proto__", "0", "", null,
  ];
  const weirdBitrates = [0, -100, NaN, Infinity, -Infinity, null, undefined, "2176000", "bad", 432000, 832000, 2176000, 10368000];
  const weirdMediaTypes = ["video", "animated_gif", "photo", "unknown", null];

  function genVariant() {
    const kind = Math.floor(rng() * 6);
    if (kind === 0) return null;
    if (kind === 1) {
      // HLS trap URL containing ".mp4.m3u8"
      return {
        content_type: "application/x-mpegURL",
        bitrate: 99999999,
        url: "https://video.twimg.com/ext_tw_video/1/pl/master.mp4.m3u8?variant_version=1",
      };
    }
    if (kind === 2) {
      // Non-string URL trap
      return { content_type: "video/mp4", bitrate: 5000000, url: { bad: true } };
    }
    if (kind === 3) {
      // Valid MP4 with content_type
      const br = pick(rng, weirdBitrates);
      const dims = pick(rng, ["640x360", "1280x720", "1920x1080", "480x480"]);
      return {
        content_type: "video/mp4",
        bitrate: br,
        url: `https://video.twimg.com/ext_tw_video/1/vid/${dims}/clip_${Math.floor(rng() * 1000)}.mp4?tag=12`,
      };
    }
    if (kind === 4) {
      // Untyped valid MP4
      const br = pick(rng, weirdBitrates);
      return {
        bitrate: br,
        url: `https://video.twimg.com/amplify_video/1/vid/720x1280/u_${Math.floor(rng() * 1000)}.mp4`,
      };
    }
    return { content_type: "video/webm", bitrate: 8000000, url: "https://video.twimg.com/v/clip.webm" };
  }

  function genTweetNode(depth = 0) {
    const id = pick(rng, weirdIds);
    const r = rng();
    if (r < 0.15) {
      // Missing or primitive legacy
      return { rest_id: id, legacy: pick(rng, [null, undefined, "corrupt", 42, true]) };
    }
    const mediaCount = Math.floor(rng() * 4);
    const media = [];
    for (let i = 0; i < mediaCount; i++) {
      if (rng() < 0.1) {
        media.push(null);
        continue;
      }
      const mType = pick(rng, weirdMediaTypes);
      const vCount = Math.floor(rng() * 6);
      const variants = [];
      for (let j = 0; j < vCount; j++) variants.push(genVariant());
      media.push({
        type: mType,
        media_key: `7_${i}_${Math.floor(rng() * 999)}`,
        media_url_https: pick(rng, [
          `https://pbs.twimg.com/ext_tw_video_thumb/${i}/img/a.jpg?name=large`,
          "not a url",
          null,
          12345,
        ]),
        video_info: rng() < 0.1 ? null : { duration_millis: pick(rng, [5000, NaN, -5, Infinity, null]), variants },
      });
    }

    const base = {
      __typename: "Tweet",
      rest_id: id,
      core: rng() < 0.2 ? null : { user_results: { result: { legacy: { screen_name: "user_" + Math.floor(rng() * 50) } } } },
      legacy: {
        id_str: id,
        full_text: "Fuzz tweet " + depth,
        extended_entities: rng() < 0.1 ? { media: "not-an-array" } : { media },
      },
    };
    if (depth < 2 && rng() < 0.4) {
      base.quoted_status_result = { result: genTweetNode(depth + 1) };
    }
    if (depth < 2 && rng() < 0.3) {
      base.legacy.retweeted_status_result = { result: genTweetNode(depth + 1) };
    }
    return rng() < 0.35 ? { __typename: "TweetWithVisibilityResults", tweet: base } : base;
  }

  let totalVideosChecked = 0;
  for (let trial = 0; trial < 500; trial++) {
    const payload = {
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [{ entries: [genTweetNode(0), genTweetNode(0)] }],
        },
      },
    };
    // JSON-serialize through real fetch hook (includes realistic GraphQL path)
    const jsonText = JSON.stringify(payload);
    const prevCount = harness.posted.length;
    harness.setNextFetchText(jsonText);
    await harness.windowObj.fetch("https://x.com/i/api/graphql/xyz/HomeTimeline");
    await new Promise((r) => setImmediate(r));

    for (let k = prevCount; k < harness.posted.length; k++) {
      const msg = harness.posted[k];
      assert.equal(msg.source, "X_MULTI_VIDEO_DL_V1");
      for (const entry of Object.values(msg.tweets)) {
        assert.ok(Array.isArray(entry.videos) && entry.videos.length > 0);
        for (const vid of entry.videos) {
          totalVideosChecked++;
          assert.ok(Array.isArray(vid.variants) && vid.variants.length > 0);
          assert.ok(Number.isFinite(vid.durationMs) && vid.durationMs >= 0);
          for (let i = 0; i < vid.variants.length; i++) {
            const v = vid.variants[i];
            assert.equal(typeof v.url, "string");
            assert.ok(!v.url.includes(".m3u8"), `HLS playlist leaked into variants: ${v.url}`);
            assert.ok(!v.url.includes(".webm"), `WebM leaked into variants: ${v.url}`);
            assert.ok(Number.isFinite(v.bitrate) && v.bitrate >= 0);
            if (i > 0) {
              assert.ok(
                vid.variants[i - 1].bitrate >= v.bitrate,
                `variants not sorted descending: ${vid.variants[i - 1].bitrate} < ${v.bitrate}`
              );
            }
          }
        }
      }
    }
  }
  assert.ok(totalVideosChecked > 200, `Expected substantial fuzzed video coverage, got ${totalVideosChecked}`);

  // Explicit regression check: exact max bitrate selection + sparser duplicate never clobbers richer entry
  const prevLen = harness.posted.length;
  const dupPayload = {
    entries: [
      {
        rest_id: "777777",
        legacy: {
          extended_entities: {
            media: [
              {
                type: "video",
                video_info: {
                  variants: [
                    { content_type: "application/x-mpegURL", bitrate: 99999999, url: "https://video.twimg.com/x.mp4.m3u8" },
                    { content_type: "video/mp4", bitrate: 432000, url: "https://video.twimg.com/vid/320x180/low.mp4" },
                    { content_type: "video/mp4", bitrate: 10368000, url: "https://video.twimg.com/vid/1920x1080/max.mp4" },
                    { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/vid/1280x720/mid.mp4" },
                  ],
                },
              },
            ],
          },
        },
      },
      {
        // Sparser duplicate with same tweetId
        rest_id: "777777",
        legacy: {
          extended_entities: {
            media: [
              {
                type: "video",
                video_info: {
                  variants: [{ content_type: "video/mp4", bitrate: 432000, url: "https://video.twimg.com/vid/320x180/low.mp4" }],
                },
              },
            ],
          },
        },
      },
    ],
  };
  harness.setNextFetchText(JSON.stringify(dupPayload));
  await harness.windowObj.fetch("https://x.com/i/api/graphql/xyz/TweetDetail");
  await new Promise((r) => setImmediate(r));
  const lastTweets = harness.posted[prevLen].tweets;
  assert.equal(lastTweets["777777"].videos[0].variants.length, 3);
  assert.equal(lastTweets["777777"].videos[0].variants[0].bitrate, 10368000);
  assert.equal(lastTweets["777777"].videos[0].variants[0].shortLabel, "1080p");
});

test("Property fuzz (300 FxTwitter payloads + URL normalization): background.js parseFxTweet & normalizeThumbKey never crash", () => {
  const rng = mulberry32(0x1337cafe);
  const bg = loadBackgroundSandbox();
  const { parseFxTweet, normalizeThumbKey } = bg.ctx;

  // Url normalization invariants
  const sameThumbVariants = [
    "https://pbs.twimg.com/ext_tw_video_thumb/12345/pu/img/AbCdEf.jpg?name=small",
    "https://PBS.TWIMG.COM/ext_tw_video_thumb/12345/pu/img/AbCdEf.JPG?format=jpg&name=4096x4096",
    "https://pbs.twimg.com/ext_tw_video_thumb/12345/pu/img/AbCdEf.webp#frag",
    "  https://pbs.twimg.com/ext_tw_video_thumb/12345/pu/img/AbCdEf.png  ",
  ];
  const expectedKey = "pbs.twimg.com/ext_tw_video_thumb/12345/pu/img/abcdef";
  for (const u of sameThumbVariants) {
    assert.equal(normalizeThumbKey(u), expectedKey);
  }
  const malformedUrls = [null, undefined, 123, {}, "", "   ", "http://[::1", "://bad", "pbs.twimg.com/x/y.jpg?a=1#b"];
  for (const u of malformedUrls) {
    const out = normalizeThumbKey(u);
    assert.equal(typeof out, "string");
    assert.ok(!out.includes("?") && !out.includes("#"));
  }

  // Fuzz parseFxTweet
  for (let i = 0; i < 300; i++) {
    const payload =
      rng() < 0.1
        ? pick(rng, [null, undefined, "str", 42])
        : {
            id: pick(rng, ["12345", 67890, null, "toString"]),
            author: rng() < 0.2 ? null : { screen_name: "bob" },
            media:
              rng() < 0.15
                ? null
                : {
                    videos: [
                      null,
                      "bad",
                      {
                        type: pick(rng, ["video", "gif"]),
                        duration: pick(rng, [12.3, NaN, Infinity, -1, null]),
                        thumbnail_url: pick(rng, ["https://pbs.twimg.com/t.jpg?x=1", null, 99]),
                        url: pick(rng, ["https://video.twimg.com/fallback.mp4", null, 123]),
                        formats: [
                          null,
                          { container: "m3u8", bitrate: 9999999, url: "https://video.twimg.com/a.mp4.m3u8" },
                          { container: "mp4", bitrate: pick(rng, [NaN, Infinity, -5, 500000, 2176000]), url: "https://video.twimg.com/vid/720x1280/b.mp4" },
                          { container: "mp4", bitrate: 432000, url: { broken: 1 } },
                        ],
                      },
                    ],
                  },
          };

    const res = parseFxTweet(payload);
    if (res) {
      for (const v of res.videos) {
        assert.ok(v.variants.length > 0);
        assert.ok(Number.isFinite(v.durationMs) && v.durationMs >= 0);
        for (let j = 0; j < v.variants.length; j++) {
          assert.equal(typeof v.variants[j].url, "string");
          assert.ok(!v.variants[j].url.includes(".m3u8"));
          assert.ok(Number.isFinite(v.variants[j].bitrate) && v.variants[j].bitrate >= 0);
          if (j > 0) assert.ok(v.variants[j - 1].bitrate >= v.variants[j].bitrate);
        }
      }
    }
  }
});

test("Duplicate DOM mutation burst produces strictly 1 button per player/article", async () => {
  const doc = createFakeDom();
  const { article, players } = buildSampleTweetDom(doc, { tweetId: "1900000099", videos: 4 });
  const chromeMock = {
    i18n: { getUILanguage: () => "en" },
    runtime: { id: "ext-dom", lastError: null, sendMessage: (_p, cb) => cb({ ok: true }) },
  };
  const inst = loadContentSandbox(doc, chromeMock);

  for (let i = 0; i < 60; i++) {
    inst.observers[0].trigger();
  }
  await new Promise((r) => setTimeout(r, 30));

  for (const p of players) {
    assert.equal(p.querySelectorAll(":scope > .xmvdl-overlay").length, 1);
  }
  assert.equal(article.querySelectorAll(".xmvdl-shot-btn").length, 1);
  assert.equal(article.querySelectorAll(".xmvdl-action-btn").length, 1);
  inst.cleanup();
});

test("UX polish: instant press feedback, inline busy/size/checkmark states, and 1-click retry on error", async () => {
  const doc = createFakeDom();
  const { article, players } = buildSampleTweetDom(doc, { tweetId: "1900000123", videos: 1 });
  let downloadCalls = 0;
  let pendingDownloadCb = null;
  let shouldFailNext = true;

  const chromeMock = {
    i18n: { getUILanguage: () => "en" },
    runtime: {
      id: "ext-ux",
      lastError: null,
      sendMessage: (payload, cb) => {
        if (payload.type === "DOWNLOAD_VIDEO") {
          downloadCalls++;
          pendingDownloadCb = cb;
          return;
        }
        if (payload.type === "CAPTURE_VISIBLE_TAB") {
          cb({ ok: false, error: "tab throttled" });
          return;
        }
        cb({ ok: true });
      },
    },
  };

  const inst = loadContentSandbox(doc, chromeMock);
  // Seed video with bitrate + duration so inline byte estimate renders
  inst.windowObj.dispatchMessage({
    source: "X_MULTI_VIDEO_DL_V1",
    tweets: {
      "1900000123": {
        tweetId: "1900000123",
        screenName: "alice",
        videos: [
          {
            tweetId: "1900000123",
            screenName: "alice",
            durationMs: 10000,
            thumbKey: "pbs.twimg.com/ext_tw_video_thumb/1900000123_0/pu/img/thumb_0",
            variants: [{ url: "https://video.twimg.com/v/720x1280/a.mp4", bitrate: 1600000, label: "720p", shortLabel: "720p" }],
          },
        ],
      },
    },
  });

  const dlBtn = players[0].querySelector(".xmvdl-btn");
  const overlay = players[0].querySelector(".xmvdl-overlay");
  assert.ok(dlBtn && overlay);

  // Instant <16ms press feedback + busy spinner synchronously on click
  const p1 = dlBtn.dispatch("click");
  assert.equal(dlBtn.classList.contains("xmvdl-pressed"), true, "click must apply instant tactile press class");
  assert.equal(dlBtn.dataset.xmvdlState, "busy", "button must enter busy state synchronously");
  assert.equal(overlay.classList.contains("xmvdl-active"), true, "overlay stays visible while active");
  await new Promise((r) => setImmediate(r));
  assert.equal(downloadCalls, 1);
  assert.equal(dlBtn.dataset.xmvdlLabel, "720p", "busy state must show honest quality label instead of inflated bitrate*duration guess");

  // Simulate download error -> 1-click Retry state
  pendingDownloadCb({ ok: false, error: "Network fail" });
  await p1;
  assert.equal(dlBtn.dataset.xmvdlState, "err", "failed download must transition button to retry error state");
  assert.equal(dlBtn.classList.contains("xmvdl-state-err"), true);
  assert.ok(dlBtn.innerHTML.includes("Retry"));

  // 1-click retry succeeds -> crisp checkmark done state with REAL Content-Length bytes (2.8MB)
  shouldFailNext = false;
  pendingDownloadCb = null;
  const p2 = dlBtn.dispatch("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(downloadCalls, 2, "1-click retry must re-dispatch DOWNLOAD_VIDEO");
  pendingDownloadCb({ ok: !shouldFailNext, downloadId: 99, bytes: 2936013 });
  await p2;
  assert.equal(dlBtn.dataset.xmvdlState, "done", "successful retry must transition to checkmark done state");
  assert.equal(dlBtn.classList.contains("xmvdl-state-done"), true);
  assert.equal(dlBtn.dataset.xmvdlLabel, "2.8MB", "done state must show real Content-Length MB");

  // Screenshot button error enters 1-click Retry state cleanly
  const shotBtn = article.querySelector(".xmvdl-shot-btn");
  assert.ok(shotBtn);
  // Provide minimal canvas stub for screenshot failure path
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({ fillRect() {}, drawImage() {} });
    }
    return el;
  };
  await shotBtn.dispatch("click");
  assert.equal(shotBtn.dataset.xmvdlState, "err", "failed screenshot must enter 1-click retry state");
  assert.equal(shotBtn.classList.contains("xmvdl-state-err"), true);

  inst.cleanup();
});

test("XDS 2026 DOM + Relay media_entities2: injects buttons with zero data-testid & resolves quoted video", async () => {
  // 1. Relay media_entities2 extraction on api.x.com/graphql
  const harness = loadInjectMainSandbox();
  harness.runInject();
  const relayPayload = {
    data: {
      tweet_result: {
        result: {
          __typename: "Tweet",
          rest_id: "2131208282878664845",
          core: { user_results: { result: { core: { screen_name: "DrewPavlou" } } } },
          details: { full_text: "Patriot", created_at_ms: 1796954625000 },
          legacy: { entities: {}, lang: "en" },
          media_entities2: [],
          quoted_tweet_results: {
            result: {
              __typename: "Tweet",
              rest_id: "2131147390774296615",
              core: { user_results: { result: { core: { screen_name: "Acyn" } } } },
              details: { full_text: "Quoted video post", created_at_ms: 1796940107000 },
              legacy: { entities: { media: [{ expanded_url: "https://x.com/Acyn/status/2131147390774296615/video/1" }] } },
              media_entities2: [
                {
                  id_str: "2131147363607863296",
                  type: "video",
                  media_url_https: "https://pbs.twimg.com/amplify_video_thumb/2131147363607863296/img/ORNaNPbGttCG33Xg.jpg",
                  video_info: {
                    duration_millis: 18551,
                    variants: [
                      { content_type: "application/x-mpegURL", url: "https://video.twimg.com/a.m3u8" },
                      { bitrate: 832000, content_type: "video/mp4", url: "https://video.twimg.com/vid/640x360/mid.mp4" },
                      { bitrate: 2176000, content_type: "video/mp4", url: "https://video.twimg.com/vid/1280x720/hi.mp4" },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    },
  };
  harness.setNextFetchText(JSON.stringify(relayPayload));
  await harness.windowObj.fetch("https://api.x.com/graphql/abc123/HomeTimeline");
  await new Promise((r) => setImmediate(r));
  assert.ok(harness.posted.length >= 1, "api.x.com/graphql media_entities2 payload must emit");
  const qEntry = harness.posted[harness.posted.length - 1].tweets["2131147390774296615"];
  assert.ok(qEntry, "quoted tweet video must be indexed by rest_id");
  assert.equal(qEntry.screenName, "Acyn");
  assert.equal(qEntry.videos[0].variants[0].bitrate, 2176000);

  // 2. XDS DOM (zero data-testid, outer wrapper role="link", quote frame with video, data-engagement-action bar)
  const doc = createFakeDom();
  const li = doc.createElement("li");
  const outerWrap = doc.createElement("div");
  outerWrap.setAttribute("role", "link");
  outerWrap.setAttribute("data-href", "/DrewPavlou/status/2131208282878664845");
  const article = doc.createElement("article");
  article.className = "flex flex-col gap-1";

  const quoteFrame = doc.createElement("div");
  quoteFrame.setAttribute("role", "link");
  quoteFrame.setAttribute("data-slot", "embedded-tweet-frame");
  quoteFrame.setAttribute("data-href", "/Acyn/status/2131147390774296615");
  const innerArt = doc.createElement("article");
  const videoGroup = doc.createElement("div");
  videoGroup.setAttribute("role", "group");
  videoGroup.setAttribute("aria-label", "Video");
  videoGroup.setAttribute("data-press-control", "");
  const videoEl = doc.createElement("video");
  videoEl.poster = "https://pbs.twimg.com/amplify_video_thumb/2131147363607863296/img/ORNaNPbGttCG33Xg?format=jpg&name=medium";
  videoGroup.appendChild(videoEl);
  innerArt.appendChild(videoGroup);
  quoteFrame.appendChild(innerArt);
  article.appendChild(quoteFrame);

  const actionGroup = doc.createElement("div");
  actionGroup.setAttribute("role", "group");
  const replyWrap = doc.createElement("div");
  replyWrap.setAttribute("data-engagement-action", "reply");
  actionGroup.appendChild(replyWrap);
  const bmWrap = doc.createElement("div");
  bmWrap.setAttribute("data-engagement-action", "bookmark");
  actionGroup.appendChild(bmWrap);
  article.appendChild(actionGroup);

  outerWrap.appendChild(article);
  li.appendChild(outerWrap);
  doc.body.appendChild(li);

  let lastDl = null;
  const chromeMock = {
    i18n: { getUILanguage: () => "en" },
    runtime: {
      id: "ext-xds",
      lastError: null,
      sendMessage: (p, cb) => {
        if (p.type === "DOWNLOAD_VIDEO") lastDl = p;
        cb({ ok: true, downloadId: 7 });
      },
    },
  };
  const inst = loadContentSandbox(doc, chromeMock);
  // Feed Relay payload into content script
  inst.windowObj.dispatchMessage({ source: "X_MULTI_VIDEO_DL_V1", tweets: harness.posted[harness.posted.length - 1].tweets });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(videoGroup.querySelectorAll(":scope > .xmvdl-overlay").length, 1, "XDS video player must get 1 overlay");
  assert.equal(actionGroup.querySelectorAll(".xmvdl-shot-btn").length, 1, "XDS action bar must get 1 shot button");
  assert.equal(actionGroup.querySelectorAll(".xmvdl-action-btn").length, 1, "XDS action bar must get 1 dl button");
  assert.equal(videoGroup.querySelectorAll(".xmvdl-shot-btn").length, 0, "video group must never receive shot button");

  // Click overlay download -> downloads quoted video at max bitrate
  await videoGroup.querySelector(".xmvdl-btn").dispatch("click");
  assert.ok(lastDl && lastDl.url === "https://video.twimg.com/vid/1280x720/hi.mp4", "must download quoted XDS video");
  inst.cleanup();
});

test("XDS screenshot: trims embedded reply composer below action bar and hides sticky XDS tab bar", async () => {
  const doc = createFakeDom();

  // Sticky XDS tab bar OUTSIDE <main> ("For you / Following / ...")
  const stickyHdr = doc.createElement("div");
  stickyHdr.className = "sticky top-0 z-20 x-page-header";
  stickyHdr.style.position = "sticky";
  stickyHdr.getBoundingClientRect = () => ({ left: 260, top: 0, right: 860, bottom: 53, width: 600, height: 53 });
  const tabList = doc.createElement("div");
  tabList.setAttribute("role", "tablist");
  stickyHdr.appendChild(tabList);
  doc.body.appendChild(stickyHdr);

  // Focal XDS tweet <article> that extends 140px past action bar (embedded Relevant + Post your reply)
  const main = doc.createElement("main");
  const article = doc.createElement("article");
  article.getBoundingClientRect = () => ({ left: 260, top: 60, right: 860, bottom: 520, width: 600, height: 460 });

  const actionGroup = doc.createElement("div");
  actionGroup.setAttribute("role", "group");
  actionGroup.getBoundingClientRect = () => ({ left: 260, top: 340, right: 860, bottom: 376, width: 600, height: 36 });
  const replyWrap = doc.createElement("div");
  replyWrap.setAttribute("data-engagement-action", "reply");
  actionGroup.appendChild(replyWrap);
  article.appendChild(actionGroup);

  const replyComposer = doc.createElement("div");
  replyComposer.textContent = "Relevant · View quotes · Post your reply";
  article.appendChild(replyComposer);

  main.appendChild(article);
  doc.body.appendChild(main);

  let stickyHiddenDuringCapture = false;
  let capturedCanvasH = 0;
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({
        fillRect() {},
        drawImage() {},
      });
      el.toBlob = (cb) => {
        capturedCanvasH = el.height;
        cb({ size: 4096 });
      };
      el.toDataURL = () => "data:image/png;base64,AA==";
    }
    return el;
  };

  const chromeMock = {
    i18n: { getUILanguage: () => "en" },
    runtime: {
      id: "ext-shot-xds",
      lastError: null,
      sendMessage: (p, cb) => {
        if (p.type === "CAPTURE_VISIBLE_TAB") {
          stickyHiddenDuringCapture =
            stickyHdr.style.visibility === "hidden" && stickyHdr.style.opacity === "0";
          cb({ ok: true, dataUrl: "data:image/png;base64,AA==" });
          return;
        }
        cb({ ok: true });
      },
    },
  };

  const inst = loadContentSandbox(doc, chromeMock);
  inst.sandbox.Image = class FakeImage {
    set src(_v) {
      this.naturalWidth = 1280;
      this.naturalHeight = 900;
      setImmediate(() => this.onload && this.onload());
    }
  };
  inst.sandbox.ClipboardItem = class FakeClipboardItem {
    constructor(map) { this.map = map; }
  };
  inst.windowObj.scrollY = 0;
  inst.windowObj.scrollX = 0;
  inst.windowObj.scrollTo = () => {};
  inst.windowObj.devicePixelRatio = 1;
  inst.windowObj.getComputedStyle = (el) => ({
    position: el.style?.position || "static",
    backgroundColor: "#000000",
    borderLeftWidth: "0",
    borderRightWidth: "0",
  });

  const shotBtn = actionGroup.querySelector(".xmvdl-shot-btn");
  assert.ok(shotBtn);
  await shotBtn.dispatch("click");

  assert.equal(stickyHiddenDuringCapture, true, "sticky XDS tab bar must be hidden during captureVisibleTab");
  assert.equal(stickyHdr.style.visibility, "", "sticky XDS tab bar visibility must be restored after capture");
  assert.equal(stickyHdr.style.opacity, "", "sticky XDS tab bar opacity must be restored after capture");
  // Expected height: (actionGroup.bottom + 12 - article.top) + padCss*2 = (376 + 12 - 60) + 28 = 356px
  // Without clamp it would be (520 - 60) + 28 = 488px (including reply composer!)
  assert.equal(capturedCanvasH, 356, `canvas must trim below action bar (expected 356, got ${capturedCanvasH})`);

  inst.cleanup();
});

test("XDS thread detection & virtualizer drift: never merges unrelated next tweet and tracks live Y under scroll jump", async () => {
  const doc = createFakeDom();
  const main = doc.createElement("main");
  const ul = doc.createElement("ul");
  main.appendChild(ul);
  doc.body.appendChild(main);

  // Build 3 consecutive tweets:
  // T1 (top of thread, has downward connector under avatar)
  // T2 (end of thread, has ONLY upward connector, NO downward connector)
  // T3 (unrelated next tweet in feed — even has a spurious 2px line above its avatar!)
  let virtualShift = 0; // simulates XDS virtualizer shifting all rects by +800px on first scroll!
  const makeTweet = (id, topDoc, height, { hasDownLine = false, hasUpLine = false }) => {
    const li = doc.createElement("li");
    const art = doc.createElement("article");
    const getTop = () => topDoc + virtualShift - winScrollY;
    art.getBoundingClientRect = () => ({ left: 260, top: getTop(), right: 860, bottom: getTop() + height, width: 600, height });

    const av = doc.createElement("div");
    av.setAttribute("data-post-avatar", "true");
    av.getBoundingClientRect = () => ({ left: 272, top: getTop() + 12, right: 312, bottom: getTop() + 52, width: 40, height: 40 });
    art.appendChild(av);

    if (hasDownLine) {
      const line = doc.createElement("div");
      line.style.backgroundColor = "rgb(51, 54, 57)";
      line.getBoundingClientRect = () => ({ left: 291, top: getTop() + 54, right: 293, bottom: getTop() + height, width: 2, height: height - 54 });
      art.appendChild(line);
    }
    if (hasUpLine) {
      const line = doc.createElement("div");
      line.style.backgroundColor = "rgb(51, 54, 57)";
      line.getBoundingClientRect = () => ({ left: 291, top: getTop(), right: 293, bottom: getTop() + 12, width: 2, height: 12 });
      art.appendChild(line);
    }

    const bar = doc.createElement("div");
    bar.setAttribute("role", "group");
    bar.getBoundingClientRect = () => ({ left: 260, top: getTop() + height - 32, right: 860, bottom: getTop() + height - 4, width: 600, height: 28 });
    const rep = doc.createElement("div");
    rep.setAttribute("data-engagement-action", "reply");
    bar.appendChild(rep);
    art.appendChild(bar);

    const a = doc.createElement("a");
    a.setAttribute("href", `/author/status/${id}`);
    art.appendChild(a);
    li.appendChild(art);
    ul.appendChild(li);
    return { art, bar };
  };

  let winScrollY = 1800; // User is scrolled down looking at T1+T2 (T1=2000..2550, T2=2550..3100 => 1100px tall > 900px viewport)
  const t1 = makeTweet("1001", 2000, 550, { hasDownLine: true });
  const t2 = makeTweet("1002", 2550, 550, { hasUpLine: true, hasDownLine: false });
  const t3 = makeTweet("1003", 3100, 500, { hasUpLine: true, hasDownLine: false }); // unrelated tweet with spurious up-line!

  const drawCalls = [];
  let capturedH = 0;
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({
        fillRect() {},
        drawImage(_img, sx, sy, sw, sh, dx, dy, dw, dh) {
          drawCalls.push({ sx, sy, sw, sh, dx, dy, dw, dh, t1LiveTop: t1.art.getBoundingClientRect().top, winScrollY });
        },
      });
      el.toBlob = (cb) => {
        capturedH = el.height;
        cb({ size: 8192 });
      };
      el.toDataURL = () => "data:image/png;base64,AA==";
    }
    return el;
  };

  const chromeMock = {
    i18n: { getUILanguage: () => "en" },
    runtime: {
      id: "ext-thread-drift",
      lastError: null,
      sendMessage: (p, cb) => {
        if (p.type === "CAPTURE_VISIBLE_TAB") {
          cb({ ok: true, dataUrl: "data:image/png;base64,AA==" });
          return;
        }
        cb({ ok: true });
      },
    },
  };

  const inst = loadContentSandbox(doc, chromeMock);
  inst.sandbox.Image = class FakeImage {
    set src(_v) {
      this.naturalWidth = 1280;
      this.naturalHeight = 900;
      setImmediate(() => this.onload && this.onload());
    }
  };
  inst.sandbox.ClipboardItem = class FakeClipboardItem {
    constructor(map) { this.map = map; }
  };
  inst.windowObj.innerWidth = 1280;
  inst.windowObj.innerHeight = 900;
  inst.windowObj.devicePixelRatio = 1;
  Object.defineProperty(inst.windowObj, "scrollY", { get: () => winScrollY, set: (v) => { winScrollY = v; } });
  let scrollCalls = 0;
  inst.windowObj.scrollTo = ({ top }) => {
    scrollCalls++;
    winScrollY = top;
    // Simulate XDS virtualizer shifting feed items by +800px on first scroll!
    if (scrollCalls === 1) virtualShift = 800;
  };
  inst.windowObj.getComputedStyle = (el) => ({
    position: el.style?.position || "static",
    backgroundColor: el.style?.backgroundColor || "transparent",
    borderLeftWidth: "0",
    borderRightWidth: "0",
  });

  // Click shot on T1 -> opens thread menu with STRICTLY 2 tweets (NOT 3!)
  await t1.bar.querySelector(".xmvdl-shot-btn").dispatch("click");
  const menu = doc.querySelector(".xmvdl-menu");
  assert.ok(menu, "thread screenshot menu must open for 2-tweet thread");
  const menuTitle = menu.querySelector(".xmvdl-menu-title")?.textContent || "";
  assert.ok(menuTitle.includes("2"), `thread menu must detect strictly 2 tweets (got: ${menuTitle})`);
  assert.ok(!menuTitle.includes("3"), "unrelated T3 below must NEVER be merged into thread");

  // Click "Full thread (2)" -> must recover from +800px virtualizer drift and crop LIVE T1 position (~10px)
  const fullBtn = menu.querySelector(".xmvdl-menu-primary");
  assert.ok(fullBtn);
  fullBtn.dispatch("click");
  await new Promise((r) => setTimeout(r, 80));

  assert.ok(drawCalls.length >= 2, "1100px thread in 900px viewport should stitch 2 slices");
  assert.ok(
    Math.abs(drawCalls[0].t1LiveTop - 10) <= 25,
    `drift correction must scroll to LIVE T1 top (~10px), got ${drawCalls[0].t1LiveTop}`
  );
  // Total height = 1100px (T1+T2 only) + 28px padding = 1128px (NOT 1628px with T3!)
  assert.equal(capturedH, 1128, `captured height must match T1+T2 only (1128), got ${capturedH}`);
  assert.ok(t3.art, "T3 exists as unrelated neighbor");

  inst.cleanup();
});
