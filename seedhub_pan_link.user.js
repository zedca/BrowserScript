// ==UserScript==
// @name         SeedHub Pan Link
// @version      1.1.1
// @description  把转存页二维码里的网盘链接解析成可直接点击的按钮（支持多站点扩展）
// @author       You
// @match        *://www.seedhub.cc/link_start/*
// @match        *://seedhub.cc/link_start/*
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @connect      raw.githubusercontent.com
// @connect      github.com
// @connect      cdn.jsdelivr.net
// @connect      purge.jsdelivr.net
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
 */

(function () {
  "use strict";

  const LOG = "[SeedHub Pan Link]";

  const BTN_ID = "seedhub-pan-link-btn";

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

  const SITES = [
    {
      id: "seedhub",
      name: "SeedHub 转存页",
      test: (url) =>
        /(^|\.)seedhub\.cc$/i.test(url.hostname) &&
        url.pathname.startsWith("/link_start"),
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

    anchor.insertAdjacentElement("afterend", buildButton(url, site.label));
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
  const FALLBACK_VERSION = "1.1.1";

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
