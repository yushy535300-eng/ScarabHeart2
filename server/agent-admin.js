'use strict';
const crypto=require('node:crypto');
const {classifyLegacyOnce}=require('./agent-classification');
const {promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt);
const totp=require('./agent-totp');
const {SPORTS_ACCESS_SCHEMA}=require('./nexus-sports-access.cjs');
const {officePolicy,setOfficeAccess}=require('./nexus-office-access.cjs');
const PERMS={create:'新增白名單',toggle:'開通／停用／恢復',extend:'修改到期日',permanent:'永久授權',assign:'調整會員代理',records:'查看使用紀錄',online:'查看聖甲在線',agents:'新增／管理旗下代理',deleteAgents:'刪除旗下代理',deleteMembers:'刪除會員'};
const ALL=Object.keys(PERMS);
const {PROGRAMS,IDS,grants,validateGrants,validateLinks,sharedLinks,ensureProgramSchema,programAllowed,entryLinks}=require('./program-access.cjs');
const programCan=(a,id)=>a.role==='root'||grants(a.program_access)[id]===true;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const can=(a,p)=>a.role==='root'||a.permissions?.[p]===true;
const sourceKey=v=>v==='nexus'?'nexus':v==='direct'?'direct':'unknown';
// If the same member opens two connections, count once; a verified Nexus connection takes precedence.
const mergeSource=(prior,next)=>prior==='nexus'||next==='nexus'?'nexus':prior==='direct'||next==='direct'?'direct':'unknown';
const inScope=(a,w)=>a.role==='root'||(a.role==='office'?String(w.office_id)===String(a.id):String(w.agent_id)===String(a.id));
const cookie=req=>String(req.headers['x-admin-token']||'')||decodeURIComponent((String(req.headers.cookie||'').match(/(?:^|;\s*)scarab_admin_token=([^;]+)/)||[])[1]||'');
async function hashPassword(p){const salt=crypto.randomBytes(16).toString('hex');return salt+':'+(await scrypt(p,salt,64)).toString('hex');}
async function verify(p,encoded){if(!encoded)return false;const [salt,hash]=encoded.split(':');const value=await scrypt(p,salt,64);return hash?.length===128&&crypto.timingSafeEqual(value,Buffer.from(hash,'hex'));}
function registerAgentAdmin(app,{getPool,adminSessions,adminForm,ensureWhitelist}){
 const sessions=new Map(),attempts=new Map(),pendingTotp=new Map();let ready,manageQueue=Promise.resolve();
 const normalizeUsername=v=>String(v||'').trim().toLowerCase();
 const usernameValid=v=>/^[a-z][a-z0-9_-]{2,39}$/.test(v);

 const managed=fn=>async(...args)=>{let release;const previous=manageQueue;manageQueue=new Promise(r=>release=r);await previous;try{return await fn(...args);}finally{release();}};
 async function db(){const pool=getPool();if(!pool)throw Error('授權資料庫尚未設定');if(!ready)ready=(async()=>{await ensureWhitelist();await pool.query(`CREATE TABLE IF NOT EXISTS scarab_agents(id BIGSERIAL PRIMARY KEY,name VARCHAR(80) NOT NULL,role VARCHAR(16) NOT NULL CHECK(role IN ('office','agent')),parent_id BIGINT REFERENCES scarab_agents(id),password_hash TEXT,permissions JSONB NOT NULL DEFAULT '{}',enabled BOOLEAN NOT NULL DEFAULT TRUE,version INTEGER NOT NULL DEFAULT 1,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(parent_id,name));ALTER TABLE scarab_agents ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;ALTER TABLE scarab_agents ADD COLUMN IF NOT EXISTS superadmin BOOLEAN NOT NULL DEFAULT FALSE;CREATE UNIQUE INDEX IF NOT EXISTS scarab_office_name ON scarab_agents(name) WHERE role='office';ALTER TABLE tz_whitelist ADD COLUMN IF NOT EXISTS office_id BIGINT REFERENCES scarab_agents(id);ALTER TABLE tz_whitelist ADD COLUMN IF NOT EXISTS agent_id BIGINT REFERENCES scarab_agents(id);CREATE TABLE IF NOT EXISTS scarab_admin_audit(id BIGSERIAL PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT,before_data JSONB,after_data JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);const base=Object.fromEntries(ALL.map(p=>[p,p!=='permanent'&&p!=='deleteAgents'&&p!=='deleteMembers']));for(const name of ['三組部','電銷'])await pool.query(`INSERT INTO scarab_agents(name,role,permissions) VALUES($1,'office',$2) ON CONFLICT DO NOTHING`,[name,base]);const office=(await pool.query("SELECT id FROM scarab_agents WHERE role='office' AND name='三組部'")).rows[0];for(const name of ['小隻','小安','咪咪','鈞','帥哥偉','鴻','阿成'])await pool.query(`INSERT INTO scarab_agents(name,role,parent_id,permissions) VALUES($1,'agent',$2,$3) ON CONFLICT DO NOTHING`,[name,office.id,base]);await classifyLegacyOnce(pool);await ensureProgramSchema(pool);await pool.query('ALTER TABLE scarab_agents ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT NULL;ALTER TABLE scarab_agents ADD COLUMN IF NOT EXISTS totp_last_counter BIGINT NOT NULL DEFAULT -1');})();try{await ready;}catch(e){ready=null;throw e;}return pool;}
 async function identity(req){const token=cookie(req),s=sessions.get(token);if(!s||s.until<Date.now()){sessions.delete(token);adminSessions.delete(token);return null;}if(s.role==='root')return s;const pool=await db();const a=(await pool.query('SELECT * FROM scarab_agents WHERE id=$1',[s.id])).rows[0];if(!a?.enabled||a.version!==s.version)return null;if(a.superadmin)return {...a,role:'root',agentId:a.id};if(a.role==='agent'){const p=(await pool.query('SELECT * FROM scarab_agents WHERE id=$1',[a.parent_id])).rows[0];if(!p?.enabled||p.deleted_at)return null;a.program_access=Object.fromEntries(IDS.map(id=>[id,grants(a.program_access)[id]&&grants(p.program_access)[id]]));a.permissions=Object.fromEntries(ALL.map(k=>[k,a.permissions[k]===true&&p.permissions[k]===true]));}return a;}
 async function audit(pool,a,action,target,before,after){await pool.query('INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data) VALUES($1,$2,$3,$4,$5)',[a.name,action,String(target),before||null,after||null]);}
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(e=>res.status(400).json({error:e.code==='23505'?'名稱或會員已存在':e.message||'操作失敗'}));
 app.use(['/admin','/api/admin'],wrap(async(req,res,next)=>{res.set('Cache-Control','no-store');if(req.method!=='GET'&&req.headers.origin&&req.headers.origin!==`${req.headers['x-forwarded-proto']||req.protocol}://${req.get('host')}`)return res.status(403).send('來源驗證失敗');next();}));
 app.post('/api/admin/login',adminForm,wrap(async(req,res)=>{
 const t=Date.now(),username=normalizeUsername(req.body.login_username),p=String(req.body.access_key||req.body.password||'');
 const key=crypto.createHash('sha256').update(String(req.ip||'')+'|'+username).digest('hex');
 if(attempts.size>5000)for(const [k,v]of attempts)if(t-v.at>900000)attempts.delete(k);
 let limit=attempts.get(key);if(!limit||t-limit.at>900000)limit={n:0,at:t};
 if(limit.n>=15)return res.status(429).type('html').send(page(null,'嘗試次數過多，請稍後再試'));
 let a=null;const root=String(process.env.ADMIN_PASSWORD||'').trim(),rootUser=normalizeUsername(process.env.ADMIN_USERNAME);
 // Keep the original password-only root login until ADMIN_USERNAME has been configured in Render.
 if(root&&p.trim()===root&&(rootUser?username===rootUser:username===''))a={role:'root',name:'總管理'};
 else if(username&&usernameValid(username)){const pool=await db();const found=(await pool.query('SELECT * FROM scarab_agents WHERE enabled=TRUE AND deleted_at IS NULL AND LOWER(login_username)=$1 LIMIT 1',[username])).rows[0];
 if(found?.password_hash&&await verify(p,found.password_hash)){a=found;if(a.role==='agent'&&!a.superadmin){const parent=(await pool.query('SELECT enabled FROM scarab_agents WHERE id=$1',[a.parent_id])).rows[0];if(!parent?.enabled)a=null;}}}
 if(!a){limit.n++;limit.at=t;attempts.set(key,limit);return res.status(401).type('html').send(page(null,'帳號或密碼錯誤'));}
 if(a.id&&a.totp_secret_enc&&String(req.body.totp_code||'').trim()){
   // An enrolled agent can finish login directly from the always-visible 6-digit field.
   // The server verifies the authenticator and atomically prevents replay.
   let counter=null;
   try{counter=totp.matchCounter(totp.decryptSecret(a.totp_secret_enc),req.body.totp_code,a.totp_last_counter);}catch{
     return res.status(503).type('html').send(page(null,'安全驗證暫時無法使用，請聯繫管理員'));
   }
   if(counter!==null){
     const pool=await db();
     const verified=(await pool.query('UPDATE scarab_agents SET totp_last_counter=$1 WHERE id=$2 AND version=$3 AND enabled=TRUE AND deleted_at IS NULL AND totp_last_counter<$1 RETURNING id,role,name,version',[counter,a.id,a.version])).rows[0];
     if(verified){
       attempts.delete(key);
       const token=crypto.randomUUID();
       sessions.set(token,{id:verified.id,role:verified.role,name:verified.name,version:verified.version,until:t+28800000});
       adminSessions.add(token);
       res.cookie('scarab_admin_token',token,{httpOnly:true,sameSite:'lax',secure:req.secure||req.headers['x-forwarded-proto']==='https',maxAge:28800000});
       return res.redirect(303,'/admin');
     }
   }
   limit.n++;limit.at=t;attempts.set(key,limit);
   if(limit.n>=15)return res.status(429).type('html').send(page(null,'嘗試次數過多，請稍後再試'));
   // Continue to the challenge screen after an invalid or already-used code,
   // never start a session just because the password matched.
 }
 if(a.id){
  // The Render root identity (id missing) is deliberately exempt from TOTP.
  totp.encryptionKey();
  for(const [id,step]of pendingTotp)if(step.expires<t)pendingTotp.delete(id);
  if(pendingTotp.size>4000)pendingTotp.clear();
  const token=crypto.randomUUID(),enroll=!a.totp_secret_enc,secret=enroll?totp.newSecret():null;
  const step={id:a.id,version:a.version,expires:t+300000,tries:0,loginKey:key,setup:enroll,secret,username:a.login_username};
  if(enroll)step.qr=await totp.qrData(secret,a.login_username);
  pendingTotp.set(token,step);
  return res.type('html').send(page(null,(!enroll&&String(req.body.totp_code||'').trim())?'驗證碼不正確或已使用，請輸入新的 6 位數驗證碼':'',null,{setup:enroll,token,secret,qr:step.qr}));
 }
 attempts.delete(key);const token=crypto.randomUUID();sessions.set(token,{id:a.id,role:a.role,name:a.name,version:a.version,until:t+28800000});adminSessions.add(token);res.cookie('scarab_admin_token',token,{httpOnly:true,sameSite:'lax',secure:req.secure||req.headers['x-forwarded-proto']==='https',maxAge:28800000});res.redirect(303,'/admin');
 }));
 app.post('/api/admin/totp-verify',adminForm,wrap(async(req,res)=>{
  const token=String(req.body.pending_token||''),step=pendingTotp.get(token),now=Date.now();
  if(!step||step.expires<now||step.tries>=6){pendingTotp.delete(token);return res.status(403).type('html').send(page(null,'驗證已逾時或嘗試次數過多，請重新登入'));}
  const key=step.loginKey,limit=attempts.get(key);
  if(limit?.n>=15){pendingTotp.delete(token);return res.status(429).type('html').send(page(null,'嘗試次數過多，請稍後再試'));}
  const pool=await db(),a=(await pool.query('SELECT * FROM scarab_agents WHERE id=$1',[step.id])).rows[0];
  if(!a?.enabled||a.deleted_at||a.version!==step.version||!a.password_hash){pendingTotp.delete(token);return res.status(403).type('html').send(page(null,'帳號狀態已變更，請重新登入'));}
  if(a.role==='agent'&&!a.superadmin){const parent=(await pool.query('SELECT enabled,deleted_at FROM scarab_agents WHERE id=$1',[a.parent_id])).rows[0];if(!parent?.enabled||parent.deleted_at){pendingTotp.delete(token);return res.status(403).type('html').send(page(null,'代理權限已停用'));}
  }
  let counter=null,secret;
  try{secret=step.setup?step.secret:totp.decryptSecret(a.totp_secret_enc);counter=totp.matchCounter(secret,req.body.totp_code,step.setup?-1:a.totp_last_counter);}catch{return res.status(503).type('html').send(page(null,'驗證服務暫時無法使用，請聯絡管理員'));}
  const bad=async()=>{
   step.tries++;let attempted=attempts.get(key);if(!attempted||now-attempted.at>900000)attempted={n:0,at:now};attempted.n++;attempts.set(key,attempted);
   if(step.tries>=6||attempted.n>=15){pendingTotp.delete(token);return res.status(403).type('html').send(page(null,'驗證次數過多，請重新登入'));}
   return res.status(403).type('html').send(page(null,'驗證碼不正確或已使用，請輸入新的 6 位數驗證碼',null,{setup:step.setup,token,secret:step.secret,qr:step.qr}));
  };
  if(counter==null)return bad();
  let authenticated;
  if(step.setup){
   if(a.totp_secret_enc){pendingTotp.delete(token);return res.status(403).type('html').send(page(null,'此帳號已完成綁定，請重新登入'));}
   const encrypted=totp.encryptSecret(secret);
   authenticated=(await pool.query('UPDATE scarab_agents SET totp_secret_enc=$1,totp_last_counter=$2,version=version+1 WHERE id=$3 AND version=$4 AND enabled=TRUE AND deleted_at IS NULL AND totp_secret_enc IS NULL RETURNING id,role,name,version',[encrypted,counter,a.id,a.version])).rows[0];
   if(authenticated)await audit(pool,a,'綁定 Google Authenticator',a.id,null,{enabled:true});
  }else{
   authenticated=(await pool.query('UPDATE scarab_agents SET totp_last_counter=$1 WHERE id=$2 AND version=$3 AND enabled=TRUE AND deleted_at IS NULL AND totp_last_counter<$1 RETURNING id,role,name,version',[counter,a.id,a.version])).rows[0];
  }
  if(!authenticated){pendingTotp.delete(token);return res.status(403).type('html').send(page(null,'驗證狀態已改變，請重新登入'));}
  pendingTotp.delete(token);attempts.delete(key);const sessionToken=crypto.randomUUID();
  sessions.set(sessionToken,{id:authenticated.id,role:authenticated.role,name:authenticated.name,version:authenticated.version,until:now+28800000});adminSessions.add(sessionToken);
  res.cookie('scarab_admin_token',sessionToken,{httpOnly:true,sameSite:'lax',secure:req.secure||req.headers['x-forwarded-proto']==='https',maxAge:28800000});
  res.redirect(303,'/admin');
 }));
 app.post('/api/admin/logout-form',(req,res)=>{const t=cookie(req);sessions.delete(t);adminSessions.delete(t);res.clearCookie('scarab_admin_token',{path:'/'});res.redirect(303,'/admin');});
 app.get('/admin/floating-license',(_req,res)=>res.redirect(303,'/admin'));
 async function canViewNexusClaims(pool,a){if(a?.role==='root')return true;if(!a||!['office','agent'].includes(a.role))return false;const officeId=String(a.role==='office'?a.id:a.parent_id||'');if(!(await officePolicy(pool)).includes(officeId))return false;return !!(await pool.query("SELECT 1 FROM scarab_agents WHERE id=$1 AND role='office' AND enabled=TRUE AND deleted_at IS NULL",[officeId])).rows[0];}
 app.get(['/admin','/admin/'],wrap(async(req,res)=>{const a=await identity(req);if(a&&a.role!=='root')a.nexus_claims_access=await canViewNexusClaims(await db(),a);res.set('Cache-Control','no-store');res.type('html').send(page(a));}));
 app.use('/api/admin',wrap(async(req,res,next)=>{const a=await identity(req);if(!a)return res.status(401).json({error:'登入已失效，請重新登入'});req.agentIdentity=a;const m=req.path.match(/^\/whitelist\/(\d+)\/(records|usage|settings|acknowledgements|activity)$/);if(m){if(!can(a,'records'))return res.status(403).send('未開放使用紀錄');const pool=await db();const w=(await pool.query('SELECT * FROM tz_whitelist WHERE id=$1',[m[1]])).rows[0];if(!w||!inScope(a,w))return res.status(404).send('找不到會員');return next();}if(req.path.startsWith('/agent/'))return next();if(a.role!=='root')return res.status(403).json({error:'未開放此功能'});next();}));
 app.use('/admin/online',wrap(async(req,res)=>{const a=await identity(req);if(!a)return res.redirect(303,'/admin');const appId=String(req.query.app||'scarab-heart');if(!['scarab-heart','autobac','baccarat-helper'].includes(appId)||!programCan(a,appId))return res.status(403).send('未開放此程式');res.redirect(303,'/admin?view=online&app='+encodeURIComponent(appId));}));
 require('./draw-telegram.cjs').install(app,{getPool,json:require('express').json({limit:'2kb'})});
 require('./floating-license').registerFloatingLicense(app,{db,wrap,audit,canManage:()=>false,inScope,json:require('express').json({limit:'2kb'})});
 app.get('/api/admin/agent/data',wrap(async(req,res)=>{const a=req.agentIdentity,pool=await db();const agents=(await pool.query('SELECT id,name,login_username,role,parent_id,permissions,enabled,superadmin,program_access,program_links,ref_slug,password_hash IS NOT NULL AS has_password FROM scarab_agents WHERE deleted_at IS NULL ORDER BY id')).rows.filter(x=>a.role==='root'||String(x.id)===String(a.id)||a.role==='office'&&String(x.parent_id)===String(a.id));const ws=(await pool.query('SELECT w.*,o.name AS office_name,a.name AS agent_name FROM tz_whitelist w LEFT JOIN scarab_agents o ON o.id=w.office_id LEFT JOIN scarab_agents a ON a.id=w.agent_id ORDER BY w.updated_at DESC')).rows.filter(x=>inScope(a,x));await require('./member-last-used').enrichLastUsed(pool,ws);for(const x of agents){const office=x.role==='agent'?agents.find(o=>String(o.id)===String(x.parent_id)):null;const effective=String(x.id)===String(a.id)?a.program_access:x.program_access;x.programs_allowed=IDS.filter(id=>x.superadmin||grants(effective)[id]&&(!office||grants(office.program_access)[id]));x.entry_links=Object.fromEntries(Object.entries(entryLinks(x)).filter(([id])=>x.programs_allowed.includes(id)));}if(a.role==='root'){await pool.query(SPORTS_ACCESS_SCHEMA);const sportRows=(await pool.query('SELECT username,enabled FROM nexus_sports_access')).rows;const sportGrants=new Map(sportRows.map(x=>[x.username,x.enabled===true]));for(const w of ws)if(String(w.platform).toUpperCase()==='TZ')w.sports_enabled=sportGrants.get(String(w.username).toLowerCase())===true;const nexusIds=new Set(await officePolicy(pool));for(const x of agents)if(x.role==='office')x.nexus_access=nexusIds.has(String(x.id));}else for(const x of agents)delete x.program_access;res.json({identity:{id:a.id,role:a.role,name:a.name,program_access:a.role==='root'?Object.fromEntries(IDS.map(id=>[id,true])):grants(a.program_access),permissions:Object.fromEntries(ALL.map(k=>[k,can(a,k)]))},agents,whitelist:ws});}));

 // All Nexus actions are scoped to the authenticated office, never to client-supplied ownership.
 const nexusScope=a=>a.role==='root'?{sql:"TRUE",params:[]}:({sql:a.role==='office'?'w.office_id=$1':'w.agent_id=$1 AND w.office_id=$2',params:a.role==='office'?[a.id]:[a.id,a.parent_id]});
 function nexusLine(a,filter={}){
  const scope=nexusScope(a);
  for(const key of ['office','agent']){
   const id=filter[key];
   if(id==null||id==='')continue;
   if(typeof id!=='string'||!/^\d{1,18}$/.test(id))throw Error('代理線格式錯誤');
   scope.sql+=' AND w.'+key+'_id=$'+scope.params.push(id);
  }
  return scope;
 }
 const nexusJoin="UPPER(w.platform)='TZ' AND LOWER(w.username)=LOWER(m.username)";
 const nexusActive="w.enabled=TRUE AND (w.expires_at IS NULL OR w.expires_at>NOW()) AND EXISTS (SELECT 1 FROM scarab_agents o WHERE o.id=w.office_id AND o.enabled AND o.deleted_at IS NULL) AND (w.agent_id IS NULL OR EXISTS (SELECT 1 FROM scarab_agents g WHERE g.id=w.agent_id AND g.parent_id=w.office_id AND g.enabled AND g.deleted_at IS NULL))";
 async function nexusTransaction(req,res,fn){
  const a=req.agentIdentity,pool=await db();
  if(!await canViewNexusClaims(pool,a))return res.status(403).json({error:'所屬辦公室尚未開通天眼'});
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   if(a.role!=='root'){
   const officeId=String(a.role==='office'?a.id:a.parent_id);
   const policy=(await c.query("SELECT value FROM nexus_config WHERE key='office_access' FOR SHARE")).rows[0];
   if(!policy?.value?.officeIds?.includes(officeId))throw Error('天眼權限已關閉');
   const actors=(await c.query("SELECT id,role,parent_id,enabled,deleted_at,version FROM scarab_agents WHERE id=ANY($1::bigint[]) ORDER BY id FOR SHARE",[[...new Set([String(a.id),officeId])]])).rows;
   if(!actors.some(x=>String(x.id)===officeId&&x.role==='office'&&x.enabled&&!x.deleted_at)||!actors.some(x=>String(x.id)===String(a.id)&&x.enabled&&!x.deleted_at&&x.version===a.version&&(a.role==='office'||String(x.parent_id)===officeId)))throw Error('代理授權已變更');
   }
   const out=await fn(c,a,nexusLine(a,req.body));await c.query('COMMIT');res.json(out);
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
 }
 // Resolve only the latest note for each already-authorized draw. Other actions
 // (including a status label or cancellation reason) never replace the note.
 async function attachClaimNotes(pool,rows){
  if(!rows.length)return;
  const key=row=>'nexus-draw:'+row.id;
  const {rows:notes}=await pool.query(`SELECT DISTINCT ON (target) target,id::text AS revision,after_data->>'reason' AS note
    FROM scarab_admin_audit WHERE action='天眼獎項處理備註' AND target=ANY($1::text[])
    ORDER BY target,id DESC`,[rows.map(key)]);
  const latest=new Map(notes.map(n=>[n.target,n]));
  for(const row of rows){
   const n=latest.get(key(row));
   // Only use a legacy label before the first note. An explicit clear must stay blank.
   const legacy=row.admin_status_text??'';
   row.admin_note=n?(n.note??''):legacy;
   row.note_revision=n?.revision??(legacy?'label:'+legacy:'');
  }
 }
 app.get('/api/admin/agent/nexus-claims',wrap(async(req,res)=>{
  const a=req.agentIdentity,pool=await db();
  if(!await canViewNexusClaims(pool,a))return res.status(403).json({error:'所屬辦公室尚未開通天眼'});
  const {sql,params}=nexusLine(a,req.query);
  const q=String(req.query.q||'').trim().toLowerCase().slice(0,128),p=[...params,q],search='$'+p.length;
  // Search only the permitted line. The query is a literal fragment, including '_' and '%'.
  const matchesUser=alias=>`(${search}='' OR strpos(lower(${alias}.username),lower(${search}))>0)`;
  if(req.query.queue){
   res.set('Cache-Control','no-store');
   const {queue,status='',from='',until='',draw=''}=req.query;
   const states=queue==='open'?['claimed','pending']:queue==='closed'?['fulfilled','cancelled','expired']:[];
   const dateOk=v=>typeof v==='string'&&(!v||/^\d{4}-\d\d-\d\d$/.test(v));
   if(!states.length||(status&&!states.includes(status))||!dateOk(from)||!dateOk(until)||(from&&until&&from>until)||(draw&&!/^[1-9]\d{0,18}$/.test(draw)))return res.status(400).json({error:'請確認篩選條件及日期區間'});
   const args=[...p],bind=value=>'$'+args.push(value);
   const line=`SELECT DISTINCT ON (lower(w.username)) lower(w.username) account,o.name office_name,g.name agent_name
      FROM tz_whitelist w LEFT JOIN scarab_agents o ON o.id=w.office_id LEFT JOIN scarab_agents g ON g.id=w.agent_id
      WHERE upper(w.platform)='TZ' AND ${sql} AND ${matchesUser('w')}
      ORDER BY lower(w.username),w.id DESC`;
   const contact=draw&&a.role==='root'?"CASE WHEN d.status IN ('claimed','fulfilled') AND v.method IN ('ship','meet') THEN v.contact END AS contact,":'';
   const base=`SELECT d.id::text id,m.username,w.office_name,w.agent_name,d.art,d.prize_id,d.prize_name,d.face_value,v.method,COALESCE(v.xmin::text,'') AS delivery_revision,${contact}d.created_at,d.claimed_at,d.fulfilled_at,d.cancelled_at,d.cancel_reason,d.expires_at,d.admin_status_text,
     CASE WHEN d.status='pending' AND d.expires_at<=NOW() THEN 'expired' ELSE d.status END status
     FROM nexus_draws d JOIN nexus_members m ON m.id=d.member_id JOIN (${line}) w ON lower(m.username)=w.account
     LEFT JOIN nexus_vvip_delivery v ON d.art='vvip' AND v.draw_id=d.id
     WHERE d.face_value>0`;
   if(draw){
    const detail=(await pool.query(`WITH item AS (${base} AND d.id=${bind(draw)})
      SELECT item.*,(SELECT json_agg(json_build_object('actor',l.actor,'action',l.action,'at',l.created_at,'method',l.after_data->>'method','note',coalesce(l.after_data->>'reason',l.after_data->>'text')) ORDER BY l.id DESC)
      FROM scarab_admin_audit l WHERE l.target='nexus-draw:'||item.id) history FROM item`,args)).rows[0];
    if(!detail)return res.status(404).json({error:'找不到所屬中獎紀錄'});
    await attachClaimNotes(pool,[detail]);
    return res.json(detail);
   }
   const dates=(from?' AND d.created_at>=('+bind(from)+"::date::timestamp AT TIME ZONE 'Asia/Taipei')":'')+(until?' AND d.created_at<(('+bind(until)+"::date+1)::timestamp AT TIME ZONE 'Asia/Taipei')":'');
   const group=bind(states),selected=bind(status),start=bind(Math.max(0,Math.min(parseInt(req.query.offset,10)||0,10000000)));
   const data=(await pool.query(`WITH cases AS (${base}${dates}), matches AS (
     SELECT * FROM cases WHERE status=ANY(${group}::text[]) AND (${selected}='' OR status=${selected})
    ), page AS (SELECT * FROM matches ORDER BY created_at DESC,id::bigint DESC LIMIT 50 OFFSET ${start})
    SELECT (SELECT count(*) FROM matches) total,(SELECT coalesce(sum(face_value),0) FROM matches) amount,
      (SELECT json_object_agg(status,n) FROM (SELECT status,count(*) n FROM cases GROUP BY status) counts) counts,
      (SELECT json_agg(page ORDER BY created_at DESC,id::bigint DESC) FROM page) items`,args)).rows[0];
   await attachClaimNotes(pool,data.items||[]);
   return res.json({...data,counts:data.counts||{},items:data.items||[]});
  }
  // Balance checks before granting NC must always resolve the exact active account.
  const exactMembers=async()=>(await pool.query("SELECT w.id,w.username,COALESCE(m.points,0) AS points,m.id AS nexus_id FROM tz_whitelist w LEFT JOIN nexus_members m ON LOWER(m.username)=LOWER(w.username) WHERE UPPER(w.platform)='TZ' AND "+sql+" AND "+nexusActive+" AND LOWER(w.username)="+search+" ORDER BY w.username LIMIT 2",p)).rows;
  if(req.query.balanceOnly==='1')return res.set('Cache-Control','no-store').json({members:await exactMembers()});
  // This route can be the first Nexus request after a release.
  await require('./nexus-portal.cjs').ensureSchema(pool);
  const offset=Math.min(10000000,Math.max(0,parseInt(req.query.offset,10)||0));
  const scopeSql=`WITH scoped AS (
    SELECT w.id,w.username,w.office_id,w.agent_id,o.name office_name,g.name agent_name,
      m.id mid,m.nickname,m.tz_vip_level,COALESCE(m.points,0) points,m.last_checkin,m.streak,m.last_login_at,(${nexusActive}) active
    FROM tz_whitelist w LEFT JOIN nexus_members m ON LOWER(m.username)=LOWER(w.username)
    LEFT JOIN scarab_agents o ON o.id=w.office_id LEFT JOIN scarab_agents g ON g.id=w.agent_id
    WHERE UPPER(w.platform)='TZ' AND ${sql} AND ${matchesUser('w')}
  )`;
  const report=req.query.report;
  if(report==='tasks'){
   const {taskReport,taskKinds}=require('./nexus-task-report.cjs');
   const task=req.query.task??'all';
   if(!taskKinds.includes(task))return res.status(400).json({error:'任務類別錯誤'});
   return res.set('Cache-Control','no-store').json(await taskReport(pool,scopeSql,p,task,offset));
  }
  const reports={
   summary:`SELECT count(*) total,count(mid) registered,coalesce(sum(points),0) balance,
    count(*) FILTER(WHERE last_checkin=(now() at time zone 'Asia/Taipei')::date) signed,
    (SELECT count(distinct t.member_id) FROM nexus_sessions t JOIN scoped s ON s.mid=t.member_id WHERE t.created_at>=date_trunc('day',now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei') logins,
    (SELECT count(*) FROM nexus_turnover_claims t JOIN scoped s ON s.mid=t.member_id WHERE t.period_kind='day' AND t.period_start=(now() at time zone 'Asia/Taipei')::date) daily,
    (SELECT count(*) FROM nexus_turnover_claims t JOIN scoped s ON s.mid=t.member_id WHERE t.period_kind='week' AND t.period_start=date_trunc('week',now() at time zone 'Asia/Taipei')::date) weekly,
    (SELECT sum(delta) FROM nexus_ledger l JOIN scoped s ON s.mid=l.member_id WHERE delta>0) issued,
    (SELECT -sum(delta) FROM nexus_ledger l JOIN scoped s ON s.mid=l.member_id WHERE delta<0) spent,
    (SELECT count(*) FROM nexus_draws d JOIN scoped s ON s.mid=d.member_id) draws,
    (SELECT count(*) FROM nexus_draws d JOIN scoped s ON s.mid=d.member_id WHERE (d.face_value>0 OR d.art='diamond1')) wins,
    (SELECT sum(face_value) FROM nexus_draws d JOIN scoped s ON s.mid=d.member_id WHERE status='claimed') pending,
    (SELECT sum(face_value) FROM nexus_draws d JOIN scoped s ON s.mid=d.member_id WHERE status='fulfilled') paid FROM scoped`,
   lines:`SELECT office_name,agent_name,count(*) total,count(mid) registered,sum(points) balance FROM scoped GROUP BY office_id,agent_id,office_name,agent_name ORDER BY office_name,agent_name`,
   check:`SELECT s.username,s.office_name,s.agent_name,l.created_at,l.delta,l.balance FROM scoped s JOIN nexus_ledger l ON l.member_id=s.mid WHERE l.event_key LIKE 'checkin:%' ORDER BY l.id DESC`,
   draws:`SELECT s.username,s.office_name,s.agent_name,d.id,d.created_at,d.art,d.prize_id,d.prize_name,d.face_value,d.cost,v.method,CASE WHEN d.status='pending' AND d.expires_at<=now() THEN 'expired' ELSE d.status END status FROM scoped s JOIN nexus_draws d ON d.member_id=s.mid LEFT JOIN nexus_vvip_delivery v ON d.art='vvip' AND v.draw_id=d.id ORDER BY d.id DESC`,
   history:`SELECT s.username,s.office_name,s.agent_name,d.id,d.prize_name,d.art,d.prize_id,d.face_value,l.after_data->>'method' AS method,l.actor,l.created_at,l.action,coalesce(l.after_data->>'reason',l.after_data->>'text') note FROM scoped s JOIN nexus_draws d ON d.member_id=s.mid JOIN scarab_admin_audit l ON l.target='nexus-draw:'||d.id::text ORDER BY l.id DESC`
  };
  if(report){
   if(typeof report!=='string'||!Object.hasOwn(reports,report))return res.status(400).json({error:'報表格式錯誤'});
   const rows=(await pool.query(scopeSql+' '+reports[report]+' LIMIT 51 OFFSET $'+(p.length+1),[...p,offset])).rows;
   return res.set('Cache-Control','no-store').json({rows:rows.slice(0,50),more:rows.length>50});
  }
  // Apply the same order before pagination and during JSON aggregation.
  const rank=q?`CASE WHEN lower(username)=lower(${search}) THEN 0 WHEN strpos(lower(username),lower(${search}))=1 THEN 1 ELSE 2 END,`:'';
  const order=`active DESC NULLS LAST,last_login_at DESC NULLS LAST,${rank}office_id,agent_id,username,id`;
  const wallet=a.role==='root'?", COALESCE((SELECT balance FROM nexus_jan27_wallet WHERE username=lower(scoped.username)),0) AS diamond_balance":'';
  const directory=`directory AS (
    SELECT scoped.*${wallet} FROM scoped ORDER BY ${order} LIMIT 25 OFFSET $${p.length+1}
  )`;
  const totals=`SELECT count(*) total,count(mid) registered,COALESCE(sum(points),0) balance,
    (SELECT json_agg(to_jsonb(directory)-'last_login_at' ORDER BY ${order}) FROM directory) directory`;
  // The member list does not need draw, task or ledger history on each keystroke.
  if(req.query.view==='directory'){
   const line=await pool.query(`${scopeSql}, ${directory} ${totals} FROM scoped`,[...p,offset]);
   return res.set('Cache-Control','no-store').json({line:line.rows[0]});
  }
  const line=await pool.query(`${scopeSql}, ${directory}, tasks AS (
    SELECT s.username,s.office_name,s.agent_name,t.id,t.period_kind,t.period_start,t.threshold,t.nc,t.observed_at
    FROM scoped s JOIN nexus_turnover_claims t ON t.member_id=s.mid ORDER BY t.id DESC LIMIT 100
  ), changes AS (
    SELECT s.username,s.office_name,s.agent_name,l.id,l.kind,l.delta,l.balance,l.created_at
    FROM scoped s JOIN nexus_ledger l ON l.member_id=s.mid ORDER BY l.id DESC LIMIT 100
  )
  ${totals},
    (SELECT json_agg(tasks ORDER BY id DESC) FROM tasks) tasks,
    (SELECT json_agg(changes ORDER BY id DESC) FROM changes) changes
  FROM scoped`,[...p,offset]);
  const result=await pool.query("SELECT d.id,d.admin_status_text,m.username,d.prize_name,d.face_value,CASE WHEN d.status='pending' AND d.expires_at<=NOW() THEN 'expired' ELSE d.status END AS status,d.created_at,d.claimed_at,d.fulfilled_at,d.cancel_reason,(SELECT jsonb_build_object('actor',l.actor,'action',l.action,'note',l.after_data->>'reason','time',l.created_at) FROM scarab_admin_audit l WHERE l.target='nexus-draw:'||d.id::text ORDER BY l.id DESC LIMIT 1) AS last_action FROM nexus_draws d JOIN nexus_members m ON m.id=d.member_id WHERE d.face_value>0 AND EXISTS (SELECT 1 FROM tz_whitelist w WHERE "+nexusJoin+" AND "+sql+") AND "+matchesUser('m')+" ORDER BY CASE WHEN d.status='claimed' THEN 0 WHEN d.status='pending' AND d.expires_at>NOW() THEN 1 ELSE 2 END,d.id DESC LIMIT 300",p);
  const credits=await pool.query("SELECT l.id,m.username,l.delta,l.balance,l.kind,l.created_at,a.actor FROM nexus_ledger l JOIN nexus_members m ON m.id=l.member_id LEFT JOIN scarab_admin_audit a ON a.target='nexus-credit:'||l.id::text WHERE l.event_key LIKE 'agent-credit:%' AND EXISTS (SELECT 1 FROM tz_whitelist w WHERE "+nexusJoin+" AND "+sql+") AND "+matchesUser('m')+" ORDER BY l.id DESC LIMIT 300",p);
  res.set('Cache-Control','no-store');res.json({line:line.rows[0],claims:result.rows,members:await exactMembers(),credits:credits.rows});
 }));
 app.post('/api/admin/agent/nexus-credit',require('express').json({limit:'4kb'}),wrap(async(req,res)=>{
  const id=String(req.body?.id||''),points=req.body?.points,reason=String(req.body?.reason||'').trim(),rid=String(req.body?.requestId||'');
  if(!/^[1-9]\d{0,18}$/.test(id)||!Number.isInteger(points)||points<1||points>100000||!reason||reason.length>80||!/^[a-zA-Z0-9_-]{16,80}$/.test(rid))return res.status(400).json({error:'發放資料格式不正確'});
  await nexusTransaction(req,res,async(c,a,{sql,params})=>{
   const w=(await c.query("SELECT w.username FROM tz_whitelist w WHERE UPPER(w.platform)='TZ' AND "+sql+" AND "+nexusActive+" AND w.id=$"+(params.length+1)+" FOR UPDATE OF w",[...params,id])).rows[0];
   if(!w)throw Error('找不到符合資格的所屬會員');
   const username=String(w.username).trim().toLowerCase();
   if(!username||username.length>128)throw Error('會員帳號格式錯誤');
   if(req.body.username!==undefined&&username!==String(req.body.username).trim().toLowerCase())throw Error('帳號已變更，請重新查詢');
   await c.query('INSERT INTO nexus_members(username) VALUES($1) ON CONFLICT(username) DO NOTHING',[username]);
   const m=(await c.query('SELECT id,points FROM nexus_members WHERE username=$1 FOR UPDATE',[username])).rows[0];
   const key='agent-credit:'+(a.role==='root'?'root':a.id)+':'+rid;
   const repeated=(await c.query('SELECT delta,kind,balance FROM nexus_ledger WHERE member_id=$1 AND event_key=$2',[m.id,key])).rows[0];
   if(repeated){if(Number(repeated.delta)!==points||repeated.kind!==reason)throw Error('重複請求內容不一致');return {ok:true,balance:m.points};}
   const balance=Number(m.points)+points;
   if(balance>2147483647)throw Error('餘額超過上限');
   await c.query('UPDATE nexus_members SET points=$1 WHERE id=$2',[balance,m.id]);
   const ledger=(await c.query('INSERT INTO nexus_ledger(member_id,kind,delta,balance,event_key) VALUES($1,$2,$3,$4,$5) RETURNING id',[m.id,reason,points,balance,key])).rows[0];
   await audit(c,a,'天眼 NC 幣發放','nexus-credit:'+ledger.id,{balance:m.points},{username,points,balance,reason,actor_id:a.id});
   return {ok:true,balance};
  });
 }));
 // The site-wide page starts with a Nexus member id. Resolve the TZ whitelist id
 // before opening the dialog and recheck the same active row under lock on write.
 async function diamondMember(c,input,{sql,params},write=false){
  const {memberId,whitelistId,username}=input;
  const validId=id=>typeof id==='string'&&/^[1-9]\d{0,18}$/.test(id);
  if(typeof username!=='string'||!username.trim()||username.length>128||
    (!whitelistId&&!memberId)||(write&&!whitelistId)||
    (whitelistId!==undefined&&!validId(whitelistId))||(memberId!==undefined&&!validId(memberId)))throw Error('請重新選擇會員');
  const args=[...params,username.trim().toLowerCase()];
  const match=['LOWER(w.username)=$'+args.length];
  if(whitelistId)match.push('w.id=$'+args.push(whitelistId));
  if(memberId)match.push('m.id=$'+args.push(memberId));
  const {rows}=await c.query(`SELECT w.id::text AS whitelist_id,lower(w.username) AS username
   FROM tz_whitelist w ${memberId?'JOIN nexus_members m ON '+nexusJoin:''}
   WHERE upper(w.platform)='TZ' AND ${sql} AND ${nexusActive} AND ${match.join(' AND ')}
   LIMIT 2 ${write?'FOR UPDATE OF w':''}`,args);
  if(rows.length!==1)throw Error('會員未開通或資料已變更，請重新查詢');
  return rows[0];
 }
 app.get('/api/admin/agent/nexus-diamonds',wrap(async(req,res)=>{
  const a=req.agentIdentity;
  if(a.role!=='root')return res.status(403).json({error:'僅限最高管理員管理鑽石'});
  const pool=await db(),w=await diamondMember(pool,req.query,nexusLine(a,req.query));
  const result=await require('./vvip-beta.cjs').ledger(pool,w.username);
  const prizes=require('./vvip.cjs').prizes;
  const records=result.records.map(r=>({...r,prize:prizes.find(p=>p.id===r.prize_id)?.name}));
  res.set('Cache-Control','no-store').json({...result,records,whitelistId:w.whitelist_id});
 }));
 app.post('/api/admin/agent/nexus-diamonds',require('express').json({limit:'4kb'}),wrap(async(req,res)=>{
  if(req.agentIdentity.role!=='root')return res.status(403).json({error:'僅限最高管理員管理鑽石'});
  const {action,amount,requestId,expectedBalance}=req.body||{};
  if(!['grant','recall'].includes(action)||typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{16,64}$/.test(requestId)||
    !Number.isSafeInteger(amount)||amount<1||amount>100000||!Number.isSafeInteger(expectedBalance)||expectedBalance<0)
   return res.status(400).json({error:'請確認鑽石數量和餘額'});
  await nexusTransaction(req,res,async(c,a,scope)=>{
   const {username}=await diamondMember(c,req.body,scope,true);
   await c.query('INSERT INTO nexus_members(username) VALUES($1) ON CONFLICT(username) DO NOTHING',[username]);
   try{
    return await require('./vvip-beta.cjs').grant(c,{username,amount,requestId,expectedBalance},a.name||'root',action==='recall');
   }catch(err){
    throw Error(({diamond_stale:'餘額已變更，請關閉後重新核對。',diamond_insufficient:'鑽石不足，請重新核對餘額。',diamond_invalid_grant:'請輸入 1 至 100,000 的整數。',points_overflow:'餘額超過上限。',grant_conflict:'請先核對上一次的鑽石異動。'})[err.code]||'異動未確認，請查閱鑽石紀錄。');
   }
  });
 }));
 app.post('/api/admin/agent/nexus-claim-action',require('express').json({limit:'4kb'}),wrap(async(req,res)=>{
  const id=String(req.body?.id||''),action=String(req.body?.action||''),reason=String(req.body?.reason||'').trim();
  const edit=['note','label'].includes(action);
  if(!/^[1-9]\d{0,18}$/.test(id)||!['claim','direct','fulfill','change','cancel','note','label'].includes(action)||
   ((edit||action==='cancel')&&typeof req.body.reason!=='string')||(action==='cancel'&&!reason)||reason.length>200)
   return res.status(400).json({error:'處理資料格式不正確'});
  await nexusTransaction(req,res,async(c,a,{sql,params})=>{
   const key='$'+(params.length+1),args=[...params,id];
   const scope=`EXISTS (SELECT 1 FROM tz_whitelist w WHERE ${nexusJoin} AND ${sql} FOR SHARE OF w)`;
   // A member claims in ledger -> draw order. Use the same order for staff and
   // re-read the delivery under the draw lock, including changes of address.
   let ledger;
   if(['claim','direct','change'].includes(action)){
    ledger=(await c.query(`SELECT l.id,l.method FROM nexus_jan27_ledger l
      JOIN nexus_draws d ON d.id=l.draw_id AND d.art='vvip' AND d.prize_id=l.prize_id
      JOIN nexus_members m ON m.id=d.member_id AND m.username=l.username
      WHERE l.draw_id=${key} AND l.kind='spin' AND ${scope} FOR UPDATE OF l`,args)).rows[0];
   }
   const d=(await c.query(`SELECT d.id,d.art,d.prize_id,d.face_value,d.admin_status_text,d.status,d.expires_at,m.username
    FROM nexus_draws d JOIN nexus_members m ON m.id=d.member_id
    WHERE d.id=${key} AND d.face_value>0 AND ${scope} FOR UPDATE OF d`,args)).rows[0];
   if(!d)throw Error('找不到所屬中獎紀錄');
   if(action==='label'){
    if((d.admin_status_text??'')!==req.body.previous)throw Error('狀態已變更，請重新查詢');
    const value=reason||null;
    await c.query('UPDATE nexus_draws SET admin_status_text=$1 WHERE id=$2',[value,id]);
    await audit(c,a,'編輯中獎狀態','nexus-draw:'+id,{text:d.admin_status_text},{text:value,username:d.username,actor_id:a.id});
    return {ok:true,status:d.status,admin_status_text:value};
   }
   if(action==='note'){
    await attachClaimNotes(c,[d]);
    if(req.body.note_revision!==d.note_revision)throw Error('備註已更新，請先複製你的內容，取消編輯後刷新再修改。');
    if(reason!==d.admin_note){
     await audit(c,a,'天眼獎項處理備註','nexus-draw:'+id,{status:d.status,reason:d.admin_note},{status:d.status,username:d.username,reason,actor_id:a.id});
     await attachClaimNotes(c,[d]);
    }
    return {ok:true,status:d.status,admin_note:d.admin_note,note_revision:d.note_revision};
   }
   const isDiamond=d.art==='vvip',body=req.body;
   const existing=isDiamond?(await c.query('SELECT method,xmin::text AS revision FROM nexus_vvip_delivery WHERE draw_id=$1 FOR UPDATE',[id])).rows[0]:null;
   const prior=existing?.method||'',revision=existing?.revision||'';
   if(body.expectedStatus!==d.status||body.expectedMethod!==prior||body.deliveryRevision!==revision)
    throw Error('會員或其他人員已更新這筆獎項，請刷新後再操作。');
   const pending=d.status==='pending',claimed=d.status==='claimed';
   if((action==='cancel'?!pending&&!claimed:['claim','direct'].includes(action)?!pending:!claimed)||
      (action==='change'&&!isDiamond)||(!isDiamond&&(body.method||body.contact)))
    throw Error('此獎項目前無法執行這項操作');
   const rules=require('./vvip.cjs'),prize=isDiamond?rules.prizes.find(x=>x.id===d.prize_id):null;
   let method=prior,delivery_revision=revision;
   if(isDiamond&&['claim','direct','change'].includes(action)){
    if(!prize||!ledger||(ledger.method||'')!==prior||(pending&&prior))throw Error('領獎紀錄不一致，請先核對抽獎明細');
    if(action==='change'&&!prize.physical)throw Error('這個獎項只有一種領取方式');
    method=body.method;
    if(!(prize.physical?['points','ship','meet']:['win']).includes(method))throw Error('請選擇符合獎項的領取方式');
    let contact=null;
    if(action!=='direct'||body.contact){
     try{contact=rules.delivery(prize,body)}
     catch{throw Error('請確認姓名、手機及完整的寄送或面交資料')}
    }
    const result=await c.query(`INSERT INTO nexus_vvip_delivery(draw_id,method,contact)
     VALUES($1,$2,$3) ON CONFLICT(draw_id) DO UPDATE
     SET method=EXCLUDED.method,contact=EXCLUDED.contact,submitted_at=now() RETURNING xmin::text AS revision`,[id,method,contact]);
    delivery_revision=result.rows[0].revision;
    await c.query('UPDATE nexus_jan27_ledger SET method=$2 WHERE id=$1',[ledger.id,method]);
   }
   if(isDiamond&&action==='fulfill'&&!prior)throw Error('請先核對領取方式');
   const next=({claim:'claimed',change:'claimed',direct:'fulfilled',fulfill:'fulfilled',cancel:'cancelled'})[action];
   // A direct fulfillment records an already completed offline handoff only.
   // Never credit a wallet, change the spin cost, or create another draw here.
   const changed=await c.query(`UPDATE nexus_draws SET status=$2,
     claimed_at=CASE WHEN status='pending' AND $2 IN ('claimed','fulfilled') THEN now() ELSE claimed_at END,
     fulfilled_at=CASE WHEN $2='fulfilled' THEN now() ELSE fulfilled_at END,
     cancelled_at=CASE WHEN $2='cancelled' THEN now() ELSE cancelled_at END,
     cancel_reason=CASE WHEN $2='cancelled' THEN $3 ELSE cancel_reason END
     WHERE id=$1 AND status=$4 AND (status<>'pending' OR expires_at IS NULL OR expires_at>clock_timestamp()) RETURNING id`,
     [id,next,action==='cancel'?reason:null,d.status]);
   if(!changed.rowCount)throw Error('獎項已過期或已處理，請刷新後再確認。');
   const name=({claim:'天眼代會員確認領取',direct:'天眼直接確認發放',change:'天眼修改領取方式',fulfill:'天眼確認發放',cancel:'天眼取消獎項'})[action];
   await audit(c,a,name,'nexus-draw:'+id,{status:d.status,method:prior||null},
    {status:next,method:method||null,username:d.username,reason,actor_id:a.id,face_value:d.face_value});
   return {ok:true,status:next,method:method||null,delivery_revision};
  });
 }));
 app.get('/api/admin/agent/online',wrap(async(req,res)=>{
const a=req.agentIdentity;
const appId=String(req.query.app||'scarab-heart');if(!['scarab-heart','autobac','baccarat-helper'].includes(appId)||!programCan(a,appId))return res.status(403).json({error:'未開放此程式'});
const pool=await db();await require('./user-presence').ensureUserPresence(pool);
let scope=a.role==='root'?'TRUE':a.role==='office'?'w.office_id=$2':'w.agent_id=$2',params=a.role==='root'?[appId]:[appId,a.id];
if(a.role==='root'&&req.query.own==='1'){const mine=(await pool.query("SELECT id FROM scarab_agents WHERE superadmin=TRUE AND role='agent' ORDER BY id LIMIT 1")).rows[0];scope='w.agent_id=$2';params=[appId,mine?.id||0];}
if(req.query.agent){const agent=(await pool.query("SELECT id,parent_id FROM scarab_agents WHERE id=$1 AND role='agent' AND deleted_at IS NULL",[req.query.agent])).rows[0];if(!agent||!inScope(a,{office_id:agent.parent_id,agent_id:agent.id}))return res.status(403).json({error:'無權查看此代理'});scope='w.agent_id=$2';params=[appId,agent.id];}
const rows=(await pool.query(`SELECT p.platform,p.username_key,p.entry_source,p.opened_at,p.last_seen_at,w.username,w.agent_id,w.office_id,w.program_access,ag.name AS agent_name,o.name AS office_name FROM autobac_user_presence p JOIN tz_whitelist w ON UPPER(w.platform)=UPPER(p.platform) AND LOWER(w.username)=LOWER(p.username_key) LEFT JOIN scarab_agents ag ON ag.id=w.agent_id LEFT JOIN scarab_agents o ON o.id=w.office_id WHERE p.app_id=$1 AND p.last_seen_at>NOW()-INTERVAL '25 seconds' AND w.enabled=TRUE AND (w.expires_at IS NULL OR w.expires_at>NOW()) AND ${scope}`,params)).rows;
const unique=new Map();for(const row of rows){if(!await programAllowed(pool,row,appId))continue;const key=String(row.platform).toUpperCase()+':'+String(row.username_key).toLowerCase();const prior=unique.get(key);if(!prior)unique.set(key,{platform:row.platform,username:row.username,agent_id:row.agent_id,office_id:row.office_id,agent_name:row.agent_name,office_name:row.office_name,openedAt:row.opened_at||null,entrySource:sourceKey(row.entry_source)});else{prior.entrySource=mergeSource(prior.entrySource,row.entry_source);if(!row.opened_at||!prior.openedAt)prior.openedAt=null;else if(new Date(row.opened_at)<new Date(prior.openedAt))prior.openedAt=row.opened_at;}}
res.json({online:unique.size,appId,users:[...unique.values()]});
}));
 app.get('/api/admin/agent/programs',wrap(async(req,res)=>{
const a=req.agentIdentity,pool=await db();await require('./user-presence').ensureUserPresence(pool);
let scope=a.role==='root'?'TRUE':a.role==='office'?'w.office_id=$1':'w.agent_id=$1',params=a.role==='root'?[]:[a.id];
if(a.role==='root'&&req.query.own==='1'){const mine=(await pool.query("SELECT id FROM scarab_agents WHERE superadmin=TRUE AND role='agent' ORDER BY id LIMIT 1")).rows[0];scope='w.agent_id=$1';params=[mine?.id||0];}
const rows=(await pool.query(`SELECT DISTINCT p.app_id,p.platform,p.username_key,p.entry_source,w.agent_id,w.program_access FROM autobac_user_presence p JOIN tz_whitelist w ON UPPER(w.platform)=UPPER(p.platform) AND LOWER(w.username)=LOWER(p.username_key) WHERE w.enabled=TRUE AND (w.expires_at IS NULL OR w.expires_at>NOW()) AND p.last_seen_at>NOW()-INTERVAL '25 seconds' AND ${scope}`,params)).rows;
const applications=[];for(const id of IDS){if(!programCan(a,id))continue;const keys=new Map();for(const row of rows)if(row.app_id===id&&await programAllowed(pool,row,id)){const key=String(row.platform).toUpperCase()+':'+String(row.username_key).toLowerCase();keys.set(key,mergeSource(keys.get(key),row.entry_source));}const sources={nexus:0,direct:0,unknown:0};for(const source of keys.values())sources[source]++;applications.push({appId:id,onlineAccounts:keys.size,sources});}res.json({applications});
}));
 app.post('/api/admin/agent/totp-reset',require('express').json(),wrap(managed(async(req,res)=>{
  const admin=req.agentIdentity;
  if(admin.role!=='root')return res.status(403).json({error:'只有最高管理員可以重置驗證器'});
  const id=Number(req.body?.id);
  if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:'代理資料錯誤'});
  const pool=await db(),agent=(await pool.query('SELECT id,name,totp_secret_enc FROM scarab_agents WHERE id=$1 AND deleted_at IS NULL',[id])).rows[0];
  if(!agent)return res.status(404).json({error:'找不到代理'});
  const updated=(await pool.query('UPDATE scarab_agents SET totp_secret_enc=NULL,totp_last_counter=-1,version=version+1 WHERE id=$1 AND deleted_at IS NULL RETURNING id',[id])).rows[0];
  if(!updated)return res.status(404).json({error:'代理已變更'});
  for(const [token,s]of sessions)if(String(s.id)===String(id)){sessions.delete(token);adminSessions.delete(token);}
  for(const [token,p]of pendingTotp)if(String(p.id)===String(id))pendingTotp.delete(token);
  await audit(pool,admin,'重置 Google Authenticator',id,{enabled:!!agent.totp_secret_enc},{enabled:false});
  res.json({ok:true});
 })));
 app.post('/api/admin/agent/my-links',require('express').json({limit:'16kb'}),wrap(managed(async(req,res)=>{
  // An agent may change only their own shared contact URLs. Their account,
  // membership, program grants and other agents' records are not editable here.
  const acting=req.agentIdentity;
  if(!acting?.id)return res.status(403).json({error:'此管理身分沒有個人代理入口'});
  const body=req.body||{};
  const candidate=validateLinks({shared:{support:body.support,register:body.register,threads:body.threads,threadsName:body.threadsName}});
  if(!candidate.shared.support||!candidate.shared.register)
    return res.status(400).json({error:'請填寫有效的 LINE 客服與註冊網址'});
  if(!body.current_password||typeof body.current_password!=='string')
    return res.status(400).json({error:'請輸入目前登入密碼確認'});
  const pool=await db(),client=await pool.connect();
  try{
    await client.query('BEGIN');
    const stored=(await client.query("SELECT * FROM scarab_agents WHERE id=$1 AND role='agent' AND enabled=TRUE AND deleted_at IS NULL FOR UPDATE",[acting.id])).rows[0];
    if(!stored||!stored.password_hash){
      await client.query('ROLLBACK');
      return res.status(403).json({error:'此帳號無法設定代理連結'});
    }
    if(!await verify(body.current_password,stored.password_hash)){
      await client.query('ROLLBACK');
      return res.status(403).json({error:'目前密碼不正確'});
    }
    const oldLinks=sharedLinks(stored);
    if(['support','register','threads','threadsName'].every(k=>(oldLinks[k]||'')===(candidate.shared[k]||''))){
      await client.query('COMMIT');
      return res.json({ok:true,unchanged:true,links:candidate.shared});
    }
    // Save the single shared contact pair, not a separate pair for each product.
    await client.query('UPDATE scarab_agents SET program_links=$1 WHERE id=$2',[candidate,stored.id]);
    await audit(client,acting,'代理自行修改客服及註冊網址',stored.id,{links:oldLinks},{links:candidate.shared});
    await client.query('COMMIT');
    return res.json({ok:true,links:candidate.shared});
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }finally{client.release();}
 })));
 app.post('/api/admin/agent/username',require('express').json(),wrap(managed(async(req,res)=>{
 const a=req.agentIdentity;
 if(!a.id)return res.status(403).json({error:'最高管理員帳號請在 Render 的 ADMIN_USERNAME 設定'});
 const b=req.body||{},username=normalizeUsername(b.new_username);
 if(!usernameValid(username))return res.status(400).json({error:'登入帳號需 3～40 字，以英文開頭，僅能使用英文字母、數字、底線及減號'});
 if(username===normalizeUsername(process.env.ADMIN_USERNAME))return res.status(409).json({error:'此登入帳號已保留給最高管理員'});
 const pool=await db();
 const stored=(await pool.query('SELECT * FROM scarab_agents WHERE id=$1',[a.id])).rows[0];
 if(!stored?.enabled||stored.deleted_at||!stored.password_hash)return res.status(403).json({error:'登入帳號目前不可修改'});
 if(!await verify(String(b.current_password||''),stored.password_hash))return res.status(403).json({error:'目前密碼不正確'});
 if(await verify(username,stored.password_hash))return res.status(400).json({error:'登入帳號不得與密碼相同'});
 if(username===normalizeUsername(stored.login_username))return res.json({ok:true,unchanged:true,login_username:username});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const other=(await client.query('SELECT id FROM scarab_agents WHERE LOWER(login_username)=$1 AND id<>$2 LIMIT 1',[username,a.id])).rows[0];
  if(other){await client.query('ROLLBACK');return res.status(409).json({error:'此登入帳號已被使用，請換一個'});}
  const saved=(await client.query('UPDATE scarab_agents SET login_username=$1,version=version+1 WHERE id=$2 AND version=$3 AND enabled=TRUE AND deleted_at IS NULL RETURNING id',[username,a.id,stored.version])).rows[0];
  if(!saved)throw Error('帳號資料已變更，請重新登入後再試');
  await audit(client,a,'修改自己的登入帳號',a.id,{login_username:stored.login_username},{login_username:username});
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({error:'此登入帳號已被使用，請換一個'});throw e;}finally{client.release();}
 for(const [token,session]of sessions)if(String(session.id)===String(a.id)){sessions.delete(token);adminSessions.delete(token);}
 res.clearCookie('scarab_admin_token',{path:'/'});
 return res.json({ok:true,login_username:username,relogin:true});
 })));
 app.post('/api/admin/agent/password',require('express').json(),wrap(managed(async(req,res)=>{
const a=req.agentIdentity;if(!a.id)return res.status(400).json({error:'此總管理密碼請到 Render 設定中修改'});
const b=req.body,p=String(b.new_password||'');if(!p)throw Error('請輸入新密碼');if(p!==String(b.confirm_password||''))throw Error('兩次輸入的新密碼不一致');
const pool=await db(),stored=(await pool.query('SELECT * FROM scarab_agents WHERE id=$1',[a.id])).rows[0];
if(!stored||!stored.enabled||stored.deleted_at||!await verify(String(b.current_password||''),stored.password_hash))return res.status(400).json({error:'目前密碼不正確'});
if(p.trim()===String(process.env.ADMIN_PASSWORD||'').trim()||normalizeUsername(p)===normalizeUsername(stored.login_username))throw Error('新密碼不可與帳號相同，也不可與總管理密碼相同');
const others=(await pool.query('SELECT id,password_hash FROM scarab_agents WHERE password_hash IS NOT NULL AND id<>$1',[a.id])).rows;for(const x of others)if(await verify(p,x.password_hash))throw Error('此密碼已使用，請更換');
const hash=await hashPassword(p),client=await pool.connect();let saved;try{await client.query('BEGIN');saved=(await client.query('UPDATE scarab_agents SET password_hash=$1,version=version+1 WHERE id=$2 AND version=$3 AND enabled=TRUE AND deleted_at IS NULL RETURNING id,role,name,version',[hash,a.id,stored.version])).rows[0];if(!saved)throw Error('帳號設定已變更，請重新登入後再試');await audit(client,a,'自行修改密碼',a.id,null,{name:a.name,passwordReset:true});await client.query('COMMIT');}catch(err){await client.query('ROLLBACK');throw err;}finally{client.release();}
for(const [token,session]of sessions)if(String(session.id)===String(a.id)){sessions.delete(token);adminSessions.delete(token);}
const token=crypto.randomUUID();sessions.set(token,{...saved,until:Date.now()+28800000});adminSessions.add(token);res.cookie('scarab_admin_token',token,{httpOnly:true,sameSite:'lax',secure:req.secure||req.headers['x-forwarded-proto']==='https',maxAge:28800000});res.json({ok:true});
})));
 app.post('/api/admin/agent/delete',require('express').json(),wrap(managed(async(req,res)=>{
const a=req.agentIdentity,b=req.body;if(a.role!=='root'&&!(a.role==='office'&&can(a,'deleteAgents')))return res.status(403).json({error:'未開放刪除代理權限'});
const pool=await db(),client=await pool.connect();try{await client.query('BEGIN');const source=(await client.query("SELECT * FROM scarab_agents WHERE id=$1 AND deleted_at IS NULL FOR UPDATE",[b.id])).rows[0];if(!source||source.role!=='agent'||source.superadmin)throw Error('此管理身分不可刪除');if(a.role!=='root'&&String(source.parent_id)!==String(a.id))throw Error('無權刪除此代理');
const members=(await client.query('SELECT id FROM tz_whitelist WHERE agent_id=$1 FOR UPDATE',[source.id])).rows;
let target=null;if(b.target_id){target=(await client.query("SELECT * FROM scarab_agents WHERE id=$1 AND role='agent' AND enabled=TRUE AND deleted_at IS NULL FOR UPDATE",[b.target_id])).rows[0];if(!target||String(target.id)===String(source.id)||a.role!=='root'&&String(target.parent_id)!==String(a.id))throw Error('請選擇可接收會員的代理');}
if(members.length&&!target)throw Error('此代理仍有會員，請先選擇接收代理');
if(target)await client.query('UPDATE tz_whitelist SET agent_id=$1,office_id=$2,updated_at=NOW() WHERE agent_id=$3',[target.id,target.parent_id,source.id]);
await client.query('UPDATE scarab_agents SET enabled=FALSE,password_hash=NULL,deleted_at=NOW(),version=version+1 WHERE id=$1',[source.id]);
await audit(client,a,'刪除代理並移轉會員',source.id,{name:source.name,memberCount:members.length},{name:source.name,targetAgent:target?.name||null,targetAgentId:target?.id||null,movedCount:members.length,movedMembers:members.map(w=>w.id)});
await client.query('COMMIT');res.json({ok:true,moved:members.length});}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
})));
 app.post('/api/admin/agent/manage',require('express').json(),wrap(managed(async(req,res)=>{const a=req.agentIdentity,b=req.body,pool=await db();if(a.role!=='root'&&!(a.role==='office'&&can(a,'agents')))return res.status(403).json({error:'無管理代理權限'});const role=b.role==='office'?'office':'agent';if(role==='office'&&a.role!=='root')throw Error('只有總管理能建立辦公室');const old=b.id?(await pool.query('SELECT * FROM scarab_agents WHERE id=$1',[b.id])).rows[0]:null;if(b.id&&(!old||old.deleted_at))throw Error('找不到代理');if(old?.superadmin&&a.role!=='root')throw Error('只有最高管理員可修改此代理');if(old&&(old.role!==role||a.role!=='root'&&String(old.parent_id)!==String(a.id)))throw Error('無權管理此代理');const name=String(b.name||'').trim();if(!name||name.length>80)throw Error('請填寫代理名稱');const parent=role==='office'?null:(old?.parent_id||(a.role==='office'?a.id:b.parent_id));if(role==='agent'){const office=(await pool.query("SELECT * FROM scarab_agents WHERE id=$1 AND role='office'",[parent])).rows[0];if(!office)throw Error('請選擇辦公室');}const permissions=Object.fromEntries(ALL.map(k=>[k,b.permissions?.[k]===true]));if(a.role!=='root')for(const k of ALL)if(permissions[k]&&!can(a,k))throw Error('不能授予未開放的權限');if(b.program_access!=null&&a.role!=='root')throw Error('只有最高管理員可設定程式開關');if(b.nexus_access!==undefined&&(a.role!=='root'||role!=='office'||typeof b.nexus_access!=='boolean'))throw Error('只有總管理員可設定辦公室天眼權限');if(b.nexus_access!==undefined)await officePolicy(pool);
const programAccess=a.role==='root'&&b.program_access!=null?validateGrants(b.program_access):old?.program_access??{'scarab-heart':a.role==='root','baccarat-helper':false,autobac:false};
const links=b.program_links!==undefined?validateLinks(b.program_links):validateLinks({shared:sharedLinks(old)});
const username=normalizeUsername(b.login_username||old?.login_username||'');
if(!usernameValid(username))throw Error('登入帳號須為 3～40 字的英文、數字、底線或減號，並以英文開頭');
if(username===normalizeUsername(process.env.ADMIN_USERNAME))throw Error('此登入帳號已保留給總管理員');
if((await pool.query('SELECT id FROM scarab_agents WHERE LOWER(login_username)=$1 AND id<>$2 AND deleted_at IS NULL',[username,old?.id||0])).rows.length)throw Error('代理登入帳號已存在');
const slug=old?.ref_slug||crypto.randomUUID();
let hashed=old?.password_hash||null;if(b.password){const p=String(b.password);if(normalizeUsername(p)===username)throw Error('登入密碼不得與代理帳號相同');if(p.trim()===String(process.env.ADMIN_PASSWORD||'').trim())throw Error('此密碼已使用');const all=(await pool.query('SELECT id,password_hash FROM scarab_agents WHERE password_hash IS NOT NULL')).rows;for(const x of all)if(String(x.id)!==String(old?.id)&&await verify(p,x.password_hash))throw Error('此密碼已使用，請更換');hashed=await hashPassword(p);}if(hashed&&await verify(username,hashed))throw Error('登入密碼不得與代理帳號相同');if(!old&&!hashed)throw Error('新增代理時請設定密碼');const enabled=b.enabled!==false;const client=await pool.connect();try{await client.query('BEGIN');const saved=old?(await client.query('UPDATE scarab_agents SET name=$1,password_hash=$2,permissions=$3,enabled=$4,version=version+1 WHERE id=$5 RETURNING id',[name,hashed,permissions,enabled,old.id])).rows[0]:(await client.query('INSERT INTO scarab_agents(name,role,parent_id,password_hash,permissions,enabled) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[name,role,parent,hashed,permissions,enabled])).rows[0];await client.query('UPDATE scarab_agents SET program_access=$1,program_links=$2,ref_slug=$3,login_username=$5 WHERE id=$4',[programAccess,links,slug,saved.id,username]);
if(b.nexus_access!==undefined){const before=await setOfficeAccess(client,saved.id,b.nexus_access);if(before!==b.nexus_access)await audit(client,a,'修改天眼使用權限',saved.id,{nexus_access:before},{nexus_access:b.nexus_access});}
await audit(client,a,old?'修改代理':'新增代理',saved.id,old?{name:old.name,permissions:old.permissions,enabled:old.enabled}:null,{name,role,parent,permissions,enabled,program_access:programAccess,program_links:links,login_username:username,passwordReset:!!b.password});await client.query('COMMIT');res.json({ok:true});}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}})));
 app.post('/api/admin/agent/member',require('express').json(),wrap(async(req,res)=>{const a=req.agentIdentity,b=req.body,pool=await db(),client=await pool.connect();try{await client.query('BEGIN');const old=b.id?(await client.query('SELECT * FROM tz_whitelist WHERE id=$1 FOR UPDATE',[b.id])).rows[0]:null;if(b.id&&(!old||!inScope(a,old)))throw Error('找不到會員');const op=b.op||'save';if(op==='assign'){if(!can(a,'assign'))throw Error('未開放調整歸屬');const ids=Array.isArray(b.ids)?b.ids:[b.id];if(!ids.length||ids.length>500)throw Error('一次請選擇 1～500 位會員');const agent=(await client.query("SELECT * FROM scarab_agents WHERE id=$1 AND role='agent' AND enabled=TRUE AND deleted_at IS NULL FOR UPDATE",[b.agent_id])).rows[0];if(!agent||a.role==='agent'||a.role==='office'&&String(agent.parent_id)!==String(a.id))throw Error('請選擇有權管理的代理');for(const id of ids){const w=(await client.query('SELECT * FROM tz_whitelist WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!w||!inScope(a,w))throw Error('包含無權操作的會員');await client.query('UPDATE tz_whitelist SET office_id=$1,agent_id=$2,updated_at=NOW() WHERE id=$3',[agent.parent_id,agent.id,id]);await audit(client,a,'調整會員歸屬',id,w,{office_id:agent.parent_id,agent_id:agent.id});}}else if(op==='sports'){
if(a.role!=='root'||!old||String(old.platform).toUpperCase()!=='TZ'||typeof b.enabled!=='boolean')throw Error('無權調整體育權限');
await client.query(SPORTS_ACCESS_SCHEMA);
const key=String(old.username).toLowerCase();
const prev=(await client.query('SELECT enabled FROM nexus_sports_access WHERE username=$1 FOR UPDATE',[key])).rows[0]?.enabled===true;
await client.query("INSERT INTO nexus_sports_access(username,enabled,updated_by) VALUES($1,$2,$3) ON CONFLICT(username) DO UPDATE SET enabled=EXCLUDED.enabled,updated_by=EXCLUDED.updated_by,updated_at=NOW()",[key,b.enabled,a.name]);
await audit(client,a,'修改會員體育開關',old.id,{sports_enabled:prev},{sports_enabled:b.enabled});
}else if(op==='programs'){
if(!old||!can(a,'toggle'))throw Error('未開放修改程式權限');const next=validateGrants(b.program_access),prior=grants(old.program_access,true);
const owner=old.agent_id?(await client.query('SELECT * FROM scarab_agents WHERE id=$1 FOR UPDATE',[old.agent_id])).rows[0]:null;const ownerOffice=owner?.parent_id?(await client.query('SELECT * FROM scarab_agents WHERE id=$1 FOR UPDATE',[owner.parent_id])).rows[0]:null;
for(const id of IDS)if(next[id]!==prior[id]&&a.role!=='root'&&(!programCan(a,id)||!owner||!owner.enabled||owner.deleted_at||!grants(owner.program_access)[id]||!ownerOffice?.enabled||ownerOffice.deleted_at||!grants(ownerOffice.program_access)[id]))throw Error('無權調整此程式');
await client.query('UPDATE tz_whitelist SET program_access=$1,updated_at=NOW() WHERE id=$2',[next,old.id]);await audit(client,a,'修改會員程式開關',old.id,{program_access:prior},{program_access:next});
}else if(op==='delete'){if(!old||!can(a,'deleteMembers'))throw Error('未開放刪除會員權限');if(String(b.confirm_username||'')!==String(old.username))throw Error('會員確認資料已變更，請重新開啟詳情');await audit(client,a,'刪除會員',old.id,old,{username:old.username,platform:old.platform,deleted:true});await client.query('DELETE FROM tz_whitelist WHERE id=$1',[old.id]);}else if(op==='toggle'){if(!old||!can(a,'toggle'))throw Error('未開放啟用／停用');await client.query('UPDATE tz_whitelist SET enabled=$1,updated_at=NOW() WHERE id=$2',[!old.enabled,old.id]);await audit(client,a,'切換會員授權',old.id,old,{enabled:!old.enabled});}else if(op==='extend'||op==='permanent'){if(!old||!can(a,op==='permanent'?'permanent':'extend'))throw Error('未開放此授權操作');const extendDays=Number(b.days||30);if(!Number.isInteger(extendDays)||extendDays<1||extendDays>3650)throw Error('授權天數不正確');await client.query(op==='permanent'?'UPDATE tz_whitelist SET expires_at=NULL,updated_at=NOW() WHERE id=$1':"UPDATE tz_whitelist SET expires_at=GREATEST(COALESCE(expires_at,NOW()),NOW())+($2::text||' days')::interval,updated_at=NOW() WHERE id=$1",op==='permanent'?[old.id]:[old.id,extendDays]);await audit(client,a,op==='permanent'?'設定永久':`延長${extendDays}天`,old.id,old,{op});}else if(op==='details'){
if(!old||!can(a,'assign'))throw Error('未開放修改會員資料');
let agent_id=old.agent_id,office_id=old.office_id;
if(b.agent_id&&String(b.agent_id)!==String(old.agent_id)){
 const ag=(await client.query("SELECT * FROM scarab_agents WHERE id=$1 AND role='agent' AND enabled=TRUE AND deleted_at IS NULL FOR UPDATE",[b.agent_id])).rows[0];
 if(!ag||a.role==='agent'||a.role==='office'&&String(ag.parent_id)!==String(a.id))throw Error('無權移轉到此代理');
 agent_id=ag.id;office_id=ag.parent_id;
}
const note=String(b.note??old.note??'').slice(0,255);
await client.query('UPDATE tz_whitelist SET office_id=$1,agent_id=$2,note=$3,updated_at=NOW() WHERE id=$4',[office_id,agent_id,note,old.id]);
await audit(client,a,'修改會員資料',old.id,{office_id:old.office_id,agent_id:old.agent_id,note:old.note},{office_id,agent_id,note});
}else if(op==='note'){if(!old||!can(a,'assign'))throw Error('未開放修改備註');const note=String(b.note||'').slice(0,255);await client.query('UPDATE tz_whitelist SET note=$1,updated_at=NOW() WHERE id=$2',[note,old.id]);await audit(client,a,'修改備註',old.id,{note:old.note},{note});}else if(op==='save'){if(!can(a,'create'))throw Error('未開放新增白名單');const username=String(b.username||'').trim(),platform=String(b.platform||'').toUpperCase(),days=Number(b.days),permanent=b.days==='permanent';if(!username||username.length>128||!['TZ','OFA'].includes(platform))throw Error('請確認平台及會員帳號');if(permanent&&!can(a,'permanent'))throw Error('未開放永久授權');if(!permanent&&(!Number.isInteger(days)||days<1||days>3650))throw Error('授權天數不正確');const agent=(await client.query("SELECT * FROM scarab_agents WHERE id=$1 AND role='agent' AND enabled=TRUE AND deleted_at IS NULL FOR UPDATE",[a.role==='agent'?a.id:b.agent_id])).rows[0];if(!agent||a.role==='office'&&String(agent.parent_id)!==String(a.id))throw Error('請選擇所屬代理');const programs=b.program_access===undefined?{'scarab-heart':true,'baccarat-helper':false,autobac:false}:validateGrants(b.program_access);
const ownerOffice=(await client.query('SELECT * FROM scarab_agents WHERE id=$1 FOR UPDATE',[agent.parent_id])).rows[0];for(const id of IDS)if(programs[id]&&a.role!=='root'&&(!programCan(a,id)||!grants(agent.program_access)[id]||!ownerOffice?.enabled||ownerOffice.deleted_at||!grants(ownerOffice.program_access)[id]))throw Error('未開放此程式');
const exists=(await client.query('SELECT id FROM tz_whitelist WHERE UPPER(platform)=$1 AND LOWER(username)=LOWER($2)',[platform,username])).rows[0];if(exists)throw Error('此平台帳號已建立，請搜尋原會員或聯繫總管理');const w=(await client.query("INSERT INTO tz_whitelist(username,platform,enabled,expires_at,note,office_id,agent_id,program_access) VALUES($1,$2,TRUE,CASE WHEN $3::integer IS NULL THEN NULL ELSE NOW()+($3::text||' days')::interval END,$4,$5,$6,$7) RETURNING id",[username,platform,permanent?null:days,String(b.note||'').slice(0,255),agent.parent_id,agent.id,programs])).rows[0];await audit(client,a,'新增會員',w.id,null,{username,platform,agent_id:agent.id,days:b.days});}else throw Error('不支援此操作');await client.query('COMMIT');res.json({ok:true});}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}));
 app.get('/api/admin/agent/audit',wrap(async(req,res)=>{if(req.agentIdentity.role!=='root')return res.status(403).json({error:'只有總管理可查看'});const pool=await db();res.json({rows:(await pool.query('SELECT * FROM scarab_admin_audit ORDER BY id DESC LIMIT 200')).rows});}));
 return {identity};
}
const {page}=require('./agent-admin-page');
module.exports={registerAgentAdmin,can,inScope,hashPassword,verify,PERMS,page};

