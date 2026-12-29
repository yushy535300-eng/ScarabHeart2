process.on('unhandledRejection', (reason) => {
  try { console.error('[unhandledRejection]', reason); } catch (_) {}
});
process.on('uncaughtException', (error) => {
  try { console.error('[uncaughtException]', error); } catch (_) {}
});
'use strict';

const express = require('express');
const http = require('http');
const { WebSocket, WebSocketServer } = require('ws');
const { Pool } = require('pg');
const { HttpsProxyAgent } = require('https-proxy-agent');
const path = require('path');
const crypto = require('crypto');
const { serveAtgAsset } = require('./server/atg-assets');
const { adminPage } = require('./admin-page');
const { authorizeWhitelist, listWhitelist, upsertWhitelist, setWhitelistEnabled, extendWhitelist, deleteWhitelist } = require('./whitelist');
const { resolveWhitelistPlatform, readCurrentAccessIdentity } = require('./access-auth');
const { registerUserPresence } = require('./server/user-presence');
const { registerAdminAuditReader } = require('./server/admin-audit-reader');

const app = express();
const server = http.createServer(app);
let presencePool = null;
function getPool() {
  const url = String(process.env.DATABASE_URL || '').trim();
  if (!url) return null;
  if (!/^postgres(ql)?:\/\//i.test(url)) throw new Error('DATABASE_URL 必須使用 PostgreSQL 連線網址');
  if (!presencePool) {
    presencePool = new Pool({
      connectionString: url,
      ssl: /localhost|127\.0\.0\.1/i.test(url) ? false : { rejectUnauthorized: false }
    });
  }
  return presencePool;
}
const sessions = new Map();
const recommendationProxyCache = new Map();
const publicDir = path.join(__dirname, 'public');
const runtimeDir = path.join(__dirname, 'runtime');
const outboundProxy = process.env.WSS_PROXY || process.env.wss_proxy ||
  process.env.HTTPS_PROXY || process.env.https_proxy;
const websocketAgent = /^https?:\/\//i.test(String(outboundProxy || ''))
  ? new HttpsProxyAgent(outboundProxy)
  : undefined;

function gameAllowed(url, provider) {
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'wss:')) return false;
  const host = url.hostname.toLowerCase();
  if (!provider || provider === 'atg') return host === 'godeebxp.com' || host.endsWith('.godeebxp.com');
  const exactHosts = {
    rsg: ['666','888','955','977','999'].flatMap(suffix => ['gameweb','gameresource','gameresource3','gameserver'].map(prefix => `${prefix}.rsgaming${suffix}.com`)),
    qt: ['lobby.qtlauncher.com', 'client.qtlauncher.com', 'ga8.gahypergaming.com', 'dt589qboipkze.cloudfront.net']
  }[provider];
  if (provider === 'qt' && (host === 'qtlauncher.com' || host.endsWith('.qtlauncher.com'))) return true;
  return !!exactHosts && exactHosts.includes(host);
}

// Public RSG CDN resources have Access-Control-Allow-Origin: *.
// Preserve their original bytes, including assets served as text/plain.
function rsgPublicAsset(url, provider, method = 'GET') {
  return provider === 'rsg' && ['GET', 'HEAD'].includes(method) &&
    url.protocol === 'https:' &&
    /^gameresource3?\.rsgaming(?:666|888|955|977|999)\.com$/i.test(url.hostname) &&
    /^\/(?:WebUI3|Lobby)\//i.test(url.pathname);
}

function apiAllowed(url) {
  if (!url || url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return host === 'seth-eye.com' || host.endsWith('.seth-eye.com');
}

function apiUrl(req) {
  try {
    const url = new URL(String(req.query.url || ''));
    return apiAllowed(url) ? url : null;
  } catch (_) {
    return null;
  }
}

function decodePayload(raw) {
  try {
    const input = String(raw || '');
    if (!input || input.length > 180000) return null;
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(normalized, 'base64').toString('utf8');
    const payload = JSON.parse(json);
    if (!payload || !['atg', 'rsg', 'qt'].includes(payload.kind) || !payload.cfg ||
        typeof payload.cfg !== 'object' || Array.isArray(payload.cfg)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

app.disable('x-powered-by');
const adminSessions = new Set();
const accessSessions = new Map();
const ACCESS_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
let accessSessionTableReady = false;
async function ensureAccessSessionTable(db) {
  if (!db || accessSessionTableReady) return !!db;
  await db.query(`CREATE TABLE IF NOT EXISTS scarab_access_sessions (
    session_id VARCHAR(128) PRIMARY KEY,
    username VARCHAR(128) NOT NULL,
    platform VARCHAR(16) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await db.query("ALTER TABLE scarab_access_sessions ADD COLUMN IF NOT EXISTS entry_source VARCHAR(16) NOT NULL DEFAULT 'unknown'");
  accessSessionTableReady = true;
  return true;
}
async function persistAccessSession(sessionId, entry) {
  const db = getPool();
  if (!db) return;
  try {
    await ensureAccessSessionTable(db);
    await db.query(
      `INSERT INTO scarab_access_sessions (session_id, username, platform, created_at, updated_at, entry_source)
       VALUES ($1, $2, $3, NOW(), NOW(), $4)
       ON CONFLICT (session_id) DO UPDATE SET username=EXCLUDED.username, platform=EXCLUDED.platform, entry_source=EXCLUDED.entry_source, updated_at=NOW()`,
      [sessionId, entry.username, entry.platform, entry.entrySource||'unknown']
    );
  } catch (_) {}
}
async function loadPersistedAccessSession(sessionId) {
  const db = getPool();
  if (!db) return { status: 'missing', session: null };
  try {
    await ensureAccessSessionTable(db);
    const r = await db.query(
      `SELECT username, platform, entry_source, EXTRACT(EPOCH FROM created_at) * 1000 AS created_ms
         FROM scarab_access_sessions
        WHERE session_id=$1
          AND updated_at > NOW() - INTERVAL '24 hours'
        LIMIT 1`,
      [sessionId]
    );
    const row = r.rows && r.rows[0];
    if (!row) return { status: 'missing', session: null };
    return {
      status: 'found',
      session: {
        username: String(row.username),
        platform: String(row.platform).toUpperCase(),
        createdAt: Number(row.created_ms) || Date.now(), entrySource: row.entry_source
      }
    };
  } catch (_) {
    return { status: 'error', session: null };
  }
}
async function deletePersistedAccessSession(sessionId) {
  const db = getPool();
  if (!db || !sessionId) return;
  try {
    await ensureAccessSessionTable(db);
    await db.query('DELETE FROM scarab_access_sessions WHERE session_id=$1', [sessionId]);
  } catch (_) {}
}
async function restoreAccessSessions() {
  const db = getPool();
  if (!db) return;
  try {
    await ensureAccessSessionTable(db);
    await db.query(`DELETE FROM scarab_access_sessions WHERE updated_at <= NOW() - INTERVAL '24 hours'`);
    const r = await db.query(`SELECT session_id, username, platform, entry_source, EXTRACT(EPOCH FROM created_at) * 1000 AS created_ms FROM scarab_access_sessions`);
    for (const row of r.rows || []) {
      if (!row || !row.session_id || !row.username || !row.platform) continue;
      accessSessions.set(String(row.session_id), {
        username: String(row.username),
        platform: String(row.platform).toUpperCase(),
        createdAt: Number(row.created_ms) || Date.now(), entrySource: row.entry_source
      });
    }
  } catch (_) {}
}
const adminForm = express.urlencoded({ extended: true, limit: '1mb' });
const accessJson = express.json({ limit: '256kb' });
app.get('/api/game/login-mode', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ enabled: Boolean(process.env.URNTECH_LOGIN_KEY?.trim()) });
});
app.post('/game/session', express.json({ limit: '2kb' }),
  require('./server/urntech-session').createUrntechSessionHandler(
    username => resolveWhitelistPlatform(getPool(), username)
  )
);
function adminToken(req){const h=String(req.headers['x-admin-token']||'');if(h)return h;const c=String(req.headers.cookie||'');const m=c.match(/(?:^|;\s*)scarab_admin_token=([^;]+)/);return m?decodeURIComponent(m[1]):'';}
function requireAdmin(req,res,next){const t=adminToken(req);if(!t||!adminSessions.has(t))return res.status(401).json({error:'管理員登入已失效'});next();}
const nexusAgentAdmin = require('./server/agent-admin').registerAgentAdmin(app,{getPool,adminSessions,adminForm,ensureWhitelist:()=>listWhitelist()});
const requireNexusRoot = async (req,res,next) => {
  try {
    const identity = await nexusAgentAdmin.identity(req);
    if (!identity || identity.role !== 'root') return res.status(403).json({error:'root_required'});
    req.nexusAdmin = identity.name || 'root';
    next();
  } catch (_) { res.status(503).json({error:'admin_unavailable'}); }
};
require('./server/seasonal-theme.cjs').register(app,{getPool,requireAdmin:requireNexusRoot,express});
require('./server/nexus-portal.cjs').registerNexusPortal(app,{
  getPool, requireAdmin:requireNexusRoot, ensureWhitelist:()=>listWhitelist(), adminOnly:true, origin:['https://scarabheart2.onrender.com','https://scarabheart.com','https://www.scarabheart.com']
});
require('./server/program-access.cjs').registerAgentContext(app,{getPool,ensureWhitelist:()=>listWhitelist(),appId:'scarab-heart'});
// Read-only audit routes reuse this site's existing admin session; no cross-site session is accepted.
registerAdminAuditReader(app,requireAdmin,{getPool});
app.post('/api/access/resolve',accessJson,async(req,res)=>{try{const username=String(req.body&&req.body.username||'').trim();const resolved=await resolveWhitelistPlatform(getPool(),username);if(!resolved.allowed)return res.status(resolved.reason==='database_unavailable'?503:403).json({success:false,reason:resolved.reason});res.json({success:true,platform:resolved.platform});}catch(_){res.status(503).json({success:false,reason:'database_unavailable'});}});
app.post('/api/access/login',accessJson,async(req,res)=>{try{const username=String(req.body&&req.body.username||'').trim(),claimedPlatform=String(req.body&&req.body.platform||'').trim().toUpperCase();if(!username||!['','TZ','OFA'].includes(claimedPlatform))return res.status(400).json({success:false,reason:'invalid_request'});const resolved=await resolveWhitelistPlatform(getPool(),username);if(!resolved.allowed)return res.status(resolved.reason==='database_unavailable'?503:403).json({success:false,reason:resolved.reason});if(claimedPlatform&&claimedPlatform!==resolved.platform)return res.status(403).json({success:false,reason:'platform_mismatch'});const platform=resolved.platform;const access=await authorizeWhitelist(username,platform);if(!access.allowed)return res.status(403).json({success:false,reason:access.reason});await getPool().query('UPDATE tz_whitelist SET last_used_at=NOW() WHERE LOWER(username)=LOWER($1) AND UPPER(platform)=UPPER($2)',[username,platform]);const sessionId=crypto.randomUUID();const entry={username,platform,createdAt:Date.now(),entrySource:'direct'};accessSessions.set(sessionId,entry);await persistAccessSession(sessionId,entry);res.json({success:true,sessionId,platform});}catch(_){res.status(503).json({success:false,reason:'database_unavailable'});}});
app.post('/api/nexus/sso/accept',express.urlencoded({extended:false,limit:'2kb'}),(req,res)=>{
 const ticket=String(req.body?.ticket||'');
 if(!['https://verification-service-200w.onrender.com','https://nexus.scarabheart.com'].includes(req.get('origin')||'')||!/^[a-zA-Z0-9_-]{43}$/.test(ticket))return res.status(403).send('無效的天眼授權');
 res.set('Cache-Control','no-store');res.cookie('nexus_sso_ticket',ticket,{httpOnly:true,secure:true,sameSite:'lax',maxAge:45000,path:'/api/nexus/sso/session'});res.redirect(303,'/?nexus=1');
});
app.post('/api/nexus/sso/session',accessJson,async(req,res)=>{
 res.set('Cache-Control','no-store');const ticket=(String(req.headers.cookie||'').match(/(?:^|;\s*)nexus_sso_ticket=([a-zA-Z0-9_-]{43})(?:;|$)/)||[])[1];
 res.clearCookie('nexus_sso_ticket',{httpOnly:true,secure:true,sameSite:'lax',path:'/api/nexus/sso/session'});
 if(!['https://scarabheart2.onrender.com','https://app.scarabheart.com'].includes(req.get('origin')||'')||!ticket||!process.env.NEXUS_SSO_SECRET_SCARAB)return res.status(403).json({error:'天眼授權無效或已過期'});
 try{const r=await fetch('https://verification-service-200w.onrender.com/api/nexus/sso/redeem',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.NEXUS_SSO_SECRET_SCARAB},body:JSON.stringify({app:'scarab',ticket}),signal:AbortSignal.timeout(12000)});if(r.status===429||r.status>=500)return res.status(503).json({error:'天眼服務忙碌，請稍後再試'});if(!r.ok)return res.status(403).json({error:'天眼授權已失效'});const x=await r.json();if(x.platform!=='TZ'||!x.username||!x.token)return res.status(403).json({error:'會員驗證失敗'});const access=await authorizeWhitelist(x.username,'TZ');if(!access.allowed)return res.status(403).json({error:'會員未授權'});const sessionId=crypto.randomUUID(),entry={username:x.username,platform:'TZ',createdAt:Date.now(),entrySource:'nexus'};accessSessions.set(sessionId,entry);await persistAccessSession(sessionId,entry);res.json({feedKey:x.feedKey,account:x.username,token:x.token,platform:'TZ',sessionId});}catch(_){res.status(503).json({error:'天眼連線暫時失敗'});}
});
require('./server/manual-boards.cjs')(app, {express, async resolveSession(id) {
  if (!id || !/^[a-f0-9-]{36}$/i.test(id)) return null;
  let current = accessSessions.get(id);
  if (!current) {
    const loaded = await loadPersistedAccessSession(id);
    if (loaded.status === 'error') throw Error('access unavailable');
    if (loaded.status !== 'found' || !loaded.session) return null;
    current = accessSessions.get(id) || loaded.session;
    accessSessions.set(id,current);
  }
  if (!(current.createdAt > Date.now() - ACCESS_SESSION_TTL_MS)) return null;
  const access = await authorizeWhitelist(current.username,current.platform);
  if (access.reason === 'database_unavailable') throw Error('access unavailable');
  return access.allowed && accessSessions.get(id) === current ? current : null;
}});

app.get('/api/access/check', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = String(req.query.sessionId || '');
  let current = accessSessions.get(id);
  if (!current && id && typeof loadPersistedAccessSession === 'function') {
    const loaded = await loadPersistedAccessSession(id);
    if (loaded.status === 'error') {
      return res.status(503).json({valid:false,reason:'database_unavailable',temporary:true});
    }
    if (loaded.status === 'found' && loaded.session) {
      current = loaded.session;
      accessSessions.set(id, current);
    }
  }
  if (!current) return res.status(401).json({valid:false,reason:'session_invalid'});
  try {
    const access = await authorizeWhitelist(current.username, current.platform);
    if (access.reason === 'database_unavailable') {
      return res.status(503).json({valid:false,reason:access.reason,temporary:true});
    }
    if (!access.allowed) {
      accessSessions.delete(id);
      if (typeof deletePersistedAccessSession === 'function') await deletePersistedAccessSession(id);
      return res.status(403).json({valid:false,reason:access.reason});
    }
    res.json({valid:true,reason:'ok'});
  } catch (_) {
    res.status(503).json({valid:false,reason:'database_unavailable',temporary:true});
  }
});
app.post('/api/access/logout',accessJson,async(req,res)=>{const id=String(req.body&&req.body.sessionId||'');if(id){accessSessions.delete(id);await deletePersistedAccessSession(id);}res.json({success:true});});

const TZ_COMMON_HEADERS = {
  'Accept': 'application/json, text/plain, */*',
  'Content-Type': 'application/json',
  'Accept-Language': 'zh-TW,zh;q=0.9',
  'Origin': 'https://jdw8888.xyz',
  'Referer': 'https://jdw8888.xyz/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
  'sec-ch-ua': '"Google Chrome";v="135", "Not-A.Brand";v="8", "Chromium";v="135"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"'
};

async function runTzBridgeLogin({ account, password, deviceId }) {
  // 1. 動態取得當下有效的 x-g3699-session
  const sessionRes = await fetch('https://jdw8888.xyz/api/v1/auth/casino/session', {
    method: 'POST',
    headers: {
      ...TZ_COMMON_HEADERS,
      'Accept': 'application/json',
      'Referer': 'https://jdw8888.xyz/me',
      'ngrok-skip-browser-warning': 'true'
    },
    body: JSON.stringify({ account }),
    signal: AbortSignal.timeout(12000)
  });
  const sessionData = await sessionRes.json().catch(() => null);
  const g3699Session = sessionData && (sessionData.session || (sessionData.data && sessionData.data.session));
  if (!sessionRes.ok || !g3699Session) {
    throw new Error((sessionData && (sessionData.message || sessionData.error)) || `取得 casino session 失敗 (HTTP ${sessionRes.status})`);
  }

  // 2. prepare
  const prepareRes = await fetch('https://game.3699tw.com/api/v1/play/prepare', {
    method: 'POST',
    headers: {
      ...TZ_COMMON_HEADERS,
      'x-g3699-session': String(g3699Session)
    },
    body: JSON.stringify({ platform: 'tz' }),
    signal: AbortSignal.timeout(12000)
  });
  const prepareData = await prepareRes.json().catch(() => null);
  if (!prepareRes.ok || !prepareData || prepareData.ok !== true) {
    throw new Error((prepareData && (prepareData.message || prepareData.error)) || `prepare 失敗 (HTTP ${prepareRes.status})`);
  }

  // 3. human
  const humanRes = await fetch('https://game.3699tw.com/api/v1/play/human', {
    method: 'POST',
    headers: {
      ...TZ_COMMON_HEADERS,
      'x-g3699-session': String(g3699Session)
    },
    body: JSON.stringify({ platform: 'tz', account }),
    signal: AbortSignal.timeout(15000)
  });
  const humanData = await humanRes.json().catch(() => null);
  const humanToken = humanData && humanData.human_token;
  if (!humanRes.ok || !humanData || humanData.ok !== true || !humanToken) {
    throw new Error((humanData && (humanData.message || humanData.error)) || `human 驗證失敗 (HTTP ${humanRes.status})`);
  }

  // 4. tz /api/v2/login
  const configuredBase = Array.isArray(prepareData.apiBases) ? prepareData.apiBases[0] : null;
  let loginOrigin;
  try {
    if (typeof configuredBase === 'string') loginOrigin = new URL(configuredBase);
  } catch (_) {}
  if (!loginOrigin || loginOrigin.protocol !== 'https:' || loginOrigin.port ||
      loginOrigin.username || loginOrigin.password ||
      !loginOrigin.hostname.endsWith('.tz6868.com')) {
    throw new Error('TZ 未提供有效的登入網域');
  }
  const apiBase = loginOrigin.origin;
  const loginCfg = (prepareData.login && prepareData.login.human) || {};
  const loginPath = String(loginCfg.path || '/api/v2/login');
  const captchaHeaderName = String(loginCfg.header || 'X-Captcha-Token');

  const tzRes = await fetch(apiBase + loginPath, {
    method: 'POST',
    headers: {
      ...TZ_COMMON_HEADERS,
      [captchaHeaderName]: String(humanToken)
    },
    body: JSON.stringify({
      username: account,
      password,
      device_id: deviceId
    }),
    signal: AbortSignal.timeout(15000)
  });
  const tzData = await tzRes.json().catch(() => null);
  const tzToken = tzData && tzData.data && tzData.data.token;
  if (!tzRes.ok || !tzData || Number(tzData.code) !== 200 || !tzToken) {
    throw new Error((tzData && (tzData.message || tzData.msg || tzData.error)) || '帳號或密碼錯誤');
  }

  // 5. jdw8888.xyz /api/v1/auth/casino/login
  let casinoData = null;
  let casinoCookies = [];
  try {
    const casinoRes = await fetch('https://jdw8888.xyz/api/v1/auth/casino/login', {
      method: 'POST',
      headers: {
        ...TZ_COMMON_HEADERS,
        'Referer': 'https://jdw8888.xyz/me',
        'ngrok-skip-browser-warning': 'true'
      },
      body: JSON.stringify({
        platform: 'tz',
        account,
        token: String(tzToken)
      }),
      signal: AbortSignal.timeout(15000)
    });
    casinoCookies = typeof casinoRes.headers.getSetCookie === 'function'
      ? casinoRes.headers.getSetCookie()
      : [];
    casinoData = await casinoRes.json().catch(() => null);
  } catch (_) {}

  return {
    base: apiBase,
    token: String(tzToken),
    tzData,
    casinoData,
    casinoCookies
  };
}

app.post('/api/tz/login', accessJson, async (req, res) => {
  try {
    const account = String((req.body && req.body.account) || '').trim();
    const password = String((req.body && req.body.password) || '');
    const devIdRaw = String((req.body && req.body.device_id) || '').trim();
    if (!account || !password) {
      return res.status(400).json({ ok: false, error: '請輸入帳號與密碼' });
    }
    const devId = /^[a-f0-9]{32}$/i.test(devIdRaw)
      ? devIdRaw
      : crypto.randomBytes(16).toString('hex');

    const result = await runTzBridgeLogin({
      account,
      password,
      deviceId: devId
    });

    for (const rawCookie of result.casinoCookies || []) {
      const mAt = String(rawCookie).match(/^(wk_at=[^;]+)/i);
      const mRt = String(rawCookie).match(/^(wk_rt=[^;]+)/i);
      const cookieKv = (mAt && mAt[1]) || (mRt && mRt[1]);
      if (cookieKv) {
        res.append('Set-Cookie', `${cookieKv}; Path=/; HttpOnly; SameSite=Lax; Secure`);
      }
    }

    res.json({
      ok: true,
      base: result.base,
      token: result.token,
      user: (result.casinoData && result.casinoData.user) || (result.tzData && result.tzData.data) || null,
      casinoToken: (result.casinoData && result.casinoData.token) || ''
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: (error && error.message) || 'TZ 登入失敗'
    });
  }
});

registerUserPresence(app,server,requireAdmin,{appId:'scarab-heart',publicOrigin:process.env.PRESENCE_PUBLIC_ORIGIN||'https://scarabheart2.onrender.com',publicOrigins:['https://scarabheart2.onrender.com','https://app.scarabheart.com'],getPool,readRiskTrackerIdentity:(db,sessionId)=>readCurrentAccessIdentity(db,accessSessions,sessionId)});
app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true, version: '3.17-moon-rabbit-and-thor' });
});

app.use('/__api', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  const url = apiUrl(req);
  if (!url) return res.status(403).json({ ok: false, error: 'API host is not allowed' });
  try {
    const isBoardsGet = req.method === 'GET' && /\/api\/copilot\/boards$/i.test(url.pathname);
    const cacheKey = isBoardsGet ? url.href : '';
    const cached = cacheKey ? recommendationProxyCache.get(cacheKey) : null;
    if (cached && Date.now() - cached.at < 15000) {
      res.status(200);
      res.type(cached.type || 'application/json');
      res.set('Cache-Control', 'private, max-age=5');
      return res.send(cached.bytes);
    }

    const headers = {
      accept: req.headers.accept || 'application/json',
      'user-agent': req.headers['user-agent'] || 'Mozilla/5.0 Chrome/126 Safari/537.36',
      origin: url.origin,
      referer: url.origin + '/'
    };
    if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.headers['x-copilot-key']) headers['x-copilot-key'] = req.headers['x-copilot-key'];
    const init = { method: req.method, headers, redirect: 'follow' };
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body && req.body.length) {
      init.body = req.body;
    }
    const upstream = await fetch(url, init);
    const bytes = Buffer.from(await upstream.arrayBuffer());
    const responseType = upstream.headers.get('content-type') || 'application/octet-stream';

    if (isBoardsGet && upstream.status >= 429 && cached && Date.now() - cached.at < 10 * 60 * 1000) {
      res.status(200);
      res.type(cached.type || 'application/json');
      res.set('X-Scarab-Recommendation-Cache', 'stale');
      res.set('Cache-Control', 'private, no-store');
      return res.send(cached.bytes);
    }
    if (isBoardsGet && upstream.ok && /application\/json/i.test(responseType)) {
      recommendationProxyCache.set(cacheKey, {at:Date.now(), bytes, type:responseType});
    }

    res.status(upstream.status);
    res.type(responseType);
    res.set('Cache-Control', upstream.headers.get('cache-control') || 'no-store');
    res.send(bytes);
  } catch (error) {
    res.status(502).json({
      ok: false,
      error: '上游服務連線失敗',
      detail: String(error && error.message || error)
    });
  }
});

// Only the three ATG runtime files required by the in-app game are exposed.
app.get('/__runtime/atg-engine-runtime.js', (_req, res) => {
  res.sendFile(path.join(runtimeDir, 'atg-engine-runtime.js'));
});
app.get('/__runtime/atg-live-adapter.js', (_req, res) => {
  res.sendFile(path.join(runtimeDir, 'atg-live-adapter.js'));
});
app.get('/__runtime/atg-recommendation-probe.js', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(runtimeDir, 'atg-recommendation-probe.js'));
});
const signalRules = require('./signal-rules.cjs');
const signalClock = require('./signal-clock.cjs');
app.get('/api/signals', async (req, res) => {
 try{
  res.set('Cache-Control', 'no-store');
  const rule = await signalClock.get(String(req.query.game || ''), req.query.room);
  if (!rule) return res.status(400).json({error:'遊戲或房間資料無效'});
  res.json(rule);
 }catch(e){res.status(503).json({error:'訊號暫時無法更新'});}
});
app.post('/api/signals/free-finished', accessJson, async (req,res)=>{
 const sid=String(req.body?.sid||''),session=sessions.get(sid);
 if(!session)return res.status(401).json({error:'登入已失效'});
 const game=String(session.payload?.gameCode||session.payload?.cfg?.GAME_CODE||'');
 if(game!==req.body?.game||typeof req.body?.ruleId!=='string')return res.status(400).json({error:'遊戲資料無效'});
 try{const rule=await signalClock.rotate(game,req.body.room,req.body.ruleId);if(!rule)return res.status(400).json({error:'房間資料無效'});res.set('Cache-Control','no-store').json(rule);}catch(e){res.status(503).json({error:'訊號暫時無法更新'});}
});
app.get('/api/signals/:sid', async (req, res) => {
 try{
  res.set('Cache-Control', 'no-store');
  const session = sessions.get(req.params.sid);
  if (!session) return res.status(401).json({error:'登入已失效'});
  const rule = await signalClock.get(String(session.payload?.gameCode || session.payload?.cfg?.GAME_CODE || ''), req.query.room);
  if (!rule) return res.status(400).json({error:'等待房間資料'});
  res.json(rule);
 }catch(e){res.status(503).json({error:'訊號暫時無法更新'});}
});
app.get('/__runtime/signal-data.js', (_req, res) => res.sendFile(path.join(runtimeDir, 'signal-data.js')));
app.get('/__runtime/signal-runtime.js', (_req, res) => res.sendFile(path.join(runtimeDir, 'signal-runtime.js')));
app.get('/signal-assets/:asset', (req, res) => {
  if (!/^(seth(?:[4-9]|1[0-2])|tiger[1-9]|red3k[1-9]|hades[2-8])$/.test(req.params.asset)) return res.sendStatus(404);
  res.type(req.params.asset.startsWith('tiger') ? 'image/webp' : 'image/png');
  res.sendFile(path.join(publicDir, 'signal-assets', req.params.asset));
});
app.get('/__runtime/overlay-runtime.js', (_req, res) => {
  res.sendFile(path.join(runtimeDir, 'overlay-runtime.js'));
});
app.get('/__runtime/bootstrap-runtime.js', (_req, res) => {
  res.sendFile(path.join(runtimeDir, 'bootstrap-runtime.js'));
});
app.get('/__runtime/stability-runtime.js', (_req, res) => {
  res.sendFile(path.join(runtimeDir, 'stability-runtime.js'));
});

function gameBoot(sid, originalHref, session, withRuntime) {
  const prefix = '/__game/' + sid;
  const payload = session.payload || { kind: 'atg', gameCode: '', cfg: {} };
  const config = payload.cfg || {};
  const proxyBoot = '<script>window.__SCARAB_ORIGINAL_URL=' + scriptJson(originalHref) +
    ';window.__SCARAB_PROXY_PREFIX=' + scriptJson(prefix) +
    ';(function(){var O=window.__SCARAB_ORIGINAL_URL,P=' + scriptJson(prefix) +
    ';function A(x){var h=x.hostname.toLowerCase();return h==="godeebxp.com"||/\\.godeebxp\\.com$/.test(h)}' +
    'function S(x){var p=x.pathname;return /^\\/egames\\/[a-f0-9]{40}\\/game\\/(?:assets|src|public|images|cocos-js)\\//i.test(p)||/^\\/egames\\/[a-f0-9]{40}\\/game\\/(?:style\\.css|game\\.css|app\\.js|index\\.js|application\\.js)$/i.test(p)||/\\.(?:js|mjs|css|json|png|jpe?g|gif|webp|svg|ico|mp3|ogg|wav|m4a|mp4|webm|woff2?|ttf|otf|bin|wasm)(?:$|\\?)/i.test(p+x.search)}' +
    'function U(raw){try{var str=String(raw),x=new URL(str,document.baseURI||O),here=location.origin;if(x.origin===here){var m=x.pathname.match(/^\\/__game\\/[a-f0-9]{24}(\\/.*)$/i);if(m)x=new URL(m[1]+x.search,O);else if(/^\\/(?:slotFramework|egames|images|avatars)\\//i.test(x.pathname))x=new URL(x.pathname+x.search,O)}return x}catch(e){return null}}' +
    'function H(raw){try{var x=U(raw);if(x&&/^https?:$/.test(x.protocol)&&A(x)){if(x.origin===new URL(O).origin)return location.origin+P+x.pathname+x.search;return location.origin+P+"/__remote?url="+encodeURIComponent(x.href)}}catch(e){}return raw}' +
    'function D(raw){try{var x=U(raw);if(x&&A(x)&&S(x))return H(raw)}catch(e){}return raw}' +
    'var F=window.fetch;if(F)window.fetch=function(i,n){var raw=typeof i==="string"?i:(i&&i.url)||String(i),u=H(raw);try{if(i instanceof Request&&u!==raw)i=new Request(u,i);else if(u!==raw)i=u}catch(e){i=u}return F.call(this,i,n)};' +
    'var XO=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){arguments[1]=H(u);return XO.apply(this,arguments)};' +
    'var SA=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){try{if(/^(?:src|href)$/i.test(String(k)))v=D(v)}catch(e){}return SA.call(this,k,v)};' +
    'function PS(C,k){try{var d=Object.getOwnPropertyDescriptor(C.prototype,k);if(!d||!d.set||!d.get)return;Object.defineProperty(C.prototype,k,{configurable:d.configurable,enumerable:d.enumerable,get:d.get,set:function(v){return d.set.call(this,D(v))}})}catch(e){}}' +
    '[HTMLImageElement,HTMLScriptElement,HTMLLinkElement,HTMLAudioElement,HTMLVideoElement,HTMLSourceElement].forEach(function(C){if(C)PS(C,C===HTMLLinkElement?"href":"src")});' +
    'try{var FP=window.HTMLFormElement&&HTMLFormElement.prototype,fd=FP&&Object.getOwnPropertyDescriptor(FP,"action");if(fd&&fd.get&&fd.set){Object.defineProperty(FP,"action",{configurable:true,enumerable:fd.enumerable,get:fd.get,set:function(v){try{var x=U(v);if(x&&A(x))return fd.set.call(this,location.origin+P+x.pathname+x.search)}catch(e){}return fd.set.call(this,v)}})}}catch(e){}' +
    'try{document.addEventListener("click",function(ev){var a=ev.target&&ev.target.closest&&ev.target.closest("a[href]");if(!a)return;try{var x=U(a.getAttribute("href"));if(x&&A(x)&&!S(x)&&!/^\\/slotFramework\\//i.test(x.pathname))a.setAttribute("href",P+x.pathname+x.search)}catch(e){}},true)}catch(e){}' +
    'if(window.Worker){var W=window.Worker;window.Worker=function(u,o){return new W(D(u),o)};window.Worker.prototype=W.prototype}' +
    'if(window.SharedWorker){var SW=window.SharedWorker;window.SharedWorker=function(u,o){return new SW(D(u),o)};window.SharedWorker.prototype=SW.prototype}' +
    'if(window.EventSource){var ES=window.EventSource;window.EventSource=function(u,o){return new ES(H(u),o)};window.EventSource.prototype=ES.prototype}' +
    'if(navigator.sendBeacon){var SB=navigator.sendBeacon.bind(navigator);navigator.sendBeacon=function(u,d){return SB(H(u),d)}}' +
    'var N=window.WebSocket;window.WebSocket=function(u,p){try{var x=new URL(u,O);if(/^wss?:$/.test(x.protocol)&&A(x)){var q=(location.protocol==="https:"?"wss:":"ws:")+"//"+location.host+"/__socket/' + sid + '?url="+encodeURIComponent(x.href);return p?new N(q,p):new N(q)}}catch(e){}return p?new N(u,p):new N(u)};window.WebSocket.prototype=N.prototype;Object.keys(N).forEach(function(k){try{window.WebSocket[k]=N[k]}catch(e){}});["CONNECTING","OPEN","CLOSING","CLOSED"].forEach(function(k){try{Object.defineProperty(window.WebSocket,k,{value:N[k],configurable:true})}catch(e){}});' +
    '})();<\/script>';

  if (!withRuntime) return proxyBoot;

  const commonRuntimeBoot = '<script>' +
    'window.__SCARAB_WEB_ACTIVE=true;' +
    'window.__SCARAB_WEB_PAYLOAD=' + scriptJson(payload) + ';' +
    'window.__SC_GAME_CODE=' + scriptJson(String(payload.gameCode || config.GAME_CODE || '')) + ';' +
    'window.__SC_GOOD_ROOMS=' + scriptJson(config.GOOD_ROOMS || []) + ';' +
    'window.__SC_ROOM_SESSION_ID=' + scriptJson(String(config.ROOM_SESSION_ID || '')) + ';' +
    'window.__SCARAB_FORCE_MANUAL_ROOM=false;' +
    '<\/script>';
  if (payload && payload.probe === true) {
    // Install the probe synchronously before the ATG scripts create Socket.IO.
    // A dynamically appended script is async by default and can miss fast titles.
    return proxyBoot + commonRuntimeBoot +
      '<script src="/__runtime/atg-recommendation-probe.js?v=275"><\/script>';
  }
  if (payload.scarabAssistant === false) return proxyBoot;
  const manualSync = payload.manualBoardSync === true && ['wuxia-caishen','son-go-ku','new-jinlian'].includes(payload.gameCode);
  const runtimeBoot = commonRuntimeBoot +
    (manualSync ? '<script src="/__runtime/atg-recommendation-probe.js?v=manual1"></script>' : '') +
    '<script>try{parent.postMessage({__scarabStatus:true,state:"engine-wait"},location.origin)}catch(e){}<\/script>' +
    '<script>(function(){var s=document.createElement("script");s.src=location.origin+"/__runtime/bootstrap-runtime.js";s.defer=true;(document.head||document.documentElement).appendChild(s)})()<\/script>';
  return proxyBoot + runtimeBoot;
}

function providerBoot(sid, originalHref, session, withRuntime) {
  const provider = session.provider;
  const prefix = '/__game/' + sid;
  const boot = '<script>window.__SCARAB_ORIGINAL_URL=' + scriptJson(originalHref) +
    ';window.__SCARAB_PROXY_PREFIX=' + scriptJson(prefix) +
    ';(function(){var O=window.__SCARAB_ORIGINAL_URL,P=' + scriptJson(prefix) +
    ';function allowed(x){var h=x.hostname.toLowerCase();return ' + (provider === 'rsg'
      ? '/^(?:gameweb|gameresource3?|gameserver)\\.rsgaming(?:666|888|955|977|999)\\.com$/.test(h)'
      : 'h==="qtlauncher.com"||h.endsWith(".qtlauncher.com")||h==="ga8.gahypergaming.com"||h==="dt589qboipkze.cloudfront.net"') + '}' +
    'function U(raw){try{var x=new URL(String(raw),document.baseURI||O);if(x.origin===location.origin){var m=x.pathname.match(/^\\/__game\\/[a-f0-9]{24}(\\/.*)$/i);if(m)x=new URL(m[1]+x.search,O);else if(!/^\\/(?:provider|media)\\//i.test(x.pathname)&&x.pathname!=="/logo.png"&&x.pathname!=="/provider-rsg-nav.js")x=new URL(x.pathname+x.search,O)}return x}catch(e){return null}}' +
    'function H(raw){try{var x=U(raw);if(x&&/^https?:$/.test(x.protocol)&&allowed(x)&&/^gameresource3?\\.rsgaming(?:666|888|955|977|999)\\.com$/i.test(x.hostname)&&/^\\/(?:WebUI3|Lobby)\\//i.test(x.pathname))return x.href;if(x&&/^https?:$/.test(x.protocol)&&allowed(x))return location.origin+P+"/__remote?url="+encodeURIComponent(x.href)}catch(e){}return raw}' +
    'var F=window.fetch;if(F)window.fetch=function(i,n){var raw=typeof i==="string"?i:(i&&i.url)||String(i),u=H(raw);try{if(i instanceof Request&&u!==raw)i=new Request(u,i);else if(u!==raw)i=u}catch(e){i=u}return F.call(this,i,n)};' +
    'var XO=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){arguments[1]=H(u);return XO.apply(this,arguments)};' +
    'var SA=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){if(/^(src|href|action|poster)$/i.test(k))arguments[1]=H(v);return SA.apply(this,arguments)};' +
    'try{var d=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,"src");if(d&&d.set&&d.get)Object.defineProperty(HTMLIFrameElement.prototype,"src",{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){return d.set.call(this,H(v))}})}catch(e){};' +
    'var N=window.WebSocket;window.WebSocket=function(u,p){try{var x=new URL(u,O);if(/^wss?:$/.test(x.protocol)&&allowed(x)){var q=(location.protocol==="https:"?"wss:":"ws:")+"//"+location.host+"/__socket/' + sid + '?url="+encodeURIComponent(x.href);return p?new N(q,p):new N(q)}}catch(e){}return p?new N(u,p):new N(u)};window.WebSocket.prototype=N.prototype;Object.keys(N).forEach(function(k){try{window.WebSocket[k]=N[k]}catch(e){}});["CONNECTING","OPEN","CLOSING","CLOSED"].forEach(function(k){try{Object.defineProperty(window.WebSocket,k,{value:N[k],configurable:true})}catch(e){}});' +
    '})();<\/script>';
  if (!withRuntime || session.payload?.scarabAssistant === false) return boot;
  const config = session.payload && session.payload.cfg || {};
  // The lobby and every non-Thor RSG game must load their own native UI,
  // not the Thor-specific runtime or its global input hooks.
  const rsgPath = new URL(originalHref).pathname;
  // Small same-origin state notice only; never replaces RSG's native game/lobby.
  // The parent uses it to show a shared floating panel on every SlotGame.
  const rsgPage = provider === 'rsg'
    ? /^\/Web\/SlotGame\d+(?:\/|$)/i.test(rsgPath) ? 'game'
      : /^\/Lobby2?\/Index(?:\/|$)/i.test(rsgPath) ? 'lobby' : ''
    : '';
  const rsgNotice = rsgPage
    ? '<script>(function(){try{parent.postMessage({__scarabProviderPage:true,provider:"rsg",page:"' + rsgPage + '"},"*")}catch(_){}})();<\/script>'
    : '';
  if (provider === 'rsg' && !/^\/Web\/SlotGame5(?:\/|$)/i.test(rsgPath)) {
    // Keep every original game document intact. The old Thor start repair
    // is NOT injected into other RSG games; only the verified engine adapter.
    return boot + rsgNotice + (/^\/Web\/SlotGame\d+(?:\/|$)/i.test(rsgPath)
      ? '<script src="/provider/rsg-universal-adapter.js?v=72changes-v2"></script>' : '');
  }
  const gameCode = provider === 'qt' ? 'qt-lunar-rabbit' : 'thor';
  const engine = '<script src="/provider/hud-ui-bundle.js"></script>' + (provider === 'qt'
    ? '<script src="/provider/lunar-engine.js"></script>'
    : '<script src="/provider/rsg-start-repair.js"></script><script src="/provider/thor-engine-code.js"></script>') + '<script src="/provider/scarab-floating-theme.js"></script>';
  const start = '<script>(function(){var cfg=' + scriptJson({
    UI: 'overlay', DEBUG: false, SPEED: 2, GAME_CODE: gameCode,
    SETH_ACCOUNT: String(config.SETH_ACCOUNT || ''), APP_VER: String(config.APP_VER || '')
  }) + ';var n=0;var t=setInterval(function(){n++;try{' +
    (provider === 'qt'
      ? 'if(window.SETH_UI_ADAPTER_SRC&&!window.__scarabHudAdapterLoaded){try{(0,eval)(window.SETH_UI_ADAPTER_SRC);window.__scarabHudAdapterLoaded=true}catch(e){console.warn("[ScarabHeart HUD]",e&&e.message)}}if(typeof window.lunarEngine==="function"&&(window.PIXI||/LunarRabbit|gameart/i.test(location.href))){window.lunarEngine(cfg);clearInterval(t);}'
      : 'if(window.SETH_UI_ADAPTER_SRC&&!window.__scarabHudAdapterLoaded){try{(0,eval)(window.SETH_UI_ADAPTER_SRC);window.__scarabHudAdapterLoaded=true}catch(e){console.warn("[ScarabHeart HUD]",e&&e.message)}}if(window.THOR_ENGINE_SRC&&!window.__thorEngineLoaded){try{(0,eval)(window.THOR_ENGINE_SRC);window.__thorEngineLoaded=true}catch(e){console.warn("[ScarabHeart Thor]",e&&e.message)}}if(typeof window.thorEngine==="function"&&/\\/Web\\/SlotGame5(?:\\/|$)/i.test(new URL(window.__SCARAB_ORIGINAL_URL||location.href).pathname)){window.thorEngine(cfg);clearInterval(t);}') +
    '}catch(e){console.warn("[ScarabHeart provider]",e&&e.message)}if(n>240)clearInterval(t)},500)})();<\/script>';
  // RSG lobby must remain interactive: the player selects the game.
  // Never auto-launch hard-coded game id 129 from lobby navigation.
  const nav = '';
  return boot + engine + start + nav + rsgNotice;
}

function upstreamHeaders(req, url, sessionOrigin) {
  const origin = sessionOrigin || url.origin;
  const headers = {
    accept: req.headers.accept || '*/*',
    'user-agent': req.headers['user-agent'] || 'Mozilla/5.0 Chrome/126 Safari/537.36',
    origin,
    referer: origin + '/'
  };
  ['content-type', 'authorization', 'cookie', 'range', 'accept-language'].forEach(key => {
    if (req.headers[key]) headers[key] = req.headers[key];
  });
  return headers;
}

function sendCookies(res, upstream, sid) {
  const cookies = upstream.headers.getSetCookie ? upstream.headers.getSetCookie() : [];
  if (!cookies.length) return;
  res.set('Set-Cookie', cookies.map(cookie => cookie
    .replace(/;\s*Domain=[^;]+/ig, '')
    .replace(/;\s*Path=[^;]*/ig, '; Path=/__game/' + sid + '/')));
}

app.get('/__game/open', async (req, res) => {
  const payload = decodePayload(req.query.cfg);
  if (!payload) return res.status(400).send('Invalid game configuration');
  let url;
  try { url = new URL(String(req.query.url || '')); }
  catch (_) { return res.status(400).send('Invalid game URL'); }
  if (!gameAllowed(url, payload.kind) || url.protocol !== 'https:') {
    return res.status(403).send('Game host is not allowed');
  }
  if (payload.kind === 'qt' && url.hostname === 'lobby.qtlauncher.com') {
    const match = url.pathname.match(/[a-f0-9]{32}/i);
    if (!match) return res.status(400).send('月兔入口已失效，請重新選擇遊戲。');
    try {
      const endpoint = new URL('/services/games/GA-lunarrabbit/launch-url/real', url);
      endpoint.searchParams.set('deviceType', /Android|iPhone|iPad/i.test(req.headers['user-agent'] || '') ? 'MOBILE' : 'DESKTOP');
      endpoint.searchParams.set('returnUrl', url.origin + url.pathname.replace(/\/+$/, '') + '/exit');
      const launch = await fetch(endpoint, {headers:{Authorization:'Bearer '+match[0],Accept:'application/json'},signal:AbortSignal.timeout(15000)});
      if (!launch.ok) return res.status(502).send('月兔暫時無法進入，請返回後重試。');
      const data = await launch.json();
      const target = new URL(data.url);
      if (target.protocol !== 'https:' || target.hostname !== 'client.qtlauncher.com') return res.status(502).send('月兔入口不正確。');
      url = target;
    } catch (_) { return res.status(502).send('月兔連線逾時，請返回後重試。'); }
  }
  const sid = crypto.randomBytes(12).toString('hex');
  sessions.set(sid, {
    origin: url.origin,
    provider: payload.kind,
    createdAt: Date.now(),
    payload,
    documentReady: false,
    lastGoodDocumentUrl: '',
    rsgLobbyUrl: ''
  });
  res.redirect(302, '/__game/' + sid + url.pathname + url.search);
});

// Start-screen diagnostics contain no account, token, URL or game packet data.
// Keep the user's original, authenticated RSG lobby URL in the same game
// session. This is not a recreated lobby and never chooses a game for the user.
app.get('/__game/:sid/__rsg-return', (req, res) => {
  const sid = String(req.params.sid || '');
  const session = sessions.get(sid);
  if (!session || session.provider !== 'rsg' || !session.rsgLobbyUrl)
    return res.status(409).send('RSG lobby session is not ready');
  let lobby;
  try { lobby = new URL(session.rsgLobbyUrl); }
  catch (_) { return res.sendStatus(409); }
  if (!gameAllowed(lobby, 'rsg') ||
      !/^gameweb\.rsgaming(?:666|888|955|977|999)\.com$/i.test(lobby.hostname) ||
      !/^\/Lobby2?\/Index(?:\/|$)/i.test(lobby.pathname) ||
      lobby.protocol !== 'https:') return res.sendStatus(403);
  session.origin = lobby.origin;
  session.documentReady = false;
  res.set('Cache-Control', 'no-store');
  return res.redirect(302, '/__game/' + sid + lobby.pathname + lobby.search);
});

app.post('/api/provider-status/:sid', accessJson, (req, res) => {
  const session = sessions.get(req.params.sid);
  if (!session || session.provider !== 'rsg') return res.sendStatus(404);
  const body = req.body || {};
  const stages = ['ready','layout-unavailable','native-start','callback-error','entered','still-loading','scan-error'];
  if (!stages.includes(body.stage)) return res.sendStatus(400);
  const scene = /^[a-z_]{0,50}$/i.test(String(body.scene || '')) ? String(body.scene || '') : 'unknown';
  console.log('[RSG_START]', JSON.stringify({stage:body.stage,scene,version:2,bound:body.bound===1?1:0}));
  res.sendStatus(204);
});

app.post('/__game/close', (req, res) => {
  const match = String(req.headers.cookie || '').match(/(?:^|;\s*)scarab_provider_sid=([a-f0-9]{24})(?:;|$)/i);
  const wanted = String(req.headers['x-scarab-game-session'] || '').toLowerCase();
  const cookieSid = match && match[1];
  // Cleanup by the iframe's exact session id when known. A previous close
  // must never invalidate a newer provider session after rapid reentry.
  const knownWanted = /^[a-f0-9]{24}$/.test(wanted) && sessions.has(wanted);
  if (knownWanted) sessions.delete(wanted);
  else if (!wanted && cookieSid) sessions.delete(cookieSid);
  // Do not clear a newer session's cookie while closing an older iframe.
  if (!wanted || (knownWanted && cookieSid === wanted)) {
    const secure = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim() === 'https:' ||
      String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim() === 'https';
    res.set('Set-Cookie', 'scarab_provider_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (secure ? '; Secure' : ''));
  }
  res.status(204).end();
});

app.all('/__game/:sid/__remote', express.raw({ type: '*/*', limit: '16mb' }), async (req, res) => {
  const sid = req.params.sid;
  const session = sessions.get(sid);
  if (!session) return res.status(403).send('Invalid game session');
  let url;
  try { url = new URL(String(req.query.url || '')); }
  catch (_) { return res.status(400).send('Invalid upstream URL'); }
  if (!gameAllowed(url, session.provider) || url.protocol !== 'https:') {
    return res.status(403).send('Invalid upstream URL');
  }
  try {
    if (rsgPublicAsset(url, session.provider, req.method)) return res.redirect(302, url.href);
    if (session.provider === 'atg' && await serveAtgAsset(req, res, url, session.origin)) return;
    const init = {
      method: req.method,
      headers: upstreamHeaders(req, url, session.origin),
      redirect: 'manual'
    };
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body && req.body.length) {
      init.body = req.body;
    }
    const upstream = await fetch(url, init);
    const remoteDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
    const remoteIsDocument = remoteDest === 'document' ||
      /text\/html/i.test(String(req.headers.accept || ''));
    if (remoteIsDocument && session.documentReady && upstream.status >= 500) {
      try { if (upstream.body && upstream.body.cancel) await upstream.body.cancel(); } catch (_) {}
      console.warn('[ATG_REMOTE_NAV_BLOCK]', sid, upstream.status, url.href);
      res.set('X-Scarab-Recovered-From', String(upstream.status));
      res.set('Cache-Control', 'no-store');
      return res.status(204).end();
    }
    const location = upstream.headers.get('location');
    if (location && upstream.status >= 300 && upstream.status < 400) {
      const next = new URL(location, url);
      if (!gameAllowed(next, session.provider)) return res.status(403).send('Invalid redirect URL');
      sendCookies(res, upstream, sid);
      return res.status(upstream.status)
        .set('Location', '/__game/' + sid + '/__remote?url=' + encodeURIComponent(next.href))
        .end();
    }
    let bytes = Buffer.from(await upstream.arrayBuffer());
    if (session.provider === 'rsg' && remoteIsDocument && upstream.ok &&
        /text\/html/i.test(upstream.headers.get('content-type') || '')) {
      const returnedUrl = new URL(upstream.url || url.href);
      if (/^\/Lobby2?\/Index(?:\/|$)/i.test(returnedUrl.pathname) && gameAllowed(returnedUrl, 'rsg'))
        session.rsgLobbyUrl = returnedUrl.href;
    }
    if (session.provider !== 'atg' && /text\/html/i.test(upstream.headers.get('content-type') || '')) {
      let html = bytes.toString('utf8').replace(/<base\b[^>]*>/gi, '').replace(/<meta\b[^>]*http-equiv=(['"])Content-Security-Policy\1[^>]*>/gi, '').replace(/\s+integrity=(['"])[^'"]*\1/gi, '');
      const base = new URL('.', url).href.replace(/"/g, '&quot;');
      const head = '<head><base href="' + base + '">' + providerBoot(sid, url.href, session, true);
      html = /<head(?:\s[^>]*)?>/i.test(html) ? html.replace(/<head(?:\s[^>]*)?>/i, head) : head + html;
      bytes = Buffer.from(html);
    }
    res.status(upstream.status);
    res.type(upstream.headers.get('content-type') || 'application/octet-stream');
    ['content-range', 'accept-ranges', 'etag', 'last-modified'].forEach(key => {
      const value = upstream.headers.get(key);
      if (value) res.set(key, value);
    });
    res.set('Cache-Control', upstream.headers.get('cache-control') || 'no-store');
    sendCookies(res, upstream, sid);
    res.send(bytes);
  } catch (error) {
    res.status(502).send('遊戲資料載入失敗：' + String(error && error.message || error));
  }
});

// Only immutable, versioned public resources can be shared between probe sessions.
const probeGzip = require('node:util').promisify(require('node:zlib').gzip);
const probeFiles = new Map();
let probeBytes = 0;
function fastProbe(session, url) {
  return session.provider === 'atg' && session.payload?.probe === true &&
    ['wuxia-caishen','son-go-ku','new-jinlian'].includes(session.payload.gameCode) &&
    url.origin === 'https://play.godeebxp.com' && /^\/egames\/[a-f0-9]{40}\/game\//i.test(url.pathname);
}
function probePreload(session, url) {
  if (!fastProbe(session,url)) return '';
  return ['app.js','src/polyfills.bundle.js','src/system.bundle.js','index.js','application.js','cocos-js/cc.js']
    .map(name => '<link rel="preload" as="script" href="' + name + '">').join('');
}
function rememberProbeFile(key, item) {
  if (probeFiles.has(key)) return;
  while (probeFiles.size >= 512 || probeBytes + item.data.length > 32 * 1024 * 1024) {
    const first = probeFiles.keys().next().value;
    probeBytes -= probeFiles.get(first).data.length;
    probeFiles.delete(first);
  }
  probeFiles.set(key,item);
  probeBytes += item.data.length;
}
function sendProbeFile(res, item) {
  res.set('Content-Type', item.type);
  res.set('Cache-Control','private, max-age=' + Math.max(0,Math.floor((item.until-Date.now())/1000)));
  res.vary('Accept-Encoding');
  if (item.gzip) res.set('Content-Encoding','gzip');
  return res.send(item.data);
}
app.use('/__game/:sid/*', express.raw({ type: '*/*', limit: '16mb' }), async (req, res) => {
  const sid = req.params.sid;
  const session = sessions.get(sid);
  if (!session) return res.status(403).send('Invalid game session');
  const tail = req.params[0] || '/';
  const query = new URL(req.originalUrl, 'http://local').search;
  const url = new URL((tail.startsWith('/') ? tail : '/' + tail) + query, session.origin + '/');
  if (!gameAllowed(url, session.provider)) return res.status(403).send('Invalid game session');

  try {
    const dest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
    const isDocumentRequest = dest === 'document' ||
      /text\/html/i.test(String(req.headers.accept || ''));
    const mediaExt = /\.(?:png|jpe?g|gif|webp|svg|ico|mp3|ogg|wav|m4a|mp4|webm|woff2?|ttf|otf)(?:$|\?)/i.test(url.pathname + url.search);
    const isSlotFramework = /^\/slotFramework\//i.test(url.pathname);
    const directStatic =
      /^\/egames\/[a-f0-9]{40}\/game\/(?:assets|src|public|images|cocos-js)\//i.test(url.pathname) ||
      /^\/egames\/[a-f0-9]{40}\/game\/(?:style\.css|game\.css|app\.js|index\.js|application\.js)$/i.test(url.pathname);
    const probeKey = fastProbe(session,url) && directStatic && !isDocumentRequest &&
      req.method === 'GET' && !url.search && !req.headers.range && !req.headers.authorization &&
      /\.(js|css|json|png|jpe?g|webp|wasm|woff2?)$/i.test(url.pathname) &&
      req.acceptsEncodings('gzip') === 'gzip' ? url.href : '';
    if (probeKey && probeFiles.has(probeKey)) {
      const file = probeFiles.get(probeKey);
      if (file.until > Date.now()) return sendProbeFile(res,file);
      probeBytes -= file.data.length;
      probeFiles.delete(probeKey);
    }
    if (session.provider !== 'atg' && (req.method === 'GET' || req.method === 'HEAD') &&
        (directStatic || dest === 'image' || dest === 'audio' || dest === 'video' || dest === 'font' || mediaExt)) {
      return res.redirect(302, url.href);
    }
    if (rsgPublicAsset(url, session.provider, req.method)) return res.redirect(302, url.href);
    if (session.provider === 'atg' && await serveAtgAsset(req, res, url, session.origin)) return;
    const init = {
      method: req.method,
      headers: upstreamHeaders(req, url, session.origin),
      redirect: 'manual'
    };
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body && req.body.length) {
      init.body = req.body;
    }
    const upstream = await fetch(url, init);

    // ATG room changes can occasionally trigger a secondary document navigation
    // that returns nginx 500/502/503. Normal manual room selection in the user's
    // HAR completes over WebSocket (getSlotTableDetail -> updateSlotTable) and
    // does not require replacing the current game document. Once a healthy game
    // document is already running, cancel only those later 5xx navigations.
    if (isDocumentRequest && session.documentReady && upstream.status >= 500) {
      try { if (upstream.body && upstream.body.cancel) await upstream.body.cancel(); } catch (_) {}
      console.warn('[ATG_NAV_BLOCK]', sid, upstream.status, url.href);
      res.set('X-Scarab-Recovered-From', String(upstream.status));
      res.set('Cache-Control', 'no-store');
      return res.status(204).end();
    }

    const redirectLocation = upstream.headers.get('location');
    if (redirectLocation && upstream.status >= 300 && upstream.status < 400) {
      const next = new URL(redirectLocation, url);
      if (!gameAllowed(next, session.provider)) return res.status(403).send('Invalid redirect URL');
      sendCookies(res, upstream, sid);
      const isDocument = isDocumentRequest;
      // Only a real page navigation may change the session's document origin.
      // A cross-host asset redirect must keep its full origin encoded, or later
      // relative game requests would accidentally be sent to the asset host.
      if (!isDocument && next.origin !== session.origin) {
        return res.status(upstream.status)
          .set('Location', '/__game/' + sid + '/__remote?url=' + encodeURIComponent(next.href))
          .end();
      }
      if (isDocument) session.origin = next.origin;
      return res.status(upstream.status)
        .set('Location', '/__game/' + sid + next.pathname + next.search)
        .end();
    }

    const finalUrl = new URL(upstream.url || url.href);
    let bytes = Buffer.from(await upstream.arrayBuffer());
    const type = String(upstream.headers.get('content-type') || 'application/octet-stream');
    if (probeKey && upstream.status === 200 && bytes.length <= 6 * 1024 * 1024 &&
        !upstream.headers.has('set-cookie') && !upstream.headers.has('content-range') &&
        /^(?:image\/(?:png|jpeg|webp)|(?:application|text)\/(?:javascript|x-javascript|json|css|wasm)|font\/woff2?)(?:;|$)/i.test(type)) {
      const policy = upstream.headers.get('cache-control') || '';
      const age = Number(upstream.headers.get('age') || 0);
      const ttl = Math.min(1800,Number(policy.match(/\bmax-age=(\d+)/i)?.[1] || 0) - age);
      const vary = upstream.headers.get('vary') || '';
      if (ttl > 0 && /\bpublic\b/i.test(policy) && !/no-store|private|no-cache/i.test(policy) &&
          vary.split(',').every(v => !v.trim() || /^accept-encoding$/i.test(v.trim()))) {
        const gzip = bytes.length > 1024 && /\.(js|json|css|wasm)$/i.test(url.pathname);
        const data = gzip ? await probeGzip(bytes,{level:1}).catch(() => null) : bytes;
        if (data) {
          const file = {data,type,gzip,until:Date.now()+ttl*1000};
          rememberProbeFile(probeKey,file);
          return sendProbeFile(res,file);
        }
      }
    }
    if (isDocumentRequest && upstream.status >= 200 && upstream.status < 400 &&
        /text\/html/i.test(type)) {
      session.documentReady = true;
      session.lastGoodDocumentUrl = finalUrl.href;
      if (session.provider === 'rsg' && /^\/Lobby2?\/Index(?:\/|$)/i.test(finalUrl.pathname) &&
          gameAllowed(finalUrl, 'rsg')) session.rsgLobbyUrl = finalUrl.href;
    }
    if (!isSlotFramework && /text\/html/i.test(type)) {
      let body = bytes.toString('utf8');
      body = body
        .replace(/<meta\b[^>]*http-equiv=(['"])Content-Security-Policy\1[^>]*>/gi, '')
        .replace(/\s+integrity=(['"])[^'"]*\1/gi, '')
        .replace(/<base\b[^>]*>/gi, '');
      const isLobby = /\/egames\/lobby\//i.test(finalUrl.pathname);
      if (isDocumentRequest) session.origin = finalUrl.origin;
      const boot = session.provider === 'atg'
        ? gameBoot(sid, finalUrl.href, session, !isLobby)
        : providerBoot(sid, finalUrl.href, session, true);
      // Keep document navigation inside the session proxy.
      // Assets stay on the same-origin bridge because ATG does not supply CORS.
      // A remote <base> caused
      // room-confirm/navigation actions to bypass the proxy and hit raw ATG nginx 500.
      const remoteDir = new URL('.', finalUrl).pathname;
      const proxyBase = '/__game/' + sid + remoteDir;
      const head = '<head><base href="' + proxyBase.replace(/"/g, '&quot;') + '">' +
        '<meta name="viewport" content="width=device-width,height=device-height,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">' +
        '<style>html,body{margin:0!important;width:100%!important;' +
        (session.provider === 'rsg' && /\/Lobby2?\//i.test(finalUrl.pathname)
          ? 'height:100%!important;overflow-y:auto!important;overflow-x:hidden!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-y!important'
          : 'height:100%!important;overflow:hidden!important;overscroll-behavior:none!important') +
        '}</style>' + probePreload(session, finalUrl) +
        boot;
      if (/<head(?:\s[^>]*)?>/i.test(body)) body = body.replace(/<head(?:\s[^>]*)?>/i, head);
      else body = head + body;
      bytes = Buffer.from(body);
    }
    res.status(upstream.status);
    res.type(type);
    ['content-range', 'accept-ranges', 'etag', 'last-modified'].forEach(key => {
      const value = upstream.headers.get(key);
      if (value) res.set(key, value);
    });
    res.set('Cache-Control', upstream.headers.get('cache-control') || 'no-store');
    sendCookies(res, upstream, sid);
    if (session.provider !== 'atg' && isDocumentRequest) {
      const upstreamCookies = res.get('Set-Cookie') || [];
      const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim();
      res.set('Set-Cookie', [...(Array.isArray(upstreamCookies) ? upstreamCookies : [upstreamCookies]),
        'scarab_provider_sid=' + sid + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=21600' +
          (forwardedProto === 'https' || forwardedProto === 'https:' ? '; Secure' : '')]);
    }
    res.send(bytes);
  } catch (error) {
    res.status(502).send('遊戲資源載入失敗：' + String(error && error.message || error));
  }
});

app.all(['/__socket/:sid', '/__lobby-socket'], (_req, res) => {
  res.status(426).send('WebSocket upgrade required');
});

// Legacy root framework requests also stay on the same-origin asset bridge.
app.all('/slotFramework/*', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
  let sid = '';
  try {
    const ref = String(req.headers.referer || '');
    const match = ref.match(/\/__game\/([a-f0-9]{24})\//i);
    if (match) sid = match[1];
  } catch (_) {}
  const session = sid && sessions.get(sid);
  if (!session) return res.status(409).send('ATG session not ready');

  let url;
  try { url = new URL(req.originalUrl, 'https://play.godeebxp.com/'); }
  catch (_) { return res.status(400).send('Invalid slotFramework URL'); }

  const isManifest = /^\/slotFramework\/manifest\.json$/i.test(url.pathname);

  try {
    if (await serveAtgAsset(req, res, url, session.origin)) return;
    const upstream = await fetch(url, {
      method: req.method,
      headers: upstreamHeaders(req, url, 'https://play.godeebxp.com'),
      redirect: 'follow'
    });
    let bytes = Buffer.from(await upstream.arrayBuffer());
    let contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    if (isManifest && upstream.ok) {
      try {
        const manifest = JSON.parse(bytes.toString('utf8'));
        if (manifest && typeof manifest.url === 'string') {
          let raw = manifest.url.trim();
          if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '');
          manifest.url = new URL(raw).href.replace(/\/$/, '');
        }
        bytes = Buffer.from(JSON.stringify(manifest));
        contentType = 'application/json; charset=utf-8';
      } catch (_) {}
    }
    res.status(upstream.status);
    res.type(contentType);
    res.set('Cache-Control', 'no-store');
    res.send(bytes);
  } catch (error) {
    res.status(502).send('ATG manifest 載入失敗：' + String(error && error.message || error));
  }
});

app.get('/tz-floating-control-test.html', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Content-Security-Policy', "frame-ancestors 'self' https://tz6868.com https://*.tz6868.com https://gsa.ofalive99.net https://gsb.ofalive99.net");
  res.sendFile(path.join(publicDir, 'tz-floating-control-test.html'));
});
app.get('/tz-iphone-install.html', (_req, res) => {
  res.sendFile(path.join(publicDir, 'tz-iphone-install.html'));
});
app.get('/ScarabHeart-TZ-iPhone.meta.js', (_req, res) => {
  const script = require('node:fs').readFileSync(path.join(publicDir, 'ScarabHeart-TZ-iPhone.user.js'), 'utf8');
  const boundary = '// ==/UserScript==';
  res.set('Cache-Control', 'no-store');
  res.type('application/javascript').send(script.slice(0, script.indexOf(boundary) + boundary.length) + '\n');
});
app.get('/ScarabHeart-TZ-iPhone.user.js', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'ScarabHeart-TZ-iPhone.user.js'));
});
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  // A provider cookie belongs to embedded game requests, never the app entry.
  // Reopening the site must work even while an old provider session is alive.
  if (req.path === '/' || req.path === '/index.html') return next();
  const reserved = /^\/(?:__|api\/|admin(?:\/|$)|provider\/|provider-rsg-nav\.js$|media\/|logo\.png$|manifest\.webmanifest$|admin-|icon|healthz$)/i;
  // Our own entry scripts must never be proxied through the prior RSG
  // cookie. Otherwise a quick RSG exit/re-entry (or refresh) loads RSG's 404
  // page instead of the app/launcher JavaScript.
  const appScript = /^\/(?:app|agent-context|ofa-login-device|web-iab-bridge|user-presence-client|seth-eye-api|seth-errors|provider-rsg-floating|provider-scarab-assistant-rsg)\.js$/i;
  if (reserved.test(req.path) || appScript.test(req.path) || /^\/festival\/(?:nexus|scarab|trim)\.webp$/.test(req.path) || /^\/seasonal-theme\.(?:js|css)$/.test(req.path)) return next();
  const match = String(req.headers.cookie || '').match(/(?:^|;\s*)scarab_provider_sid=([a-f0-9]{24})(?:;|$)/i);
  const session = match && sessions.get(match[1]);
  if (!session || !['qt', 'rsg'].includes(session.provider)) return next();
  return res.redirect(302, '/__game/' + match[1] + req.originalUrl);
});
app.use(express.static(publicDir, { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));

setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  const accessCutoff = Date.now() - ACCESS_SESSION_TTL_MS;
  for (const [id, session] of sessions) {
    if (session.createdAt < cutoff) sessions.delete(id);
  }
  for (const [id, access] of accessSessions) {
    if (access.createdAt < accessCutoff) accessSessions.delete(id);
  }
}, 30 * 60 * 1000).unref();

restoreAccessSessions();
server.listen(process.env.PORT || 3000, '0.0.0.0', () => {
  console.log('ScarabHeart game service listening on ' + (process.env.PORT || 3000));
});
const socketServer = new WebSocketServer({
  noServer: true,
  perMessageDeflate: false,
  maxPayload: 16 * 1024 * 1024
});

function rejectUpgrade(socket, status, message) {
  if (socket.destroyed) return;
  const body = message || 'WebSocket connection rejected';
  socket.end('HTTP/1.1 ' + status +
    '\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ' +
    Buffer.byteLength(body) + '\r\n\r\n' + body);
}

function bridgeSockets(client, upstream) {
  client.on('message', (data, binary) => {
    if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary });
  });
  upstream.on('message', (data, binary) => {
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary });
  });
  client.on('close', (code, reason) => {
    if (upstream.readyState === WebSocket.OPEN) upstream.close(code === 1005 ? 1000 : code, reason);
    else if (upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
  });
  upstream.on('close', (code, reason) => {
    if (client.readyState === WebSocket.OPEN) client.close(code === 1005 ? 1000 : code, reason);
    else if (client.readyState === WebSocket.CONNECTING) client.terminate();
  });
  client.on('error', () => upstream.terminate());
  upstream.on('error', () => client.terminate());
}

server.on('upgrade', (req, socket, head) => {
  try {
    const requestUrl = String(req.url || '');
    if (new URL(requestUrl, 'http://local').pathname === '/api/presence/ws') return;
    const match = requestUrl.match(/^\/__socket\/([a-f0-9]{24})(?:\?|$)/);
    const lobby = /^\/__lobby-socket(?:\?|$)/.test(requestUrl);
    const session = match ? sessions.get(match[1]) : null;
    const target = new URL(String(new URL(requestUrl, 'http://local').searchParams.get('url') || ''));
    if ((!lobby && (!match || !session)) || !gameAllowed(target, lobby ? 'atg' : session.provider)) {
      return rejectUpgrade(socket, '403 Forbidden');
    }

    const protocols = String(req.headers['sec-websocket-protocol'] || '')
      .split(',').map(value => value.trim()).filter(Boolean);
    const headers = {};
    ['cookie', 'authorization', 'user-agent'].forEach(key => {
      if (req.headers[key]) headers[key] = req.headers[key];
    });
    // HAR proves ATG rejects the proxy socket unless Origin is the play site.
    const origin = lobby ? 'https://play.godeebxp.com' : session.origin;
    const options = {
      headers,
      origin,
      perMessageDeflate: false,
      handshakeTimeout: 15000,
      maxPayload: 16 * 1024 * 1024
    };
    if (websocketAgent) options.agent = websocketAgent;
    const upstream = protocols.length
      ? new WebSocket(target.href, protocols, options)
      : new WebSocket(target.href, options);
    let accepted = false;

    upstream.on('unexpected-response', (_ws, response) => {
      if (!accepted) rejectUpgrade(socket, '502 Bad Gateway',
        'Upstream WebSocket returned HTTP ' + response.statusCode);
    });
    upstream.on('error', () => {
      if (!accepted) rejectUpgrade(socket, '502 Bad Gateway',
        'Upstream WebSocket connection failed');
    });
    upstream.once('open', () => {
      if (socket.destroyed) return upstream.terminate();
      accepted = true;
      if (upstream.protocol) req.headers['sec-websocket-protocol'] = upstream.protocol;
      else delete req.headers['sec-websocket-protocol'];
      socketServer.handleUpgrade(req, socket, head, client => {
        bridgeSockets(client, upstream);
      });
    });
  } catch (_) {
    rejectUpgrade(socket, '400 Bad Request');
  }
});
