// @author       RB
// @downloadURL  https://raw.githubusercontent.com/boshi9957-crypto/tool-userscripts/main/RB-%E9%AB%98%E4%BA%AE.user.js
// @updateURL    https://raw.githubusercontent.com/boshi9957-crypto/tool-userscripts/main/RB-%E9%AB%98%E4%BA%AE.user.js
// ==UserScript==
// @name        网页数据高亮对比助手（白名单版）
// @namespace   https://rb-highlighter.local/
// @version     2.0.1
// @description 仅对白名单网站/页面位置生效的零DOM侵入多词高亮与跨页对比工具，原生支持空格直接拆分多个关键词
// @match       http://*/*
// @match       https://*/*
// @run-at      document-idle
// @noframes
// @grant       unsafeWindow
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_deleteValue
// @grant       GM_addValueChangeListener
// @grant       GM_registerMenuCommand
// @grant       GM_setClipboard
// @grant       GM_addStyle
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (window.__rbhlLoaded) return;
  window.__rbhlLoaded = true;

  const VERSION = '2.0';
  const WHITELIST_KEY = 'rbhl_whitelist_v2';
  const SETTINGS_KEY = 'rbhl_settings_v2';
  const KEYWORDS_KEY = 'rbhl_keywords_v2_' + location.host;
  const PRESETS_KEY = 'rbhl_presets_v2';
  const UI_KEY = 'rbhl_ui_v2';
  const SYNC_KEY = 'rbhl_sync_v2';
  const TAB_UID = 'hl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

  // =========================================================================
  // 1. 油猴存储封装与严格白名单（默认全站休眠，添加后可原地激活）
  // =========================================================================
  function safeGMGet(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        const v = GM_getValue(key, fallback);
        return v === undefined ? fallback : v;
      }
    } catch (e) {}
    return fallback;
  }

  function safeGMSet(key, val) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, val);
        return true;
      }
    } catch (e) {}
    return false;
  }

  function safeRegisterMenu(label, fn) {
    try {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand(label, fn);
      }
    } catch (e) {}
  }

  function normalizePath(p) {
    let s = String(p || '/').trim();
    if (!s.startsWith('/')) s = '/' + s;
    s = s.replace(/\/{2,}/g, '/');
    if (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
    return s;
  }

  function getRouteInfo(loc) {
    const pathname = normalizePath(loc.pathname || '/');
    const rawHash = String(loc.hash || '');
    let hashPath = '';
    if (rawHash.startsWith('#/')) {
      const qIdx = rawHash.indexOf('?');
      hashPath = normalizePath(qIdx >= 0 ? rawHash.slice(1, qIdx) : rawHash.slice(1));
    }
    const routeKey = hashPath ? (pathname + '#' + hashPath) : pathname;
    return { host: loc.host, pathname, hashPath, routeKey };
  }

  function getWhitelist() {
    const raw = safeGMGet(WHITELIST_KEY, []);
    return Array.isArray(raw) ? raw.filter((r) => r && r.host) : [];
  }

  function saveWhitelist(list) {
    safeGMSet(WHITELIST_KEY, list);
  }

  function matchesRule(rule, loc) {
    if (!rule || rule.host !== loc.host) return false;
    if (rule.mode === 'host') return true;
    const info = getRouteInfo(loc);
    const prefix = String(rule.pathPrefix || '/');
    if (prefix.includes('#/')) {
      if (!info.hashPath) return false;
      return info.routeKey === prefix || info.routeKey.startsWith(prefix + '/');
    }
    const normPrefix = normalizePath(prefix);
    if (normPrefix === '/') return true;
    return info.pathname === normPrefix || info.pathname.startsWith(normPrefix + '/');
  }

  function findMatchedRule(list, loc) {
    let hostMatch = null;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (matchesRule(r, loc)) {
        if (r.mode === 'path') return r;
        hostMatch = r;
      }
    }
    return hostMatch;
  }

  function addWhitelistRule(mode) {
    const list = getWhitelist();
    const info = getRouteInfo(location);
    const pathPrefix = mode === 'path' ? info.routeKey : '/';
    let rule = list.find((r) => r.host === info.host && r.mode === mode && (mode === 'host' || r.pathPrefix === pathPrefix));
    if (!rule) {
      rule = {
        id: 'hlw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        mode,
        host: info.host,
        pathPrefix,
        label: mode === 'path' ? (info.host + pathPrefix) : info.host,
        addedAt: Date.now()
      };
      list.push(rule);
      saveWhitelist(list);
    }
    return rule;
  }

  let appBooted = false;
  let activeRule = findMatchedRule(getWhitelist(), location);

  if (!activeRule) {
    safeRegisterMenu('✅ 仅对此页面位置启用高亮对比', () => {
      activeRule = addWhitelistRule('path');
      if (!appBooted) bootApp(true);
    });
    safeRegisterMenu('🌐 对当前整个网站启用高亮对比', () => {
      activeRule = addWhitelistRule('host');
      if (!appBooted) bootApp(true);
    });

    // 若同站点存在路径白名单（SPA 路由切入时自动原地唤醒）
    const hasSameHostPath = getWhitelist().some((r) => r.host === location.host && r.mode === 'path');
    if (hasSameHostPath) {
      const checkSpa = () => {
        if (appBooted) return;
        const m = findMatchedRule(getWhitelist(), location);
        if (m) {
          activeRule = m;
          bootApp(false);
        }
      };
      window.addEventListener('hashchange', checkSpa, { passive: true });
      window.addEventListener('popstate', checkSpa, { passive: true });
    }
    return;
  }

  bootApp(false);

  // =========================================================================
  // 2. 主应用入口（仅命中白名单或用户手动启用后才会执行）
  // =========================================================================
  function bootApp(justEnabled) {
    if (appBooted) return;
    appBooted = true;

    const LIGHT_PALETTE = [
      { bg: 'rgba(254, 240, 138, 0.92)', fg: '#111827', dot: '#eab308' }, // 暖黄
      { bg: 'rgba(167, 243, 208, 0.90)', fg: '#064e3b', dot: '#10b981' }, // 薄荷绿
      { bg: 'rgba(186, 230, 253, 0.92)', fg: '#0c4a6e', dot: '#0ea5e9' }, // 天空蓝
      { bg: 'rgba(254, 215, 170, 0.92)', fg: '#7c2d12', dot: '#f97316' }, // 杏橙
      { bg: 'rgba(233, 213, 255, 0.92)', fg: '#4c1d95', dot: '#a855f7' }, // 薰衣草紫
      { bg: 'rgba(251, 207, 232, 0.92)', fg: '#831843', dot: '#ec4899' }, // 樱花粉
      { bg: 'rgba(165, 243, 252, 0.90)', fg: '#164e63', dot: '#06b6d4' }, // 青色
      { bg: 'rgba(217, 249, 157, 0.92)', fg: '#365314', dot: '#84cc16' }, // 青柠
      { bg: 'rgba(254, 202, 202, 0.90)', fg: '#7f1d1d', dot: '#ef4444' }, // 淡珊瑚
      { bg: 'rgba(199, 210, 254, 0.92)', fg: '#312e81', dot: '#6366f1' }  // 靛蓝
    ];

    const DARK_PALETTE = [
      { bg: 'rgba(202, 138, 4, 0.72)', fg: '#ffffff', dot: '#facc15' },
      { bg: 'rgba(5, 150, 105, 0.72)', fg: '#ffffff', dot: '#34d399' },
      { bg: 'rgba(2, 132, 199, 0.72)', fg: '#ffffff', dot: '#38bdf8' },
      { bg: 'rgba(234, 88, 12, 0.72)', fg: '#ffffff', dot: '#fb923c' },
      { bg: 'rgba(147, 51, 234, 0.72)', fg: '#ffffff', dot: '#c084fc' },
      { bg: 'rgba(219, 39, 119, 0.72)', fg: '#ffffff', dot: '#f472b6' },
      { bg: 'rgba(8, 145, 178, 0.72)', fg: '#ffffff', dot: '#22d3ee' },
      { bg: 'rgba(101, 163, 13, 0.72)', fg: '#ffffff', dot: '#a3e635' },
      { bg: 'rgba(220, 38, 38, 0.70)', fg: '#ffffff', dot: '#f87171' },
      { bg: 'rgba(79, 70, 229, 0.72)', fg: '#ffffff', dot: '#818cf8' }
    ];

    function defaultSettings() {
      return {
        splitBySpace: true,       // 默认支持空格直接拆分成多个关键词
        wholeWord: false,
        caseSensitive: false,
        smartNumber: true,        // 千分位逗号互通（1,250.00 <-> 1250.00）
        minLength: 2,
        gateKeys: [],             // 如 ['Alt'] / []
        rowHighlight: true,       // 表格命中整行淡底色
        scrollMarkers: true,      // 右侧滚动条彩色标尺
        markerDebounce: 250,
        mutationDebounce: 300,
        crossTabSync: false,      // 跨标签页双屏同步
        autoPinSelection: false,  // 连续划词自动固定到多词列表
        selStyleLight: { 'background-color': 'rgba(255, 235, 59, 0.92)', 'color': '#111827' },
        selStyleDark: { 'background-color': 'rgba(217, 70, 239, 0.78)', 'color': '#ffffff' }
      };
    }

    function defaultUi() {
      return {
        collapsed: !justEnabled,
        tab: 'main', // main | presets | settings
        filter: 'all', // all | hit | miss
        x: null,
        y: 90
      };
    }

    const store = {
      settings: Object.assign(defaultSettings(), safeGMGet(SETTINGS_KEY, {}) || {}),
      ui: Object.assign(defaultUi(), safeGMGet(UI_KEY, {}) || {}),
      keywords: [], // { id, text, colorIdx, enabled }
      presets: [],  // { id, name, items: [string] }
      selText: '',
      selRanges: [],
      kwRanges: new Map(), // id -> Range[]
      kwCursor: new Map(), // id -> currentIndex
      activeRange: null,
      totalHits: 0,
      recordingGate: false,
      pinCandidate: '',
      pinPos: null,
      toastText: '',
      toastRange: null,
      statusTip: ''
    };

    if (justEnabled) store.ui.collapsed = false;

    const savedKws = safeGMGet(KEYWORDS_KEY, []);
    if (Array.isArray(savedKws)) {
      store.keywords = savedKws.filter((k) => k && typeof k.text === 'string' && k.text.trim()).map((k, idx) => ({
        id: k.id || ('kw_' + idx + '_' + Date.now().toString(36)),
        text: k.text,
        colorIdx: Number.isInteger(k.colorIdx) ? (k.colorIdx % 10) : (idx % 10),
        enabled: k.enabled !== false
      }));
    }
    const savedPresets = safeGMGet(PRESETS_KEY, []);
    if (Array.isArray(savedPresets)) {
      store.presets = savedPresets.filter((p) => p && p.name && Array.isArray(p.items));
    }

    function saveSettings() { safeGMSet(SETTINGS_KEY, store.settings); }
    function saveKeywords() { safeGMSet(KEYWORDS_KEY, store.keywords); }
    function savePresets() { safeGMSet(PRESETS_KEY, store.presets); }

    let uiSaveTimer = null;
    function saveUi() {
      if (uiSaveTimer) clearTimeout(uiSaveTimer);
      uiSaveTimer = setTimeout(() => {
        uiSaveTimer = null;
        safeGMSet(UI_KEY, store.ui);
      }, 300);
    }

    // =========================================================================
    // 3. 关键词拆词引擎（彻底修复空格不生效 Bug，保护引号短语与千分位金额）
    // =========================================================================
    const ZERO_WIDTH_RE = /[\u200B\u200C\u200D\uFEFF]/g;

    function stripZeroWidth(str) {
      return String(str || '').replace(ZERO_WIDTH_RE, '');
    }

    function isThousandComma(str, commaIdx, buf) {
      // 逗号前必须处于整数部分末尾（如 "1" / "12" / "123" / "-12,345"），且不含小数点
      if (!/^[+-]?\d+(?:,\d{3})*$/.test(buf)) return false;
      // 逗号后必须是 3 位数字群 + 可选小数 + 结束或分隔符
      const after = str.slice(commaIdx + 1);
      return /^\d{3}(?:,\d{3})*(?:\.\d+)?(?=$|[\s\u00A0\u3000,;；，\t\r\n"”])/.test(after);
    }

    function parseKeywordsInput(rawText, splitBySpace) {
      const s = stripZeroWidth(rawText);
      const useSpace = splitBySpace !== false;
      const tokens = [];
      const seen = new Set();

      let buf = '';
      let inQuote = '';

      const flush = () => {
        const cleaned = buf.replace(/^[\s\u00A0\u3000]+|[\s\u00A0\u3000]+$/g, '');
        buf = '';
        if (!cleaned) return;
        if (!seen.has(cleaned)) {
          seen.add(cleaned);
          tokens.push(cleaned);
        }
      };

      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inQuote) {
          if ((inQuote === '"' && ch === '"') || (inQuote === '“' && (ch === '”' || ch === '"'))) {
            inQuote = '';
            flush();
          } else {
            buf += ch;
          }
          continue;
        }

        if ((ch === '"' || ch === '“') && !buf.trim()) {
          inQuote = ch;
          buf = '';
          continue;
        }

        // 换行、制表符、中英文分号、中文逗号始终拆词
        if (ch === '\n' || ch === '\r' || ch === '\t' || ch === ';' || ch === '；' || ch === '，') {
          flush();
          continue;
        }

        // 空格（半角空格、全角空格、NBSP）：开启 splitBySpace（默认）时直接拆分多个关键词
        if (useSpace && (ch === ' ' || ch === '\u3000' || ch === '\u00A0')) {
          flush();
          continue;
        }

        // 英文逗号：保护千分位金额（如 1,250.00），其余作为分隔符
        if (ch === ',') {
          if (isThousandComma(s, i, buf)) {
            buf += ch;
          } else {
            flush();
          }
          continue;
        }

        buf += ch;
      }
      flush();
      return tokens;
    }

    // =========================================================================
    // 4. 匹配正则构建（支持 &nbsp;/多空格归一化 + 千分位双向互通 + 整词边界）
    // =========================================================================
    function escapeRegex(s) {
      return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function buildSmartNumberPattern(term) {
      const m = term.match(/^([+-]?)(\d{1,3}(?:,\d{3})+|\d{4,})(\.\d+)?$/);
      if (!m) return null;
      const sign = m[1] ? escapeRegex(m[1]) : '';
      const digits = m[2].replace(/,/g, '');
      const dec = m[3] ? escapeRegex(m[3]) : '';
      // 按千位从右向左分组，组间允许可选逗号
      const parts = [];
      for (let i = digits.length; i > 0; i -= 3) {
        parts.unshift(digits.slice(Math.max(0, i - 3), i));
      }
      return sign + parts.join(',?') + dec;
    }

    function buildKeywordRegex(rawTerm, opts) {
      const term = stripZeroWidth(rawTerm).replace(/^[\s\u00A0\u3000]+|[\s\u00A0\u3000]+$/g, '');
      if (!term) return null;

      let pat = null;
      if (opts.smartNumber) {
        pat = buildSmartNumberPattern(term);
      }
      if (!pat) {
        // 先按任意空白切段，各段转义后再用宽松空白 [\s\u00A0\u3000]+ 连接，解决 &nbsp; 与多空格匹配失败
        const segs = term.split(/[\s\u00A0\u3000]+/).filter(Boolean);
        if (!segs.length) return null;
        pat = segs.map(escapeRegex).join('[\\s\\u00A0\\u3000]+');
      }

      try {
        return {
          re: new RegExp(pat, opts.caseSensitive ? 'g' : 'gi'),
          term,
          startsAsciiWord: /^[A-Za-z0-9_]/.test(term),
          endsAsciiWord: /[A-Za-z0-9_]$/.test(term),
          startsDigit: /^[+-]?\d/.test(term),
          endsDigit: /\d$/.test(term)
        };
      } catch (e) {
        return null;
      }
    }

    function checkWholeWordBoundary(text, startIdx, endIdx, matcher) {
      if (matcher.startsAsciiWord && startIdx > 0) {
        const prev = text[startIdx - 1];
        if (/[A-Za-z0-9_]/.test(prev)) return false;
        if (matcher.startsDigit && prev === '.' && startIdx > 1 && /\d/.test(text[startIdx - 2])) return false;
      }
      if (matcher.endsAsciiWord && endIdx < text.length) {
        const next = text[endIdx];
        if (/[A-Za-z0-9_]/.test(next)) return false;
        if (matcher.endsDigit && next === '.' && endIdx + 1 < text.length && /\d/.test(text[endIdx + 1])) return false;
      }
      return true;
    }

    // =========================================================================
    // 5. 零 DOM 侵入 CSS Custom Highlight API 引擎
    // =========================================================================
    const SUPPORTS_CSS_HL = (typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight !== 'undefined');

    function isPageDark() {
      try {
        const bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
        const m = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (!m) return false;
        if (m[4] !== undefined && Number(m[4]) === 0) return false;
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum < 128;
      } catch (e) {
        return false;
      }
    }

    function getPalette() {
      return isPageDark() ? DARK_PALETTE : LIGHT_PALETTE;
    }

    let dynamicStyleEl = null;
    function injectHighlightStyles() {
      const dark = isPageDark();
      const pal = dark ? DARK_PALETTE : LIGHT_PALETTE;
      const selObj = dark ? store.settings.selStyleDark : store.settings.selStyleLight;
      const selBg = (selObj && selObj['background-color']) || (dark ? 'rgba(217,70,239,0.78)' : 'rgba(255,235,59,0.92)');
      const selFg = (selObj && selObj.color) || (dark ? '#ffffff' : '#111827');

      let css = `
        ::highlight(rbhl-sel) { background-color: ${selBg}; color: ${selFg}; }
        ::highlight(rbhl-active) { background-color: #ef4444; color: #ffffff; }
        tr[data-rbhl-row="1"] > td, tr[data-rbhl-row="1"] > th, tr[data-rbhl-row="1"] {
          background-color: ${dark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(236, 253, 245, 0.88)'} !important;
          box-shadow: inset 3px 0 0 0 rgba(16, 185, 129, 0.7);
        }
      `;
      for (let i = 0; i < pal.length; i++) {
        css += `\n::highlight(rbhl-kw-${i}) { background-color: ${pal[i].bg}; color: ${pal[i].fg}; }`;
      }

      if (dynamicStyleEl && dynamicStyleEl.parentNode) {
        dynamicStyleEl.textContent = css;
      } else {
        try {
          if (typeof GM_addStyle === 'function') {
            dynamicStyleEl = GM_addStyle(css);
          }
        } catch (e) {}
        if (!dynamicStyleEl) {
          dynamicStyleEl = document.createElement('style');
          dynamicStyleEl.id = '__rbhl_style';
          dynamicStyleEl.textContent = css;
          (document.head || document.documentElement).appendChild(dynamicStyleEl);
        }
      }
    }

    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SVG', 'CANVAS', 'AUDIO', 'VIDEO', 'IFRAME']);

    function isNodeVisible(el) {
      if (!el) return false;
      if (el.id === '__rbhl_root' || (el.closest && el.closest('#__rbhl_root, #__rbHost'))) return false;
      if (el.isContentEditable) return false;
      const st = getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden';
    }

    function collectTextNodes() {
      const out = [];
      if (!document.body) return out;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const val = node.nodeValue;
          if (!val || !val.trim()) return NodeFilter.FILTER_REJECT;
          const p = node.parentElement;
          if (!p || SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
          if (p.id === '__rbhl_root' || p.id === '__rbHost') return NodeFilter.FILTER_REJECT;
          if (p.isContentEditable) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let n;
      while ((n = walker.nextNode())) {
        if (isNodeVisible(n.parentElement)) out.push(n);
      }
      return out;
    }

    function clearRowHighlights() {
      const rows = document.querySelectorAll('tr[data-rbhl-row="1"]');
      for (let i = 0; i < rows.length; i++) {
        rows[i].removeAttribute('data-rbhl-row');
      }
    }

    function clearAllCssHighlights() {
      if (!SUPPORTS_CSS_HL) return;
      CSS.highlights.delete('rbhl-sel');
      CSS.highlights.delete('rbhl-active');
      for (let i = 0; i < 10; i++) CSS.highlights.delete('rbhl-kw-' + i);
    }

    let isScrolling = false;
    let scrollEndTimer = null;
    let recalcTimer = null;

    function scheduleRecalc(delay) {
      if (recalcTimer) clearTimeout(recalcTimer);
      recalcTimer = setTimeout(() => {
        recalcTimer = null;
        if (isScrolling) {
          scheduleRecalc(180);
          return;
        }
        recalcHighlights();
      }, delay === undefined ? 60 : delay);
    }

    function recalcHighlights() {
      clearAllCssHighlights();
      clearRowHighlights();
      store.selRanges = [];
      store.kwRanges.clear();
      store.activeRange = null;

      const opts = {
        wholeWord: !!store.settings.wholeWord,
        caseSensitive: !!store.settings.caseSensitive,
        smartNumber: !!store.settings.smartNumber
      };

      const activeKws = store.keywords.filter((k) => k.enabled && k.text.trim());
      const kwMatchers = [];
      for (let i = 0; i < activeKws.length; i++) {
        const kw = activeKws[i];
        const m = buildKeywordRegex(kw.text, opts);
        if (m) {
          kwMatchers.push({ kw, matcher: m });
          store.kwRanges.set(kw.id, []);
        }
      }

      const selMatcher = store.selText ? buildKeywordRegex(store.selText, opts) : null;

      if (!kwMatchers.length && !selMatcher) {
        store.totalHits = 0;
        renderMarkersSoon();
        renderPanelSoon();
        return;
      }

      const textNodes = collectTextNodes();
      const colorBuckets = Array.from({ length: 10 }, () => []);
      const matchedRows = new Set();
      let total = 0;

      const scanMatcherOnNode = (node, text, matcher, outArr, bucketArr) => {
        matcher.re.lastIndex = 0;
        let m;
        while ((m = matcher.re.exec(text)) !== null) {
          if (m[0].length === 0) {
            matcher.re.lastIndex++;
            continue;
          }
          const start = m.index;
          const end = start + m[0].length;
          if (opts.wholeWord && !checkWholeWordBoundary(text, start, end, matcher)) {
            continue;
          }
          try {
            const r = document.createRange();
            r.setStart(node, start);
            r.setEnd(node, end);
            outArr.push(r);
            if (bucketArr) bucketArr.push(r);
            total++;
            if (store.settings.rowHighlight && node.parentElement) {
              const tr = node.parentElement.closest('tr');
              if (tr) matchedRows.add(tr);
            }
          } catch (e) {}
        }
      };

      for (let ni = 0; ni < textNodes.length; ni++) {
        const node = textNodes[ni];
        const text = node.nodeValue;
        if (!text) continue;

        if (selMatcher) {
          scanMatcherOnNode(node, text, selMatcher, store.selRanges, null);
        }
        for (let ki = 0; ki < kwMatchers.length; ki++) {
          const item = kwMatchers[ki];
          const arr = store.kwRanges.get(item.kw.id);
          const bucket = colorBuckets[item.kw.colorIdx % 10];
          scanMatcherOnNode(node, text, item.matcher, arr, bucket);
        }
      }

      if (SUPPORTS_CSS_HL) {
        if (store.selRanges.length) {
          CSS.highlights.set('rbhl-sel', new Highlight(...store.selRanges));
        }
        for (let c = 0; c < 10; c++) {
          if (colorBuckets[c].length) {
            CSS.highlights.set('rbhl-kw-' + c, new Highlight(...colorBuckets[c]));
          }
        }
      }

      if (store.settings.rowHighlight) {
        matchedRows.forEach((tr) => tr.setAttribute('data-rbhl-row', '1'));
      }

      store.totalHits = total;
      renderMarkersSoon();
      renderPanelSoon();
    }

    // =========================================================================
    // 6. 精准跳转与 1.2s 独立脉冲框视觉定位（不修改页面 DOM）
    // =========================================================================
    function flashPulseAtRect(rect) {
      if (!shadowRoot || !rect || (!rect.width && !rect.height)) return;
      const pulse = shadowRoot.getElementById('rbhlPulse');
      if (!pulse) return;
      pulse.style.left = Math.max(0, rect.left - 4) + 'px';
      pulse.style.top = Math.max(0, rect.top - 4) + 'px';
      pulse.style.width = (rect.width + 8) + 'px';
      pulse.style.height = (rect.height + 8) + 'px';
      pulse.classList.remove('show');
      void pulse.offsetWidth;
      pulse.classList.add('show');
    }

    function jumpToRange(range) {
      if (!range) return;
      store.activeRange = range;
      if (SUPPORTS_CSS_HL) {
        CSS.highlights.set('rbhl-active', new Highlight(range));
      }
      try {
        const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
        setTimeout(() => {
          try {
            const rect = range.getBoundingClientRect();
            if (rect && rect.width > 0) flashPulseAtRect(rect);
          } catch (e) {}
        }, 260);
      } catch (e) {}
    }

    function stepKeyword(kwId, dir) {
      const list = store.kwRanges.get(kwId);
      if (!list || !list.length) return;
      let cur = store.kwCursor.has(kwId) ? store.kwCursor.get(kwId) : -1;
      cur = (cur + dir + list.length) % list.length;
      store.kwCursor.set(kwId, cur);
      jumpToRange(list[cur]);
    }

    // =========================================================================
    // 7. 划词 / 双击即时高亮 + 跨标签页双屏同步（低频仅在用户操作时写入）
    // =========================================================================
    function checkGateKeys(e) {
      const gates = Array.isArray(store.settings.gateKeys) ? store.settings.gateKeys : [];
      if (!gates.length) return true;
      for (let i = 0; i < gates.length; i++) {
        const k = gates[i];
        if (k === 'Alt' && !e.altKey) return false;
        if (k === 'Control' && !e.ctrlKey) return false;
        if (k === 'Shift' && !e.shiftKey) return false;
        if (k === 'Meta' && !e.metaKey) return false;
      }
      return true;
    }

    let syncBroadcastTimer = null;
    function broadcastSync(payload) {
      if (!store.settings.crossTabSync) return;
      if (syncBroadcastTimer) clearTimeout(syncBroadcastTimer);
      syncBroadcastTimer = setTimeout(() => {
        syncBroadcastTimer = null;
        safeGMSet(SYNC_KEY, Object.assign({ sender: TAB_UID, ts: Date.now() }, payload));
      }, 120);
    }

    function addKeywordsBatch(rawText, fromSync) {
      const tokens = parseKeywordsInput(rawText, store.settings.splitBySpace);
      if (!tokens.length) return 0;
      const existing = new Set(store.keywords.map((k) => k.text));
      let added = 0;
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (existing.has(t)) continue;
        existing.add(t);
        store.keywords.push({
          id: 'kw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6) + '_' + i,
          text: t,
          colorIdx: store.keywords.length % 10,
          enabled: true
        });
        added++;
      }
      if (added > 0) {
        saveKeywords();
        recalcHighlights();
        if (!fromSync) broadcastSync({ kind: 'keywords', keywords: store.keywords });
      }
      return added;
    }

    function handlePageSelection(e) {
      if (e.target && e.target.closest && e.target.closest('#__rbhl_root, #__rbHost')) return;
      if (store.recordingGate) return;
      if (!checkGateKeys(e)) return;

      const sel = window.getSelection();
      const raw = sel ? sel.toString() : '';
      const cleaned = stripZeroWidth(raw).replace(/^[\s\u00A0\u3000]+|[\s\u00A0\u3000]+$/g, '');

      if (!cleaned) {
        store.pinCandidate = '';
        store.pinPos = null;
        if (store.selText) {
          store.selText = '';
          recalcHighlights();
          broadcastSync({ kind: 'sel', text: '' });
        } else {
          renderPinButton();
        }
        return;
      }

      if (cleaned.length < (Number(store.settings.minLength) || 1) || cleaned.length > 160) {
        store.pinCandidate = '';
        store.pinPos = null;
        renderPinButton();
        return;
      }

      // 若开启“连续划词自动固定”，直接累加为独立彩色词条
      if (store.settings.autoPinSelection) {
        store.selText = '';
        store.pinCandidate = '';
        store.pinPos = null;
        const exists = store.keywords.some((k) => k.text === cleaned);
        if (!exists) {
          store.keywords.push({
            id: 'kw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
            text: cleaned,
            colorIdx: store.keywords.length % 10,
            enabled: true
          });
          saveKeywords();
          broadcastSync({ kind: 'keywords', keywords: store.keywords });
        }
        recalcHighlights();
        renderPinButton();
        return;
      }

      if (store.selText !== cleaned) {
        store.selText = cleaned;
        recalcHighlights();
        broadcastSync({ kind: 'sel', text: cleaned });
      }

      // 在选区附近显示极简“固定高亮”小按钮
      try {
        if (sel && sel.rangeCount > 0) {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          store.pinCandidate = cleaned;
          store.pinPos = {
            x: Math.min(window.innerWidth - 92, Math.max(8, rect.right + 6)),
            y: Math.min(window.innerHeight - 36, Math.max(8, rect.top - 28))
          };
          renderPinButton();
        }
      } catch (err) {}
    }

    document.addEventListener('mouseup', (e) => setTimeout(() => handlePageSelection(e), 20), true);
    document.addEventListener('dblclick', (e) => setTimeout(() => handlePageSelection(e), 20), true);
    document.addEventListener('keydown', (e) => {
      if (store.recordingGate) {
        e.preventDefault();
        e.stopPropagation();
        const keys = [];
        if (e.ctrlKey) keys.push('Control');
        if (e.altKey) keys.push('Alt');
        if (e.shiftKey) keys.push('Shift');
        if (e.metaKey) keys.push('Meta');
        if (e.key === 'Escape') {
          store.settings.gateKeys = [];
        } else if (keys.length) {
          store.settings.gateKeys = keys;
        }
        store.recordingGate = false;
        saveSettings();
        renderPanel();
        return;
      }
      if (e.key === 'Escape' && store.selText) {
        store.selText = '';
        store.pinCandidate = '';
        store.pinPos = null;
        recalcHighlights();
        renderPinButton();
        broadcastSync({ kind: 'sel', text: '' });
      } else if (e.altKey && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        store.ui.collapsed = !store.ui.collapsed;
        saveUi();
        renderPanel();
      }
    }, true);

    // 监听其他标签页的跨页同步
    try {
      if (typeof GM_addValueChangeListener === 'function') {
        GM_addValueChangeListener(SYNC_KEY, (_name, _oldVal, newVal) => {
          if (!store.settings.crossTabSync || !newVal || newVal.sender === TAB_UID) return;
          if (newVal.kind === 'sel') {
            store.selText = String(newVal.text || '');
            recalcHighlights();
            if (store.selText) {
              const cnt = store.selRanges.length;
              showSyncToast(`同步命中：${store.selText.slice(0, 20)}（共 ${cnt} 处）`, cnt > 0 ? store.selRanges[0] : null);
            }
          } else if (newVal.kind === 'keywords' && Array.isArray(newVal.keywords)) {
            store.keywords = newVal.keywords.map((k, idx) => ({
              id: k.id || ('kw_s_' + idx),
              text: String(k.text || ''),
              colorIdx: Number.isInteger(k.colorIdx) ? (k.colorIdx % 10) : (idx % 10),
              enabled: k.enabled !== false
            })).filter((k) => k.text);
            saveKeywords();
            recalcHighlights();
            showSyncToast(`跨页词单已同步（本页共命中 ${store.totalHits} 处）`, null);
          }
        });
      }
    } catch (e) {}

    // =========================================================================
    // 8. Shadow DOM UI（纯白高对比 + 苹果绿毛玻璃 + 单列竖排可滚动 + 右侧标尺）
    // =========================================================================
    const UI_CSS = `
      :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
      * { box-sizing: border-box; }
      .panel {
        position: fixed; z-index: 2147483641; width: 296px; max-height: 78vh;
        background: #ffffff; color: #1f2937; border-radius: 16px;
        border: 1px solid #e2e8f0;
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
        display: flex; flex-direction: column; overflow: hidden;
      }
      .hdr {
        display: flex; align-items: center; gap: 6px; padding: 10px 12px;
        background: #ffffff; border-bottom: 1px solid #f1f5f9; cursor: grab; user-select: none;
      }
      .hdr:active { cursor: grabbing; }
      .logo {
        width: 24px; height: 24px; border-radius: 8px;
        background: linear-gradient(135deg, rgba(34,197,94,0.88), rgba(16,185,129,0.9));
        color: #fff; font-weight: 800; font-size: 12px;
        display: flex; align-items: center; justify-content: center; flex-shrink: 0;
        box-shadow: 0 2px 8px rgba(16,185,129,0.28);
      }
      .title { flex: 1; font-size: 13px; font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .badge-total {
        font-size: 11px; font-weight: 700; color: #15803d; background: #dcfce7;
        padding: 2px 7px; border-radius: 999px;
      }
      .ibtn {
        width: 24px; height: 24px; border: none; border-radius: 7px; background: #f8fafc;
        color: #64748b; cursor: pointer; font-size: 13px; display: inline-flex; align-items: center; justify-content: center;
      }
      .ibtn:hover { background: #e2e8f0; color: #0f172a; }
      .tabs {
        display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px; padding: 6px 10px;
        background: #f8fafc; border-bottom: 1px solid #f1f5f9;
      }
      .tab {
        border: none; border-radius: 8px; padding: 5px 0; font-size: 11.5px; font-weight: 600;
        background: transparent; color: #64748b; cursor: pointer; transition: all 0.16s;
      }
      .tab.active {
        background: rgba(34, 197, 94, 0.16); color: #15803d;
        border: 1px solid rgba(34, 197, 94, 0.34);
      }
      .content { padding: 10px; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; flex: 1; }
      .quick-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
      }
      .pill-toggle {
        flex: 1; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569;
        border-radius: 9px; padding: 5px 6px; font-size: 11px; font-weight: 600; cursor: pointer;
        transition: all 0.16s; text-align: center;
      }
      .pill-toggle.on {
        background: rgba(34, 197, 94, 0.18); color: #15803d;
        border-color: rgba(34, 197, 94, 0.42);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
      }
      .input-box { display: flex; flex-direction: column; gap: 6px; }
      .kw-ta {
        width: 100%; min-height: 54px; max-height: 110px; resize: vertical;
        border: 1px solid #cbd5e1; border-radius: 10px; padding: 7px 9px;
        font-size: 12px; color: #0f172a; background: #ffffff; outline: none; line-height: 1.45;
        font-family: inherit;
      }
      .kw-ta:focus { border-color: #22c55e; box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.15); }
      .btn-row { display: flex; gap: 6px; }
      .glass-btn {
        flex: 1; border-radius: 10px; padding: 7px 10px; font-size: 12px; font-weight: 700;
        cursor: pointer; transition: all 0.16s;
        background: linear-gradient(135deg, rgba(34, 197, 94, 0.86), rgba(16, 185, 129, 0.86));
        color: #ffffff; border: 1px solid rgba(255, 255, 255, 0.45);
        box-shadow: 0 4px 12px rgba(16, 185, 129, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.35);
        backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
      }
      .glass-btn:hover { background: linear-gradient(135deg, rgba(22, 163, 74, 0.92), rgba(5, 150, 105, 0.92)); }
      .sub-btn {
        border: 1px solid #e2e8f0; background: #ffffff; color: #475569;
        border-radius: 9px; padding: 5px 8px; font-size: 11px; font-weight: 600; cursor: pointer;
      }
      .sub-btn:hover { background: #f1f5f9; color: #0f172a; }
      .sub-btn.danger:hover { background: #fef2f2; color: #dc2626; border-color: #fecaca; }
      .filter-row {
        display: flex; align-items: center; justify-content: space-between; gap: 4px;
        padding: 3px 0; border-bottom: 1px solid #f1f5f9;
      }
      .fbtn {
        border: none; background: transparent; color: #64748b; font-size: 11px; font-weight: 600;
        padding: 3px 6px; border-radius: 6px; cursor: pointer;
      }
      .fbtn.active { background: #dcfce7; color: #15803d; }
      /* 单列竖排可滚动清单，绝不挤压错乱 */
      .kw-list {
        display: flex; flex-direction: column; gap: 5px;
        max-height: 240px; overflow-y: auto; padding-right: 2px;
      }
      .kw-item {
        display: flex; align-items: center; gap: 6px; padding: 6px 8px;
        background: #f8fafc; border: 1px solid #eef2f7; border-radius: 9px;
        width: 100%; flex-shrink: 0;
      }
      .kw-item.off { opacity: 0.5; }
      .dot {
        width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; cursor: pointer;
        border: 1.5px solid rgba(15, 23, 42, 0.16);
      }
      .kw-txt {
        flex: 1; font-size: 12px; color: #0f172a; font-weight: 500;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
      }
      .cnt {
        font-size: 10.5px; font-weight: 700; min-width: 22px; text-align: center;
        padding: 1px 5px; border-radius: 999px; flex-shrink: 0;
      }
      .cnt.hit { background: #dcfce7; color: #15803d; }
      .cnt.miss { background: #e2e8f0; color: #64748b; }
      .mini-btn {
        border: none; background: #ffffff; color: #475569; border: 1px solid #e2e8f0;
        border-radius: 5px; width: 20px; height: 20px; font-size: 10.5px; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      }
      .mini-btn:hover { background: #e2e8f0; color: #0f172a; }
      .mini-btn.del:hover { background: #fef2f2; color: #dc2626; border-color: #fecaca; }
      .empty { text-align: center; font-size: 11.5px; color: #94a3b8; padding: 18px 8px; }
      .tip { font-size: 11px; color: #15803d; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 5px 8px; }
      .set-row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        font-size: 12px; color: #334155; padding: 4px 0; border-bottom: 1px dashed #f1f5f9;
      }
      .set-row input[type="checkbox"] { accent-color: #16a34a; width: 15px; height: 15px; cursor: pointer; }
      .set-row input[type="number"], .set-row input[type="range"], .set-row input[type="text"] {
        border: 1px solid #cbd5e1; border-radius: 6px; padding: 3px 6px; font-size: 11.5px;
      }
      .wl-item {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 5px 7px; font-size: 11px;
      }
      .wl-label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #0f172a; }
      .orb {
        position: fixed; z-index: 2147483641; width: 42px; height: 42px; border-radius: 50%;
        background: rgba(255, 255, 255, 0.96); border: 2px solid rgba(34, 197, 94, 0.65);
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.16); cursor: pointer; user-select: none;
        display: flex; align-items: center; justify-content: center; flex-direction: column;
        backdrop-filter: blur(10px);
      }
      .orb-t { font-size: 10px; font-weight: 800; color: #15803d; line-height: 1; }
      .orb-n { font-size: 10px; font-weight: 700; color: #0f172a; margin-top: 2px; }
      /* 右侧滚动条标尺 */
      .markers {
        position: fixed; top: 0; right: 0; width: 8px; height: 100vh; z-index: 2147483638;
        pointer-events: none; background: rgba(15, 23, 42, 0.03);
      }
      .mk-tick {
        position: absolute; left: 0; width: 8px; height: 4px; border-radius: 2px 0 0 2px;
        pointer-events: auto; cursor: pointer; opacity: 0.9;
      }
      .mk-tick:hover { width: 12px; left: -4px; opacity: 1; }
      /* 脉冲定位框 */
      .pulse {
        position: fixed; z-index: 2147483642; pointer-events: none;
        border: 2.5px solid #16a34a; border-radius: 6px; opacity: 0;
        box-shadow: 0 0 0 4px rgba(34, 197, 94, 0.28);
      }
      .pulse.show { animation: rbhlPulseAnim 1.2s ease-out forwards; }
      @keyframes rbhlPulseAnim {
        0% { opacity: 1; transform: scale(1.06); }
        50% { opacity: 1; transform: scale(1); }
        100% { opacity: 0; transform: scale(1.03); }
      }
      /* 选区快捷固定按钮 */
      .pin-float {
        position: fixed; z-index: 2147483643; padding: 4px 9px; border-radius: 999px;
        font-size: 11.5px; font-weight: 700; cursor: pointer; color: #ffffff;
        background: linear-gradient(135deg, rgba(34,197,94,0.92), rgba(16,185,129,0.92));
        border: 1px solid rgba(255,255,255,0.5);
        box-shadow: 0 4px 12px rgba(16,185,129,0.32); display: none;
      }
      /* 跨页同步浮条 */
      .toast {
        position: fixed; top: 14px; right: 20px; z-index: 2147483644;
        background: rgba(255, 255, 255, 0.97); color: #0f172a;
        border: 1px solid rgba(34, 197, 94, 0.45); border-radius: 12px;
        padding: 8px 14px; font-size: 12px; font-weight: 600; cursor: pointer;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14); display: none;
      }
    `;

    let rootHost = null;
    let shadowRoot = null;
    let panelRenderTimer = null;
    let markerRenderTimer = null;
    let toastTimer = null;

    function ensureRoot() {
      if (!document.body && !document.documentElement) return false;
      if (rootHost && document.contains(rootHost)) return true;
      rootHost = document.createElement('div');
      rootHost.id = '__rbhl_root';
      shadowRoot = rootHost.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = UI_CSS;
      shadowRoot.appendChild(style);

      const box = document.createElement('div');
      box.id = 'rbhlBox';
      const markers = document.createElement('div');
      markers.id = 'rbhlMarkers';
      markers.className = 'markers';
      const pulse = document.createElement('div');
      pulse.id = 'rbhlPulse';
      pulse.className = 'pulse';
      const pinBtn = document.createElement('button');
      pinBtn.id = 'rbhlPin';
      pinBtn.className = 'pin-float';
      pinBtn.textContent = '📌 固定高亮';
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (store.pinCandidate) {
          const t = store.pinCandidate;
          store.pinCandidate = '';
          store.pinPos = null;
          store.selText = '';
          if (!store.keywords.some((k) => k.text === t)) {
            store.keywords.push({
              id: 'kw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
              text: t,
              colorIdx: store.keywords.length % 10,
              enabled: true
            });
            saveKeywords();
            broadcastSync({ kind: 'keywords', keywords: store.keywords });
          }
          recalcHighlights();
          renderPinButton();
        }
      });

      const toast = document.createElement('div');
      toast.id = 'rbhlToast';
      toast.className = 'toast';
      toast.addEventListener('click', () => {
        if (store.toastRange) jumpToRange(store.toastRange);
        toast.style.display = 'none';
      });

      shadowRoot.append(box, markers, pulse, pinBtn, toast);
      (document.body || document.documentElement).appendChild(rootHost);
      bindBoxEvents(box);
      return true;
    }

    function showSyncToast(msg, firstRange) {
      if (!ensureRoot()) return;
      const toast = shadowRoot.getElementById('rbhlToast');
      if (!toast) return;
      store.toastText = msg;
      store.toastRange = firstRange;
      toast.textContent = '🔗 ' + msg + (firstRange ? '（点击定位）' : '');
      toast.style.display = 'block';
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toast.style.display = 'none'; }, 4000);
    }

    function renderPinButton() {
      if (!shadowRoot) return;
      const btn = shadowRoot.getElementById('rbhlPin');
      if (!btn) return;
      if (store.pinCandidate && store.pinPos) {
        btn.style.left = store.pinPos.x + 'px';
        btn.style.top = store.pinPos.y + 'px';
        btn.style.display = 'block';
      } else {
        btn.style.display = 'none';
      }
    }

    function setTip(msg) {
      store.statusTip = msg;
      renderPanelSoon();
      setTimeout(() => {
        if (store.statusTip === msg) {
          store.statusTip = '';
          renderPanelSoon();
        }
      }, 2400);
    }

    function copyText(txt, tipMsg) {
      let ok = false;
      try {
        if (typeof GM_setClipboard === 'function') {
          GM_setClipboard(txt, 'text');
          ok = true;
        }
      } catch (e) {}
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = txt;
          ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          ok = true;
        } catch (e) {}
      }
      setTip(ok ? tipMsg : '复制失败');
    }

    function renderMarkersSoon() {
      if (markerRenderTimer) clearTimeout(markerRenderTimer);
      markerRenderTimer = setTimeout(renderMarkers, Math.max(40, Number(store.settings.markerDebounce) || 0));
    }

    function renderMarkers() {
      if (!ensureRoot()) return;
      const bar = shadowRoot.getElementById('rbhlMarkers');
      if (!bar) return;
      if (!store.settings.scrollMarkers) {
        bar.style.display = 'none';
        bar.innerHTML = '';
        return;
      }
      bar.style.display = 'block';
      const docH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 1, 1);
      const pal = getPalette();
      const buckets = new Map(); // pxBucket -> { color, range }

      const addRanges = (ranges, color) => {
        for (let i = 0; i < ranges.length; i++) {
          const r = ranges[i];
          try {
            const rect = r.getBoundingClientRect();
            if (!rect || (!rect.width && !rect.height)) continue;
            const absY = rect.top + window.scrollY;
            const ratio = Math.min(0.995, Math.max(0.005, absY / docH));
            const px = Math.round(ratio * window.innerHeight / 4) * 4;
            if (!buckets.has(px)) buckets.set(px, { color, range: r });
          } catch (e) {}
        }
      };

      if (store.selRanges.length) addRanges(store.selRanges, '#eab308');
      store.keywords.forEach((kw) => {
        if (!kw.enabled) return;
        const arr = store.kwRanges.get(kw.id);
        if (arr && arr.length) addRanges(arr, pal[kw.colorIdx % 10].dot);
      });

      const frag = document.createDocumentFragment();
      buckets.forEach((info, px) => {
        const tick = document.createElement('div');
        tick.className = 'mk-tick';
        tick.style.top = px + 'px';
        tick.style.background = info.color;
        tick.title = '点击跳转到高亮位置';
        tick.addEventListener('click', (e) => {
          e.stopPropagation();
          jumpToRange(info.range);
        });
        frag.appendChild(tick);
      });
      bar.innerHTML = '';
      bar.appendChild(frag);
    }

    function escHtml(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function applyPos(el) {
      const w = store.ui.collapsed ? 46 : 300;
      const h = store.ui.collapsed ? 46 : 260;
      const maxX = Math.max(8, window.innerWidth - w - 8);
      const maxY = Math.max(8, window.innerHeight - h - 8);
      if (store.ui.x === null || store.ui.x === undefined) {
        el.style.left = 'auto';
        el.style.right = '16px';
        el.style.top = Math.min(maxY, Math.max(8, Number(store.ui.y) || 90)) + 'px';
      } else {
        store.ui.x = Math.min(maxX, Math.max(8, store.ui.x));
        store.ui.y = Math.min(maxY, Math.max(8, Number(store.ui.y) || 90));
        el.style.right = 'auto';
        el.style.left = store.ui.x + 'px';
        el.style.top = store.ui.y + 'px';
      }
    }

    function updateCountsInPlace() {
      if (!shadowRoot) return;
      const badge = shadowRoot.querySelector('.badge-total');
      if (badge) badge.textContent = store.totalHits + ' 处';
      const orbN = shadowRoot.querySelector('.orb-n');
      if (orbN) orbN.textContent = String(store.totalHits);
      const rows = shadowRoot.querySelectorAll('.kw-item[data-kwid]');
      for (let i = 0; i < rows.length; i++) {
        const id = rows[i].getAttribute('data-kwid');
        const cntEl = rows[i].querySelector('.cnt');
        if (!cntEl) continue;
        const cnt = (store.kwRanges.get(id) || []).length;
        cntEl.textContent = String(cnt);
        cntEl.className = 'cnt ' + (cnt > 0 ? 'hit' : 'miss');
      }
    }

    function renderPanelSoon() {
      if (panelRenderTimer) return;
      panelRenderTimer = setTimeout(() => {
        panelRenderTimer = null;
        renderPanel(false);
      }, 100);
    }

    function renderPanel(force) {
      if (!ensureRoot()) return;
      const box = shadowRoot.getElementById('rbhlBox');
      if (!box) return;

      // 用户正在面板输入框打字时，后台表格刷新仅原地更新命中数字，绝不抢焦点或打断输入
      const ae = shadowRoot.activeElement;
      if (force === false && ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT')) {
        updateCountsInPlace();
        return;
      }

      // 保留输入框草稿内容，避免重绘丢字
      const oldTa = shadowRoot.getElementById('rbhlInput');
      const draftVal = oldTa ? oldTa.value : '';

      if (store.ui.collapsed) {
        box.innerHTML = `<div class="orb" id="rbhlOrb" data-drag="1" title="展开高亮对比助手（Alt+H）"><div class="orb-t">高亮</div><div class="orb-n">${store.totalHits}</div></div>`;
        const orb = shadowRoot.getElementById('rbhlOrb');
        if (orb) applyPos(orb);
        return;
      }

      const pal = getPalette();
      let bodyHtml = '';

      if (store.ui.tab === 'main') {
        const filtered = store.keywords.filter((kw) => {
          const cnt = (store.kwRanges.get(kw.id) || []).length;
          if (store.ui.filter === 'hit') return cnt > 0;
          if (store.ui.filter === 'miss') return cnt === 0;
          return true;
        });

        const listHtml = filtered.length
          ? filtered.map((kw) => {
            const cnt = (store.kwRanges.get(kw.id) || []).length;
            const dotColor = pal[kw.colorIdx % 10].dot;
            return `
              <div class="kw-item ${kw.enabled ? '' : 'off'}" data-kwid="${escHtml(kw.id)}">
                <span class="dot" style="background:${dotColor}" data-act="kw-color" title="切换颜色"></span>
                <span class="kw-txt" data-act="kw-next" title="${escHtml(kw.text)}">${escHtml(kw.text)}</span>
                <span class="cnt ${cnt > 0 ? 'hit' : 'miss'}">${cnt}</span>
                <button class="mini-btn" data-act="kw-prev" title="上一个">↑</button>
                <button class="mini-btn" data-act="kw-next" title="下一个">↓</button>
                <button class="mini-btn" data-act="kw-toggle" title="${kw.enabled ? '停用' : '启用'}">${kw.enabled ? '✓' : '○'}</button>
                <button class="mini-btn del" data-act="kw-del" title="删除">×</button>
              </div>`;
          }).join('')
          : `<div class="empty">${store.keywords.length ? '当前筛选下无词条' : '输入多个词（直接用空格分隔即可）或划选网页文字'}</div>`;

        bodyHtml = `
          <div class="quick-bar">
            <button class="pill-toggle ${store.settings.crossTabSync ? 'on' : ''}" data-act="toggle-sync">🔗 跨页同步${store.settings.crossTabSync ? ' 开' : ''}</button>
            <button class="pill-toggle ${store.settings.autoPinSelection ? 'on' : ''}" data-act="toggle-autopin">📌 连续划词${store.settings.autoPinSelection ? ' 开' : ''}</button>
            <button class="pill-toggle ${store.settings.rowHighlight ? 'on' : ''}" data-act="toggle-row">▤ 整行${store.settings.rowHighlight ? ' 开' : ''}</button>
          </div>
          <div class="input-box">
            <textarea class="kw-ta" id="rbhlInput" placeholder="支持空格 / 换行 / 逗号分隔多个词；带空格短语可用双引号，如 &quot;Order 1024&quot;">${escHtml(draftVal)}</textarea>
            <div class="btn-row">
              <button class="glass-btn" data-act="add-kws">添加并高亮</button>
              <button class="sub-btn danger" data-act="clear-kws">清空</button>
            </div>
          </div>
          ${store.statusTip ? `<div class="tip">${escHtml(store.statusTip)}</div>` : ''}
          <div class="filter-row">
            <div>
              <button class="fbtn ${store.ui.filter === 'all' ? 'active' : ''}" data-act="f-all">全部(${store.keywords.length})</button>
              <button class="fbtn ${store.ui.filter === 'hit' ? 'active' : ''}" data-act="f-hit">命中</button>
              <button class="fbtn ${store.ui.filter === 'miss' ? 'active' : ''}" data-act="f-miss">未命中</button>
            </div>
            <div style="display:flex;gap:3px;">
              <button class="sub-btn" style="padding:2px 5px;font-size:10.5px;" data-act="copy-hit" title="复制已命中词条">复命中</button>
              <button class="sub-btn" style="padding:2px 5px;font-size:10.5px;" data-act="copy-miss" title="复制未命中词条">复未中</button>
            </div>
          </div>
          <div class="kw-list">${listHtml}</div>
        `;
      } else if (store.ui.tab === 'presets') {
        const pHtml = store.presets.length
          ? store.presets.map((p) => `
            <div class="wl-item" data-pid="${escHtml(p.id)}">
              <span class="wl-label" title="${escHtml(p.items.join(' '))}"><b>${escHtml(p.name)}</b> (${p.items.length}词)</span>
              <button class="sub-btn" style="padding:2px 6px;" data-act="preset-load">加载</button>
              <button class="mini-btn del" data-act="preset-del">×</button>
            </div>`).join('')
          : `<div class="empty">暂无保存的词组预设</div>`;
        bodyHtml = `
          <div style="display:flex;gap:6px;">
            <input type="text" id="rbhlPresetName" placeholder="输入预设名称（保存当前词单）" style="flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:6px 8px;font-size:12px;">
            <button class="glass-btn" style="flex:0 0 auto;" data-act="preset-save">保存</button>
          </div>
          ${store.statusTip ? `<div class="tip">${escHtml(store.statusTip)}</div>` : ''}
          <div class="kw-list">${pHtml}</div>
        `;
      } else {
        const wl = getWhitelist();
        const wlHtml = wl.map((r) => `
          <div class="wl-item" data-wid="${escHtml(r.id)}">
            <span class="wl-label" title="${escHtml(r.label)}">[${r.mode === 'path' ? '路径' : '整站'}] ${escHtml(r.label)}</span>
            <button class="mini-btn del" data-act="wl-del" title="移除">×</button>
          </div>`).join('');
        const gateLabel = store.recordingGate
          ? '请按 Alt/Ctrl/Shift (Esc清空)...'
          : (store.settings.gateKeys.length ? store.settings.gateKeys.join('+') : '无（直接划词）');
        bodyHtml = `
          <div class="set-row"><span>空格自动拆分多词</span><input type="checkbox" data-set="splitBySpace" ${store.settings.splitBySpace ? 'checked' : ''}></div>
          <div class="set-row"><span>智能数字/千分位容错</span><input type="checkbox" data-set="smartNumber" ${store.settings.smartNumber ? 'checked' : ''}></div>
          <div class="set-row"><span>整词匹配 (Whole Word)</span><input type="checkbox" data-set="wholeWord" ${store.settings.wholeWord ? 'checked' : ''}></div>
          <div class="set-row"><span>区分大小写 (Case)</span><input type="checkbox" data-set="caseSensitive" ${store.settings.caseSensitive ? 'checked' : ''}></div>
          <div class="set-row"><span>右侧滚动条彩色标尺</span><input type="checkbox" data-set="scrollMarkers" ${store.settings.scrollMarkers ? 'checked' : ''}></div>
          <div class="set-row"><span>划词最小字数 (${store.settings.minLength})</span><input type="range" min="1" max="10" value="${store.settings.minLength}" data-set="minLength" style="width:95px;"></div>
          <div class="set-row"><span>划词触发修饰键</span><button class="sub-btn" data-act="record-gate">${escHtml(gateLabel)}</button></div>
          <div class="set-row"><span>标尺防抖 (ms)</span><input type="number" min="0" max="2000" value="${store.settings.markerDebounce}" data-set="markerDebounce" style="width:72px;"></div>
          <div style="font-size:11px;color:#475569;margin-top:2px;">划词配色 JSON（亮色 / 暗色）</div>
          <textarea class="kw-ta" id="rbhlStyleLight" style="min-height:44px;font-size:11px;font-family:monospace;">${escHtml(JSON.stringify(store.settings.selStyleLight))}</textarea>
          <textarea class="kw-ta" id="rbhlStyleDark" style="min-height:44px;font-size:11px;font-family:monospace;">${escHtml(JSON.stringify(store.settings.selStyleDark))}</textarea>
          <button class="sub-btn" data-act="save-styles">应用自定义配色 JSON</button>
          <div style="font-size:11.5px;font-weight:700;color:#0f172a;margin-top:4px;">已启用白名单 (${wl.length})</div>
          <div style="display:flex;gap:6px;">
            <button class="sub-btn" style="flex:1;" data-act="wl-add-path">+ 锁定当前路径</button>
            <button class="sub-btn" style="flex:1;" data-act="wl-add-host">+ 锁定当前整站</button>
          </div>
          <div class="kw-list" style="max-height:110px;">${wlHtml}</div>
          <div style="display:flex;justify-content:space-between;padding-top:4px;">
            <span style="font-size:10.5px;color:#94a3b8;">v${VERSION} · Alt+H 显隐</span>
            <button class="sub-btn danger" data-act="reset-settings">恢复默认设置</button>
          </div>
        `;
      }

      box.innerHTML = `
        <div class="panel" id="rbhlPanel">
          <div class="hdr" data-drag="1">
            <div class="logo">H</div>
            <div class="title">数据高亮对比</div>
            <span class="badge-total">${store.totalHits} 处</span>
            <button class="ibtn" data-act="collapse" title="收起（Alt+H）">–</button>
          </div>
          <div class="tabs">
            <button class="tab ${store.ui.tab === 'main' ? 'active' : ''}" data-act="tab-main">核对高亮</button>
            <button class="tab ${store.ui.tab === 'presets' ? 'active' : ''}" data-act="tab-presets">词组预设</button>
            <button class="tab ${store.ui.tab === 'settings' ? 'active' : ''}" data-act="tab-settings">规则与白名单</button>
          </div>
          <div class="content">${bodyHtml}</div>
        </div>
      `;
      const panelEl = shadowRoot.getElementById('rbhlPanel');
      if (panelEl) applyPos(panelEl);
    }

    function bindBoxEvents(box) {
      box.addEventListener('click', (e) => {
        const target = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
        if (!target) return;
        const act = target.getAttribute('data-act');

        if (act === 'collapse') {
          store.ui.collapsed = true;
          saveUi();
          renderPanel();
        } else if (act === 'tab-main') {
          store.ui.tab = 'main'; saveUi(); renderPanel();
        } else if (act === 'tab-presets') {
          store.ui.tab = 'presets'; saveUi(); renderPanel();
        } else if (act === 'tab-settings') {
          store.ui.tab = 'settings'; saveUi(); renderPanel();
        } else if (act === 'toggle-sync') {
          store.settings.crossTabSync = !store.settings.crossTabSync;
          saveSettings();
          setTip(store.settings.crossTabSync ? '已开启跨标签页双屏同步' : '已关闭跨页同步');
          renderPanel();
        } else if (act === 'toggle-autopin') {
          store.settings.autoPinSelection = !store.settings.autoPinSelection;
          saveSettings();
          setTip(store.settings.autoPinSelection ? '连续划词将自动累加多色高亮' : '已切回单次临时划词');
          renderPanel();
        } else if (act === 'toggle-row') {
          store.settings.rowHighlight = !store.settings.rowHighlight;
          saveSettings();
          recalcHighlights();
        } else if (act === 'add-kws') {
          const ta = shadowRoot.getElementById('rbhlInput');
          if (!ta || !ta.value.trim()) return;
          const n = addKeywordsBatch(ta.value, false);
          ta.value = '';
          setTip(n > 0 ? `已添加 ${n} 个高亮词` : '关键词已存在或为空');
        } else if (act === 'clear-kws') {
          store.keywords = [];
          store.selText = '';
          saveKeywords();
          recalcHighlights();
          broadcastSync({ kind: 'keywords', keywords: [] });
        } else if (act === 'f-all' || act === 'f-hit' || act === 'f-miss') {
          store.ui.filter = act.slice(2);
          saveUi();
          renderPanel();
        } else if (act === 'copy-hit' || act === 'copy-miss') {
          const wantHit = act === 'copy-hit';
          const items = store.keywords.filter((k) => ((store.kwRanges.get(k.id) || []).length > 0) === wantHit).map((k) => k.text);
          if (!items.length) {
            setTip(wantHit ? '当前没有已命中词条' : '当前没有未命中词条');
          } else {
            copyText(items.join('\n'), `已复制 ${items.length} 条${wantHit ? '已命中' : '未命中'}数据`);
          }
        } else if (act === 'kw-color' || act === 'kw-prev' || act === 'kw-next' || act === 'kw-toggle' || act === 'kw-del') {
          const row = target.closest('[data-kwid]');
          const id = row && row.getAttribute('data-kwid');
          const idx = store.keywords.findIndex((k) => k.id === id);
          if (idx < 0) return;
          if (act === 'kw-color') {
            store.keywords[idx].colorIdx = (store.keywords[idx].colorIdx + 1) % 10;
            saveKeywords();
            recalcHighlights();
          } else if (act === 'kw-prev') {
            stepKeyword(id, -1);
          } else if (act === 'kw-next') {
            stepKeyword(id, 1);
          } else if (act === 'kw-toggle') {
            store.keywords[idx].enabled = !store.keywords[idx].enabled;
            saveKeywords();
            recalcHighlights();
          } else if (act === 'kw-del') {
            store.keywords.splice(idx, 1);
            saveKeywords();
            recalcHighlights();
            broadcastSync({ kind: 'keywords', keywords: store.keywords });
          }
        } else if (act === 'preset-save') {
          const inp = shadowRoot.getElementById('rbhlPresetName');
          const name = inp ? inp.value.trim() : '';
          if (!name) return setTip('请先输入预设名称');
          if (!store.keywords.length) return setTip('当前关键词列表为空');
          store.presets.push({
            id: 'pr_' + Date.now().toString(36),
            name,
            items: store.keywords.map((k) => k.text)
          });
          savePresets();
          if (inp) inp.value = '';
          setTip('已保存预设：' + name);
          renderPanel();
        } else if (act === 'preset-load' || act === 'preset-del') {
          const row = target.closest('[data-pid]');
          const pid = row && row.getAttribute('data-pid');
          const idx = store.presets.findIndex((p) => p.id === pid);
          if (idx < 0) return;
          if (act === 'preset-load') {
            const p = store.presets[idx];
            store.keywords = p.items.map((t, i) => ({
              id: 'kw_p_' + Date.now().toString(36) + '_' + i,
              text: t,
              colorIdx: i % 10,
              enabled: true
            }));
            saveKeywords();
            store.ui.tab = 'main';
            recalcHighlights();
            broadcastSync({ kind: 'keywords', keywords: store.keywords });
            setTip('已加载预设：' + p.name);
          } else {
            store.presets.splice(idx, 1);
            savePresets();
            renderPanel();
          }
        } else if (act === 'record-gate') {
          store.recordingGate = !store.recordingGate;
          renderPanel();
        } else if (act === 'wl-add-path') {
          activeRule = addWhitelistRule('path');
          setTip('已锁定当前页面路径');
          renderPanel();
        } else if (act === 'wl-add-host') {
          activeRule = addWhitelistRule('host');
          setTip('已锁定当前整个网站');
          renderPanel();
        } else if (act === 'wl-del') {
          const row = target.closest('[data-wid]');
          const wid = row && row.getAttribute('data-wid');
          const next = getWhitelist().filter((r) => r.id !== wid);
          saveWhitelist(next);
          if (!findMatchedRule(next, location)) {
            teardownAndReload();
          } else {
            renderPanel();
          }
        } else if (act === 'save-styles') {
          try {
            const sl = JSON.parse((shadowRoot.getElementById('rbhlStyleLight') || {}).value || '{}');
            const sd = JSON.parse((shadowRoot.getElementById('rbhlStyleDark') || {}).value || '{}');
            store.settings.selStyleLight = sl;
            store.settings.selStyleDark = sd;
            saveSettings();
            injectHighlightStyles();
            setTip('自定义配色已生效');
          } catch (err) {
            setTip('配色 JSON 格式有误，请检查引号与逗号');
          }
        } else if (act === 'reset-settings') {
          if (confirm('恢复所有高亮规则为默认设置？（不影响白名单和已保存预设）')) {
            store.settings = defaultSettings();
            saveSettings();
            injectHighlightStyles();
            recalcHighlights();
            renderPanel();
          }
        }
      });

      box.addEventListener('keydown', (e) => {
        if (e.target && e.target.id === 'rbhlInput' && e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const val = e.target.value;
          if (val.trim()) {
            const n = addKeywordsBatch(val, false);
            e.target.value = '';
            setTip(n > 0 ? `已添加 ${n} 个高亮词` : '关键词已存在');
          }
        }
      });

      box.addEventListener('change', (e) => {
        const el = e.target;
        const key = el && el.getAttribute ? el.getAttribute('data-set') : null;
        if (!key) return;
        if (el.type === 'checkbox') {
          store.settings[key] = el.checked;
        } else if (el.type === 'range' || el.type === 'number') {
          store.settings[key] = Number(el.value) || 0;
        }
        saveSettings();
        recalcHighlights();
        renderPanel();
      });

      box.addEventListener('pointerdown', (e) => {
        const handle = e.target && e.target.closest ? e.target.closest('[data-drag]') : null;
        if (!handle || (e.target.closest && e.target.closest('button'))) return;
        const mover = shadowRoot.getElementById('rbhlPanel') || shadowRoot.getElementById('rbhlOrb');
        if (!mover) return;
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = mover.getBoundingClientRect();
        let moved = false;

        const onMove = (me) => {
          const dx = me.clientX - startX;
          const dy = me.clientY - startY;
          if (!moved && Math.hypot(dx, dy) > 3) moved = true;
          if (moved) {
            store.ui.x = rect.left + dx;
            store.ui.y = rect.top + dy;
            applyPos(mover);
          }
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onUp, true);
          if (moved) {
            saveUi();
          } else if (store.ui.collapsed) {
            store.ui.collapsed = false;
            saveUi();
            renderPanel();
          }
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
      });
    }

    function teardownAndReload() {
      clearAllCssHighlights();
      clearRowHighlights();
      if (rootHost) rootHost.remove();
      location.reload();
    }

    // =========================================================================
    // 9. 油猴菜单、动态表格监听与启动
    // =========================================================================
    safeRegisterMenu('👁 打开 / 收起高亮对比面板（Alt+H）', () => {
      store.ui.collapsed = !store.ui.collapsed;
      saveUi();
      renderPanel();
    });
    safeRegisterMenu('🔗 开启 / 关闭跨页双屏同步', () => {
      store.settings.crossTabSync = !store.settings.crossTabSync;
      saveSettings();
      setTip(store.settings.crossTabSync ? '已开启跨页双屏同步' : '已关闭跨页同步');
      renderPanel();
    });
    safeRegisterMenu('🚫 移除当前生效位置（关闭高亮）', () => {
      if (confirm('确定将当前位置移出高亮白名单并关闭？')) {
        const next = getWhitelist().filter((r) => !matchesRule(r, location));
        saveWhitelist(next);
        teardownAndReload();
      }
    });

    injectHighlightStyles();
    renderPanel();
    recalcHighlights();

    // 动态数据表格监听（防抖 + 滚动延迟重算）
    const mo = new MutationObserver((muts) => {
      for (let i = 0; i < muts.length; i++) {
        const t = muts[i].target;
        if (t && (t.id === '__rbhl_root' || t.id === '__rbHost' || (t.closest && t.closest('#__rbhl_root, #__rbHost')))) continue;
        scheduleRecalc(Math.max(100, Number(store.settings.mutationDebounce) || 300));
        return;
      }
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    window.addEventListener('scroll', () => {
      isScrolling = true;
      if (scrollEndTimer) clearTimeout(scrollEndTimer);
      scrollEndTimer = setTimeout(() => { isScrolling = false; }, 160);
    }, { passive: true, capture: true });

    window.addEventListener('resize', () => {
      renderMarkersSoon();
      const mover = shadowRoot && (shadowRoot.getElementById('rbhlPanel') || shadowRoot.getElementById('rbhlOrb'));
      if (mover) applyPos(mover);
    }, { passive: true });
  }
})();
