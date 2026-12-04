'use strict';

const { createHash, createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { IDS, programAllowed } = require('./program-access.cjs');

const digest = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(24).toString('base64url');

function encryptionKey() {
  const value = process.env.SCARAB_FLOATING_LICENSE_KEY || process.env.ADMIN_PASSWORD;
  return value ? createHash('sha256').update('scarab-floating-code:v1:' + value).digest() : null;
}
function protect(code) {
  const key = encryptionKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
function reveal(value) {
  const key = encryptionKey();
  if (!value || !key) return null;
  try {
    const data = Buffer.from(value, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
  } catch { return null; }
}

function registerFloatingLicense(app, { db, wrap, audit, canManage, inScope, json }) {
  let schema;
  async function poolForLicenses() {
    const pool = await db();
    schema ||= (async () => {
      await pool.query(`
      CREATE TABLE IF NOT EXISTS scarab_floating_license (
        member_id bigint PRIMARY KEY,
        code_hash text UNIQUE,
        session_hash text UNIQUE,
        expires_at timestamptz NOT NULL
      )
      `);
      await pool.query(`
        ALTER TABLE scarab_floating_license
          ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS issued_at timestamptz,
          ADD COLUMN IF NOT EXISTS redeemed_at timestamptz,
          ADD COLUMN IF NOT EXISTS code_suffix text,
          ADD COLUMN IF NOT EXISTS encrypted_code text,
          ADD COLUMN IF NOT EXISTS pairing_hash text,
          ADD COLUMN IF NOT EXISTS pairing_payload text,
          ADD COLUMN IF NOT EXISTS pairing_expiry timestamptz,
          ADD COLUMN IF NOT EXISTS last_seen_at timestamptz
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS scarab_floating_sessions (
          session_hash text PRIMARY KEY,
          member_id bigint NOT NULL REFERENCES scarab_floating_license(member_id) ON DELETE CASCADE,
          issued_at timestamptz NOT NULL DEFAULT NOW(),
          pairing_hash text UNIQUE,
          pairing_payload text,
          pairing_expiry timestamptz
        )
      `);
      await pool.query('CREATE INDEX IF NOT EXISTS scarab_floating_sessions_member_idx ON scarab_floating_sessions(member_id)');
      const {rows: recoverable} = await pool.query('SELECT member_id, encrypted_code FROM scarab_floating_license WHERE code_hash IS NULL AND encrypted_code IS NOT NULL');
      for (const row of recoverable) {
        const code = reveal(row.encrypted_code);
        if (/^[A-Za-z0-9_-]{32}$/.test(code || '')) await pool.query('UPDATE scarab_floating_license SET code_hash=$1 WHERE member_id=$2 AND code_hash IS NULL AND encrypted_code=$3',[digest(code),row.member_id,row.encrypted_code]);
      }
    })().catch(error => { schema = undefined; throw error; });
    await schema;
    return pool;
  }

  app.get('/api/admin/agent/floating-license', wrap(async (req, res) => {
    const actor = req.agentIdentity;
    if (!canManage(actor)) return res.status(403).json({error:'未開放浮球授權管理'});
    const pool = await poolForLicenses();
    const { rows } = await pool.query(`
      SELECT w.id, w.agent_id, w.office_id, l.issued_at, l.expires_at, l.redeemed_at,
             l.code_suffix, l.encrypted_code, l.paused, l.last_seen_at, l.session_hash IS NOT NULL AS redeemed,
             (w.enabled IS DISTINCT FROM false AND (w.expires_at IS NULL OR w.expires_at > NOW())) AS member_active
      FROM scarab_floating_license l
      JOIN tz_whitelist w ON w.id=l.member_id
      WHERE UPPER(w.platform)='TZ'
    `);
    res.set('Cache-Control', 'no-store');
    res.json({ licenses: rows.filter(row => inScope(actor, row)).map(row => ({
      id:row.id, issuedAt:row.issued_at, expiresAt:row.expires_at, redeemedAt:row.redeemed_at,
      code:reveal(row.encrypted_code), codeSuffix:row.code_suffix, paused:row.paused, redeemed:row.redeemed, lastSeenAt:row.last_seen_at,
      online:Boolean(row.member_active && row.redeemed && !row.paused &&
        new Date(row.expires_at).getTime()>Date.now() && Date.now()-new Date(row.last_seen_at).getTime()<90000)
    })) });
  }));

  app.post('/api/admin/agent/floating-license', json, wrap(async (req, res) => {
    const actor = req.agentIdentity;
    if (!canManage(actor)) return res.status(403).json({error:'未開放浮球授權管理'});
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const action = req.body?.action;
    const permanent = req.body?.days === 'forever';
    const days = Number(req.body?.days);
    if (!username || username.length > 100 || !['status', 'issue', 'pause', 'resume', 'extend'].includes(action) ||
        (['issue','extend'].includes(action) && (!permanent && ![7,15,30].includes(days)))) {
      return res.status(400).json({error:'請確認 TZ 會員帳號及有效天數'});
    }
    const pool = await poolForLicenses();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [member] } = await client.query(
        "SELECT id, agent_id, office_id, enabled, expires_at FROM tz_whitelist WHERE UPPER(platform)='TZ' AND LOWER(username)=LOWER($1) FOR UPDATE", [username]);
      if (!member || !inScope(actor, member)) {
        await client.query('ROLLBACK');
        return res.status(404).json({error:'找不到 TZ 會員'});
      }
      const existing = (await client.query(
        'SELECT * FROM scarab_floating_license WHERE member_id=$1', [member.id])).rows[0];
      if (!existing && !['issue','status'].includes(action)) {
        await client.query('ROLLBACK');
        return res.status(404).json({error:'此會員尚未發碼'});
      }
      const code = action === 'issue' ? secret() : null;
      if (code) {
        const encryptedCode = protect(code);
        if (!encryptedCode || reveal(encryptedCode) !== code) {
          await client.query('ROLLBACK');
          return res.status(503).json({error:'授權碼安全儲存暫時無法使用，未發放新碼，原授權不受影響'});
        }
        const expiry = permanent ? new Date('9999-12-31T23:59:59.000Z') : new Date(Date.now() + days * 86400000);
        await client.query(`
          INSERT INTO scarab_floating_license
            (member_id,code_hash,expires_at,issued_at,code_suffix,encrypted_code)
          VALUES($1,$2,$3,NOW(),$4,$5)
          ON CONFLICT(member_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,
            expires_at=EXCLUDED.expires_at, issued_at=EXCLUDED.issued_at,
            code_suffix=EXCLUDED.code_suffix, encrypted_code=EXCLUDED.encrypted_code,
            session_hash=NULL, redeemed_at=NULL, last_seen_at=NULL, paused=false,
            pairing_hash=NULL, pairing_payload=NULL, pairing_expiry=NULL
        `, [member.id, digest(code), expiry, code.slice(-6), encryptedCode]);
        await client.query('DELETE FROM scarab_floating_sessions WHERE member_id=$1',[member.id]);
      } else if (action === 'pause') {
        await client.query(`UPDATE scarab_floating_license SET paused=true,session_hash=NULL,last_seen_at=NULL,
          pairing_hash=NULL,pairing_payload=NULL,pairing_expiry=NULL WHERE member_id=$1`,[member.id]);
        await client.query('DELETE FROM scarab_floating_sessions WHERE member_id=$1',[member.id]);
      } else if (action === 'resume') {
        await client.query('UPDATE scarab_floating_license SET paused=false WHERE member_id=$1',[member.id]);
      } else if (action === 'extend') {
        const expiry = permanent || new Date(existing.expires_at).getUTCFullYear() >= 9999 ? new Date('9999-12-31T23:59:59.000Z') : new Date(Math.max(Date.now(), new Date(existing.expires_at).getTime()) + days * 86400000);
        await client.query('UPDATE scarab_floating_license SET expires_at=$2 WHERE member_id=$1', [member.id, expiry]);
      }
      const result = action === 'status' ? existing : (await client.query(
        'SELECT * FROM scarab_floating_license WHERE member_id=$1', [member.id])).rows[0];
      if (action !== 'status') {
        const labels = {issue:'發放浮球授權',pause:'停用浮球授權',resume:'恢復浮球授權',extend:'延長浮球授權'};
        const detail = row => row && ({expires_at:row.expires_at, paused:row.paused, code_suffix:row.code_suffix});
        await audit(client, actor, labels[action], member.id, detail(existing), detail(result));
      }
      await client.query('COMMIT');
      res.set('Cache-Control', 'no-store');
      res.json({
        code: code || reveal(result?.encrypted_code),
        license: result ? {
          issuedAt: result.issued_at, expiresAt: result.expires_at, redeemedAt: result.redeemed_at,
          codeSuffix: result.code_suffix, paused: result.paused, redeemed: Boolean(result.session_hash),
          expired: new Date(result.expires_at).getTime() <= Date.now(),
          memberEnabled: member.enabled !== false && (!member.expires_at || new Date(member.expires_at).getTime() > Date.now())
        } : null
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }));

  async function grantsFor(pool, entry) {
    if (!entry || new Date(entry.license_expiry).getTime() <= Date.now() ||
        entry.enabled === false || (entry.expires_at && new Date(entry.expires_at).getTime() <= Date.now())) return null;
    const programs = await Promise.all(IDS.map(async id => [id, await programAllowed(pool, entry, id)]));
    return { programs: Object.fromEntries(programs), expiresAt: entry.license_expiry };
  }

  app.post('/api/floating-license/:action(redeem|check|pair|join|presence)', json, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { action } = req.params;
    const redeem = action === 'redeem';
    const join = action === 'join';
    const value = redeem || join ? req.body?.code : req.body?.token;
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value)) {
      return res.status(401).json({error:'授權無效或已失效'});
    }
    try {
      const pool = await poolForLicenses();
      const column = redeem ? 'code_hash' : join ? 'pairing_hash' : 'session_hash';
      const hashed = digest(value);
      const select = `SELECT w.*, l.member_id AS license_member_id,l.expires_at AS license_expiry,l.paused AS license_paused,`;
      let entry;
      if (!redeem) {
        entry = (await pool.query(select+` s.pairing_payload,s.pairing_expiry,s.session_hash,true AS extra_session
          FROM scarab_floating_sessions s JOIN scarab_floating_license l ON l.member_id=s.member_id
          JOIN tz_whitelist w ON w.id=l.member_id WHERE s.${column}=$1 AND UPPER(w.platform)='TZ'`,[hashed])).rows[0];
      }
      if (!entry) entry=(await pool.query(select+` l.pairing_payload,l.pairing_expiry,l.session_hash,false AS extra_session
        FROM scarab_floating_license l JOIN tz_whitelist w ON w.id=l.member_id
        WHERE l.${column}=$1 AND UPPER(w.platform)='TZ'`,[hashed])).rows[0];
      if (entry?.license_paused) return res.status(403).json({error:'浮球授權已停用'});
      if (entry && new Date(entry.license_expiry).getTime() <= Date.now()) {
        return res.status(403).json({error:'浮球授權已到期'});
      }
      const access = await grantsFor(pool, entry);
      if (!access) return res.status(401).json({error:'授權無效或已失效'});
      if (action === 'check') return res.json(access);
      if (action === 'presence') {
        if (!access.programs['scarab-heart'] && !access.programs['baccarat-helper']) return res.sendStatus(403);
        await pool.query(`UPDATE scarab_floating_license SET last_seen_at=NOW()
          WHERE member_id=$1 AND paused=false AND expires_at>NOW()
          AND (session_hash=$2 OR EXISTS(SELECT 1 FROM scarab_floating_sessions s WHERE s.member_id=scarab_floating_license.member_id AND s.session_hash=$2))
          AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '20 seconds')`, [entry.license_member_id,hashed]);
        return res.sendStatus(204);
      }
      if (action === 'pair') {
        const mode = req.body?.mode;
        const selected = mode === 'multi' && access.programs['baccarat-helper'] ? 'multi' : null;
        const code = secret();
        const protectedPayload = protect(JSON.stringify({
          token:value, mode:selected, scarab:req.body?.scarab === true && access.programs['scarab-heart']
        }));
        if (!protectedPayload) return res.status(503).json({error:'跨頁授權暫時無法使用'});
        const result = await pool.query(entry.extra_session ? `
          UPDATE scarab_floating_sessions SET pairing_hash=$1,pairing_payload=$2,pairing_expiry=$3
          WHERE session_hash=$4 AND EXISTS(SELECT 1 FROM scarab_floating_license l WHERE l.member_id=scarab_floating_sessions.member_id AND NOT l.paused AND l.expires_at>NOW())
        ` : `
          UPDATE scarab_floating_license SET pairing_hash=$1,pairing_payload=$2,pairing_expiry=$3
          WHERE session_hash=$4 AND paused=false AND expires_at>NOW()
        `, [digest(code),protectedPayload,new Date(Date.now()+300000),hashed]);
        if (!result.rowCount) return res.status(401).json({error:'授權已失效'});
        return res.json({code:'P-'+code});
      }
      if (join) {
        const decoded = reveal(entry.pairing_payload);
        const payload = decoded ? JSON.parse(decoded) : null;
        if (!payload || digest(payload.token) !== entry.session_hash ||
            new Date(entry.pairing_expiry).getTime() <= Date.now()) {
          return res.status(401).json({error:'跨頁碼無效或已過期'});
        }
        const result = await pool.query(entry.extra_session ? `
          UPDATE scarab_floating_sessions SET pairing_hash=NULL,pairing_payload=NULL,pairing_expiry=NULL
          WHERE pairing_hash=$1 AND session_hash=$2 AND pairing_expiry>NOW()
          AND EXISTS(SELECT 1 FROM scarab_floating_license l WHERE l.member_id=scarab_floating_sessions.member_id AND NOT l.paused AND l.expires_at>NOW())
        ` : `
          UPDATE scarab_floating_license SET pairing_hash=NULL,pairing_payload=NULL,pairing_expiry=NULL
          WHERE pairing_hash=$1 AND session_hash=$2 AND pairing_expiry>NOW() AND paused=false
        `, [hashed,entry.session_hash]);
        if (!result.rowCount) return res.status(401).json({error:'跨頁碼已使用或已過期'});
        return res.json({...access,...payload,mode:payload.mode === 'multi' ? 'multi' : null});
      }
      const encryptedCode = protect(value);
      if (!encryptedCode || reveal(encryptedCode) !== value) return res.status(503).json({error:'授權碼安全儲存暫時無法使用，請稍後重試'});
      const token = secret();
      const result = await pool.query(`
        WITH active AS (
          UPDATE scarab_floating_license SET session_hash=COALESCE(session_hash,$2),redeemed_at=COALESCE(redeemed_at,NOW()),encrypted_code=$3
          WHERE code_hash=$1 AND paused=false AND expires_at>NOW() RETURNING member_id
        )
        INSERT INTO scarab_floating_sessions(session_hash,member_id)
        SELECT $2,member_id FROM active
      `, [hashed,digest(token),encryptedCode]);
      if (!result.rowCount) return res.status(401).json({error:'授權碼已使用或已失效'});
      res.json({ ...access, token });
    } catch (error) {
      console.error('Floating license request failed', error.code || error.name);
      res.status(503).json({error:'授權服務暫時無法使用'});
    }
  });
}

module.exports = { registerFloatingLicense };
