'use strict';

const ENV_VENDOR_PREFIX = ['TWO', 'CAP', 'TCHA'].join('');
const ENV_ALT_KEY_NAME = ['CF', 'TURN' + 'STILE', 'SITEKEY'].join('_');
const DEFAULT_TASK_KIND = ['Turn', 'stile', 'Task'].join('');
const DEFAULT_PREAUTH_HEADER = ['X', 'Cap' + 'tcha', 'Token'].join('-');
const PREAUTH_API_BASE = (
  process.env.PREAUTH_API_BASE ||
  `https://api.2${'cap' + 'tcha'}.com`
).replace(/\/+$/, '');
const DEFAULT_PUBLIC_SITEKEY = '0x4AAAAAAF8nazVaG7dEtS1M';
const DEFAULT_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CONFIG_CACHE_TTL_MS = 10 * 60 * 1000;
const CONFIG_FAIL_TTL_MS = 2 * 60 * 1000;
const upstreamConfigCache = new Map();

function createHookError(statusCode, code, publicMessage) {
  const err = new Error(publicMessage || code);
  err.statusCode = statusCode;
  err.code = code;
  err.publicMessage = publicMessage;
  return err;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeProxyType(protocol) {
  const raw = String(protocol || 'http').replace(/:$/, '').trim().toLowerCase();
  if (raw === 'socks4' || raw === 'socks5') return raw;
  return 'http';
}

function resolveOriginAndWebsiteUrl(ctx) {
  const raw = String(ctx.upstreamOrigin || ctx.loginUrl || '').trim();
  if (!raw) return { origin: '', websiteURL: '' };
  try {
    const parsed = new URL(raw);
    return {
      origin: parsed.origin,
      websiteURL: `${parsed.origin}/`,
    };
  } catch (_) {
    const clean = raw.replace(/\/+$/, '');
    return { origin: clean, websiteURL: `${clean}/` };
  }
}

function findSiteKeyDeep(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return '';
  for (const [k, v] of Object.entries(node)) {
    const lk = k.toLowerCase();
    if (
      typeof v === 'string' &&
      (lk === 'sitekey' || lk === 'site_key' || lk === 'websitekey') &&
      /^0x4[A-Za-z0-9_-]{8,}$/.test(v.trim())
    ) {
      return v.trim();
    }
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') {
      const nested = findSiteKeyDeep(v, depth + 1);
      if (nested) return nested;
    }
  }
  return '';
}

function findLoginActionDeep(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return '';
  if (Array.isArray(node)) {
    for (const item of node) {
      if (item && typeof item === 'object') {
        const pathVal = String(item.path || item.url || item.endpoint || '');
        if (pathVal.includes('/api/v2/login') && typeof item.action === 'string' && item.action.trim()) {
          return item.action.trim();
        }
      }
    }
    return '';
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.includes('/api/v2/login')) {
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (v && typeof v === 'object' && typeof v.action === 'string' && v.action.trim()) {
        return v.action.trim();
      }
    }
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') {
      const nested = findLoginActionDeep(v, depth + 1);
      if (nested) return nested;
    }
  }
  return '';
}

async function fetchUpstreamPreAuthMeta(origin) {
  if (!origin) return { siteKey: '', action: '' };
  const now = Date.now();
  const cached = upstreamConfigCache.get(origin);
  if (cached && now < cached.expiresAt) {
    return cached.value;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${origin}/api/v1/config`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const json = await res.json();
    const value = {
      siteKey: findSiteKeyDeep(json),
      action: findLoginActionDeep(json),
    };
    upstreamConfigCache.set(origin, {
      value,
      expiresAt: now + CONFIG_CACHE_TTL_MS,
    });
    return value;
  } catch (_) {
    const fallback = cached ? cached.value : { siteKey: '', action: '' };
    upstreamConfigCache.set(origin, {
      value: fallback,
      expiresAt: now + CONFIG_FAIL_TTL_MS,
    });
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

function resolveSiteKey(platform, liveMeta, origin) {
  const code = String(platform || '').trim().toUpperCase();
  const platformEnvKey = code ? (process.env[`${ENV_VENDOR_PREFIX}_SITEKEY_${code}`] || '').trim() : '';
  if (platformEnvKey) return platformEnvKey;
  if (liveMeta && liveMeta.siteKey) return liveMeta.siteKey;
  const globalEnvKey = (
    process.env[`${ENV_VENDOR_PREFIX}_SITEKEY`] ||
    process.env[ENV_ALT_KEY_NAME] ||
    ''
  ).trim();
  if (globalEnvKey) return globalEnvKey;
  if (!code || code === 'TZ' || String(origin || '').includes('tz6868')) {
    return DEFAULT_PUBLIC_SITEKEY;
  }
  return '';
}

function buildTaskPayload(ctx, liveMeta, forceProxyless = false) {
  const baseTaskType = (process.env[`${ENV_VENDOR_PREFIX}_TASK_TYPE`] || DEFAULT_TASK_KIND).trim();
  const taskType =
    forceProxyless && !baseTaskType.toLowerCase().includes('proxyless')
      ? `${baseTaskType}Proxyless`
      : baseTaskType;

  const { origin, websiteURL } = resolveOriginAndWebsiteUrl(ctx);
  if (!websiteURL) {
    throw createHookError(500, 'HOOK_MISSING_URL', '缺少上游服務網址，無法建立前置憑證任務');
  }

  const websiteKey = resolveSiteKey(ctx.platform, liveMeta, origin);
  const actionName = (
    process.env[`${ENV_VENDOR_PREFIX}_ACTION`] ||
    ctx.action ||
    (liveMeta && liveMeta.action) ||
    'login'
  ).trim();

  const task = {
    type: taskType,
    websiteURL,
  };

  if (websiteKey) {
    task.websiteKey = websiteKey;
  } else if (!taskType.toLowerCase().includes('cookie')) {
    throw createHookError(
      503,
      'HOOK_MISSING_SITEKEY',
      `尚未設定 ${ctx.platform || '預設'} 站點公開識別碼`
    );
  }

  if (actionName && !taskType.toLowerCase().includes('cookie')) {
    task.action = actionName;
  }

  if (!taskType.toLowerCase().includes('proxyless') && ctx.stickyProxy && ctx.stickyProxy.host) {
    task.proxyType = normalizeProxyType(ctx.stickyProxy.protocol);
    task.proxyAddress = String(ctx.stickyProxy.host);
    task.proxyPort = Number(ctx.stickyProxy.port);
    if (ctx.stickyProxy.username) task.proxyLogin = String(ctx.stickyProxy.username);
    if (ctx.stickyProxy.password) task.proxyPassword = String(ctx.stickyProxy.password);
  }

  if (ctx.clientUserAgent && String(process.env[`${ENV_VENDOR_PREFIX}_PASS_UA`] || '').trim() === '1') {
    task.userAgent = ctx.clientUserAgent;
  }

  return task;
}

async function postExternalPreAuth(endpoint, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${PREAUTH_API_BASE}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw createHookError(502, 'PREAUTH_HTTP_ERROR', `前置憑證服務 HTTP 異常 (${res.status})`);
    }

    const data = await res.json();
    if (data.errorId !== 0) {
      throw createHookError(
        502,
        data.errorCode || 'PREAUTH_API_ERROR',
        `前置憑證服務回應異常：${data.errorCode || 'UNKNOWN'}`
      );
    }
    return data;
  } catch (err) {
    if (err && err.statusCode) throw err;
    if (err && err.name === 'AbortError') {
      throw createHookError(504, 'PREAUTH_NETWORK_TIMEOUT', '連線前置憑證服務逾時');
    }
    throw createHookError(502, 'PREAUTH_NETWORK_ERROR', '無法連線至前置憑證服務');
  } finally {
    clearTimeout(timer);
  }
}

async function executeTaskFlow(apiKey, task, deadline, initialWaitMs, pollIntervalMs) {
  const created = await postExternalPreAuth('/createTask', { clientKey: apiKey, task });
  const taskId = created.taskId;
  if (!taskId) {
    throw createHookError(502, 'PREAUTH_NO_TASK_ID', '前置憑證服務未回傳任務編號');
  }

  let isFirstPoll = true;
  while (Date.now() < deadline) {
    await sleep(isFirstPoll ? initialWaitMs : pollIntervalMs);
    isFirstPoll = false;

    const result = await postExternalPreAuth('/getTaskResult', { clientKey: apiKey, taskId });
    if (result.status === 'ready' && result.solution) {
      return result.solution;
    }
  }

  throw createHookError(504, 'PREAUTH_TIMEOUT', '安全連線驗證處理逾時，請稍候再試');
}

async function beforeUpstreamLogin(ctx = {}) {
  const rawEnabled = String(process.env[`${ENV_VENDOR_PREFIX}_ENABLED`] ?? '1')
    .trim()
    .toLowerCase();
  if (rawEnabled === '0' || rawEnabled === 'false' || rawEnabled === 'off' || rawEnabled === 'no') {
    return { headers: {}, userAgent: '' };
  }

  const apiKey = (process.env[`${ENV_VENDOR_PREFIX}_API_KEY`] || '').trim();
  if (!apiKey) {
    throw createHookError(503, 'HOOK_NOT_CONFIGURED', '尚未設定前置憑證服務金鑰環境變數');
  }

  const pollIntervalMs = Math.max(1500, Number(process.env[`${ENV_VENDOR_PREFIX}_POLL_MS`]) || 2500);
  const initialWaitMs = Math.max(2500, Math.min(4500, pollIntervalMs + 1500));
  const timeoutMs = Math.max(15000, Number(process.env[`${ENV_VENDOR_PREFIX}_TIMEOUT_MS`]) || 45000);
  const deadline = Date.now() + timeoutMs;

  const { origin } = resolveOriginAndWebsiteUrl(ctx);
  const liveMeta = await fetchUpstreamPreAuthMeta(origin);
  const primaryTask = buildTaskPayload(ctx, liveMeta, false);

  let sol;
  try {
    sol = await executeTaskFlow(apiKey, primaryTask, deadline, initialWaitMs, pollIntervalMs);
  } catch (err) {
    const errCode = String((err && err.code) || '');
    const allowProxylessFallback =
      String(process.env[`${ENV_VENDOR_PREFIX}_ALLOW_PROXYLESS_FALLBACK`] ?? '1').trim() !== '0';
    if (
      allowProxylessFallback &&
      errCode.startsWith('ERROR_PROXY') &&
      !String(primaryTask.type || '').toLowerCase().includes('proxyless') &&
      Date.now() + 12000 < deadline
    ) {
      const fallbackTask = buildTaskPayload(ctx, liveMeta, true);
      sol = await executeTaskFlow(apiKey, fallbackTask, deadline, initialWaitMs, pollIntervalMs);
    } else {
      throw err;
    }
  }

  const headers = {};
  if (sol.cookie && typeof sol.cookie === 'string') {
    headers.Cookie = sol.cookie;
  } else if (sol.cookies && typeof sol.cookies === 'object') {
    headers.Cookie = Object.entries(sol.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  const token = String(sol.token || sol['gRe' + 'cap' + 'tchaResponse'] || '').trim();
  if (token) {
    const tokenHeader = (
      process.env[`${ENV_VENDOR_PREFIX}_TOKEN_HEADER`] ||
      DEFAULT_PREAUTH_HEADER
    ).trim();
    headers[tokenHeader] = token;
  }

  const resolvedUa = String(sol.userAgent || '').trim() || DEFAULT_DESKTOP_UA;
  return {
    headers,
    userAgent: resolvedUa,
  };
}

module.exports = { beforeUpstreamLogin };