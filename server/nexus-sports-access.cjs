'use strict';

// Independent, opt-in grant. No implicit grants for existing or new members.
const SPORTS_ACCESS_SCHEMA = `
CREATE TABLE IF NOT EXISTS nexus_sports_access (
 username TEXT PRIMARY KEY,
 enabled BOOLEAN NOT NULL DEFAULT FALSE,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_by TEXT NOT NULL DEFAULT ''
);
`;
const normalize = v => typeof v === 'string' && v.trim().length <= 128 ? v.trim().toLowerCase() : '';
const enabled = v => v === true;

function mountSportsAdmin(app, {dbReady, ensureWhitelist, requireAdmin, guardOrigin, json, route, fail, base}) {
 const path=base+'/admin/sports-access';
 app.get(path, requireAdmin, route(async(req,res)=>{
  await ensureWhitelist();
  const db=await dbReady(), q=normalize(req.query.q)||'';
  const page=Math.min(10000,Math.max(0,Number.parseInt(req.query.page,10)||0));
  const result=await db.query(`
   SELECT w.username, COALESCE(s.enabled,FALSE) AS enabled,
    w.enabled AS whitelist_enabled, w.expires_at,
    o.name AS office, a.name AS agent, s.updated_at
   FROM tz_whitelist w
   LEFT JOIN nexus_sports_access s ON s.username=LOWER(w.username)
   LEFT JOIN scarab_agents o ON o.id=w.office_id
   LEFT JOIN scarab_agents a ON a.id=w.agent_id
   WHERE UPPER(w.platform)='TZ' AND ($1='' OR LOWER(w.username) LIKE '%'||$1||'%')
   ORDER BY COALESCE(s.enabled,FALSE) DESC, LOWER(w.username), w.id
   LIMIT 51 OFFSET $2`, [q,page*50]);
  const total=(await db.query('SELECT count(*) AS count FROM nexus_sports_access WHERE enabled=TRUE')).rows[0];
  res.json({members:result.rows.slice(0,50),hasMore:result.rows.length>50,page,enabledCount:Number(total.count)});
 }));
 app.post(path,guardOrigin,json,requireAdmin,route(async(req,res)=>{
  const username=normalize(req.body?.username);
  if(!username||typeof req.body?.enabled!=='boolean')throw fail(400,'invalid_sports_permission');
  await ensureWhitelist();
  const db=await dbReady();
  if(!(await db.query("SELECT 1 FROM tz_whitelist WHERE LOWER(username)=$1 AND UPPER(platform)='TZ' LIMIT 1",[username])).rowCount)
   throw fail(404,'sports_member_not_found');
  const value=req.body.enabled;
  await db.query(`INSERT INTO nexus_sports_access(username,enabled,updated_by) VALUES($1,$2,$3)
    ON CONFLICT(username) DO UPDATE SET enabled=EXCLUDED.enabled,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,[username,value,String(req.nexusAdmin||'root').slice(0,128)]);
  res.json({ok:true,username,enabled:value});
 }));
 app.post(path+'/close-all',guardOrigin,json,requireAdmin,route(async(req,res)=>{
  if(req.body?.confirm!==true)throw fail(400,'confirmation_required');
  const db=await dbReady();
  const result=await db.query("UPDATE nexus_sports_access SET enabled=FALSE,updated_at=NOW(),updated_by=$1 WHERE enabled=TRUE",[String(req.nexusAdmin||'root').slice(0,128)]);
  res.json({ok:true,closed:result.rowCount});
 }));
}
module.exports={SPORTS_ACCESS_SCHEMA,mountSportsAdmin,normalize,enabled};
