'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { IDS, programAllowed } = require('./program-access.cjs');

const digest = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(24).toString('base64url');

function registerFloatingLicense(app, { db, wrap, audit, canManage, inScope, json }) {
  let schema;
  async function poolForLicenses() {
    const pool = await db();
    schema ||= pool.query(`
      CREATE TABLE IF NOT EXISTS scarab_floating_license (
        member_id bigint PRIMARY KEY,
        code_hash text UNIQUE,
        session_hash text UNIQUE,
        expires_at timestamptz NOT NULL
      )
    `).catch(error => { schema = undefined; throw error; });
    await schema;
    return pool;
  }

  app.post('/api/admin/agent/floating-license', json, wrap(async (req, res) => {
    const actor = req.agentIdentity;
    if (!canManage(actor)) return res.status(403).json({error:'未開放浮球授權管理'});
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const action = req.body?.action;
    const days = Number(req.body?.days);
    if (!username || username.length > 100 || !['issue', 'revoke'].includes(action) ||
        (action === 'issue' && (!Number.isInteger(days) || days < 1 || days > 365))) {
      return res.status(400).json({error:'請確認 TZ 會員帳號及有效天數'});
    }
    const pool = await poolForLicenses();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [member] } = await client.query(
        "SELECT id, agent_id, office_id FROM tz_whitelist WHERE UPPER(platform)='TZ' AND LOWER(username)=LOWER($1) FOR UPDATE", [username]);
      if (!member || !inScope(actor, member)) {
        await client.query('ROLLBACK');
        return res.status(404).json({error:'找不到 TZ 會員'});
      }
      const code = action === 'issue' ? secret() : null;
      const expiry = code ? new Date(Date.now() + days * 86400000) : null;
      if (code) {
        await client.query(`
          INSERT INTO scarab_floating_license(member_id,code_hash,expires_at) VALUES($1,$2,$3)
          ON CONFLICT(member_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,
            expires_at=EXCLUDED.expires_at, session_hash=NULL
        `, [member.id, digest(code), expiry]);
      } else {
        await client.query('DELETE FROM scarab_floating_license WHERE member_id=$1', [member.id]);
      }
      await audit(client, actor, code ? '發放浮球授權' : '停用浮球授權', member.id, null, { expires_at: expiry });
      await client.query('COMMIT');
      res.json({ code, expiresAt: expiry });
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

  app.post('/api/floating-license/:action(redeem|check)', json, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const redeem = req.params.action === 'redeem';
    const value = redeem ? req.body?.code : req.body?.token;
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value)) {
      return res.status(401).json({error:'授權無效或已失效'});
    }
    try {
      const pool = await poolForLicenses();
      const column = redeem ? 'code_hash' : 'session_hash';
      const hashed = digest(value);
      const { rows: [entry] } = await pool.query(`
        SELECT w.*, l.expires_at AS license_expiry
        FROM scarab_floating_license l JOIN tz_whitelist w ON w.id=l.member_id
        WHERE l.${column}=$1 AND UPPER(w.platform)='TZ'
      `, [hashed]);
      const access = await grantsFor(pool, entry);
      if (!access) return res.status(401).json({error:'授權無效或已失效'});
      if (!redeem) return res.json(access);
      const token = secret();
      const result = await pool.query(`
        UPDATE scarab_floating_license SET code_hash=NULL, session_hash=$2
        WHERE code_hash=$1 AND expires_at>NOW()
      `, [hashed, digest(token)]);
      if (!result.rowCount) return res.status(401).json({error:'授權碼已使用或已失效'});
      res.json({ ...access, token });
    } catch (error) {
      console.error('Floating license request failed', error.code || error.name);
      res.status(503).json({error:'授權服務暫時無法使用'});
    }
  });
}

module.exports = { registerFloatingLicense };
