// ==UserScript==
// @name        RB 抢单助手（白名单温柔版）
// @namespace   https://rb-grab-gentle.local/
// @version     3.5.1
// @author       RB
// @downloadURL  https://raw.githubusercontent.com/boshi9957-crypto/tool-userscripts/main/RB-%E6%8A%A2%E5%8D%95.user.js
// @updateURL    https://raw.githubusercontent.com/boshi9957-crypto/tool-userscripts/main/RB-%E6%8A%A2%E5%8D%95.user.js
// @description 严格白名单生效（支持锁定单个页面位置或站点）的防风控自动抢单脚本，支持温柔/标准/竞速三档、通用防误判、手慢秒切下一单、错峰防撞车、自动过滤流水不足/流水计算单、零高频写盘
// @match       http://*/*
// @match       https://*/*
// @run-at      document-start
// @noframes
// @grant       unsafeWindow
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_deleteValue
// @grant       GM_registerMenuCommand
// @grant       GM_setClipboard
// ==/UserScript==

(function () {
  'use strict';

  // 仅在顶层页面运行，防重复加载
  if (window.top !== window.self) return;
  if (window.__rbGentleLoaded) return;
  window.__rbGentleLoaded = true;

  const VERSION = '3.5.1';
  const HOST = location.host;
  const WHITELIST_KEY = 'rb_whitelist_v33';
  const CFG_GM_KEY = 'rb_cfg_v33_' + HOST;
  const UI_GM_KEY = 'rb_ui_v33';
  const RUN_LOCAL_KEY = 'rb_local_run_v33';
  const ACTIVE_SESSION_KEY = '__rbGentleAct';
  const TAB_SESSION_KEY = '__rbGentleTabId';

  const pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

  // =========================================================================
  // 1. 严格白名单匹配（默认全站休眠，未命中白名单零 Hook / 零定时 / 零写入）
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

  function safeGMDel(key) {
    try {
      if (typeof GM_deleteValue === 'function') {
        GM_deleteValue(key);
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
    const exists = list.some((r) => r.host === info.host && r.mode === mode && (mode === 'host' || r.pathPrefix === pathPrefix));
    if (!exists) {
      list.push({
        id: 'rbw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        mode,
        host: info.host,
        pathPrefix,
        label: mode === 'path' ? (info.host + pathPrefix) : info.host,
        addedAt: Date.now()
      });
      saveWhitelist(list);
    }
    try { document.documentElement && document.documentElement.setAttribute('data-rb-reload', '1'); } catch (e) {}
    location.reload();
  }

  const initialList = getWhitelist();
  const activeRule = findMatchedRule(initialList, location);

  if (!activeRule) {
    safeRegisterMenu('✅ 仅对此页面位置启用 RB 抢单', () => addWhitelistRule('path'));
    safeRegisterMenu('🌐 对当前整个网站启用 RB 抢单', () => addWhitelistRule('host'));

    // 若同站点存在路径白名单（常见于 Vue/React Hash SPA 从登录页跳转到抢单页），仅挂一个极轻量的路由监听
    const hasSameHostPathRule = initialList.some((r) => r.host === location.host && r.mode === 'path');
    if (hasSameHostPathRule) {
      const checkSpaNav = () => {
        if (findMatchedRule(getWhitelist(), location)) {
          location.reload();
        }
      };
      window.addEventListener('hashchange', checkSpaNav, { passive: true });
      window.addEventListener('popstate', checkSpaNav, { passive: true });
    }
    return;
  }

  // =========================================================================
  // 2. 常量、三档防风控节奏与业务文本规则
  // =========================================================================
  const SPEED_PRESETS = {
    gentle: {
      name: '温柔',
      pollMin: 2500,
      pollMax: 4200,
      breatheEveryMin: 6,
      breatheEveryMax: 10,
      breatheMin: 5000,
      breatheMax: 7500,
      preClaimMin: 180,
      preClaimMax: 420,
      claimGapMin: 5000,
      claimGapMax: 8000,
      fullBase: 10000,
      fullStep: 1500,
      fullMax: 18000,
      fullJitter: 0.2,
      keepFreshMin: 45 * 60000,
      keepFreshMax: 60 * 60000,
      idleReload: 30000,
      domPreClickMin: 600,
      domPreClickMax: 1300,
      domConfirmMin: 700,
      domConfirmMax: 1400,
      missRetryMax: 2,
      missGapMin: 300,
      missGapMax: 600,
      failSleepMin: 2500,
      failSleepMax: 4500,
      antiCollide: false
    },
    standard: {
      name: '标准',
      pollMin: 1100,
      pollMax: 1900,
      breatheEveryMin: 0,
      breatheEveryMax: 0,
      breatheMin: 0,
      breatheMax: 0,
      preClaimMin: 50,
      preClaimMax: 140,
      claimGapMin: 2800,
      claimGapMax: 4200,
      fullBase: 6000,
      fullStep: 1000,
      fullMax: 11000,
      fullJitter: 0.15,
      keepFreshMin: 30 * 60000,
      keepFreshMax: 40 * 60000,
      idleReload: 20000,
      domPreClickMin: 300,
      domPreClickMax: 700,
      domConfirmMin: 500,
      domConfirmMax: 900,
      missRetryMax: 3,
      missGapMin: 100,
      missGapMax: 220,
      failSleepMin: 1500,
      failSleepMax: 2800,
      antiCollide: false
    },
    fast: {
      name: '竞速',
      pollMin: 250,
      pollMax: 500,
      breatheEveryMin: 0,
      breatheEveryMax: 0,
      breatheMin: 0,
      breatheMax: 0,
      preClaimMin: 0,
      preClaimMax: 40,
      claimGapMin: 300,
      claimGapMax: 700,
      fullBase: 2000,
      fullStep: 500,
      fullMax: 4000,
      fullJitter: 0.15,
      keepFreshMin: 25 * 60000,
      keepFreshMax: 35 * 60000,
      idleReload: 20000,
      domPreClickMin: 80,
      domPreClickMax: 220,
      domConfirmMin: 160,
      domConfirmMax: 360,
      missRetryMax: 4,
      missGapMin: 40,
      missGapMax: 110,
      failSleepMin: 400,
      failSleepMax: 900,
      antiCollide: true
    }
  };

  const MAX_BODY = 300 * 1024;
  const MAX_REQ_BODY = 64 * 1024;
  const MAX_FAIL = 100;
  const RELOAD_GAP = 1500;
  const TRIED_TTL = 30000;
  const HEAL_GAP = 20000;
  const BLOCK_TTL = 10 * 60000;
  const DOM_SCAN_TTL = 2500;
  const OWNER_STALE_MS = 90000;
  const WATCHDOG_INTERVAL = 30000;
  const WATCHDOG_STALL_MS = 4 * 60000;
  const CFG_HEADER_SAVE_GAP = 5 * 60000;
  const MAX_TRIED_ITEMS = 200;
  const MAX_BLOCKED_ITEMS = 200;
  const MAX_LOGS = 40;

  const STATIC_RE = /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|ogg|pdf|zip|wasm)(?:[?#]|$)/i;
  const TEXTY_RE = /(?:application\/(?:json|javascript|x-javascript|x-www-form-urlencoded)|text\/(?:plain|javascript))/i;
  const FULL_RE = /上限|已达|超出|超过|limit|quota|最多|已满|达到|未完成|先完成|待审核|审核中|尚未完成/i;
  const INSUFF_RE = /流水不足|流水计算|计算流水|核对流水|查流水|流水未达|未达流水|流水异常|流水不符|打码不足|打码量不足|有效投注不足|余额不足|金额不足|额度不足|资金不足|保证金不足|insufficient/i;
  const MISS_MSG_RE = /请勿重复|重复操作|重复提交|重复领|处理中|锁定|占用|已被|手慢|不存在|已领|已抢|失效|结束|抢完|领完/i;
  const FAIL_MSG_RE = /请勿重复|重复操作|重复提交|重复领|手慢|已被(?:抢|领|接|占|锁|处理|其他|他人|别人)|(?:订单|任务|单子)(?:已被|已失效|已结束|已抢|已领|不存在|处理中|锁定)|处理中|锁定|占用|不存在|失效|抢完|领完|失败|错误|异常|不能|不可|无法|拒绝|驳回|上限|已达|超出|超过|已满|最多|不足|无权限|没有权限|权限不足|禁止|封禁|冻结|频繁|过快|风控|验证码|滑块|未登录|请登录|重新登|过期|未授权|error|fail|invalid|denied|duplicate|already/i;
  const EXPLICIT_OK_MSG_RE = /(?:抢单|接单|领取|认领|操作|提交|请求)成功|^成功$|^ok$|^success$/i;
  const FLOW_WORD_RE = /流水/;
  const FLOW_POS_RE = /流水(?:正常|充足|已达标|达标|通过|满足|够|完成|ok|pass)/i;
  const FLOW_BOOL_KEY_RE = /^(?:is)?(?:flow|turnover|dama|water)(?:insufficient|notenough|lack|short|fail|unmet|needcalc|calc)|^(?:need|show|has)(?:flowcalc|calcflow|checkflow|flowcheck|flowbutton|flowbtn)$/i;
  const FLOW_TEXT_KEY_RE = /(?:flow|turnover|dama|water|bet|audit|risk|result|reason|remark|tip|tag|label|warn)/i;
  const FLOW_LEARN_KEY_RE = /(?:flow|turnover|dama|bet|water|calc|audit|risk|check|valid|warn|special|status|flag|type|code|result|reason|limit|insufficient)/i;
  const FLOW_STRICT_KEY_RE = /(?:flow|turnover|dama|water|calc)/i;
  const PERM_RE = /无权限|没有权限|权限不足|forbidden|禁止|封禁|冻结/i;
  const RISK_RE = /频繁|过快|风控|验证码|校验|滑块|限制|操作太快|请求过于频繁|too\s+many|rate\s*limit|captcha/i;
  const CAPTCHA_RE = /验证码|滑块|人机|图形验证|安全验证|captcha|geetest|recaptcha|turnstile/i;
  const AUTH_MSG_RE = /登录|login|token|过期|expire|unauthor|未授权|凭证|重新登陆|失效/i;
  const CLAIM_TEXT_RE = /^(?:立即)?(?:领取|认领|接单|抢单|领单|抢)$/;
  const BAD_TEXT_RE = /已|取消|撤销|释放|退回|驳回|拒绝|删除|关闭|重置|详情|查看|流水/;
  const CLAIM_URL_RE = /(?:claim|grab|accept|rob|snatch|receive|take|抢)/i;
  const CLAIM_URL_EXCLUDE_RE = /(?:message|msg|notice|notify|language|cookie|heartbeat|ping|track|log|report|analytics|metric|stat|config|dict|menu|unread)/i;
  const LIST_URL_HINT_RE = /(?:list|page|query|pool|hall|wait|pending|todo|unclaim|order|task)/i;
  const DYN_AUTH_HEADER_RE = /^(?:authorization|x-?auth|x-?access-?token|x-?token|token|access-?token|x-?sign|sign|signature|x-?session|session|x-?csrf-?token|x-?xsrf-?token|csrf-?token|xsrf-?token|x-?nonce|x-?ticket|x-?jwt|bearer)/i;
  const FIXED_HEADER_RE = /^(?:content-type|accept|accept-language|x-requested-with|origin|referer|user-agent|content-length|host|connection|sec-|cache-control|pragma)/i;

  function randInt(min, max) {
    const a = Math.min(min, max);
    const b = Math.max(min, max);
    return Math.floor(a + Math.random() * (b - a + 1));
  }

  function jitter(base, ratio) {
    const delta = base * (ratio || 0.15);
    return Math.max(300, Math.round(base + (Math.random() * 2 - 1) * delta));
  }

  function getSpeed() {
    return SPEED_PRESETS[state.ui.speed] || SPEED_PRESETS.gentle;
  }

  function dayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function normText(text) {
    if (typeof text !== 'string') return '';
    try {
      const parsed = JSON.parse(text);
      return JSON.stringify(parsed);
    } catch (e) {
      return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
  }

  function shortMsgOf(text) {
    const norm = normText(text);
    try {
      const obj = JSON.parse(norm);
      if (obj && typeof obj === 'object') {
        const msg = obj.msg || obj.message || obj.error || obj.errMsg || obj.errmsg || obj.detail || obj.info || obj.tips || obj.reason || (typeof obj.data === 'string' ? obj.data : '');
        if (typeof msg === 'string' && msg.trim()) {
          return msg.trim().replace(/\s+/g, ' ').slice(0, 22);
        }
      }
    } catch (e) {}
    return norm.replace(/\s+/g, ' ').trim().slice(0, 22);
  }

  function mmss(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0 ? (m + ':' + String(r).padStart(2, '0')) : (r + 's');
  }

  function isLoginPage() {
    return /(?:\/login|\/signin|\/sign-in|#\/login|#\/signin)/i.test(location.pathname + location.hash);
  }

  function cloneHeaders(h) {
    const out = {};
    if (!h || typeof h !== 'object') return out;
    const keys = Object.keys(h);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (h[k] !== undefined && h[k] !== null) out[k] = String(h[k]);
    }
    return out;
  }

  function isDynamicAuthHeader(name) {
    const k = String(name || '').trim().toLowerCase();
    if (!k || FIXED_HEADER_RE.test(k)) return false;
    return DYN_AUTH_HEADER_RE.test(k);
  }

  function sanitizeUrlForDiag(rawUrl) {
    try {
      const u = new URL(rawUrl, location.href);
      return u.origin + u.pathname;
    } catch (e) {
      return String(rawUrl || '').split('?')[0];
    }
  }

  // =========================================================================
  // 3. 状态对象与标签页身份
  // =========================================================================
  function getTabId() {
    try {
      let id = sessionStorage.getItem(TAB_SESSION_KEY);
      if (!id) {
        id = 't_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        sessionStorage.setItem(TAB_SESSION_KEY, id);
      }
      return id;
    } catch (e) {
      return 't_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    }
  }

  const TAB_ID = getTabId();

  function defaultRunState() {
    return {
      running: false,
      owner: '',
      ownerBeat: 0,
      ok: 0,
      tries: 0,
      failStreak: 0,
      lastReload: Date.now(),
      tried: {},
      lastOkAt: 0,
      claimCooldownUntil: 0,
      pendingRefresh: false,
      todayKey: dayKey(),
      todayOk: 0,
      healCount: 0,
      lastHeal: 0,
      domFails: 0,
      domCooldownUntil: 0,
      domMode: false,
      fullUntil: 0,
      fullStreak: 0,
      fullTotal: 0,
      blocked: {},
      skipped: 0,
      apiBroken: false,
      apiBrokenAt: 0,
      apiProbeFails: 0,
      shapeSince: 0,
      apiProbeAt: 0,
      authFails: 0,
      lastAuthAt: 0,
      resumeLogin: false,
      lastAuthStop: 0,
      riskUntil: 0,
      riskStreak: 0,
      lastAt: 0,
      lastOk: null,
      lastText: '',
      lastErr: ''
    };
  }

  function defaultUiState() {
    return {
      collapsed: false,
      hidden: false,
      x: null,
      y: null,
      speed: 'gentle',
      filterFlow: true
    };
  }

  const state = {
    logs: new Map(),
    listCfg: null,
    acceptCfg: null,
    flowRule: null,
    domFlowHits: 0,
    domSnapCache: null,
    domSnapAt: 0,
    missSwitchCount: 0,
    cfgDirty: false,
    lastCfgSaveAt: 0,
    running: false,
    runId: 0,
    hooked: false,
    phase: 'idle',
    lastLoopTick: Date.now(),
    warn: '',
    soft: '',
    badStreak: 0,
    errStreak: 0,
    claimHttpBadStreak: 0,
    claimBizBadStreak: 0,
    claimBizHealedOnce: false,
    backoff: 1,
    loopStart: 0,
    loopCount: 0,
    nextBreatheAt: randInt(6, 10),
    nextKeepFreshMs: randInt(SPEED_PRESETS.gentle.keepFreshMin, SPEED_PRESETS.gentle.keepFreshMax),
    skipNow: 0,
    lastDomTry: 0,
    resetConfirmUntil: 0,
    probingLogin: false,
    ui: defaultUiState(),
    run: defaultRunState()
  };

  function configured() {
    return !!(state.listCfg && state.acceptCfg && state.listCfg.url && state.acceptCfg.url);
  }

  function apiOn() {
    return configured() && !state.run.apiBroken;
  }

  function cooldownLeft() {
    const now = Date.now();
    const sp = getSpeed();
    if (state.run.claimCooldownUntil > now) {
      return Math.min(sp.claimGapMax, state.run.claimCooldownUntil - now);
    }
    return 0;
  }

  function fullLeft() {
    const now = Date.now();
    const sp = getSpeed();
    if (state.run.fullUntil > now) {
      return Math.min(Math.round(sp.fullMax * 1.3), state.run.fullUntil - now);
    }
    return 0;
  }

  function riskLeft() {
    const now = Date.now();
    if (state.run.riskUntil > now) {
      return Math.min(5 * 60000, state.run.riskUntil - now);
    }
    return 0;
  }

  function todayCount() {
    const k = dayKey();
    if (state.run.todayKey !== k) {
      state.run.todayKey = k;
      state.run.todayOk = 0;
    }
    return state.run.todayOk || 0;
  }

  // =========================================================================
  // 4. 零高频写盘存储（运行态放 localStorage，GM_setValue 仅存极低频静态配置）
  // =========================================================================
  function pruneMap(mapObj, ttl, maxEntries) {
    const out = {};
    if (!mapObj || typeof mapObj !== 'object') return out;
    const now = Date.now();
    const entries = [];
    const keys = Object.keys(mapObj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const ts = Number(mapObj[k]) || 0;
      if (ts > 0 && now - ts < ttl) {
        entries.push([k, ts]);
      }
    }
    if (entries.length > maxEntries) {
      entries.sort((a, b) => b[1] - a[1]);
      entries.length = maxEntries;
    }
    for (let i = 0; i < entries.length; i++) {
      out[entries[i][0]] = entries[i][1];
    }
    return out;
  }

  function pruneRunState() {
    state.run.tried = pruneMap(state.run.tried, TRIED_TTL, MAX_TRIED_ITEMS);
    state.run.blocked = pruneMap(state.run.blocked, BLOCK_TTL, MAX_BLOCKED_ITEMS);
  }

  function loadLocalRun() {
    try {
      const raw = localStorage.getItem(RUN_LOCAL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          state.run = Object.assign(defaultRunState(), parsed);
          pruneRunState();
        }
      }
    } catch (e) {}
  }

  function writeLocalRunSync() {
    pruneRunState();
    try {
      localStorage.setItem(RUN_LOCAL_KEY, JSON.stringify(state.run));
    } catch (e) {}
  }

  let saveRunTimer = null;
  let saveRunResolvers = [];

  function flushSaveRun() {
    if (saveRunTimer) {
      clearTimeout(saveRunTimer);
      saveRunTimer = null;
    }
    writeLocalRunSync();
    const list = saveRunResolvers;
    saveRunResolvers = [];
    for (let i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) {}
    }
  }

  function saveRun() {
    return new Promise((resolve) => {
      saveRunResolvers.push(resolve);
      if (!saveRunTimer) {
        saveRunTimer = setTimeout(flushSaveRun, 300);
      }
    });
  }

  function saveRunNow() {
    flushSaveRun();
    return Promise.resolve();
  }

  function loadStaticCfgAndUi() {
    const savedUi = safeGMGet(UI_GM_KEY, null);
    if (savedUi && typeof savedUi === 'object') {
      state.ui = Object.assign(defaultUiState(), savedUi);
      if (!SPEED_PRESETS[state.ui.speed]) state.ui.speed = 'gentle';
      if (state.ui.filterFlow === undefined) state.ui.filterFlow = true;
    }
    const savedCfg = safeGMGet(CFG_GM_KEY, null);
    if (savedCfg && typeof savedCfg === 'object') {
      state.listCfg = savedCfg.listCfg ? Object.assign({}, savedCfg.listCfg, { headers: cloneHeaders(savedCfg.listCfg.headers) }) : null;
      state.acceptCfg = savedCfg.acceptCfg ? Object.assign({}, savedCfg.acceptCfg, { headers: cloneHeaders(savedCfg.acceptCfg.headers) }) : null;
      state.flowRule = (savedCfg.flowRule && savedCfg.flowRule.path) ? Object.assign({}, savedCfg.flowRule) : null;
      state.lastCfgSaveAt = savedCfg.savedAt || Date.now();
    }
    const sp = getSpeed();
    state.nextKeepFreshMs = randInt(sp.keepFreshMin, sp.keepFreshMax);
  }

  function saveCfgNow() {
    state.cfgDirty = false;
    state.lastCfgSaveAt = Date.now();
    if (!state.listCfg && !state.acceptCfg && !state.flowRule) {
      safeGMDel(CFG_GM_KEY);
      return;
    }
    safeGMSet(CFG_GM_KEY, {
      listCfg: state.listCfg ? Object.assign({}, state.listCfg, { headers: cloneHeaders(state.listCfg.headers) }) : null,
      acceptCfg: state.acceptCfg ? Object.assign({}, state.acceptCfg, { headers: cloneHeaders(state.acceptCfg.headers) }) : null,
      flowRule: state.flowRule ? Object.assign({}, state.flowRule) : null,
      savedAt: state.lastCfgSaveAt
    });
  }

  function saveCfgThrottled() {
    state.cfgDirty = true;
    if (Date.now() - state.lastCfgSaveAt >= CFG_HEADER_SAVE_GAP) {
      saveCfgNow();
    }
  }

  let saveUiTimer = null;
  function saveUi() {
    if (saveUiTimer) clearTimeout(saveUiTimer);
    saveUiTimer = setTimeout(() => {
      saveUiTimer = null;
      safeGMSet(UI_GM_KEY, state.ui);
    }, 400);
  }

  function saveUiNow() {
    if (saveUiTimer) {
      clearTimeout(saveUiTimer);
      saveUiTimer = null;
    }
    safeGMSet(UI_GM_KEY, state.ui);
  }

  // =========================================================================
  // 5. 多标签页互斥接管（纯原生 BroadcastChannel + storage 事件，零 GM 写入）
  // =========================================================================
  let bc = null;
  try {
    if (typeof BroadcastChannel === 'function') {
      bc = new BroadcastChannel('rb_gentle_ch_' + HOST);
      bc.onmessage = (ev) => {
        const msg = ev && ev.data;
        if (!msg || msg.tabId === TAB_ID) return;
        if (msg.type === 'claim_owner' && state.running) {
          handleTakenOverByOther(msg.tabId);
        }
      };
    }
  } catch (e) {}

  function notifyTakeover() {
    try {
      bc && bc.postMessage({ type: 'claim_owner', tabId: TAB_ID, ts: Date.now() });
    } catch (e) {}
  }

  function handleTakenOverByOther(otherOwner) {
    if (!state.running) return;
    state.running = false;
    state.runId++;
    state.phase = 'idle';
    dropLock();
    state.warn = '已被其它标签页接管，本页已暂停';
    state.soft = '';
    if (otherOwner) {
      state.run.owner = otherOwner;
      state.run.running = true;
    }
    renderSoon();
  }

  window.addEventListener('storage', (e) => {
    if (e.key !== RUN_LOCAL_KEY || !e.newValue) return;
    try {
      const next = JSON.parse(e.newValue);
      if (!next || typeof next !== 'object') return;
      if (!state.running) {
        state.run = Object.assign(defaultRunState(), next);
        renderSoon();
      } else if (next.running && next.owner && next.owner !== TAB_ID) {
        handleTakenOverByOther(next.owner);
      }
    } catch (err) {}
  });

  function isOwnerStale(runObj) {
    if (!runObj || !runObj.owner) return true;
    if (runObj.owner === TAB_ID) return true;
    const beat = Number(runObj.ownerBeat) || 0;
    return !beat || (Date.now() - beat > OWNER_STALE_MS);
  }

  // =========================================================================
  // 6. 防后台节流且防卡死的 sleep(ms)（Blob Web Worker + 主线程兜底）
  // =========================================================================
  let sleepWorker = null;
  let sleepSeq = 0;
  const sleepWaiters = new Map();

  function destroySleepWorker() {
    if (sleepWorker) {
      try { sleepWorker.terminate(); } catch (e) {}
      sleepWorker = null;
    }
    sleepWaiters.forEach((entry) => {
      try { clearTimeout(entry.fallback); } catch (e) {}
      try { entry.resolve(); } catch (e) {}
    });
    sleepWaiters.clear();
  }

  function getSleepWorker() {
    if (sleepWorker) return sleepWorker;
    try {
      const blob = new Blob([
        'self.onmessage=function(e){var d=e.data;setTimeout(function(){self.postMessage(d.id);},d.ms);};'
      ], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const w = new Worker(url);
      URL.revokeObjectURL(url);
      w.onmessage = (e) => {
        const entry = sleepWaiters.get(e.data);
        if (entry) {
          sleepWaiters.delete(e.data);
          clearTimeout(entry.fallback);
          entry.resolve();
        }
      };
      w.onerror = () => destroySleepWorker();
      w.onmessageerror = () => destroySleepWorker();
      sleepWorker = w;
      return w;
    } catch (e) {
      return null;
    }
  }

  function sleep(ms) {
    const delay = Math.max(0, Number(ms) || 0);
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const w = getSleepWorker();
      if (!w) {
        setTimeout(finish, delay);
        return;
      }
      const id = ++sleepSeq;
      const fallbackMs = Math.max(delay * 2, delay + 10000);
      const fallback = setTimeout(() => {
        if (sleepWaiters.has(id)) {
          sleepWaiters.delete(id);
          destroySleepWorker();
          finish();
        }
      }, fallbackMs);
      sleepWaiters.set(id, { resolve: finish, fallback });
      try {
        w.postMessage({ id, ms: delay });
      } catch (e) {
        sleepWaiters.delete(id);
        clearTimeout(fallback);
        destroySleepWorker();
        setTimeout(finish, delay);
      }
    });
  }

  async function sleepChunked(totalMs, runId, phaseName) {
    const end = Date.now() + Math.max(0, totalMs);
    while (state.running && state.runId === runId) {
      const rem = end - Date.now();
      if (rem <= 0) break;
      touchLoop(phaseName || state.phase);
      await sleep(Math.min(rem, 1500));
    }
  }

  // =========================================================================
  // 7. Web Lock 防冻结 & 用户活跃检测
  // =========================================================================
  let lockRelease = null;

  function holdLock() {
    if (lockRelease) return;
    try {
      if (navigator.locks && typeof navigator.locks.request === 'function') {
        navigator.locks.request('rb-grab-gentle-keepalive', () => new Promise((res) => {
          lockRelease = res;
        })).catch(() => {});
      }
    } catch (e) {}
  }

  function dropLock() {
    if (lockRelease) {
      try { lockRelease(); } catch (e) {}
      lockRelease = null;
    }
  }

  let lastActWrite = 0;
  function markActive(e) {
    if (e && e.isTrusted === false) return;
    const now = Date.now();
    if (now - lastActWrite < 1000) return;
    lastActWrite = now;
    try { sessionStorage.setItem(ACTIVE_SESSION_KEY, String(now)); } catch (err) {}
  }

  function idleMs() {
    try {
      const t = Number(sessionStorage.getItem(ACTIVE_SESSION_KEY) || 0);
      if (!t) return 60000;
      return Math.max(0, Date.now() - t);
    } catch (e) {
      return 60000;
    }
  }

  ['mousedown', 'keydown', 'wheel', 'touchstart'].forEach((evt) => {
    window.addEventListener(evt, markActive, { capture: true, passive: true });
  });

  // =========================================================================
  // 8. 网络拦截（document-start 直接挂在 pageWin，零 postMessage 损耗）
  // =========================================================================
  function serBody(b) {
    if (b === undefined || b === null) return null;
    if (typeof b === 'string') {
      return b.length <= MAX_REQ_BODY ? b : null;
    }
    if (typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) {
      const s = b.toString();
      return s.length <= MAX_REQ_BODY ? s : null;
    }
    if (typeof FormData !== 'undefined' && b instanceof FormData) {
      const entries = [];
      let total = 0;
      try {
        for (const pair of b.entries()) {
          if (typeof pair[1] !== 'string') continue;
          const k = String(pair[0]).slice(0, 256);
          const v = pair[1].slice(0, 4096);
          total += k.length + v.length;
          if (total > MAX_REQ_BODY) break;
          entries.push([k, v]);
        }
      } catch (e) {}
      return { kind: 'fd', entries };
    }
    return null;
  }

  async function readCapped(resp, maxBytes, timeoutMs) {
    const limit = maxBytes || MAX_BODY;
    const waitMs = timeoutMs || 15000;
    if (!resp) return null;
    if (resp.body && typeof resp.body.getReader === 'function') {
      let reader = null;
      let timer = null;
      try {
        reader = resp.body.getReader();
        let timedOut = false;
        timer = setTimeout(() => {
          timedOut = true;
          try { reader && reader.cancel(); } catch (e) {}
        }, waitMs);
        const dec = new TextDecoder('utf-8', { fatal: false });
        let out = '';
        let total = 0;
        while (true) {
          const chunk = await reader.read();
          if (timedOut) return null;
          if (chunk.done) break;
          const val = chunk.value;
          if (val) {
            total += val.byteLength || val.length || 0;
            if (total > limit) {
              try { await reader.cancel(); } catch (e) {}
              return null;
            }
            out += dec.decode(val, { stream: true });
          }
        }
        out += dec.decode();
        return out;
      } catch (e) {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        if (reader) {
          try { reader.releaseLock(); } catch (e) {}
        }
      }
    }
    try {
      const txt = await resp.text();
      return (typeof txt === 'string' && txt.length <= limit) ? txt : null;
    } catch (e) {
      return null;
    }
  }

  function installNetworkHooks() {
    if (pageWin.__rbGentleHooked) {
      state.hooked = true;
      return;
    }
    pageWin.__rbGentleHooked = true;

    // 屏蔽主动刷新时的离开确认弹窗
    pageWin.addEventListener('beforeunload', (e) => {
      try {
        if (document.documentElement && document.documentElement.getAttribute('data-rb-reload') === '1') {
          e.stopImmediatePropagation();
        }
      } catch (err) {}
    }, true);

    // 拦截 fetch
    if (typeof pageWin.fetch === 'function') {
      const origFetch = pageWin.fetch;
      pageWin.fetch = function (input, init) {
        let reqUrl = '';
        let reqMethod = 'GET';
        let reqHeaders = {};
        let reqBody = null;
        try {
          if (typeof input === 'string') {
            reqUrl = input;
          } else if (input && typeof input === 'object') {
            reqUrl = input.url || String(input);
            if (input.method) reqMethod = input.method;
            if (input.headers && typeof input.headers.forEach === 'function') {
              input.headers.forEach((v, k) => { reqHeaders[k] = v; });
            }
          }
          if (init && typeof init === 'object') {
            if (init.method) reqMethod = init.method;
            if (init.headers) {
              if (typeof Headers !== 'undefined' && init.headers instanceof Headers) {
                init.headers.forEach((v, k) => { reqHeaders[k] = v; });
              } else if (Array.isArray(init.headers)) {
                init.headers.forEach((pair) => { if (pair && pair.length >= 2) reqHeaders[pair[0]] = pair[1]; });
              } else if (typeof init.headers === 'object') {
                Object.keys(init.headers).forEach((k) => { reqHeaders[k] = init.headers[k]; });
              }
            }
            if ('body' in init) reqBody = serBody(init.body);
          }
        } catch (e) {}

        const absUrl = (() => {
          try { return new URL(reqUrl, location.href).href; } catch (e) { return reqUrl; }
        })();

        const p = origFetch.apply(this, arguments);
        if (!STATIC_RE.test(absUrl)) {
          p.then((res) => {
            try {
              if (!res || res.bodyUsed || res.type === 'opaque') return;
              const ct = res.headers ? (res.headers.get('content-type') || '') : '';
              if (ct && !TEXTY_RE.test(ct)) return;
              const cl = res.headers ? Number(res.headers.get('content-length') || 0) : 0;
              if (cl > MAX_BODY) return;
              const cloned = res.clone();
              readCapped(cloned, MAX_BODY, 15000).then((respText) => {
                if (typeof respText === 'string') {
                  recordCaptured({
                    url: absUrl,
                    method: String(reqMethod || 'GET').toUpperCase(),
                    headers: reqHeaders,
                    body: reqBody,
                    status: res.status,
                    respText
                  });
                }
              }).catch(() => {});
            } catch (e) {}
          }).catch(() => {});
        }
        return p;
      };
    }

    // 拦截 XMLHttpRequest.prototype
    if (pageWin.XMLHttpRequest && pageWin.XMLHttpRequest.prototype) {
      const proto = pageWin.XMLHttpRequest.prototype;
      const origOpen = proto.open;
      const origSetHeader = proto.setRequestHeader;
      const origSend = proto.send;

      proto.open = function (method, url) {
        try {
          const absUrl = new URL(String(url || ''), location.href).href;
          this.__rbg = {
            method: String(method || 'GET').toUpperCase(),
            url: absUrl,
            headers: {},
            body: null
          };
        } catch (e) {
          this.__rbg = null;
        }
        return origOpen.apply(this, arguments);
      };

      proto.setRequestHeader = function (k, v) {
        try {
          if (this.__rbg && k) this.__rbg.headers[String(k)] = String(v);
        } catch (e) {}
        return origSetHeader.apply(this, arguments);
      };

      proto.send = function (body) {
        const meta = this.__rbg;
        if (meta && !STATIC_RE.test(meta.url)) {
          try { meta.body = serBody(body); } catch (e) {}
          this.addEventListener('loadend', function onLoadEnd() {
            try {
              const ct = this.getResponseHeader ? (this.getResponseHeader('content-type') || '') : '';
              if (ct && !TEXTY_RE.test(ct)) return;
              let respText = null;
              if (!this.responseType || this.responseType === 'text') {
                respText = typeof this.responseText === 'string' ? this.responseText : null;
              } else if (this.responseType === 'json' && this.response !== null && this.response !== undefined) {
                respText = JSON.stringify(this.response);
              }
              if (typeof respText === 'string' && respText.length <= MAX_BODY) {
                recordCaptured({
                  url: meta.url,
                  method: meta.method,
                  headers: meta.headers,
                  body: meta.body,
                  status: this.status,
                  respText
                });
              }
            } catch (e) {
            } finally {
              try { delete this.__rbg; } catch (err) {}
            }
          }, { once: true });
        } else {
          try { delete this.__rbg; } catch (err) {}
        }
        return origSend.apply(this, arguments);
      };
    }

    state.hooked = true;
  }

  // document-start 阶段立刻挂钩
  installNetworkHooks();

  // =========================================================================
  // 9. 请求记录、接口自动学习、流水单多维过滤、动态鉴权头同步与脏配置自愈
  // =========================================================================
  function findArrays(obj, prefix, depth, out) {
    if (!obj || typeof obj !== 'object' || depth > 3) return;
    if (Array.isArray(obj)) {
      out.push({ path: prefix, arr: obj });
      return;
    }
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = obj[k];
      if (!v || typeof v !== 'object') continue;
      const next = prefix ? (prefix + '.' + k) : k;
      if (Array.isArray(v)) {
        out.push({ path: next, arr: v });
      } else if (depth < 3) {
        findArrays(v, next, depth + 1, out);
      }
    }
  }

  function detectArray(obj) {
    const all = [];
    findArrays(obj, '', 0, all);
    if (!all.length) return null;
    for (let i = 0; i < all.length; i++) {
      const a = all[i].arr;
      if (a.length > 0 && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0])) return all[i];
    }
    for (let i = 0; i < all.length; i++) {
      const a = all[i].arr;
      if (a.length === 0) continue;
      return all[i];
    }
    return all[0];
  }

  function getByPath(obj, path) {
    if (!path) return obj;
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length; i++) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function findFieldWithValue(el, targetVal, prefix, depth) {
    if (!el || typeof el !== 'object' || depth > 2) return null;
    const target = String(targetVal);
    const keys = Object.keys(el);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = el[k];
      const p = prefix ? (prefix + '.' + k) : k;
      if ((typeof v === 'string' || typeof v === 'number') && String(v) === target) {
        return p;
      }
      if (v && typeof v === 'object' && !Array.isArray(v) && depth < 2) {
        const sub = findFieldWithValue(v, targetVal, p, depth + 1);
        if (sub) return sub;
      }
    }
    return null;
  }

  function candidateIds(item) {
    const ids = new Set();
    const addId = (v) => {
      if (v === null || v === undefined) return;
      const s = String(v).trim();
      if (s.length >= 2 && s.length <= 64 && !/^\s+$/.test(s)) ids.add(s);
    };
    const scanObj = (obj, depth) => {
      if (!obj || typeof obj !== 'object' || depth > 2) return;
      Object.keys(obj).forEach((k) => {
        const v = obj[k];
        if ((typeof v === 'string' || typeof v === 'number') && /(?:id|no|code|key|sn|order)/i.test(k)) {
          addId(v);
        } else if (v && typeof v === 'object' && !Array.isArray(v)) {
          scanObj(v, depth + 1);
        }
      });
    };

    if (typeof item.body === 'string' && item.body) {
      try {
        scanObj(JSON.parse(item.body), 0);
      } catch (e) {
        try {
          const usp = new URLSearchParams(item.body);
          usp.forEach((v, k) => { if (/(?:id|no|code|key|sn|order)/i.test(k)) addId(v); });
        } catch (err) {}
      }
    } else if (item.body && item.body.kind === 'fd' && Array.isArray(item.body.entries)) {
      item.body.entries.forEach((pair) => {
        if (/(?:id|no|code|key|sn|order)/i.test(pair[0])) addId(pair[1]);
      });
    }

    try {
      const u = new URL(item.url, location.href);
      u.searchParams.forEach((v, k) => {
        if (/(?:id|no|code|key|sn|order)/i.test(k)) addId(v);
      });
      const segs = u.pathname.split('/').filter(Boolean);
      segs.forEach((seg) => {
        if (/^[0-9]{2,}$/.test(seg) || /^[A-Za-z0-9_-]{6,}$/.test(seg)) {
          if (!/^(?:api|v1|v2|v3|order|orders|claim|grab|accept|receive|take|list|page)$/i.test(seg)) {
            addId(seg);
          }
        }
      });
    } catch (e) {}

    return Array.from(ids);
  }

  function looksLikeClaim(method, url, body) {
    if (method === 'GET' || method === 'HEAD') return false;
    try {
      const u = new URL(url, location.href);
      const path = u.pathname;
      if (CLAIM_URL_EXCLUDE_RE.test(path)) return false;
      if (!CLAIM_URL_RE.test(path)) return false;
    } catch (e) {
      return false;
    }
    return candidateIds({ url, method, body }).length > 0;
  }

  function isFailMsgText(msg) {
    if (typeof msg !== 'string') return false;
    const s = msg.replace(/\s+/g, ' ').trim();
    if (!s) return false;
    if (EXPLICIT_OK_MSG_RE.test(s) && !/不成功|未成功|失败|请勿重复|已被/i.test(s)) return false;
    return FAIL_MSG_RE.test(s);
  }

  function isSuccessRaw(status, text, forClaim) {
    if (status < 200 || status >= 300) return false;
    try {
      const d = JSON.parse(text);
      if (d && typeof d === 'object') {
        if (d.success === false || d.ok === false || d.flag === false || d.result === false || d.status === false || d.error === true) return false;
        if (typeof d.error === 'string' && d.error.trim()) return false;
        if (typeof d.status === 'string' && /^(?:fail|failed|error|err|false|denied|reject|rejected)$/i.test(d.status.trim())) return false;
        if (typeof d.result === 'string' && /^(?:fail|failed|error|err|false|denied|reject|rejected)$/i.test(d.result.trim())) return false;
        if (typeof d.status === 'number' && d.status !== 0 && d.status !== 1 && d.status !== 200 && d.status !== 20000) return false;
        if ('code' in d && d.code !== null && d.code !== undefined) {
          const c = String(d.code).trim();
          const cl = c.toLowerCase();
          if (c !== '0' && c !== '200' && c !== '20000' && cl !== 'ok' && cl !== 'success') return false;
        }
        const errCodeKeys = ['errCode', 'errcode', 'errorCode', 'error_code', 'errno', 'retCode', 'retcode'];
        for (let i = 0; i < errCodeKeys.length; i++) {
          const k = errCodeKeys[i];
          if (k in d && d[k] !== null && d[k] !== undefined && d[k] !== '') {
            const ec = String(d[k]).trim().toLowerCase();
            if (ec !== '0' && ec !== '200' && ec !== '20000' && ec !== 'ok' && ec !== 'success') return false;
          }
        }
        if (forClaim && d.data === false) return false;
        const msgFields = [d.msg, d.message, d.errMsg, d.errmsg, d.detail, d.info, d.tips, d.reason];
        if (forClaim && typeof d.data === 'string' && d.data.length <= 120) {
          msgFields.push(d.data);
        }
        for (let i = 0; i < msgFields.length; i++) {
          if (typeof msgFields[i] === 'string' && isFailMsgText(msgFields[i])) return false;
        }
      }
    } catch (e) {
      if (forClaim && typeof text === 'string' && text.length <= 200 && isFailMsgText(normText(text))) {
        return false;
      }
    }
    return true;
  }

  function isAuthFail(status, data, text) {
    if (status === 401 || status === 403) return true;
    if (data && typeof data === 'object') {
      const c = String(data.code === undefined ? '' : data.code);
      if (c === '401' || c === '403') return true;
      if (c && c !== '0' && c !== '200' && AUTH_MSG_RE.test(normText(text))) return true;
    }
    return false;
  }

  // 增强版 JSON 流水不足/流水计算判定（支持数组递归、深层字段、语义布尔值及已学成规则）
  function itemInsufficient(it, depth) {
    const d = depth || 0;
    if (!state.ui.filterFlow) return false;
    if (!it || typeof it !== 'object' || d > 4) return false;

    if (d === 0 && state.flowRule && state.flowRule.path) {
      const rv = getByPath(it, state.flowRule.path);
      if (rv !== undefined && rv !== null && String(rv) === String(state.flowRule.val)) {
        return true;
      }
    }

    if (Array.isArray(it)) {
      for (let i = 0; i < it.length; i++) {
        const v = it[i];
        if (typeof v === 'string' && v.length <= 500) {
          if (INSUFF_RE.test(v)) return true;
          if (FLOW_WORD_RE.test(v) && !FLOW_POS_RE.test(v)) return true;
        } else if (v && typeof v === 'object' && itemInsufficient(v, d + 1)) {
          return true;
        }
      }
      return false;
    }

    const keys = Object.keys(it);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = it[k];
      if (typeof v === 'string' && v.length <= 500) {
        if (INSUFF_RE.test(v)) return true;
        if (FLOW_TEXT_KEY_RE.test(k) && FLOW_WORD_RE.test(v) && !FLOW_POS_RE.test(v)) return true;
      } else if (v === true && FLOW_BOOL_KEY_RE.test(k)) {
        return true;
      } else if (v && typeof v === 'object' && itemInsufficient(v, d + 1)) {
        return true;
      }
    }
    return false;
  }

  // 页面表格 DOM 流水/流水计算特征检测（兼容普通表、ElementUI 固定列、AntD data-row-key）
  function compactText(el) {
    return String((el && (el.innerText || el.textContent)) || '').replace(/\s+/g, '').trim();
  }

  function elemHasFlowMarker(el) {
    if (!el) return false;
    const full = compactText(el);
    if (!full) return false;
    if (INSUFF_RE.test(full)) return true;
    const items = el.querySelectorAll('a, button, [role="button"], .el-button, .ant-btn, .el-tag, .ant-tag, span, div');
    for (let i = 0; i < items.length; i++) {
      const node = items[i];
      if (node.children && node.children.length > 2) continue;
      const t = compactText(node);
      if (t.length >= 2 && t.length <= 16 && FLOW_WORD_RE.test(t) && !FLOW_POS_RE.test(t)) {
        return true;
      }
    }
    return false;
  }

  function getPairedRowEls(rowEl) {
    const out = [];
    if (!rowEl) return out;
    out.push(rowEl);
    try {
      const rowKey = rowEl.getAttribute && rowEl.getAttribute('data-row-key');
      if (rowKey) {
        const tbl = rowEl.closest('.ant-table, table') || document;
        const siblings = tbl.querySelectorAll('tr[data-row-key]');
        for (let i = 0; i < siblings.length; i++) {
          if (siblings[i] !== rowEl && siblings[i].getAttribute('data-row-key') === rowKey) {
            out.push(siblings[i]);
          }
        }
      }
      const elTable = rowEl.closest && rowEl.closest('.el-table');
      if (elTable) {
        const tbody = rowEl.parentElement;
        if (tbody && tbody.tagName === 'TBODY') {
          const idx = Array.prototype.indexOf.call(tbody.children, rowEl);
          if (idx >= 0) {
            const bodies = elTable.querySelectorAll('.el-table__body-wrapper tbody, .el-table__fixed-right .el-table__fixed-body-wrapper tbody, .el-table__fixed .el-table__fixed-body-wrapper tbody');
            for (let b = 0; b < bodies.length; b++) {
              const peer = bodies[b].children[idx];
              if (peer && out.indexOf(peer) === -1) out.push(peer);
            }
          }
        }
      }
    } catch (e) {}
    return out;
  }

  function isDomButtonFlowBlocked(btn) {
    if (!state.ui.filterFlow || !btn) return false;
    try {
      const td = btn.closest && btn.closest('td, [role="cell"], .cell');
      if (td) {
        const tdTxt = compactText(td);
        if (FLOW_WORD_RE.test(tdTxt) && !FLOW_POS_RE.test(tdTxt)) return true;
      }
      const rowEl = btn.closest && btn.closest('tr, [role="row"], .el-table__row, .ant-table-row, li, [class*="row"], [class*="item"]');
      if (rowEl) {
        const group = getPairedRowEls(rowEl);
        for (let i = 0; i < group.length; i++) {
          if (elemHasFlowMarker(group[i])) return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function scanDomTableFlowState() {
    const snap = {
      hasTable: false,
      flowCells: new Set(),
      flowRowTexts: [],
      cleanCells: new Set(),
      cleanRowTexts: []
    };
    try {
      const visited = new Set();
      const rows = document.querySelectorAll('tbody tr, [role="row"], .el-table__row, .ant-table-row');
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (visited.has(r)) continue;
        if (r.closest && r.closest('#__rbHost')) continue;
        if (r.querySelector && r.querySelector('th')) continue;
        if (!isVisible(r)) continue;

        const group = getPairedRowEls(r);
        let isFlow = false;
        let combined = '';
        const cellTexts = [];

        for (let g = 0; g < group.length; g++) {
          const gr = group[g];
          visited.add(gr);
          if (elemHasFlowMarker(gr)) isFlow = true;
          const t = compactText(gr);
          if (t) combined += '|' + t;
          const tds = gr.querySelectorAll('td, [role="cell"]');
          for (let c = 0; c < tds.length; c++) {
            const ct = compactText(tds[c]);
            if (ct.length >= 5 && ct.length <= 80) cellTexts.push(ct);
          }
        }

        if (!combined) continue;
        snap.hasTable = true;
        if (isFlow) {
          snap.flowRowTexts.push(combined);
          for (let c = 0; c < cellTexts.length; c++) snap.flowCells.add(cellTexts[c]);
        } else {
          snap.cleanRowTexts.push(combined);
          for (let c = 0; c < cellTexts.length; c++) snap.cleanCells.add(cellTexts[c]);
        }
      }
    } catch (e) {}
    return snap;
  }

  function getCachedDomFlowSnap(force) {
    if (!state.ui.filterFlow) return null;
    const now = Date.now();
    if (!force && state.domSnapCache && (now - state.domSnapAt < DOM_SCAN_TTL)) {
      return state.domSnapCache;
    }
    state.domSnapCache = scanDomTableFlowState();
    state.domSnapAt = now;
    return state.domSnapCache;
  }

  function rowMatchTokens(row, oid) {
    const out = [];
    const seen = new Set();
    const pushTok = (val, minLen) => {
      if (val === null || val === undefined) return;
      const s = String(val).replace(/\s+/g, '').trim();
      if (s.length >= minLen && s.length <= 64 && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    };
    pushTok(oid, 4);
    if (row && typeof row === 'object') {
      const keys = Object.keys(row);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = row[k];
        if (typeof v === 'string' || typeof v === 'number') {
          if (/(?:order|sn|no|code|id|bill|trade|withdraw)/i.test(k)) {
            pushTok(v, 6);
          }
        }
      }
    }
    return out;
  }

  function matchRowInDomBuckets(tokens, cellsSet, rowTexts) {
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.length >= 5 && cellsSet.has(tok)) return true;
      if (tok.length >= 8) {
        for (let j = 0; j < rowTexts.length; j++) {
          if (rowTexts[j].indexOf(tok) !== -1) return true;
        }
      }
    }
    return false;
  }

  function isRowFlowBlockedByDom(row, oid, domSnap) {
    if (!state.ui.filterFlow || !domSnap || !domSnap.hasTable || !domSnap.flowRowTexts.length) return false;
    const tokens = rowMatchTokens(row, oid);
    if (!tokens.length) return false;
    return matchRowInDomBuckets(tokens, domSnap.flowCells, domSnap.flowRowTexts);
  }

  function collectScalarFields(obj, prefix, depth, out) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 1) return;
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = obj[k];
      const path = prefix ? (prefix + '.' + k) : k;
      if (typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length > 0 && v.length <= 40)) {
        if (FLOW_LEARN_KEY_RE.test(k)) {
          out.push({ path, key: k, val: v });
        }
      } else if (v && typeof v === 'object' && !Array.isArray(v) && depth < 1) {
        collectScalarFields(v, path, depth + 1, out);
      }
    }
  }

  function learnFlowRuleFromDom(arr, domSnap) {
    if (!state.ui.filterFlow || !domSnap || !domSnap.hasTable || !Array.isArray(arr) || !arr.length) return;
    const badRows = [];
    const goodRows = [];
    for (let i = 0; i < arr.length; i++) {
      const row = arr[i];
      if (!row || typeof row !== 'object') continue;
      const rawId = state.listCfg ? getByPath(row, state.listCfg.idField) : '';
      const oid = rawId === null || rawId === undefined ? '' : String(rawId);
      const tokens = rowMatchTokens(row, oid);
      if (!tokens.length) continue;
      if (domSnap.flowRowTexts.length && matchRowInDomBuckets(tokens, domSnap.flowCells, domSnap.flowRowTexts)) {
        badRows.push(row);
      } else if (domSnap.cleanRowTexts.length && matchRowInDomBuckets(tokens, domSnap.cleanCells, domSnap.cleanRowTexts)) {
        goodRows.push(row);
      }
    }

    // 持续防误杀校验：若已有学成规则命中了正常单，立即撤销
    if (state.flowRule && state.flowRule.path && goodRows.length) {
      for (let i = 0; i < goodRows.length; i++) {
        const gv = getByPath(goodRows[i], state.flowRule.path);
        if (gv !== undefined && gv !== null && String(gv) === String(state.flowRule.val)) {
          state.flowRule = null;
          saveCfgNow();
          break;
        }
      }
    }

    if (state.flowRule || !badRows.length || goodRows.length < 2) return;

    const cands = [];
    collectScalarFields(badRows[0], '', 0, cands);
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      const targetStr = String(c.val);
      const allBadMatch = badRows.every((r) => {
        const v = getByPath(r, c.path);
        return v !== undefined && v !== null && String(v) === targetStr;
      });
      if (!allBadMatch) continue;
      const anyGoodMatch = goodRows.some((r) => {
        const v = getByPath(r, c.path);
        return v !== undefined && v !== null && String(v) === targetStr;
      });
      if (anyGoodMatch) continue;

      if ((FLOW_STRICT_KEY_RE.test(c.key) && badRows.length >= 1) || badRows.length >= 2) {
        state.flowRule = { path: c.path, val: c.val, learnedAt: Date.now() };
        saveCfgNow();
        break;
      }
    }
  }

  function refreshCfgHeaders(item) {
    if (!item || !item.headers) return;
    let sameHost = false;
    try { sameHost = new URL(item.url, location.href).host === HOST; } catch (e) {}
    if (!sameHost) return;

    let changed = false;
    const syncOne = (cfg) => {
      if (!cfg) return;
      if (!cfg.headers) cfg.headers = {};
      const exactMatch = cfg.url === item.url && cfg.method === item.method;
      Object.keys(item.headers).forEach((k) => {
        const val = String(item.headers[k]);
        if (exactMatch && !FIXED_HEADER_RE.test(k)) {
          if (cfg.headers[k] !== val) {
            cfg.headers[k] = val;
            changed = true;
          }
        } else if (isDynamicAuthHeader(k)) {
          if (cfg.headers[k] !== val) {
            cfg.headers[k] = val;
            changed = true;
          }
        }
      });
    };
    syncOne(state.listCfg);
    syncOne(state.acceptCfg);
    if (changed) saveCfgThrottled();
  }

  function gcLogs() {
    const now = Date.now();
    const keepHist = !apiOn();
    state.logs.forEach((entry) => {
      if (!entry.hist) return;
      if (!keepHist) {
        entry.hist = [];
      } else {
        entry.hist = entry.hist.filter((h) => now - h.ts < 10 * 60000).slice(-3);
      }
    });
  }

  function recordCaptured(p) {
    if (!p || !p.url) return;
    let sameHost = false;
    try { sameHost = new URL(p.url, location.href).host === HOST; } catch (e) {}
    if (!sameHost) return;

    const key = p.method + ' ' + p.url;
    let parsed = null;
    try { parsed = JSON.parse(p.respText); } catch (e) {}
    const arrInfo = parsed ? detectArray(parsed) : null;
    const claimLike = !arrInfo && p.respText.length < 2000 && looksLikeClaim(p.method, p.url, p.body);

    const prev = state.logs.get(key);
    const hist = prev && Array.isArray(prev.hist) ? prev.hist : [];
    if (arrInfo && arrInfo.arr.length > 0 && !apiOn()) {
      hist.push({ ts: Date.now(), path: arrInfo.path, arr: arrInfo.arr.slice(0, 100) });
      while (hist.length > 3) hist.shift();
    }

    const entry = {
      key,
      url: p.url,
      method: p.method,
      headers: cloneHeaders(p.headers),
      body: p.body,
      status: p.status,
      respPreview: p.respText.slice(0, 400),
      arrPath: arrInfo ? arrInfo.path : '',
      arrLen: arrInfo ? arrInfo.arr.length : 0,
      claimLike,
      count: (prev ? prev.count : 0) + 1,
      ts: Date.now(),
      hist
    };

    if (state.logs.has(key)) state.logs.delete(key);
    state.logs.set(key, entry);
    while (state.logs.size > MAX_LOGS) {
      const oldest = state.logs.keys().next().value;
      state.logs.delete(oldest);
    }

    refreshCfgHeaders(entry);

    if (claimLike) {
      const norm = normText(p.respText);
      const ok = isSuccessRaw(p.status, p.respText, true);
      const msg = shortMsgOf(p.respText);
      if (ok) {
        registerResult(true, msg || '接单成功', 'ok');
      } else if (INSUFF_RE.test(norm)) {
        registerResult(false, msg || '流水/余额不足', 'skip');
      } else if (FULL_RE.test(norm)) {
        registerResult(false, msg || '名额已满', 'full');
      } else if (PERM_RE.test(norm)) {
        registerResult(false, msg || '无权限', 'perm');
        if (state.running) stopLoop('权限受限：' + (msg || '请检查账号状态'));
      }
      if (!apiOn()) {
        setTimeout(() => autoLock(), 200);
      }
    }

    renderSoon();
  }

  function autoLock() {
    if (apiOn()) return;
    let claimEntry = null;
    state.logs.forEach((it) => {
      if (it.claimLike && (!claimEntry || it.ts > claimEntry.ts)) claimEntry = it;
    });
    if (!claimEntry) return;

    const cIds = candidateIds(claimEntry);
    if (!cIds.length) {
      state.run.domMode = true;
      saveRun();
      return;
    }

    const hits = [];
    state.logs.forEach((it) => {
      if (it.key === claimEntry.key || !it.hist || !it.hist.length) return;
      for (let hi = it.hist.length - 1; hi >= 0; hi--) {
        const snap = it.hist[hi];
        for (let ai = 0; ai < snap.arr.length; ai++) {
          const row = snap.arr[ai];
          if (!row || typeof row !== 'object') continue;
          for (let ci = 0; ci < cIds.length; ci++) {
            const field = findFieldWithValue(row, cIds[ci], '', 0);
            if (field) {
              hits.push({
                entry: it,
                arrayPath: snap.path,
                idField: field,
                oldId: cIds[ci],
                score: (LIST_URL_HINT_RE.test(it.url) ? 10 : 0) + (snap.ts / 1e13)
              });
              return;
            }
          }
        }
      }
    });

    if (!hits.length) {
      state.run.domMode = true;
      saveRun();
      return;
    }

    hits.sort((a, b) => b.score - a.score);
    const best = hits[0];
    state.listCfg = {
      key: best.entry.key,
      url: best.entry.url,
      method: best.entry.method,
      headers: cloneHeaders(best.entry.headers),
      body: best.entry.body,
      arrayPath: best.arrayPath,
      idField: best.idField
    };
    state.acceptCfg = {
      key: claimEntry.key,
      url: claimEntry.url,
      method: claimEntry.method,
      headers: cloneHeaders(claimEntry.headers),
      body: claimEntry.body,
      oldId: best.oldId
    };
    state.run.domMode = false;
    state.run.apiBroken = false;
    state.run.apiBrokenAt = 0;
    state.run.apiProbeFails = 0;
    state.run.shapeSince = 0;
    state.run.domFails = 0;
    state.claimHttpBadStreak = 0;
    state.claimBizBadStreak = 0;
    state.claimBizHealedOnce = false;
    state.warn = '';
    saveCfgNow();
    saveRun();
    gcLogs();
    renderSoon();
  }

  function invalidateLearnedCfg(reason) {
    state.listCfg = null;
    state.acceptCfg = null;
    state.flowRule = null;
    state.domSnapCache = null;
    state.domSnapAt = 0;
    state.run.apiBroken = false;
    state.run.apiBrokenAt = 0;
    state.run.apiProbeFails = 0;
    state.run.domMode = true;
    state.run.domFails = 0;
    state.run.domCooldownUntil = 0;
    state.run.failStreak = 0;
    state.run.shapeSince = 0;
    state.run.lastErr = String(reason || '接口配置作废，已切回重新学习');
    state.claimHttpBadStreak = 0;
    state.claimBizBadStreak = 0;
    state.claimBizHealedOnce = false;
    state.soft = '接口配置已变更，正在重新学习...';
    saveCfgNow();
    saveRun();
    renderSoon();
  }

  function markApiBroken(reason) {
    state.run.apiBroken = true;
    if (!state.run.apiBrokenAt) state.run.apiBrokenAt = Date.now();
    state.run.domMode = true;
    state.run.domFails = 0;
    state.run.domCooldownUntil = 0;
    state.run.shapeSince = 0;
    state.run.healCount = 0;
    state.run.apiProbeAt = Date.now();
    state.run.lastErr = String(reason || '接口临时失效');
    saveRun();
    renderSoon();
  }

  // =========================================================================
  // 10. 请求封装（单一 AbortController 覆盖 fetch + res.text 全程）
  // =========================================================================
  function prepBody(body, method) {
    if (method === 'GET' || method === 'HEAD' || body === null || body === undefined) return undefined;
    if (typeof body === 'object' && body.kind === 'fd' && Array.isArray(body.entries)) {
      const fd = new FormData();
      body.entries.forEach((pair) => fd.append(pair[0], pair[1]));
      return fd;
    }
    return body;
  }

  async function fetchTextT(url, opts, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      try { ctrl.abort(); } catch (e) {}
    }, timeoutMs || 15000);
    try {
      const merged = Object.assign({}, opts, { signal: ctrl.signal, credentials: 'include' });
      const res = await fetch(url, merged);
      const text = await res.text();
      return { status: res.status, ok: res.ok, text };
    } finally {
      clearTimeout(timer);
    }
  }

  function buildAcceptRequest(orderId) {
    const cfg = state.acceptCfg;
    const oldId = String(cfg.oldId);
    const newId = String(orderId);
    const replaceStr = (s) => (typeof s === 'string' && oldId ? s.split(oldId).join(newId) : s);

    const url = replaceStr(cfg.url);
    const headers = cloneHeaders(cfg.headers);
    let body = cfg.body;
    if (typeof body === 'string') {
      body = replaceStr(body);
    } else if (body && body.kind === 'fd' && Array.isArray(body.entries)) {
      body = {
        kind: 'fd',
        entries: body.entries.map((pair) => [pair[0], replaceStr(pair[1])])
      };
    }
    return {
      url,
      opts: {
        method: cfg.method || 'POST',
        headers,
        body: prepBody(body, cfg.method || 'POST')
      }
    };
  }

  async function claimOne(orderId) {
    const req = buildAcceptRequest(orderId);
    try {
      const res = await fetchTextT(req.url, req.opts, 15000);
      const norm = normText(res.text);
      const ok = isSuccessRaw(res.status, res.text, true);
      return {
        id: orderId,
        ok,
        status: res.status,
        text: res.text,
        norm,
        short: shortMsgOf(res.text),
        full: !ok && FULL_RE.test(norm),
        insuff: !ok && INSUFF_RE.test(norm),
        perm: !ok && PERM_RE.test(norm),
        risk: res.status === 429 || (!ok && RISK_RE.test(norm)),
        captcha: !ok && CAPTCHA_RE.test(norm)
      };
    } catch (e) {
      return {
        id: orderId,
        ok: false,
        status: 0,
        text: '',
        norm: '',
        short: '网络超时/中断',
        full: false,
        insuff: false,
        perm: false,
        risk: false,
        captcha: false
      };
    }
  }

  async function probeApi() {
    if (!state.listCfg) return false;
    try {
      const res = await fetchTextT(state.listCfg.url, {
        method: state.listCfg.method || 'GET',
        headers: cloneHeaders(state.listCfg.headers),
        body: prepBody(state.listCfg.body, state.listCfg.method || 'GET')
      }, 12000);
      if (res.status < 200 || res.status >= 300) return false;
      const data = JSON.parse(res.text);
      if (isAuthFail(res.status, data, res.text)) return false;
      const arr = getByPath(data, state.listCfg.arrayPath);
      return Array.isArray(arr);
    } catch (e) {
      return false;
    }
  }

  // =========================================================================
  // 11. DOM 点击兜底（拟人停顿 + 整行过滤流水/流水计算单）与安全刷新
  // =========================================================================
  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
  }

  function isDisabledEl(el) {
    if (!el) return true;
    if (el.disabled) return true;
    if (el.getAttribute('aria-disabled') === 'true') return true;
    const cls = String(el.className || '');
    return /(?:^|\s|-)disabled(?:\s|$|-)/i.test(cls);
  }

  function findClaimButton() {
    const nodes = document.querySelectorAll('button, a, [role="button"], .ant-btn, .el-button, span[class*="btn"], div[class*="btn"]');
    let domSkipped = 0;
    let found = null;
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.closest && el.closest('#__rbHost')) continue;
      if (el.children && el.children.length > 3) continue;
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, '').trim();
      if (txt.length < 1 || txt.length > 8) continue;
      if (BAD_TEXT_RE.test(txt)) continue;
      if (!CLAIM_TEXT_RE.test(txt)) continue;
      if (!isVisible(el) || isDisabledEl(el)) continue;
      if (isDomButtonFlowBlocked(el)) {
        domSkipped++;
        continue;
      }
      found = el;
      break;
    }
    if (domSkipped > 0) {
      state.skipNow = domSkipped;
      state.domFlowHits += domSkipped;
    }
    return found;
  }

  async function confirmIfAsked(runId) {
    const sp = getSpeed();
    await sleep(randInt(sp.domConfirmMin, sp.domConfirmMax));
    if (!state.running || state.runId !== runId) return;
    const dialogs = document.querySelectorAll('.ant-modal, .ant-popover, .el-message-box, .el-dialog, [role="dialog"], [role="alertdialog"], .modal, .van-dialog, .layui-layer');
    for (let i = 0; i < dialogs.length; i++) {
      const d = dialogs[i];
      if (!isVisible(d)) continue;
      const btns = d.querySelectorAll('button, a, [role="button"], .layui-layer-btn0');
      for (let j = 0; j < btns.length; j++) {
        const b = btns[j];
        const t = (b.innerText || b.textContent || '').replace(/\s+/g, '').trim();
        if (/^(?:确定|确认|是|好的|OK|提交|领取|接单)$/i.test(t) && isVisible(b) && !isDisabledEl(b)) {
          b.click();
          return;
        }
      }
    }
  }

  async function tryAutoClaim(runId) {
    const btn = findClaimButton();
    if (!btn) return false;
    const sp = getSpeed();
    await sleep(randInt(sp.domPreClickMin, sp.domPreClickMax));
    if (!state.running || state.runId !== runId) return false;
    if (!isVisible(btn) || isDisabledEl(btn) || isDomButtonFlowBlocked(btn)) return false;
    btn.click();
    await confirmIfAsked(runId);
    return true;
  }

  async function reloadPage(runId) {
    if (!navigator.onLine) {
      await sleep(3000);
      return state.running && state.runId === runId;
    }
    state.run.lastReload = Date.now();
    await saveRunNow();
    if (state.cfgDirty) saveCfgNow();
    try { document.documentElement.setAttribute('data-rb-reload', '1'); } catch (e) {}
    location.reload();
    await sleep(12000);
    try { document.documentElement.removeAttribute('data-rb-reload'); } catch (e) {}
    return state.running && state.runId === runId;
  }

  // =========================================================================
  // 12. 结果登记、风控退避、认证失败与异常处理
  // =========================================================================
  function registerResult(ok, shortMsg, kind) {
    const sp = getSpeed();
    const now = Date.now();
    state.run.tries = (state.run.tries || 0) + 1;
    state.run.lastAt = now;
    state.run.lastOk = !!ok;
    state.run.lastText = shortMsg || (ok ? '成功' : '失败');

    if (!ok && kind === 'skip') {
      state.run.skipped = (state.run.skipped || 0) + 1;
    } else if (!ok && kind === 'full') {
      state.run.fullStreak = (state.run.fullStreak || 0) + 1;
      state.run.fullTotal = (state.run.fullTotal || 0) + 1;
      const baseWait = Math.min(sp.fullMax, sp.fullBase + (state.run.fullStreak - 1) * sp.fullStep);
      state.run.fullUntil = now + jitter(baseWait, sp.fullJitter);
    } else if (ok) {
      state.run.fullStreak = 0;
      state.run.fullUntil = 0;
      state.run.riskStreak = 0;
      state.run.riskUntil = 0;
      state.run.failStreak = 0;
      state.claimHttpBadStreak = 0;
      state.claimBizBadStreak = 0;
      state.claimBizHealedOnce = false;
      state.run.ok = (state.run.ok || 0) + 1;
      state.run.todayOk = todayCount() + 1;
      state.run.lastOkAt = now;
      state.run.claimCooldownUntil = now + randInt(sp.claimGapMin, sp.claimGapMax);
      state.run.pendingRefresh = true;
    } else if (kind !== 'net' && kind !== 'risk') {
      state.run.failStreak = (state.run.failStreak || 0) + 1;
    }
    saveRun();
    renderSoon();
  }

  async function handleRiskThrottle(runId, msg, isCaptcha) {
    if (isCaptcha) {
      state.run.lastErr = '触发人工验证：' + (msg || '请手动完成验证');
      stopLoop('触发人工验证/验证码，请手动处理后再开始');
      return true;
    }
    state.run.riskStreak = (state.run.riskStreak || 0) + 1;
    const waitMs = state.run.riskStreak <= 1
      ? randInt(45000, 90000)
      : Math.min(5 * 60000, randInt(120000, 300000));
    state.run.riskUntil = Date.now() + waitMs;
    state.run.lastErr = '限流降温 ' + mmss(waitMs) + ' (' + (msg || '429') + ')';
    state.soft = '网站限流保护，温和降温 ' + mmss(waitMs);
    saveRun();
    renderSoon();
    await sleepChunked(waitMs, runId, 'risk');
    if (state.running && state.runId === runId) {
      state.soft = '';
    }
    return false;
  }

  async function authBad(runId, reason) {
    const now = Date.now();
    state.run.lastErr = '登录异常：' + (reason || '401/403');
    if (now - (state.run.lastAuthAt || 0) < 20000) {
      await sleepChunked(5000, runId, 'auth');
      return false;
    }
    state.run.lastAuthAt = now;
    state.run.authFails = (state.run.authFails || 0) + 1;
    if (state.run.authFails <= 2) {
      state.soft = '登录状态过期，正在温和刷新续登录...';
      renderSoon();
      if (now - (state.run.lastReload || 0) > 20000) {
        await reloadPage(runId);
      } else {
        await sleepChunked(6000, runId, 'auth');
      }
      return false;
    }
    state.run.resumeLogin = true;
    state.run.lastAuthStop = now;
    stopLoop('登录已失效或受限：请重新登录，恢复后将自动继续');
    return true;
  }

  async function noteBad(runId, kind, detail) {
    state.badStreak++;
    state.run.lastErr = (kind === 'shape' ? '格式变化' : '接口异常') + (detail ? (': ' + detail) : '');
    state.soft = kind === 'shape' ? '接口返回格式异常，观察中...' : '接口请求波动，温柔重试中...';
    renderSoon();
    if (state.badStreak < 5) return;

    state.badStreak = 0;
    const now = Date.now();
    if (kind === 'shape' && !state.run.shapeSince) state.run.shapeSince = now;
    if (now - (state.run.lastHeal || 0) < HEAL_GAP) return;

    state.run.healCount = (state.run.healCount || 0) + 1;
    state.run.lastHeal = now;

    if (state.run.healCount > 3) {
      if (kind === 'shape' && state.run.shapeSince && now - state.run.shapeSince > 5 * 60000) {
        markApiBroken('列表格式持续变化');
        return;
      }
      state.soft = '接口持续波动，温和等待恢复...';
      renderSoon();
      if (now - (state.run.lastReload || 0) > 5 * 60000 && idleMs() >= getSpeed().idleReload) {
        await reloadPage(runId);
      } else {
        const wait = Math.min(60000, state.run.healCount * 10000);
        await sleepChunked(wait, runId, 'heal');
      }
      return;
    }

    await reloadPage(runId);
  }

  // =========================================================================
  // 13. 主循环、启动停止与独立防假死看门狗
  // =========================================================================
  function touchLoop(phase) {
    const now = Date.now();
    state.lastLoopTick = now;
    if (phase) state.phase = phase;
    if (state.running && now - (state.run.ownerBeat || 0) >= 20000) {
      state.run.owner = TAB_ID;
      state.run.ownerBeat = now;
      saveRun();
    }
  }

  function startLoop(auto) {
    if (state.running) return;
    state.running = true;
    state.runId++;
    state.warn = '';
    state.soft = '';
    state.badStreak = 0;
    state.errStreak = 0;
    state.backoff = 1;
    state.loopStart = Date.now();
    state.loopCount = 0;
    state.phase = 'poll';
    state.lastLoopTick = Date.now();

    state.run.running = true;
    state.run.owner = TAB_ID;
    state.run.ownerBeat = Date.now();

    if (auto !== true) {
      state.run.resumeLogin = false;
      state.run.authFails = 0;
      state.run.fullUntil = 0;
      state.run.fullStreak = 0;
      state.run.riskUntil = 0;
      state.run.riskStreak = 0;
      state.run.blocked = {};
      state.run.tried = {};
      state.run.failStreak = 0;
      state.run.healCount = 0;
      state.run.domFails = 0;
      state.run.domCooldownUntil = 0;
      state.claimHttpBadStreak = 0;
      state.claimBizBadStreak = 0;
      state.claimBizHealedOnce = false;
      if (state.run.apiBroken) {
        state.run.apiProbeAt = 0;
      }
    }

    saveRunNow();
    notifyTakeover();
    holdLock();
    renderSoon();
    runLoop(state.runId);
  }

  function stopLoop(warnMsg) {
    state.running = false;
    state.runId++;
    state.phase = 'idle';
    state.warn = warnMsg || '';
    state.soft = '';
    state.run.running = false;
    if (!warnMsg) {
      state.run.resumeLogin = false;
    }
    saveRunNow();
    dropLock();
    renderSoon();
  }

  async function runLoop(runId) {
    try {
      while (state.running && state.runId === runId) {
        const sp = getSpeed();
        touchLoop('poll');

        // 1. 断网温和等待，不刷屏不刷新
        if (!navigator.onLine) {
          state.soft = '网络已断开，等待恢复...';
          renderSoon();
          await sleepChunked(3000, runId, 'offline');
          if (navigator.onLine && state.soft.includes('网络已断开')) {
            state.soft = '';
            renderSoon();
          }
          continue;
        }

        // 2. 限流降温等待
        const rLeft = riskLeft();
        if (rLeft > 0) {
          state.soft = '网站限流保护，温和降温 ' + mmss(rLeft);
          renderSoon();
          await sleepChunked(Math.min(rLeft, 2000), runId, 'risk');
          continue;
        }

        // 3. 抢单成功冷却
        const cLeft = cooldownLeft();
        if (cLeft > 0) {
          renderSoon();
          await sleepChunked(Math.min(cLeft, 1500), runId, 'cooldown');
          continue;
        }

        // 4. 满 5 单守候补位
        const fLeft = fullLeft();
        if (fLeft > 0) {
          renderSoon();
          await sleepChunked(Math.min(fLeft, 2000), runId, 'full');
          if (fullLeft() <= 0 && Date.now() - (state.run.lastReload || 0) > state.nextKeepFreshMs && idleMs() >= sp.idleReload) {
            state.nextKeepFreshMs = randInt(sp.keepFreshMin, sp.keepFreshMax);
            await reloadPage(runId);
          }
          continue;
        }

        // 5. 待刷新保活（距上次刷新超过周期且用户空闲才刷新）
        if (state.run.pendingRefresh) {
          state.run.pendingRefresh = false;
          if (Date.now() - (state.run.lastReload || 0) > state.nextKeepFreshMs && idleMs() >= sp.idleReload) {
            state.nextKeepFreshMs = randInt(sp.keepFreshMin, sp.keepFreshMax);
            await reloadPage(runId);
            continue;
          }
        }

        // 6. 接口失效期间每 5 分钟探测一次，连续失败 3 次或超 15 分钟自动作废重学
        if (configured() && state.run.apiBroken) {
          const now = Date.now();
          if (now - (state.run.apiProbeAt || 0) > 5 * 60000) {
            state.run.apiProbeAt = now;
            const ok = await probeApi();
            if (!state.running || state.runId !== runId) break;
            if (ok) {
              state.run.apiBroken = false;
              state.run.apiBrokenAt = 0;
              state.run.apiProbeFails = 0;
              state.run.domMode = false;
              state.soft = '';
              saveRun();
              renderSoon();
            } else {
              state.run.apiProbeFails = (state.run.apiProbeFails || 0) + 1;
              if (state.run.apiProbeFails >= 3 || (state.run.apiBrokenAt && now - state.run.apiBrokenAt > 15 * 60000)) {
                invalidateLearnedCfg('接口长期不可用，自动清空重新学习');
              } else {
                saveRun();
              }
            }
          }
        }

        // 7. 未学会接口或接口失效时：DOM 拟人点击兜底
        if (!apiOn()) {
          touchLoop('dom');
          if (Date.now() - state.loopStart < 2500) {
            await sleep(800);
            continue;
          }
          const now = Date.now();
          if (state.run.domFails >= 3 && state.run.domCooldownUntil > 0 && now >= state.run.domCooldownUntil) {
            state.run.domFails = 0;
            state.run.domCooldownUntil = 0;
            saveRun();
          }
          if (state.run.domFails < 3 && now - state.lastDomTry > 5000) {
            state.lastDomTry = now;
            const triesBefore = state.run.tries || 0;
            const clicked = await tryAutoClaim(runId);
            if (!state.running || state.runId !== runId) break;
            if (clicked) {
              await sleepChunked(3800, runId, 'dom');
              if (!apiOn() && (state.run.tries || 0) === triesBefore) {
                state.run.domFails = (state.run.domFails || 0) + 1;
                if (state.run.domFails >= 3) {
                  state.run.domCooldownUntil = Date.now() + 2 * 60000;
                }
                saveRun();
              }
              continue;
            }
          }
          if (idleMs() >= sp.idleReload && now - (state.run.lastReload || 0) > randInt(35000, 50000)) {
            state.run.domFails = 0;
            state.run.domCooldownUntil = 0;
            await reloadPage(runId);
            continue;
          }
          renderSoon();
          await sleep(randInt(1000, 1600));
          continue;
        }

        // 8. 温和保活刷新
        if (Date.now() - (state.run.lastReload || 0) > state.nextKeepFreshMs && idleMs() >= sp.idleReload) {
          state.nextKeepFreshMs = randInt(sp.keepFreshMin, sp.keepFreshMax);
          await reloadPage(runId);
          continue;
        }

        // 9. 接口查订单列表
        try {
          const res = await fetchTextT(state.listCfg.url, {
            method: state.listCfg.method || 'GET',
            headers: cloneHeaders(state.listCfg.headers),
            body: prepBody(state.listCfg.body, state.listCfg.method || 'GET')
          }, 12000);

          if (!state.running || state.runId !== runId) break;

          if (res.status === 401 || res.status === 403) {
            if (await authBad(runId, 'HTTP ' + res.status)) break;
            continue;
          }

          if (res.status === 429) {
            state.backoff = Math.min(4, state.backoff * 1.5);
            await handleRiskThrottle(runId, '列表请求过快 429', false);
            continue;
          }

          let data = null;
          try { data = JSON.parse(res.text); } catch (e) {}

          if (isAuthFail(res.status, data, res.text)) {
            if (await authBad(runId, shortMsgOf(res.text))) break;
            continue;
          }

          const normList = normText(res.text);
          if (!isSuccessRaw(res.status, res.text, false) && RISK_RE.test(normList)) {
            if (await handleRiskThrottle(runId, shortMsgOf(res.text), CAPTCHA_RE.test(normList))) break;
            continue;
          }

          let arr = data ? getByPath(data, state.listCfg.arrayPath) : null;
          if (!Array.isArray(arr)) {
            if (data && isSuccessRaw(res.status, res.text, false) && !detectArray(data)) {
              arr = [];
            } else {
              await noteBad(runId, data ? 'shape' : 'net', 'HTTP ' + res.status);
              continue;
            }
          }

          // 列表返回正常
          state.badStreak = 0;
          state.errStreak = 0;
          if (state.soft && !state.soft.includes('限流')) state.soft = '';
          state.backoff = Math.max(1, state.backoff * 0.85);
          if (state.run.healCount || state.run.authFails || state.run.shapeSince || state.run.resumeLogin) {
            state.run.healCount = 0;
            state.run.authFails = 0;
            state.run.shapeSince = 0;
            state.run.resumeLogin = false;
            saveRun();
          }

          pruneRunState();

          // 带 2.5s 缓存扫描页面 DOM 表格里的“流水计算”行，避免热路径频繁卡主线程
          let domSnap = null;
          if (state.ui.filterFlow) {
            const prevSnapAt = state.domSnapAt;
            domSnap = getCachedDomFlowSnap(false);
            if (domSnap && domSnap.hasTable && state.domSnapAt !== prevSnapAt) {
              learnFlowRuleFromDom(arr, domSnap);
            }
          }

          // 收集本轮全部合格候选订单（三重过滤：已拉黑缓存 + JSON 深度/规则扫描 + 页面 DOM 流水计算联动）
          const candidates = [];
          const seenIds = new Set();
          let skippedCount = 0;
          let blockDirty = false;
          const now = Date.now();
          for (let i = 0; i < arr.length; i++) {
            const row = arr[i];
            if (!row || typeof row !== 'object') continue;
            const rawId = getByPath(row, state.listCfg.idField);
            if (rawId === null || rawId === undefined || rawId === '') continue;
            const oid = String(rawId);
            if (seenIds.has(oid)) continue;
            seenIds.add(oid);
            if (state.run.tried[oid] && now - state.run.tried[oid] < TRIED_TTL) continue;

            const blockedByCache = !!(state.run.blocked[oid] && now - state.run.blocked[oid] < BLOCK_TTL);
            const blockedByJson = state.ui.filterFlow && itemInsufficient(row, 0);
            const blockedByDom = state.ui.filterFlow && isRowFlowBlockedByDom(row, oid, domSnap);

            if (blockedByCache || blockedByJson || blockedByDom) {
              if ((blockedByJson || blockedByDom) && !blockedByCache) {
                state.run.blocked[oid] = now;
                state.run.skipped = (state.run.skipped || 0) + 1;
                if (blockedByDom) state.domFlowHits++;
                blockDirty = true;
              }
              skippedCount++;
              continue;
            }
            candidates.push(oid);
          }
          state.skipNow = skippedCount;
          if (blockDirty) saveRun();

          if (candidates.length > 0) {
            // 竞速档错峰防撞车：多单并存时随机打散前 4 条顺序，避免全员死磕第 1 条
            if (sp.antiCollide && candidates.length > 1) {
              const topN = Math.min(candidates.length, 4);
              for (let i = topN - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                const tmp = candidates[i];
                candidates[i] = candidates[j];
                candidates[j] = tmp;
              }
            }

            const maxTry = Math.min(candidates.length, sp.missRetryMax || 1);
            let stopOuter = false;

            for (let attempt = 0; attempt < maxTry; attempt++) {
              if (!state.running || state.runId !== runId) {
                stopOuter = true;
                break;
              }

              const targetId = candidates[attempt];
              if (attempt === 0) {
                const preWait = randInt(sp.preClaimMin, sp.preClaimMax);
                if (preWait > 0) {
                  await sleep(preWait);
                  if (!state.running || state.runId !== runId) {
                    stopOuter = true;
                    break;
                  }
                }
              } else {
                await sleep(randInt(sp.missGapMin, sp.missGapMax));
                if (!state.running || state.runId !== runId) {
                  stopOuter = true;
                  break;
                }
              }

              state.run.tried[targetId] = Date.now();
              const r = await claimOne(targetId);
              if (!state.running || state.runId !== runId) {
                stopOuter = true;
                break;
              }

              if (r.status === 0 || r.status >= 500) {
                registerResult(false, r.short, 'net');
                await sleepChunked(randInt(2500, 4500), runId, 'poll');
                break;
              }
              if (r.status === 401 || r.status === 403) {
                if (await authBad(runId, '接单 ' + r.status)) stopOuter = true;
                break;
              }
              if (r.risk || r.captcha) {
                delete state.run.tried[targetId];
                state.backoff = Math.min(4, state.backoff * 1.4);
                registerResult(false, r.short || '触发风控', 'risk');
                if (await handleRiskThrottle(runId, r.short, r.captcha)) stopOuter = true;
                break;
              }
              if (r.perm) {
                registerResult(false, r.short || '无权限', 'perm');
                stopLoop('权限受限：' + (r.short || '请检查账号状态'));
                stopOuter = true;
                break;
              }
              if (r.insuff) {
                state.run.blocked[targetId] = Date.now();
                delete state.run.tried[targetId];
                registerResult(false, r.short || '流水/余额不足', 'skip');
                if (attempt + 1 < maxTry) {
                  state.missSwitchCount++;
                  continue;
                }
                await sleep(randInt(200, 450));
                break;
              }
              if (r.full) {
                delete state.run.tried[targetId];
                registerResult(false, r.short || '名额已满', 'full');
                break;
              }
              if (r.ok) {
                registerResult(true, r.short || '接单成功', 'ok');
                break;
              }

              // 接单接口 400/404/405/410/422 持续报错 → 自动作废脏配置
              if (r.status === 400 || r.status === 404 || r.status === 405 || r.status === 410 || r.status === 422) {
                state.claimHttpBadStreak++;
                registerResult(false, r.short || ('HTTP ' + r.status), 'fail');
                if (state.claimHttpBadStreak >= 3) {
                  invalidateLearnedCfg('接单接口持续 HTTP ' + r.status);
                } else {
                  await sleepChunked(randInt(sp.failSleepMin, sp.failSleepMax), runId, 'poll');
                }
                break;
              }

              // 业务未抢到：区分“手慢/已被抢/请勿重复/处理中”与其他业务报错
              registerResult(false, r.short || '未抢到', 'fail');
              if (MISS_MSG_RE.test(r.norm || '')) {
                state.claimBizBadStreak = 0;
                if (state.run.failStreak >= MAX_FAIL) {
                  state.soft = '连续未抢到较多，已自动降速保护';
                  await sleepChunked(randInt(35000, 60000), runId, 'poll');
                  break;
                }
                if (attempt + 1 < maxTry) {
                  state.missSwitchCount++;
                  continue;
                }
                await sleep(randInt(sp.missGapMin, sp.missGapMax));
                break;
              } else {
                state.claimBizBadStreak++;
                if (state.claimBizBadStreak >= 6) {
                  if (!state.claimBizHealedOnce) {
                    state.claimBizHealedOnce = true;
                    state.claimBizBadStreak = 0;
                    await reloadPage(runId);
                    break;
                  } else {
                    invalidateLearnedCfg('接单接口持续业务异常：' + (r.short || ''));
                    break;
                  }
                }
                if (state.run.failStreak >= MAX_FAIL) {
                  state.soft = '连续未抢到较多，已自动降速保护';
                  await sleepChunked(randInt(35000, 60000), runId, 'poll');
                } else {
                  await sleepChunked(randInt(sp.failSleepMin, sp.failSleepMax), runId, 'poll');
                }
                break;
              }
            }

            if (stopOuter) break;
            continue;
          }
        } catch (err) {
          state.errStreak++;
          state.run.lastErr = '列表请求异常：' + (err && err.message ? err.message.slice(0, 40) : '网络错误');
          if (state.errStreak >= 4) {
            state.soft = '网络波动，温柔重试中...';
          }
          renderSoon();
          await sleepChunked(Math.min(8000, 2000 + state.errStreak * 1000), runId, 'poll');
          continue;
        }

        // 10. 本轮结束：拟人随机间隔 + 温柔档阅读停顿
        renderSoon();
        state.loopCount++;
        let waitMs = Math.round(randInt(sp.pollMin, sp.pollMax) * state.backoff);
        if (sp.breatheEveryMax > 0 && state.loopCount >= state.nextBreatheAt) {
          waitMs += randInt(sp.breatheMin, sp.breatheMax);
          state.nextBreatheAt = state.loopCount + randInt(sp.breatheEveryMin, sp.breatheEveryMax);
        }
        await sleepChunked(waitMs, runId, 'poll');
      }
    } catch (fatal) {
      state.run.lastErr = '主循环异常：' + (fatal && fatal.message ? fatal.message.slice(0, 50) : 'unknown');
      state.warn = '运行异常已自动保护暂停，请点开始重试';
    } finally {
      if (state.runId === runId && state.running) {
        state.running = false;
        state.phase = 'idle';
        state.run.running = false;
        dropLock();
        saveRunNow();
        renderSoon();
      }
    }
  }

  // 页面内独立看门狗：每 30 秒检查一次真实心跳，超过 4 分钟无推进自动刷新自愈
  setInterval(() => {
    gcLogs();
    if (!state.running) return;
    if (state.phase === 'offline' || !navigator.onLine) return;
    if (Date.now() - state.lastLoopTick > WATCHDOG_STALL_MS) {
      state.run.lastErr = '看门狗检测到主循环超4分钟无推进，自动刷新恢复';
      saveRunNow();
      try { document.documentElement.setAttribute('data-rb-reload', '1'); } catch (e) {}
      location.reload();
    }
  }, WATCHDOG_INTERVAL);

  // =========================================================================
  // 14. 脱敏诊断、重置学习与白名单移除
  // =========================================================================
  function diagText() {
    const recent = [];
    state.logs.forEach((it) => {
      recent.push({
        method: it.method,
        url: sanitizeUrlForDiag(it.url),
        status: it.status,
        arrPath: it.arrPath,
        arrLen: it.arrLen,
        claimLike: it.claimLike,
        count: it.count
      });
    });
    const out = {
      v: VERSION,
      mode: activeRule.mode,
      rule: activeRule.label,
      speed: state.ui.speed,
      filterFlow: !!state.ui.filterFlow,
      flowRule: state.flowRule ? { path: state.flowRule.path, val: state.flowRule.val } : null,
      domFlowHits: state.domFlowHits,
      missSwitchCount: state.missSwitchCount,
      page: sanitizeUrlForDiag(location.href),
      hooked: state.hooked,
      worker: !!sleepWorker,
      tab: TAB_ID,
      running: state.running,
      phase: state.phase,
      lastLoopTick: state.lastLoopTick,
      owner: state.run.owner,
      ownerBeat: state.run.ownerBeat,
      apiOn: apiOn(),
      apiBroken: state.run.apiBroken,
      domMode: state.run.domMode,
      domFails: state.run.domFails,
      failStreak: state.run.failStreak,
      riskStreak: state.run.riskStreak,
      todayOk: todayCount(),
      ok: state.run.ok,
      skipped: state.run.skipped,
      triedCount: Object.keys(state.run.tried || {}).length,
      blockedCount: Object.keys(state.run.blocked || {}).length,
      listUrl: state.listCfg ? sanitizeUrlForDiag(state.listCfg.url) : '',
      acceptUrl: state.acceptCfg ? sanitizeUrlForDiag(state.acceptCfg.url) : '',
      soft: state.soft,
      warn: state.warn,
      lastErr: state.run.lastErr,
      recent: recent.slice(-8)
    };
    return JSON.stringify(out, null, 2);
  }

  function copyDiag() {
    const txt = diagText();
    let copied = false;
    try {
      if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(txt, 'text');
        copied = true;
      }
    } catch (e) {}
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        copied = true;
      } catch (e) {}
    }
    state.soft = copied ? '诊断信息已复制（不含凭证）' : '复制失败，请重试';
    renderSoon();
    setTimeout(() => {
      if (state.soft.includes('诊断信息')) {
        state.soft = '';
        renderSoon();
      }
    }, 2500);
  }

  function resetLearningAndReload() {
    stopLoop('');
    state.listCfg = null;
    state.acceptCfg = null;
    state.flowRule = null;
    state.domSnapCache = null;
    state.domSnapAt = 0;
    safeGMDel(CFG_GM_KEY);
    try { localStorage.removeItem(RUN_LOCAL_KEY); } catch (e) {}
    state.run = defaultRunState();
    try { document.documentElement.setAttribute('data-rb-reload', '1'); } catch (e) {}
    location.reload();
  }

  function removeCurrentWhitelistAndReload() {
    stopLoop('');
    const list = getWhitelist().filter((r) => r.id !== activeRule.id && !matchesRule(r, location));
    saveWhitelist(list);
    try { document.documentElement.setAttribute('data-rb-reload', '1'); } catch (e) {}
    location.reload();
  }

  // =========================================================================
  // 15. Shadow DOM 悬浮面板 UI（纯白高对比 + 苹果风格绿色毛玻璃按钮）
  // =========================================================================
  const LOGO_SVG = '<svg viewBox="0 0 36 36" width="22" height="22" aria-hidden="true"><defs><linearGradient id="rbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs><rect width="36" height="36" rx="10" fill="url(#rbg)"/><text x="18" y="23" text-anchor="middle" fill="#fff" font-size="14" font-weight="800" font-family="system-ui,sans-serif">RB</text><circle cx="29" cy="7" r="4" fill="#22c55e" stroke="#fff" stroke-width="1.6"/></svg>';

  const PANEL_CSS = `
    :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    * { box-sizing: border-box; }
    .card {
      width: 210px; background: rgba(255, 255, 255, 0.96); color: #1f2937;
      border-radius: 16px; border: 1px solid rgba(226, 232, 240, 0.95);
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      overflow: hidden; user-select: none;
    }
    .hdr {
      display: flex; align-items: center; gap: 6px; padding: 9px 10px 8px;
      border-bottom: 1px solid #f1f5f9; cursor: grab; background: #ffffff;
    }
    .hdr:active { cursor: grabbing; }
    .title { flex: 1; font-size: 12.5px; font-weight: 700; color: #0f172a; letter-spacing: 0.1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ibtn {
      width: 22px; height: 22px; border: none; border-radius: 7px; background: #f8fafc;
      color: #64748b; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
      font-size: 12px; transition: background 0.15s, color 0.15s;
    }
    .ibtn:hover { background: #e2e8f0; color: #0f172a; }
    .body { padding: 9px 10px 10px; display: flex; flex-direction: column; gap: 7px; }
    .scope-row {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      font-size: 11px; color: #64748b; background: #f8fafc; border-radius: 8px; padding: 4px 7px;
      border: 1px solid #eef2f7;
    }
    .scope-tag { color: #0f766e; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .scope-rm {
      border: none; background: none; color: #94a3b8; font-size: 10.5px; cursor: pointer; padding: 0 2px; flex-shrink: 0;
    }
    .scope-rm:hover { color: #dc2626; }
    .seg {
      display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 3px; padding: 3px;
      background: #f1f5f9; border-radius: 10px;
    }
    .seg-btn {
      border: 1px solid transparent; border-radius: 7px; padding: 4px 0; font-size: 11.5px; font-weight: 600;
      cursor: pointer; background: transparent; color: #64748b; transition: all 0.18s ease;
    }
    .seg-btn.active {
      background: rgba(34, 197, 94, 0.18); color: #15803d;
      border: 1px solid rgba(34, 197, 94, 0.35);
      box-shadow: 0 1px 4px rgba(22, 163, 74, 0.12);
    }
    .filter-btn {
      width: 100%; border-radius: 8px; padding: 4px 8px; font-size: 11px; font-weight: 600;
      cursor: pointer; text-align: left; transition: all 0.15s ease;
    }
    .filter-btn.on {
      background: #f0fdf4; color: #15803d; border: 1px solid #bbf7d0;
    }
    .filter-btn.off {
      background: #f8fafc; color: #64748b; border: 1px solid #e2e8f0;
    }
    .main-btn {
      width: 100%; border-radius: 11px; padding: 9px 10px; font-size: 13px; font-weight: 700;
      cursor: pointer; transition: all 0.18s ease; letter-spacing: 0.3px;
      backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
    }
    .main-btn.start {
      background: linear-gradient(135deg, rgba(34, 197, 94, 0.86), rgba(16, 185, 129, 0.86));
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.45);
      box-shadow: 0 4px 14px rgba(16, 185, 129, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.4);
    }
    .main-btn.start:hover {
      background: linear-gradient(135deg, rgba(22, 163, 74, 0.92), rgba(5, 150, 105, 0.92));
      transform: translateY(-0.5px);
    }
    .main-btn.stop {
      background: linear-gradient(135deg, rgba(254, 226, 226, 0.92), rgba(254, 202, 202, 0.88));
      color: #b91c1c;
      border: 1px solid rgba(248, 113, 113, 0.45);
      box-shadow: 0 2px 8px rgba(239, 68, 68, 0.12);
    }
    .main-btn.stop:hover { background: rgba(254, 202, 202, 0.96); }
    .msg {
      font-size: 11.5px; line-height: 1.45; color: #334155; background: #f8fafc;
      border-radius: 9px; padding: 6px 8px; border: 1px solid #f1f5f9; word-break: break-all;
    }
    .msg.warn { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
    .msg.wait { background: #fffbeb; color: #b45309; border-color: #fde68a; }
    .sub { font-size: 10.5px; color: #64748b; padding: 0 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .foot {
      display: flex; align-items: center; justify-content: space-between; padding-top: 4px;
      border-top: 1px dashed #e2e8f0; font-size: 11px;
    }
    .link-btn {
      border: none; background: none; color: #64748b; font-size: 11px; cursor: pointer; padding: 2px 4px; border-radius: 6px;
    }
    .link-btn:hover { background: #f1f5f9; color: #0f172a; }
    .confirm-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 4px; width: 100%;
      background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 4px 6px;
    }
    .confirm-bar span { font-size: 10.5px; color: #b91c1c; font-weight: 600; }
    .cbtn {
      border: none; border-radius: 5px; padding: 2px 7px; font-size: 10.5px; font-weight: 600; cursor: pointer;
    }
    .cbtn.yes { background: #dc2626; color: #fff; }
    .cbtn.no { background: #fff; color: #475569; border: 1px solid #cbd5e1; }
    .orb {
      width: 38px; height: 38px; border-radius: 50%; background: #ffffff;
      display: flex; align-items: center; justify-content: center; cursor: pointer;
      box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18); border: 2.5px solid #cbd5e1;
      transition: transform 0.15s;
    }
    .orb:hover { transform: scale(1.06); }
    .orb.run { border-color: #22c55e; animation: rbPulseG 2s infinite; }
    .orb.wait { border-color: #f59e0b; }
    .orb.learn { border-color: #3b82f6; animation: rbPulseB 2s infinite; }
    .orb.warn { border-color: #ef4444; }
    @keyframes rbPulseG { 0%,100% { box-shadow: 0 0 0 0 rgba(34,197,94,0.45); } 50% { box-shadow: 0 0 0 6px rgba(34,197,94,0); } }
    @keyframes rbPulseB { 0%,100% { box-shadow: 0 0 0 0 rgba(59,130,246,0.45); } 50% { box-shadow: 0 0 0 6px rgba(59,130,246,0); } }
  `;

  let hostEl = null;
  let shadowRoot = null;
  let lastRenderSig = '';
  let renderTimer = null;
  let autoCollapseTimer = null;
  let dragging = false;

  function uiStatus() {
    if (state.warn) return 'warn';
    if (!state.running) return 'idle';
    if (state.soft || cooldownLeft() > 0 || fullLeft() > 0 || riskLeft() > 0 || state.run.apiBroken) return 'wait';
    return apiOn() ? 'run' : 'learn';
  }

  function statusText() {
    if (state.warn) return state.warn;
    const today = todayCount();
    const spName = getSpeed().name;
    if (state.running) {
      if (state.soft) return state.soft;
      if (riskLeft() > 0) return '限流降温中 · 剩 ' + mmss(riskLeft());
      if (fullLeft() > 0) return '已满5单，守候中 · 今日 ' + today + ' 单';
      if (cooldownLeft() > 0) return '刚抢到一单，冷却中 · 今日 ' + today + ' 单';
      if (apiOn()) {
        const extra = (state.skipNow > 0 || state.run.skipped > 0) ? (' · 过滤 ' + (state.run.skipped || state.skipNow)) : '';
        return spName + '抢单中 · 保持5单 · 今日 ' + today + ' 单' + extra;
      }
      if (state.run.apiBroken) return '接口暂失效，临时页面点击中...';
      if (state.run.domFails >= 3) return '点击受阻，可手动抢一单帮我学习';
      return '学习中：自动识别接单按钮（也可手动抢一单）';
    }
    if (!configured() && !state.run.domMode) return '已锁定当前位置，点下方开始即可';
    return '已暂停（' + spName + '档）· 今日 ' + today + ' 单';
  }

  function subText() {
    if (!state.run.lastAt) return 'v' + VERSION + ' · 防误判 · 错峰提速';
    const d = new Date(state.run.lastAt);
    const t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
    const icon = state.run.lastOk === true ? '✓' : (state.run.lastOk === false ? '·' : '');
    return t + ' ' + icon + ' ' + (state.run.lastText || '');
  }

  function clampPos() {
    if (!hostEl) return;
    const w = state.ui.collapsed ? 42 : 214;
    const h = state.ui.collapsed ? 42 : 270;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    if (state.ui.x === null || state.ui.y === null) {
      hostEl.style.left = 'auto';
      hostEl.style.top = 'auto';
      hostEl.style.right = '16px';
      hostEl.style.bottom = '16px';
    } else {
      state.ui.x = Math.min(maxX, Math.max(8, state.ui.x));
      state.ui.y = Math.min(maxY, Math.max(8, state.ui.y));
      hostEl.style.right = 'auto';
      hostEl.style.bottom = 'auto';
      hostEl.style.left = state.ui.x + 'px';
      hostEl.style.top = state.ui.y + 'px';
    }
  }

  function ensureHost() {
    if (!document.body && !document.documentElement) return false;
    if (hostEl && document.contains(hostEl)) return true;
    hostEl = document.createElement('div');
    hostEl.id = '__rbHost';
    hostEl.style.cssText = 'position:fixed;z-index:2147483640;right:16px;bottom:16px;margin:0;padding:0;';
    shadowRoot = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
    shadowRoot.appendChild(style);
    const wrap = document.createElement('div');
    wrap.id = 'wrap';
    shadowRoot.appendChild(wrap);
    (document.body || document.documentElement).appendChild(hostEl);
    bindPanelEvents(wrap);
    lastRenderSig = '';
    return true;
  }

  function scheduleAutoCollapse(ms) {
    if (autoCollapseTimer) clearTimeout(autoCollapseTimer);
    autoCollapseTimer = setTimeout(() => {
      autoCollapseTimer = null;
      if (state.running && !state.ui.collapsed && Date.now() >= state.resetConfirmUntil) {
        state.ui.collapsed = true;
        saveUi();
        render();
      }
    }, ms);
  }

  function bindPanelEvents(wrap) {
    wrap.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn) return;
      const act = btn.getAttribute('data-act');
      if (act === 'toggle') {
        if (state.running) {
          stopLoop('');
        } else {
          startLoop(false);
          scheduleAutoCollapse(2500);
        }
      } else if (act === 'collapse') {
        state.ui.collapsed = true;
        saveUi();
        render();
      } else if (act === 'diag') {
        copyDiag();
      } else if (act === 'speed-gentle' || act === 'speed-standard' || act === 'speed-fast') {
        state.ui.speed = act.slice(6);
        const sp = getSpeed();
        state.nextKeepFreshMs = randInt(sp.keepFreshMin, sp.keepFreshMax);
        saveUi();
        render();
      } else if (act === 'toggle-flow') {
        state.ui.filterFlow = !state.ui.filterFlow;
        state.domSnapCache = null;
        state.domSnapAt = 0;
        saveUi();
        render();
      } else if (act === 'reset-ask') {
        state.resetConfirmUntil = Date.now() + 6000;
        render();
        setTimeout(() => {
          if (Date.now() >= state.resetConfirmUntil) {
            state.resetConfirmUntil = 0;
            render();
          }
        }, 6200);
      } else if (act === 'reset-yes') {
        state.resetConfirmUntil = 0;
        resetLearningAndReload();
      } else if (act === 'reset-no') {
        state.resetConfirmUntil = 0;
        render();
      } else if (act === 'rm-whitelist') {
        if (confirm('确定从白名单移除当前生效位置并关闭 RB 抢单助手？')) {
          removeCurrentWhitelistAndReload();
        }
      }
    });

    wrap.addEventListener('pointerdown', (e) => {
      const handle = e.target && e.target.closest ? e.target.closest('[data-drag]') : null;
      if (!handle) return;
      if (e.target.closest && e.target.closest('button')) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = hostEl.getBoundingClientRect();
      const origX = rect.left;
      const origY = rect.top;
      let moved = false;
      dragging = true;

      const onMove = (me) => {
        const dx = me.clientX - startX;
        const dy = me.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 3) moved = true;
        if (moved) {
          state.ui.x = origX + dx;
          state.ui.y = origY + dy;
          clampPos();
        }
      };
      const onUp = () => {
        dragging = false;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        if (moved) {
          saveUi();
        } else if (state.ui.collapsed) {
          state.ui.collapsed = false;
          saveUi();
          render();
        }
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
    });

    wrap.addEventListener('mouseenter', () => {
      if (autoCollapseTimer) {
        clearTimeout(autoCollapseTimer);
        autoCollapseTimer = null;
      }
    });
    wrap.addEventListener('mouseleave', () => {
      if (state.running && !state.ui.collapsed && !dragging) {
        scheduleAutoCollapse(3000);
      }
    });
  }

  function render() {
    if (document.hidden && hostEl) return;
    if (!ensureHost()) return;
    hostEl.style.display = state.ui.hidden ? 'none' : 'block';
    if (state.ui.hidden) return;
    clampPos();

    const wrap = shadowRoot.getElementById('wrap');
    if (!wrap) return;
    const st = uiStatus();
    const confirming = Date.now() < state.resetConfirmUntil;
    const sig = [state.ui.collapsed ? 1 : 0, state.running ? 1 : 0, state.ui.speed, state.ui.filterFlow ? 1 : 0, st, confirming ? 1 : 0].join('|');

    if (sig !== lastRenderSig) {
      lastRenderSig = sig;
      if (state.ui.collapsed) {
        wrap.innerHTML = `<div class="orb ${st}" data-drag="1" title="RB 抢单助手（点击展开）">${LOGO_SVG}</div>`;
      } else {
        const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const scopeLabel = activeRule.mode === 'path' ? '仅此页面生效' : '当前网站生效';
        const footHtml = confirming
          ? `<div class="confirm-bar"><span>清空学习并刷新？</span><div><button class="cbtn yes" data-act="reset-yes">确定</button> <button class="cbtn no" data-act="reset-no">取消</button></div></div>`
          : `<span style="color:#94a3b8">v${VERSION}</span><button class="link-btn" data-act="reset-ask">重置学习</button>`;
        wrap.innerHTML = `
          <div class="card">
            <div class="hdr" data-drag="1">
              ${LOGO_SVG}
              <div class="title">RB 抢单助手</div>
              <button class="ibtn" data-act="diag" title="复制诊断信息（不含凭证）">ⓘ</button>
              <button class="ibtn" data-act="collapse" title="收起">–</button>
            </div>
            <div class="body">
              <div class="scope-row">
                <span class="scope-tag" title="${escAttr(activeRule.label)}">● ${scopeLabel}</span>
                <button class="scope-rm" data-act="rm-whitelist" title="移除此生效位置">移除</button>
              </div>
              <div class="seg">
                <button class="seg-btn ${state.ui.speed === 'gentle' ? 'active' : ''}" data-act="speed-gentle">温柔</button>
                <button class="seg-btn ${state.ui.speed === 'standard' ? 'active' : ''}" data-act="speed-standard">标准</button>
                <button class="seg-btn ${state.ui.speed === 'fast' ? 'active' : ''}" data-act="speed-fast">竞速</button>
              </div>
              <button class="filter-btn ${state.ui.filterFlow ? 'on' : 'off'}" data-act="toggle-flow">${state.ui.filterFlow ? '✓ 已过滤流水/流水计算单' : '○ 未过滤流水单（点击开启）'}</button>
              <button class="main-btn ${state.running ? 'stop' : 'start'}" data-act="toggle">${state.running ? '暂停抢单' : '开始抢单'}</button>
              <div class="msg ${st === 'warn' ? 'warn' : (st === 'wait' ? 'wait' : '')}" id="rbMsg"></div>
              <div class="sub" id="rbSub"></div>
              <div class="foot">${footHtml}</div>
            </div>
          </div>`;
      }
    }

    if (!state.ui.collapsed) {
      const msgEl = shadowRoot.getElementById('rbMsg');
      const subEl = shadowRoot.getElementById('rbSub');
      if (msgEl) msgEl.textContent = statusText();
      if (subEl) subEl.textContent = subText();
    }
  }

  function renderSoon() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      render();
    }, 180);
  }

  // =========================================================================
  // 16. 油猴菜单、初始化与自动接管恢复
  // =========================================================================
  safeRegisterMenu('👁 显示 / 隐藏 RB 抢单面板', () => {
    state.ui.hidden = !state.ui.hidden;
    if (!state.ui.hidden) state.ui.collapsed = false;
    saveUiNow();
    render();
  });
  safeRegisterMenu('🔄 重置当前站点学习数据', () => {
    if (confirm('确定清空当前站点的接口学习与运行缓存并刷新？')) {
      resetLearningAndReload();
    }
  });
  safeRegisterMenu('🚫 移除当前生效位置（关闭抢单）', () => {
    if (confirm('确定将当前位置移出白名单并刷新关闭抢单？')) {
      removeCurrentWhitelistAndReload();
    }
  });

  function evalAutoResume() {
    if (state.running) return;
    loadLocalRun();
    if (!state.run.running) return;
    if (!isOwnerStale(state.run)) {
      state.soft = '另一个标签页正在抢单（点开始可接管）';
      renderSoon();
      return;
    }
    if (isLoginPage()) {
      state.run.resumeLogin = true;
      state.run.running = false;
      state.warn = '当前为登录页：重新登录后将自动恢复抢单';
      saveRunNow();
      renderSoon();
      return;
    }
    const delay = state.run.owner === TAB_ID ? 500 : randInt(600, 1800);
    setTimeout(() => {
      if (state.running) return;
      loadLocalRun();
      if (!state.run.running || !isOwnerStale(state.run)) return;
      startLoop(true);
    }, delay);
  }

  function onDomReady() {
    loadStaticCfgAndUi();
    loadLocalRun();
    render();
    evalAutoResume();

    // 每秒轻检：SPA 清掉面板补挂 & 登录后自动探测恢复
    setInterval(() => {
      if (!state.ui.hidden && (!hostEl || !document.contains(hostEl))) {
        lastRenderSig = '';
        render();
      }
      if (!state.running && state.run.resumeLogin && !isLoginPage() && !state.probingLogin && isOwnerStale(state.run)) {
        if (Date.now() - (state.run.lastAuthStop || 0) >= 45000) {
          state.probingLogin = true;
          state.run.lastAuthStop = Date.now();
          saveRun();
          (async () => {
            try {
              const ok = state.listCfg ? await probeApi() : true;
              if (ok && !state.running) {
                state.run.resumeLogin = false;
                state.run.authFails = 0;
                startLoop(true);
              }
            } finally {
              state.probingLogin = false;
            }
          })();
        }
      }
      if (state.running && !state.ui.collapsed) render();
    }, 1000);

    window.addEventListener('resize', clampPos, { passive: true });
    window.addEventListener('pagehide', () => {
      flushSaveRun();
      if (state.cfgDirty) saveCfgNow();
      saveUiNow();
      dropLock();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  } else {
    onDomReady();
  }
})();
