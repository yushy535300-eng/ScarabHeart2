'use strict';

const crypto = require('crypto');
const zlib = require('node:zlib');
const nodeHttps = require('node:https');
let HttpsProxyAgent = null;
try {
  ({ HttpsProxyAgent } = require('https-proxy-agent'));
} catch (_) {}
const { beforeUpstreamLogin: defaultBeforeUpstreamLogin } = require('./member-auth-hook');

const ALLOWED_PLATFORMS = new Set(['TZ', 'OFA', 'UP']);
const DEVICE_ID_RE = /^[a-f0-9]{16,64}$/i;
const SESSION_TAG_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPSTREAM_ORIGINS = ['https://www.tz6868.com', 'https://yy68355.tz6868.com'];
const DEFAULT_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const IP_WINDOW_MS = 60 * 1000;
const IP_MAX_ATTEMPTS = 8;
const ACCOUNT_FAIL_WINDOW_MS = 5 * 60 * 1000;
const ACCOUNT_COOLDOWN_MS = 5 * 60 * 1000;
const ACCOUNT_MAX_FAILS = 3;
const RATE_MAP_MAX = 5000;

const UPSTREAM_TIMEOUT_MS = 15000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const ACCESS_PROOF_MAX_AGE_SEC = 21600;

const FORBIDDEN_HEADER_NAMES = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'proxy-authorization',
]);

function safeDecodeURIComponent(value) {
  const s = String(value || '');
  try {
    return decodeURIComponent(s);
  } catch (_) {
    return s;
  }
}

function generateSessionTag() {
  const out = [];
  while (out.length < 8) {
    const bytes = crypto.randomBytes(16);
    for (let i = 0; i < bytes.length && out.length < 8; i++) {
      if (bytes[i] < 248) {
        out.push(SESSION_TAG_CHARS[bytes[i] % 62]);
      }
    }
  }
  return out.join('');
}

function buildStickyProxyConfig(rawProxyUrl, customSessionTag) {
  const trimmed = String(rawProxyUrl || '').trim();
  if (!trimmed) throw new Error('proxy URL is empty');
  const u = new URL(trimmed);
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) {
    throw new Error('unsupported proxy URL');
  }
  const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  const rawUser = safeDecodeURIComponent(u.username);
  const rawPass = safeDecodeURIComponent(u.password);
  const sessionTag = /^[A-Za-z0-9]{8}$/.test(String(customSessionTag || ''))
    ? String(customSessionTag)
    : generateSessionTag();

  let stickyPassword = '';
  let stickyProxyUrl = '';
  if (rawPass) {
    let basePass = rawPass
      .replace(/_session-[A-Za-z0-9]+/gi, '')
      .replace(/_lifetime-[A-Za-z0-9]+/gi, '');
    if (!/_country-[a-z]{2}/i.test(basePass)) {
      basePass += '_country-tw';
    }
    stickyPassword = basePass + '_session-' + sessionTag + '_lifetime-5m';
    stickyProxyUrl = `${u.protocol}//${encodeURIComponent(rawUser)}:${encodeURIComponent(stickyPassword)}@${u.host}`;
  } else if (rawUser) {
    stickyProxyUrl = `${u.protocol}//${encodeURIComponent(rawUser)}@${u.host}`;
  } else {
    stickyProxyUrl = `${u.protocol}//${u.host}`;
  }

  return {
    proxyUrl: stickyProxyUrl,
    protocol: u.protocol,
    host: u.hostname,
    port,
    username: rawUser,
    password: stickyPassword,
    sessionTag,
  };
}

function decodeResponseBuffer(buffer, encodingHeader) {
  const encodings = String(encodingHeader || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse();

  return encodings.reduce(
    (chain, encoding) =>
      chain.then(
        (buf) =>
          new Promise((resolve, reject) => {
            const done = (error, out) => {
              if (error) return reject(error);
              if (out && out.length > MAX_RESPONSE_BYTES) {
                return reject(new Error('decoded upstream body exceeds size limit'));
              }
              resolve(out);
            };
            const opts = { maxOutputLength: MAX_RESPONSE_BYTES };
            if (encoding === 'gzip' || encoding === 'x-gzip') {
              zlib.gunzip(buf, opts, done);
            } else if (encoding === 'deflate') {
              zlib.inflate(buf, opts, (err, out) => {
                if (!err) return done(null, out);
                zlib.inflateRaw(buf, opts, done);
              });
            } else if (encoding === 'br') {
              zlib.brotliDecompress(buf, opts, done);
            } else {
              resolve(buf);
            }
          })
      ),
    Promise.resolve(buffer)
  );
}

function makeNetworkError(message, cause) {
  const err = new Error(message || 'upstream network error');
  err.isNetworkError = true;
  if (cause) err.cause = cause;
  return err;
}

function httpsPostJsonViaAgent(targetUrl, bodyString, headers, agent, timeoutMs) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = targetUrl instanceof URL ? targetUrl : new URL(String(targetUrl));
    } catch (error) {
      return reject(makeNetworkError('invalid upstream URL', error));
    }
    const bodyBuf = Buffer.from(String(bodyString || ''), 'utf8');
    const reqHeaders = Object.assign({}, headers || {}, {
      'Content-Length': String(bodyBuf.length),
    });

    let settled = false;
    let timer = null;
    let req = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };

    try {
      req = nodeHttps.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: Number(target.port) || 443,
          path: target.pathname + target.search,
          method: 'POST',
          headers: reqHeaders,
          agent: agent || undefined,
          servername: target.hostname,
        },
        (res) => {
          const chunks = [];
          let receivedBytes = 0;
          res.on('data', (chunk) => {
            receivedBytes += chunk.length;
            if (receivedBytes > MAX_RESPONSE_BYTES) {
              chunks.length = 0;
              const sizeErr = makeNetworkError('upstream response body exceeds size limit');
              finish(reject, sizeErr);
              res.destroy(sizeErr);
              if (req) req.destroy();
              return;
            }
            chunks.push(chunk);
          });
          res.on('error', (err) => finish(reject, makeNetworkError('upstream response error', err)));
          res.on('aborted', () => finish(reject, makeNetworkError('upstream response aborted')));
          res.on('close', () => {
            if (!res.complete) finish(reject, makeNetworkError('upstream response closed prematurely'));
          });
          res.on('end', async () => {
            try {
              let buffer = Buffer.concat(chunks);
              const encoding = res.headers['content-encoding'];
              const status = res.statusCode || 0;
              if (encoding && buffer.length) {
                buffer = await decodeResponseBuffer(buffer, encoding);
              }
              finish(resolve, {
                status,
                headers: res.headers,
                text: buffer.toString('utf8'),
              });
            } catch (err) {
              finish(reject, makeNetworkError('upstream response decode failed', err));
            }
          });
        }
      );
    } catch (err) {
      return finish(reject, makeNetworkError('upstream request initialization failed', err));
    }

    const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : UPSTREAM_TIMEOUT_MS;
    timer = setTimeout(() => {
      const timeoutErr = makeNetworkError('upstream request timeout');
      finish(reject, timeoutErr);
      if (req) req.destroy(timeoutErr);
    }, ms);

    req.on('error', (err) => finish(reject, makeNetworkError('upstream socket error', err)));
    req.end(bodyBuf);
  });
}

function sanitizeHookHeaders(rawHeaders) {
  const clean = {};
  if (!rawHeaders || typeof rawHeaders !== 'object') return clean;
  for (const key of Object.keys(rawHeaders)) {
    const name = String(key || '').trim();
    const lower = name.toLowerCase();
    if (!name || !/^[A-Za-z0-9-]+$/.test(name) || FORBIDDEN_HEADER_NAMES.has(lower)) continue;
    const rawVal = rawHeaders[key];
    if (rawVal == null) continue;
    const val = String(rawVal).replace(/[\r\n]/g, '').trim();
    if (val) clean[name] = val;
  }
  return clean;
}

function mergeHeadersCaseInsensitive(baseHeaders, extraHeaders) {
  const out = Object.assign({}, baseHeaders);
  if (!extraHeaders || typeof extraHeaders !== 'object') return out;
  for (const extraKey of Object.keys(extraHeaders)) {
    const lower = extraKey.toLowerCase();
    for (const existingKey of Object.keys(out)) {
      if (existingKey.toLowerCase() === lower) {
        delete out[existingKey];
      }
    }
    out[extraKey] = extraHeaders[extraKey];
  }
  return out;
}

function evictIfNeeded(map, maxSize) {
  while (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function normalizeDeviceId(raw) {
  const s = String(raw || '').trim();
  if (DEVICE_ID_RE.test(s)) return s;
  if (!s) return crypto.randomBytes(16).toString('hex');
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
}

function registerMemberAuthBridge(app, deps) {
  const {
    accessJson,
    extractClientIp,
    authorizeWhitelist,
    accessSessions,
    accessSessionsMax = 5000,
    signAccessProof,
    setAccessProofCookie,
    getProxyConfig,
    beforeUpstreamLogin = defaultBeforeUpstreamLogin,
    createProxyAgent = null,
    upstreamRequest = null,
    nowFn = () => Date.now(),
  } = deps || {};

  const inFlightLogins = new Set();
  const ipRateMap = new Map();
  const accountFailMap = new Map();
  let sweepCounter = 0;

  function pruneMaps(now) {
    sweepCounter += 1;
    if (sweepCounter < 50 && ipRateMap.size < 1000 && accountFailMap.size < 1000) return;
    sweepCounter = 0;
    for (const [k, entry] of ipRateMap.entries()) {
      if (!entry || entry.resetAt <= now) ipRateMap.delete(k);
    }
    for (const [k, entry] of accountFailMap.entries()) {
      if (!entry) {
        accountFailMap.delete(k);
        continue;
      }
      const cooldownExpired = entry.cooldownUntil > 0 && entry.cooldownUntil <= now;
      const windowExpired = entry.cooldownUntil === 0 && entry.windowResetAt <= now;
      if (cooldownExpired || windowExpired) accountFailMap.delete(k);
    }
  }

  function recordAccountFailure(accountKey, now) {
    let rec = accountFailMap.get(accountKey);
    const expired =
      !rec ||
      (rec.cooldownUntil > 0 && rec.cooldownUntil <= now) ||
      (rec.cooldownUntil === 0 && rec.windowResetAt <= now);
    if (expired) {
      rec = { count: 0, windowResetAt: now + ACCOUNT_FAIL_WINDOW_MS, cooldownUntil: 0 };
    }
    rec.count += 1;
    if (rec.count >= ACCOUNT_MAX_FAILS) {
      rec.cooldownUntil = now + ACCOUNT_COOLDOWN_MS;
    }
    if (!accountFailMap.has(accountKey)) evictIfNeeded(accountFailMap, RATE_MAP_MAX);
    accountFailMap.set(accountKey, rec);
  }

  async function handleBridgeLogin(req, res) {
    res.set('Cache-Control', 'no-store');

    const body = req && req.body && typeof req.body === 'object' ? req.body : {};
    const username = String(body.username || body.account || '').trim();
    const password =
      typeof body.password === 'string'
        ? body.password
        : body.password == null
          ? ''
          : String(body.password);
    const rawDeviceId = String(body.device_id || body.session || '').trim();
    const device_id = normalizeDeviceId(rawDeviceId);
    const platform = String(body.platform || 'TZ').trim().toUpperCase();
    const clientCaptchaToken = String(
      body.captchaToken || body.captcha_token || (req && req.headers && req.headers['x-captcha-token']) || ''
    ).trim();

    if (
      !username ||
      username.length > 64 ||
      !password ||
      password.length > 128 ||
      !DEVICE_ID_RE.test(device_id) ||
      !ALLOWED_PLATFORMS.has(platform) ||
      (clientCaptchaToken && (clientCaptchaToken.length > 4096 || /[\r\n]/.test(clientCaptchaToken)))
    ) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'INVALID_INPUT',
        message: '請輸入完整的帳號與密碼',
      });
    }

    const now = nowFn();
    pruneMaps(now);

    const accountKey = platform + ':' + username.toLowerCase();
    if (inFlightLogins.has(accountKey)) {
      return res.status(429).json({
        success: false,
        ok: false,
        code: 'LOGIN_IN_PROGRESS',
        message: '安全連線驗證進行中，請勿重複點擊',
      });
    }

    const clientIp =
      String(typeof extractClientIp === 'function' ? extractClientIp(req) : 'unknown') || 'unknown';
    let ipEntry = ipRateMap.get(clientIp);
    if (!ipEntry || ipEntry.resetAt <= now) {
      ipEntry = { count: 0, resetAt: now + IP_WINDOW_MS };
    }
    ipEntry.count += 1;
    if (!ipRateMap.has(clientIp)) evictIfNeeded(ipRateMap, RATE_MAP_MAX);
    ipRateMap.set(clientIp, ipEntry);
    if (ipEntry.count > IP_MAX_ATTEMPTS) {
      const retryAfter = Math.max(1, Math.ceil((ipEntry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        ok: false,
        code: 'IP_RATE_LIMITED',
        message: '嘗試次數過於頻繁，請稍候 1 分鐘再試',
      });
    }

    const existingFail = accountFailMap.get(accountKey);
    if (existingFail && existingFail.cooldownUntil > now) {
      const retryAfter = Math.max(1, Math.ceil((existingFail.cooldownUntil - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        ok: false,
        code: 'ACCOUNT_COOLDOWN',
        message: '密碼連續錯誤次數過多，請確認密碼並於 5 分鐘後再試',
      });
    }
    if (existingFail && existingFail.cooldownUntil > 0 && existingFail.cooldownUntil <= now) {
      accountFailMap.delete(accountKey);
    }

    inFlightLogins.add(accountKey);
    try {
      if (typeof authorizeWhitelist === 'function') {
        let auth;
        try {
          auth = await authorizeWhitelist(username, platform);
        } catch (_) {
          return res.status(503).json({
            success: false,
            ok: false,
            code: 'AUTH_SERVICE_UNAVAILABLE',
            message: '授權驗證服務暫時忙碌，請稍候再試',
          });
        }
        if (!auth || !auth.allowed) {
          return res.status(403).json({
            success: false,
            ok: false,
            code: 'WHITELIST_DENIED',
            message: '此帳號尚未開通權限，請聯繫官方專人開通',
          });
        }
      }

      const proxyCfg = typeof getProxyConfig === 'function' ? getProxyConfig() : null;
      const rawProxyUrl = proxyCfg && proxyCfg.proxyUrl ? String(proxyCfg.proxyUrl).trim() : '';

      let stickyProxy;
      if (rawProxyUrl) {
        try {
          stickyProxy = buildStickyProxyConfig(rawProxyUrl);
        } catch (_) {
          return res.status(503).json({
            success: false,
            ok: false,
            code: 'PROXY_UNCONFIGURED',
            message: '安全連線通道尚未就緒，請稍後再試',
          });
        }
      } else {
        stickyProxy = {
          proxyUrl: '',
          protocol: 'http:',
          host: '',
          port: 0,
          username: '',
          password: '',
          sessionTag: generateSessionTag(),
        };
      }

      const primaryOrigin = UPSTREAM_ORIGINS[0];
      const clientUserAgent = String(
        body.user_agent || (req && req.headers && req.headers['user-agent']) || ''
      )
        .replace(/[\r\n]/g, '')
        .trim();

      let hookHeaders = {};
      let hookUserAgent = '';
      if (clientCaptchaToken) {
        hookHeaders = { 'X-Captcha-Token': clientCaptchaToken };
      } else {
        try {
          const hookRes = await beforeUpstreamLogin({
            upstreamOrigin: primaryOrigin,
            loginUrl: primaryOrigin + '/api/v2/login',
            username,
            platform,
            clientUserAgent,
            stickyProxy: {
              proxyUrl: stickyProxy.proxyUrl,
              protocol: stickyProxy.protocol,
              host: stickyProxy.host,
              port: stickyProxy.port,
              username: stickyProxy.username,
              password: stickyProxy.password,
            },
          });
          if (hookRes && typeof hookRes === 'object') {
            hookHeaders = sanitizeHookHeaders(hookRes.headers);
            if (typeof hookRes.userAgent === 'string') {
              hookUserAgent = hookRes.userAgent.replace(/[\r\n]/g, '').trim();
            }
          }
        } catch (hookErr) {
          if (
            hookErr &&
            Number.isInteger(hookErr.statusCode) &&
            hookErr.statusCode >= 400 &&
            hookErr.statusCode <= 599 &&
            hookErr.code &&
            hookErr.publicMessage
          ) {
            return res.status(hookErr.statusCode).json({
              success: false,
              ok: false,
              code: String(hookErr.code),
              message: String(hookErr.publicMessage),
            });
          }
          return res.status(503).json({
            success: false,
            ok: false,
            code: 'UPSTREAM_CHALLENGE_REQUIRED',
            message: '安全驗證服務忙碌中，請稍候再試一次',
          });
        }
      }

      let agent = null;
      if (stickyProxy.proxyUrl) {
        if (typeof createProxyAgent === 'function') {
          agent = createProxyAgent(stickyProxy.proxyUrl);
        } else if (HttpsProxyAgent) {
          agent = new HttpsProxyAgent(stickyProxy.proxyUrl);
        }
      }

      let upstreamRes = null;
      try {
        const payloadText = JSON.stringify({ username, password, device_id });
        const effectiveUa = hookUserAgent || clientUserAgent || DEFAULT_CHROME_UA;
        for (let i = 0; i < UPSTREAM_ORIGINS.length; i++) {
          const targetOrigin = UPSTREAM_ORIGINS[i];
          const targetUrl = targetOrigin + '/api/v2/login';
          const reqHeaders = mergeHeadersCaseInsensitive(
            {
              'Content-Type': 'application/json',
              Accept: 'application/json, text/plain, */*',
              'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
              Origin: targetOrigin,
              Referer: targetOrigin + '/login',
              'User-Agent': effectiveUa,
              'Accept-Encoding': 'gzip, deflate, br',
            },
            hookHeaders
          );

          try {
            upstreamRes =
              typeof upstreamRequest === 'function'
                ? await upstreamRequest({
                    url: targetUrl,
                    method: 'POST',
                    headers: reqHeaders,
                    body: payloadText,
                    agent,
                    stickyProxy,
                  })
                : await httpsPostJsonViaAgent(
                    targetUrl,
                    payloadText,
                    reqHeaders,
                    agent,
                    UPSTREAM_TIMEOUT_MS
                  );
            break;
          } catch (_) {
            upstreamRes = null;
          }
        }
      } finally {
        if (agent && typeof agent.destroy === 'function') {
          try {
            agent.destroy();
          } catch (_) {}
        }
      }

      if (!upstreamRes) {
        return res.status(502).json({
          success: false,
          ok: false,
          code: 'UPSTREAM_UNAVAILABLE',
          message: '連線通道暫時忙碌，請稍候再試',
        });
      }

      let json = null;
      try {
        json = JSON.parse(upstreamRes.text || '');
      } catch (_) {}

      const errCode = json && json.error_code != null ? String(json.error_code) : '';
      const resolvedToken = String(
        (json && json.data && json.data.token) ||
          (json && json.token) ||
          (json && json.data && json.data.access_token) ||
          (json && json.access_token) ||
          ''
      ).trim();

      if (upstreamRes.status === 200 && resolvedToken) {
        accountFailMap.delete(accountKey);
        const sessionId = crypto.randomUUID();
        if (accessSessions && typeof accessSessions.set === 'function') {
          if (accessSessions.size >= accessSessionsMax) {
            accessSessions.delete(accessSessions.keys().next().value);
          }
          accessSessions.set(sessionId, { username, platform, createdAt: nowFn() });
        }
        if (typeof setAccessProofCookie === 'function' && typeof signAccessProof === 'function') {
          setAccessProofCookie(
            res,
            req,
            signAccessProof(sessionId, platform, username),
            ACCESS_PROOF_MAX_AGE_SEC
          );
        }
        return res.status(200).json({
          success: true,
          ok: true,
          token: resolvedToken,
          data: { token: resolvedToken },
          userId: (json && json.data && json.data.user_id) || null,
          sessionId,
          base: UPSTREAM_ORIGINS[0],
        });
      }

      if (upstreamRes.status === 422 || errCode === '4401') {
        recordAccountFailure(accountKey, nowFn());
        return res.status(401).json({
          success: false,
          ok: false,
          code: 'INVALID_CREDENTIALS',
          message: '帳號或密碼錯誤，請確認後再試',
        });
      }

      if (
        upstreamRes.status === 403 ||
        errCode === '40312' ||
        errCode === '40313' ||
        errCode === '40314'
      ) {
        return res.status(503).json({
          success: false,
          ok: false,
          code: errCode || 'UPSTREAM_CHALLENGE_REQUIRED',
          message: '安全驗證服務忙碌中，請稍候再試一次',
        });
      }

      return res.status(502).json({
        success: false,
        ok: false,
        code: 'UPSTREAM_UNAVAILABLE',
        message: '連線通道暫時忙碌，請稍候再試',
      });
    } finally {
      inFlightLogins.delete(accountKey);
    }
  }

  const routeHandlers = typeof accessJson === 'function' ? [accessJson, handleBridgeLogin] : [handleBridgeLogin];
  app.post('/api/member/v2-login', ...routeHandlers);
  app.post('/api/metrix/tz/login', ...routeHandlers);
}

module.exports = {
  registerMemberAuthBridge,
  buildStickyProxyConfig,
  generateSessionTag,
  decodeResponseBuffer,
};