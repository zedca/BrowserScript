// ==UserScript==
// @name         SeedHub Pan Link
// @version      1.5.1
// @description  把转存页二维码里的网盘链接解析成可直接点击的按钮（支持多站点扩展）
// @author       You
// @match        *://www.seedhub.cc/link_start/*
// @match        *://seedhub.cc/link_start/*
// @match        *://www.seedhub.cc/movies/*
// @match        *://seedhub.cc/movies/*
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @connect      raw.githubusercontent.com
// @connect      github.com
// @connect      cdn.jsdelivr.net
// @connect      purge.jsdelivr.net
// @connect      drive-pc.quark.cn
// @run-at       document-idle
// @noframes
// @namespace    https://github.com/zedca/BrowserScript/
// @downloadURL  https://github.com/zedca/BrowserScript/raw/main/seedhub_pan_link.user.js
// @updateURL    https://github.com/zedca/BrowserScript/raw/main/seedhub_pan_link.user.js
// ==/UserScript==

/*
 * 多站点结构说明
 *
 * 新增一个网站只需要两步：
 *   1. 脚本头部的 @match 加上该站点的 URL 规则（否则脚本不会被注入）
 *   2. 在下面的 SITES 数组里加一个站点配置
 *
 * 站点配置字段：
 *   id            唯一标识（日志里用来区分）
 *   name          显示名称
 *   test(url)     当前 URL 是否由这个配置处理（必填）
 *   anchor(doc)   按钮插入位置的元素（必填）
 *   link(doc)     从页面解析网盘链接（必填）
 *   label         按钮文字，默认「🔗 直接打开网盘链接」
 *   watch         需要延迟轮询时，等待的元素选择器，默认同 anchor
 *   run()         自定义初始化（如资源列表页批量检测）；设置后不走单独的按钮逻辑
 */

(function () {
  "use strict";

  const LOG = "[SeedHub Pan Link]";

  const BTN_ID = "seedhub-pan-link-btn";

  const STATUS_ID = "seedhub-pan-link-status";

  const LIST_STATUS_CLASS = "seedhub-pan-list-status";

  const LIST_TOOLS_CLASS = "seedhub-pan-item-tools";

  const LIST_BATCH_BAR_ID = "seedhub-pan-batch-bar";

  const LIST_BATCH_BTN_ID = "seedhub-pan-batch-btn";

  const LIST_BATCH_SIZE = 5;

  const DEFAULT_LABEL = "🔗 直接打开网盘链接";

  function log(...args) {
    try {
      console.debug(LOG, ...args);
    } catch (e) {
      /* 忽略 */
    }
  }

  /************************************************
   * 站点配置
   ************************************************/

  function isSeedhub(url) {
    return /(^|\.)seedhub\.cc$/i.test(url.hostname);
  }

  const SITES = [
    {
      id: "seedhub",
      name: "SeedHub 转存页",
      test: (url) =>
        isSeedhub(url) && url.pathname.startsWith("/link_start"),
      anchor: (doc) =>
        doc.querySelector(".mobile-pan") || doc.querySelector(".direct-pan"),
      link: (doc) => {
        // 二维码就是由内联脚本里的 `var panLink = "..."` 生成的
        if (typeof window.panLink === "string" && window.panLink) {
          return window.panLink;
        }
        for (const s of doc.scripts) {
          const m = /var\s+panLink\s*=\s*["']([^"']+)["']/.exec(
            s.textContent || "",
          );
          if (m) return m[1];
        }
        return "";
      },
    },
    {
      id: "seedhub-movies",
      name: "SeedHub 资源页",
      test: (url) => isSeedhub(url) && url.pathname.startsWith("/movies/"),
      // 资源列表：给每个可检测的网盘链接加状态标记
      run: initMoviesPanList,
    },
  ];

  function findSite(url) {
    return SITES.find((site) => {
      try {
        return site.test(url);
      } catch (e) {
        log("站点匹配失败:", site.id, e);
        return false;
      }
    });
  }

  /************************************************
   * 按钮
   ************************************************/

  function buildButton(url, label) {
    const a = document.createElement("a");
    a.id = BTN_ID;
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = label || DEFAULT_LABEL;
    a.title = url;
    // 样式与页面上的「⛶ 手机扫码转存」(.mobile-pan) 保持一致
    a.style.cssText = [
      "display:inline-block",
      "margin:0 14px 0 0",
      "padding:0.36em 1em",
      "border-radius:2em",
      "background:rgb(66,185,131)",
      "color:#fff",
      "font-size:16px",
      "font-weight:600",
      "line-height:1.7",
      "text-align:center",
      "text-decoration:none",
      "cursor:pointer",
      "transition:0.15s",
      "vertical-align:baseline",
    ].join(";");
    a.addEventListener(
      "mouseenter",
      () => (a.style.background = "rgba(66,185,131,0.8)"),
    );
    a.addEventListener(
      "mouseleave",
      () => (a.style.background = "rgb(66,185,131)"),
    );
    return a;
  }

  /************************************************
   * 链接状态检测
   ************************************************/

  // 不同网盘的检测方式；以后支持新网盘时往这里加一项即可
  const CHECKERS = [
    {
      id: "quark",
      test: (url) => /(^|\.)pan\.quark\.cn$/i.test(url.hostname),
      check: checkQuarkLink,
    },
  ];

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  // 夸克网盘：POST sharepage/token，code === 0 才是有效分享
  function checkQuarkLink(url) {
    const m = /\/s\/([A-Za-z0-9]+)/.exec(url.pathname);
    if (!m) return Promise.resolve({ state: "unknown", message: "无法解析分享 ID" });

    const pwdId = m[1];
    const passcode =
      url.searchParams.get("pwd") || url.searchParams.get("passcode") || "";

    return new Promise((resolve) => {
      if (typeof GM_xmlhttpRequest !== "function") {
        resolve({ state: "unknown", message: "缺少 GM_xmlhttpRequest，无法检测" });
        return;
      }

      GM_xmlhttpRequest({
        method: "POST",
        url: "https://drive-pc.quark.cn/1/clouddrive/share/sharepage/token?pr=ucpro&fr=pc&uc_param_str=",
        headers: { "Content-Type": "application/json" },
        data: JSON.stringify({ pwd_id: pwdId, passcode }),
        timeout: 10000,
        onload: (res) => {
          const json = parseJson(res.responseText);
          if (!json) {
            resolve({ state: "unknown", message: `响应异常（HTTP ${res.status}）` });
            return;
          }

          if (res.status >= 200 && res.status < 300 && json.code === 0) {
            const data = json.data || {};
            if (data.expired_at && data.expired_at < Date.now()) {
              resolve({ state: "invalid", message: "分享已过期" });
              return;
            }
            resolve({
              state: "valid",
              message: data.title ? `分享有效：${data.title}` : "分享有效",
            });
            return;
          }

          const msg = String(json.message || "");
          if (
            [41004, 41006, 41008, 41011, 41012].includes(json.code) ||
            /不存在|失效|取消|过期|删除|违规|封禁/.test(msg)
          ) {
            resolve({ state: "invalid", message: msg || "分享已失效" });
            return;
          }

          if (/提取码|密码/.test(msg)) {
            resolve({ state: "unknown", message: "需要提取码" });
            return;
          }

          resolve({ state: "unknown", message: msg || `HTTP ${res.status}` });
        },
        onerror: () => resolve({ state: "unknown", message: "网络错误" }),
        ontimeout: () => resolve({ state: "unknown", message: "检测超时" }),
      });
    });
  }

  const STATUS_TEXT = {
    idle: { text: "— 未检测", color: "#666", bg: "rgba(0,0,0,.06)" },
    queued: { text: "⏳ 排队中", color: "#555", bg: "rgba(0,0,0,.08)" },
    checking: { text: "⏳ 检测中…", color: "#666", bg: "rgba(0,0,0,.08)" },
    valid: { text: "✅ 链接有效", color: "#1a7f37", bg: "rgba(26,127,55,.12)" },
    invalid: { text: "❌ 链接已失效", color: "#c62828", bg: "rgba(198,40,40,.12)" },
    unknown: { text: "⚠️ 无法验证", color: "#8a6d00", bg: "rgba(138,109,0,.12)" },
  };

  function buildStatus() {
    const span = document.createElement("span");
    span.id = STATUS_ID;
    span.style.cssText = [
      "display:inline-block",
      "margin-right:14px",
      "padding:0.2em 0.8em",
      "border-radius:2em",
      "font-size:13px",
      "font-weight:600",
      "line-height:1.7",
      "vertical-align:baseline",
      "white-space:nowrap",
    ].join(";");
    setStatus(span, "checking");
    return span;
  }

  function setStatus(el, state, message) {
    const conf = STATUS_TEXT[state] || STATUS_TEXT.unknown;
    el.textContent = conf.text;
    el.style.color = conf.color;
    el.style.background = conf.bg;
    el.title = message || "";
  }

  async function verifyLink(url, statusEl) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      setStatus(statusEl, "unknown", "链接格式错误");
      return;
    }

    const checker = CHECKERS.find((c) => c.test(parsed));
    if (!checker) {
      setStatus(statusEl, "unknown", "暂不支持检测该网盘");
      return;
    }

    let result;
    try {
      result = await checker.check(parsed);
    } catch (e) {
      log("链接检测失败:", e);
      result = { state: "unknown", message: "检测出错" };
    }

    if (statusEl.isConnected) setStatus(statusEl, result.state, result.message);
    log("链接检测结果:", checker.id, result);
  }

  /************************************************
   * 资源列表页（movies）批量检测
   ************************************************/

  const LIST_CACHE_KEY = "seedhub_pan_status_cache_v1";

  const LIST_CACHE_TTL = 30 * 60 * 1000;

  // SeedHub 对 link_start 请求有限流（约 10 次/10 秒），串行并留足间隔，
  // 遇到 429 时整体冷却一段时间再重试
  const LIST_REQUEST_GAP = 1500;

  const LIST_RATE_LIMIT_COOLDOWN = 12000;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  let lastPanRequestAt = 0;

  let panRateLimitUntil = 0;

  async function throttlePanRequest() {
    const readyAt = Math.max(
      lastPanRequestAt + LIST_REQUEST_GAP,
      panRateLimitUntil,
    );
    const wait = readyAt - Date.now();
    if (wait > 0) await sleep(wait);
    lastPanRequestAt = Date.now();
  }

  function loadStatusCache() {
    try {
      const raw = localStorage.getItem(LIST_CACHE_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function saveStatusCache(cache) {
    try {
      const now = Date.now();
      const keys = Object.keys(cache);
      // 清理过期项，避免缓存无限增长
      for (const k of keys) {
        if (!cache[k] || now - cache[k].at > LIST_CACHE_TTL) delete cache[k];
      }
      localStorage.setItem(LIST_CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
      log("保存检测缓存失败:", e);
    }
  }

  function buildListStatus() {
    const span = document.createElement("span");
    span.className = LIST_STATUS_CLASS;
    span.dataset.state = "checking";
    span.style.cssText = [
      "display:inline-block",
      "margin-left:8px",
      "padding:0 0.6em",
      "border-radius:2em",
      "font-size:12px",
      "font-weight:600",
      "line-height:1.8",
      "vertical-align:middle",
      "white-space:nowrap",
    ].join(";");
    setStatus(span, "checking");
    return span;
  }

  // 请求 link_start 页面，解析出真正的网盘链接（panLink）
  async function resolvePanUrl(href, attempt = 0) {
    await throttlePanRequest();
    const res = await fetch(href, {
      credentials: "include",
      cache: "no-store",
    });

    if (res.status === 429) {
      panRateLimitUntil = Date.now() + LIST_RATE_LIMIT_COOLDOWN * (attempt + 1);
      if (attempt < 3) {
        log("请求过于频繁，冷却后重试:", href);
        return resolvePanUrl(href, attempt + 1);
      }
      throw new Error("请求过于频繁（HTTP 429）");
    }

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const html = await res.text();
    const m =
      /var\s+panLink\s*=\s*"([^"]+)"/.exec(html) ||
      /var\s+panLink\s*=\s*'([^']+)'/.exec(html);
    if (!m) throw new Error("未找到 panLink");

    return m[1].replace(/&amp;/g, "&");
  }

  async function checkListItem(job) {
    let result;
    try {
      const panUrl = await resolvePanUrl(job.href);
      const parsed = new URL(panUrl);
      const checker = CHECKERS.find((c) => c.test(parsed));
      if (!checker) {
        result = { state: "unknown", message: "暂不支持检测该网盘" };
      } else {
        result = await checker.check(parsed);
      }
    } catch (e) {
      log("列表链接检测失败:", job.panId, e);
      result = { state: "unknown", message: `解析链接失败：${e.message}` };
    }
    if (job.statusEl.isConnected) {
      job.statusEl.dataset.state = result.state;
      setStatus(job.statusEl, result.state, result.message);
    }
    return result;
  }

  const listCache = loadStatusCache();

  const listQueue = [];

  const listItems = [];

  let listQueueRunning = false;

  let listBatchBtn = null;

  let autoBatchStarted = false;

  function isItemVisible(item) {
    const li = item.statusEl.closest("li");
    return !!li && li.offsetParent !== null;
  }

  function updateBatchButton() {
    if (!listBatchBtn || !listBatchBtn.isConnected) return;

    const remaining = listItems.filter(
      (item) => item.statusEl.dataset.state === "idle" && isItemVisible(item),
    ).length;

    if (remaining <= 0) {
      listBatchBtn.textContent = "已全部检测";
      listBatchBtn.disabled = true;
      listBatchBtn.style.opacity = "0.5";
      listBatchBtn.style.cursor = "default";
    } else {
      listBatchBtn.textContent = `检测更多（剩余 ${remaining}）`;
      listBatchBtn.disabled = false;
      listBatchBtn.style.opacity = "1";
      listBatchBtn.style.cursor = "pointer";
    }
  }

  function queueItem(item, { priority = false, force = false } = {}) {
    const state = item.statusEl.dataset.state;
    if (state === "queued" || state === "checking") return false;

    if (force && item.panId) {
      delete listCache[item.panId];
      saveStatusCache(listCache);
    }

    item.statusEl.dataset.state = "queued";
    setStatus(item.statusEl, "queued");
    if (priority) listQueue.unshift(item);
    else listQueue.push(item);

    updateBatchButton();
    processListQueue();
    return true;
  }

  function enqueueNextBatch() {
    const targets = listItems
      .filter(
        (item) => item.statusEl.dataset.state === "idle" && isItemVisible(item),
      )
      .slice(0, LIST_BATCH_SIZE);

    targets.forEach((item) => queueItem(item));
    if (!targets.length) updateBatchButton();
    return targets.length;
  }

  async function processListQueue() {
    if (listQueueRunning) return;
    listQueueRunning = true;
    try {
      while (listQueue.length) {
        const job = listQueue.shift();
        job.statusEl.dataset.state = "checking";
        if (job.statusEl.isConnected) {
          setStatus(job.statusEl, "checking");
        }
        const result = await checkListItem(job);
        if (
          job.panId &&
          (result.state === "valid" || result.state === "invalid")
        ) {
          listCache[job.panId] = { ...result, at: Date.now() };
          saveStatusCache(listCache);
        }
        updateBatchButton();
      }
    } finally {
      listQueueRunning = false;
      updateBatchButton();
    }
  }

  function ensureBatchBar() {
    if (listBatchBtn && listBatchBtn.isConnected) return listBatchBtn;

    const panList = document.querySelector(".pan-links");
    if (!panList) return null;

    const bar = document.createElement("div");
    bar.id = LIST_BATCH_BAR_ID;
    bar.style.cssText =
      "margin:8px 0;display:flex;align-items:center;gap:8px;font-size:13px;";

    const label = document.createElement("span");
    label.textContent = "网盘链接检测：";
    label.style.cssText = "color:#666;";

    const btn = document.createElement("button");
    btn.id = LIST_BATCH_BTN_ID;
    btn.type = "button";
    btn.style.cssText = [
      "padding:2px 12px",
      "border:0",
      "border-radius:2em",
      "background:rgb(66,185,131)",
      "color:#fff",
      "font-size:12px",
      "font-weight:600",
      "line-height:1.8",
      "cursor:pointer",
    ].join(";");
    btn.addEventListener("click", () => enqueueNextBatch());

    bar.appendChild(label);
    bar.appendChild(btn);
    panList.parentElement.insertBefore(bar, panList);
    listBatchBtn = btn;
    updateBatchButton();
    return btn;
  }

  function buildItemTools() {
    const tools = document.createElement("span");
    tools.className = LIST_TOOLS_CLASS;
    tools.style.cssText =
      "display:inline-flex;align-items:center;gap:6px;margin-left:8px;vertical-align:middle;";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "🔍 检测";
    btn.title = "点击检测这一条链接（已检测则重新检测）";
    btn.style.cssText = [
      "padding:0 0.6em",
      "border:1px solid rgba(66,185,131,.7)",
      "border-radius:2em",
      "background:#fff",
      "color:#2b8a5f",
      "font-size:12px",
      "font-weight:600",
      "line-height:1.8",
      "cursor:pointer",
    ].join(";");

    const status = document.createElement("span");
    status.className = LIST_STATUS_CLASS;
    status.dataset.state = "idle";
    status.style.cssText = [
      "display:inline-block",
      "padding:0 0.6em",
      "border-radius:2em",
      "font-size:12px",
      "font-weight:600",
      "line-height:1.8",
      "white-space:nowrap",
    ].join(";");
    setStatus(status, "idle");

    tools.appendChild(btn);
    tools.appendChild(status);
    return { tools, btn, status };
  }

  // 给当前可见（当前选中的网盘标签）且可检测的链接加「检测按钮 + 状态」；
  // 默认只检测前 5 条，其余等待「检测更多」或手动点击
  function scanMoviesPanList() {
    const anchors = [
      ...document.querySelectorAll(".pan-links li a[data-link]"),
    ];
    let added = 0;
    const freshItems = [];

    for (const a of anchors) {
      const li = a.closest("li") || a.parentElement;
      if (!li || li.offsetParent === null) continue;
      if (li.querySelector(`.${LIST_TOOLS_CLASS}`)) continue;

      let provider;
      try {
        provider = new URL(`https://${a.dataset.link}/`);
      } catch (e) {
        continue;
      }
      if (!CHECKERS.some((c) => c.test(provider))) continue;

      const { tools, btn, status } = buildItemTools();
      a.insertAdjacentElement("afterend", tools);

      let href;
      let panId = "";
      try {
        const u = new URL(a.href, location.href);
        href = u.href;
        panId = u.searchParams.get("redirect_to") || "";
      } catch (e) {
        status.dataset.state = "unknown";
        setStatus(status, "unknown", "链接格式错误");
        continue;
      }

      const item = { statusEl: status, checkBtn: btn, href, panId };
      btn.addEventListener("click", () =>
        queueItem(item, { priority: true, force: true }),
      );
      listItems.push(item);
      added++;

      const cached = panId && listCache[panId];
      if (cached && Date.now() - cached.at < LIST_CACHE_TTL) {
        status.dataset.state = cached.state;
        setStatus(status, cached.state, cached.message);
      } else {
        freshItems.push(item);
      }
    }

    ensureBatchBar();
    updateBatchButton();

    if (added) log(`资源列表：新增 ${added} 个可检测链接`);

    // 首次出现可检测链接时自动检测前 5 条（有缓存的直接显示，不占名额）
    if (!autoBatchStarted && freshItems.length) {
      autoBatchStarted = true;
      log(`资源列表：自动检测前 ${LIST_BATCH_SIZE} 条`);
      enqueueNextBatch();
    }
  }

  function initMoviesPanList() {
    scanMoviesPanList();

    // 切换网盘标签后，给新显示出来的链接加上检测控件
    document.addEventListener("click", (e) => {
      const tab = e.target && e.target.closest && e.target.closest(".nav-link");
      if (!tab) return;
      setTimeout(scanMoviesPanList, 100);
    });
  }

  function insertButton(site) {
    if (document.getElementById(BTN_ID)) return true;

    let url = "";
    try {
      url = site.link(document);
    } catch (e) {
      log("解析链接失败:", e);
    }
    if (!url) return false;

    const anchor = site.anchor(document);
    if (!anchor) return false;

    const btn = buildButton(url, site.label);
    const status = buildStatus();
    anchor.insertAdjacentElement("afterend", btn);
    btn.insertAdjacentElement("afterend", status);
    verifyLink(url, status);
    log(`已插入链接按钮（${site.id}）:`, url);
    return true;
  }

  /************************************************
   * 更新
   ************************************************/

  // 和脚本头部的 @updateURL 保持一致
  const SCRIPT_PAGE =
    "https://github.com/zedca/BrowserScript/raw/main/seedhub_pan_link.user.js";

  const JSDELIVR_SCRIPT =
    "https://cdn.jsdelivr.net/gh/zedca/BrowserScript@main/seedhub_pan_link.user.js";
  const PURGE_URL =
    "https://purge.jsdelivr.net/gh/zedca/BrowserScript@main/seedhub_pan_link.user.js";

  // 取新版本用：GitHub raw 更新最及时，jsDelivr 当备用线路（分支内容会缓存一段时间）
  const SCRIPT_SOURCES = [
    "https://raw.githubusercontent.com/zedca/BrowserScript/main/seedhub_pan_link.user.js",
    SCRIPT_PAGE,
    JSDELIVR_SCRIPT,
  ];

  // 油猴没给 GM_info 时用它兜底（记得和头部的 @version 一起改）
  const FALLBACK_VERSION = "1.5.1";

  function localVersion() {
    try {
      const version = GM_info && GM_info.script && GM_info.script.version;

      if (version) return version;
    } catch (e) {
      log("读取脚本版本失败:", e);
    }

    return FALLBACK_VERSION;
  }

  function requestText(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== "function") {
        fetch(url, { cache: "no-store" })
          .then((res) =>
            res.ok
              ? res.text()
              : Promise.reject(new Error(`HTTP ${res.status}`)),
          )
          .then(resolve, reject);

        return;
      }

      GM_xmlhttpRequest({
        method: "GET",
        url,
        timeout: 15000,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) resolve(res.responseText);
          else reject(new Error(`HTTP ${res.status}`));
        },
        onerror: () => reject(new Error("网络错误")),
        ontimeout: () => reject(new Error("超时")),
      });
    });
  }

  async function fetchRemoteScript() {
    for (const url of SCRIPT_SOURCES) {
      try {
        const text = await requestText(url);

        if (text && text.includes("@version")) return { url, text };
      } catch (e) {
        log("更新脚本：下载失败", url, e);
      }
    }

    return null;
  }

  // raw.githubusercontent 的 CDN 会把文件缓存约 5 分钟，刚提交的版本可能还看不到。
  // 这种情况下让 jsDelivr 刷新一次缓存再取，免得把新版误报成“已是最新”。
  async function fetchRemoteScriptFresh() {
    const remote = await fetchRemoteScript();

    if (remote && isNewer(parseVersion(remote.text), localVersion())) {
      return { ...remote, verified: true };
    }

    try {
      await requestText(PURGE_URL);

      const text = await requestText(JSDELIVR_SCRIPT);

      if (text && text.includes("@version")) {
        return { url: JSDELIVR_SCRIPT, text, verified: true };
      }
    } catch (e) {
      log("更新脚本：刷新 jsDelivr 缓存失败", e);
    }

    return remote && { ...remote, verified: false };
  }

  function parseVersion(text) {
    const match = /^\/\/\s*@version\s+(\S+)/m.exec(text);

    return match ? match[1] : "";
  }

  // 逐段按数字比较，1.2.10 比 1.2.9 新
  function isNewer(remote, local) {
    const a = String(remote).split(".");
    const b = String(local).split(".");

    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = parseInt(a[i], 10) || 0;
      const y = parseInt(b[i], 10) || 0;

      if (x !== y) return x > y;
    }

    return false;
  }

  function openScriptPage(url) {
    try {
      if (typeof GM_openInTab === "function") {
        GM_openInTab(url, { active: true, insert: true });

        return;
      }
    } catch (e) {
      log("打开脚本页面失败:", e);
    }

    window.open(url, "_blank");
  }

  async function checkUpdate() {
    const local = localVersion();

    const remote = await fetchRemoteScriptFresh();

    if (!remote) {
      alert(
        `检查更新失败（下载不到脚本）\n当前版本：v${local}\n可以手动打开下面的地址：\n${SCRIPT_PAGE}`,
      );

      return;
    }

    const version = parseVersion(remote.text);

    if (!version || !isNewer(version, local)) {
      alert(
        remote.verified
          ? `已是最新版本：v${local}`
          : `暂未发现新版本：v${local}\n（GitHub 的文件缓存约 5 分钟，刚提交的版本可能还没生效）`,
      );

      return;
    }

    if (!confirm(`发现新版本：v${version}（当前 v${local}）\n\n打开安装页更新？`)) return;

    // 直接打开 .user.js，剩下交给油猴的安装页面
    openScriptPage(SCRIPT_PAGE);
  }

  /************************************************
   * 菜单
   ************************************************/

  function registerMenu(site) {
    const safe = (label, fn) => {
      try {
        GM_registerMenuCommand(label, fn);
      } catch (e) {
        log("注册菜单失败:", e);
      }
    };

    safe(`更新脚本（当前 v${localVersion()}）`, checkUpdate);

    safe(`当前站点：${site ? site.name : "未识别"}`, () => {
      alert(`适配站点：${site ? site.name : "未识别"}`);
    });
  }

  /************************************************
   * 启动
   ************************************************/

  function init() {
    const site = findSite(new URL(location.href));

    log("启动，当前站点:", site ? site.id : "未识别");

    registerMenu(site);

    if (!site) return;

    if (typeof site.run === "function") {
      site.run();
      return;
    }

    if (insertButton(site)) return;

    // 页面元素可能晚于 document-idle 渲染，短暂轮询
    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      if (insertButton(site) || tries >= 50) clearInterval(timer);
    }, 200);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
