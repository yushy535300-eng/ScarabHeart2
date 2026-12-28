'use strict';
const crypto=require('node:crypto');

// One private recipient per site. No notification settings are exposed to member sessions.
const schema=`
CREATE TABLE IF NOT EXISTS nexus_draw_telegram(
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 generation bigint NOT NULL DEFAULT 1,
 active_since timestamptz, first_id bigint NOT NULL DEFAULT 0,
 destination text, bot text, pending text, pending_bot text, expires_at timestamptz,
 next_send_at timestamptz NOT NULL DEFAULT now(), failed boolean NOT NULL DEFAULT false
);
INSERT INTO nexus_draw_telegram(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexus_draw_telegram_queue(
 draw_id bigint PRIMARY KEY, generation bigint NOT NULL,
 sent_at timestamptz, retry_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0, lease text
);
CREATE INDEX IF NOT EXISTS nexus_draw_telegram_due
 ON nexus_draw_telegram_queue(generation,retry_at,draw_id) WHERE sent_at IS NULL;
`;

// Read committed draws only. A late claim can give an old prize a new draw id;
// its original time and lack of a spin-time weight snapshot exclude it here.
// A frequent bounded scan handles active accounts. Periodic full passes catch
// delayed commits and recovery from service downtime, without replaying old IDs.
async function enqueue(db,full=true){
 const r=await db.query(`INSERT INTO nexus_draw_telegram_queue(draw_id,generation)
  SELECT d.id,t.generation FROM nexus_draw_telegram t
  JOIN nexus_draws d ON d.id>t.first_id AND d.created_at>=t.active_since
  WHERE t.singleton AND t.destination IS NOT NULL
   AND ($1::boolean OR d.id>COALESCE((SELECT max(draw_id)-128 FROM nexus_draw_telegram_queue),0))
   AND NOT EXISTS (SELECT 1 FROM nexus_draw_telegram_queue q WHERE q.draw_id=d.id)
   AND ( (d.art='vvip' AND d.weights_snapshot IS NOT NULL AND EXISTS (
    SELECT 1 FROM nexus_jan27_ledger j JOIN nexus_members m ON m.id=d.member_id AND m.username=j.username
     WHERE j.draw_id=d.id AND j.kind='spin'
     AND j.delta=-d.cost AND j.prize_id=d.prize_id AND j.created_at>=t.active_since))
    OR (d.art<>'vvip' AND EXISTS (
    SELECT 1 FROM nexus_ledger l WHERE l.member_id=d.member_id AND l.event_key='draw:'||d.request_id AND l.delta=-d.cost)))
  ORDER BY d.id LIMIT 250 ON CONFLICT DO NOTHING`,[full]);
 return r.rowCount;
}

const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const plain=value=>String(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,128);
function message(d){
 const diamond=d.art==='vvip',loss=d.status==='not_won'||d.prize_id==='none';
 const type=diamond?'💎 鑽石轉盤':'🪙 NC 幣抽獎';
 const result=loss?'未中獎':diamond&&/^vvip-\d+$/.test(d.prize_id)?plain(d.prize_name)+' 點':
   plain(d.prize_name)+(!diamond&&Number(d.face_value)>0?' · '+Number(d.face_value).toLocaleString('en-US')+' 元':'');
 return ['天眼 Nexus｜'+type,'會員　'+plain(d.username),
  '消耗　'+d.cost+(diamond?' 顆鑽石':' NC 幣'),'結果　'+result,
  '台灣時間　'+clock.format(new Date(d.created_at)),'抽獎編號　#'+d.draw_id].join('\n');
}

// Claim one row before contacting Telegram. A second worker cannot send the
// same row during the lease. No connection or draw lock is held across HTTP.
async function deliver(db,send=sendMessage){
 const lease=crypto.randomUUID();
 const row=(await db.query(`WITH item AS (
   SELECT q.draw_id,q.generation FROM nexus_draw_telegram_queue q JOIN nexus_draw_telegram t USING(generation)
    WHERE t.singleton AND t.destination IS NOT NULL AND t.next_send_at<=now()
    AND q.sent_at IS NULL AND q.retry_at<=now()
    ORDER BY q.retry_at,q.draw_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
  ), throttle AS (
   UPDATE nexus_draw_telegram t SET next_send_at=now()+interval '1100 milliseconds'
   FROM item WHERE t.singleton AND t.generation=item.generation AND t.next_send_at<=now()
   RETURNING t.destination,t.generation,item.draw_id
  ), reserved AS (
   UPDATE nexus_draw_telegram_queue q SET lease=$1,attempts=q.attempts+1,retry_at=now()+interval '45 seconds'
   FROM throttle t WHERE q.draw_id=t.draw_id AND q.sent_at IS NULL
    RETURNING q.draw_id,q.generation,q.attempts,t.destination
  )
  SELECT q.*,d.prize_id,d.prize_name,d.art,d.status,d.face_value,d.cost,d.created_at,m.username
  FROM reserved q JOIN nexus_draws d ON d.id=q.draw_id JOIN nexus_members m ON m.id=d.member_id`,[lease])).rows[0];
 if(!row)return false;
 try{await send(row.destination,message(row))}
 catch(err){
  const delay=Math.min(86400,Math.max(Number(err?.retryAfter)||0,Math.min(900,2**Math.min(10,row.attempts))));
  await db.query(`WITH released AS (
    UPDATE nexus_draw_telegram_queue SET lease=NULL,retry_at=now()+$3::int*interval '1 second'
     WHERE draw_id=$1 AND lease=$2 RETURNING generation)
   UPDATE nexus_draw_telegram t SET failed=true,next_send_at=now()+$3::int*interval '1 second'
    FROM released WHERE t.generation=released.generation`,[row.draw_id,lease,delay]);
  return false;
 }
 await db.query(`WITH sent AS (
   UPDATE nexus_draw_telegram_queue SET sent_at=now(),lease=NULL WHERE draw_id=$1 AND lease=$2 RETURNING generation)
  UPDATE nexus_draw_telegram t SET failed=false FROM sent WHERE t.generation=sent.generation AND t.failed`,[row.draw_id,lease]);
 return true;
}

function key(){
 // Domain-separated key from the server's existing protected secret.
 return crypto.hkdfSync('sha256',require('./agent-totp').encryptionKey(),Buffer.alloc(0),'nexus-draw-telegram-v1',32);
}
function seal(value,context){
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(),iv);
 c.setAAD(Buffer.from(context));
 const ct=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),ct]).toString('base64url');
}
function unseal(value,context){
 const data=Buffer.from(value,'base64url');
 const c=crypto.createDecipheriv('aes-256-gcm',key(),data.subarray(0,12));
 c.setAAD(Buffer.from(context));
 c.setAuthTag(data.subarray(12,28));
 return JSON.parse(Buffer.concat([c.update(data.subarray(28)),c.final()]).toString('utf8'));
}
function problem(status,userText,delay){
 return Object.assign(new Error('draw telegram'),{status,userText,retryAfter:delay});
}
async function botApi(token,method,body={}){
 let json;
 try{
  const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)
  });
  json=await r.json();
 }catch{throw problem(503,'Telegram 連線暫時失敗，請稍後重試。')}
 if(json?.ok===true)return json.result;
 const code=json?.error_code;
 if(code===401||code===404)throw problem(400,'請確認 Bot Token 是否正確。',300);
 if(code===429)throw problem(429,'操作太頻繁，請稍後再試。',json?.parameters?.retry_after||30);
 if(code===409)throw problem(409,'這個機器人已由其他服務使用，請建立專用機器人。');
 throw problem(502,'Telegram 暫時無法處理，請確認機器人設定。',code===403?300:10);
}
async function sendMessage(destination,text){
 const {token,chat}=unseal(destination,'recipient');
 return botApi(token,'sendMessage',{chat_id:chat,text,link_preview_options:{is_disabled:true},protect_content:true});
}
async function state(db){
 const {rows:[s]}=await db.query(`SELECT destination IS NOT NULL AS enabled,COALESCE(bot,'') AS bot,failed,
   (pending IS NOT NULL AND expires_at>now()) AS pending,
   CASE WHEN expires_at>now() THEN pending_bot ELSE '' END AS "pendingBot"
   FROM nexus_draw_telegram WHERE singleton`);
 return s;
}
async function configure(db,body){
 const action=body?.action;
 if(action==='disable'){
  await db.query(`UPDATE nexus_draw_telegram SET active_since=NULL,destination=NULL,bot=NULL,
   pending=NULL,pending_bot=NULL,expires_at=NULL,failed=false,generation=generation+1 WHERE singleton`);
  return {ok:true};
 }
 if(action==='start'){
  const token=typeof body.token==='string'?body.token.trim():'';
  if(!/^[0-9]{5,16}:[a-zA-Z0-9_-]{24,96}$/.test(token))throw problem(400,'Bot Token 格式有誤，請從 BotFather 重新複製。');
  const bot=await botApi(token,'getMe');
  if(!bot?.is_bot||!/^\w{5,32}$/.test(bot.username||''))throw problem(400,'請提供有效的 Telegram 機器人。');
  const info=await botApi(token,'getWebhookInfo');
  if(info?.url)throw problem(409,'這個機器人已串接其他服務，請用 BotFather 建立專用機器人。');
  const code=crypto.randomBytes(24).toString('base64url');
  const pending=seal({token,code},'pairing');
  await db.query(`UPDATE nexus_draw_telegram SET pending=$1,pending_bot=$2,expires_at=now()+interval '10 minutes' WHERE singleton`,[pending,bot.username]);
  return {ok:true,url:'https://t.me/'+bot.username+'?start='+code};
 }
 if(action!=='confirm')throw problem(400,'請確認操作。');
 const s=(await db.query('SELECT pending,pending_bot FROM nexus_draw_telegram WHERE singleton AND pending IS NOT NULL AND expires_at>now()')).rows[0];
 if(!s)throw problem(409,'綁定連結已逾時，請重新開始綁定。');
 const {token,code}=unseal(s.pending,'pairing');
 const updates=await botApi(token,'getUpdates',{timeout:0,limit:100,allowed_updates:['message']});
 const hits=updates.filter(({message:m})=>m?.text==='/start '+code&&m.chat?.type==='private'&&
   Number.isSafeInteger(m.chat.id)&&m.chat.id>0&&m.chat.id===m.from?.id&&!m.from?.is_bot);
 const users=new Set(hits.map(u=>u.message.chat.id));
 if(!users.size)throw problem(409,'還沒收到啟動訊息。請用綁定連結開啟 Telegram，按下「開始」後再確認。');
 if(users.size!==1)throw problem(409,'有多位使用者開啟此連結，請重新綁定並自行操作。');
 const destination=seal({token,chat:hits[0].message.chat.id},'recipient');
 const result=await db.query(`UPDATE nexus_draw_telegram SET generation=generation+1,destination=$1,bot=pending_bot,
   active_since=clock_timestamp(),first_id=COALESCE((SELECT max(id) FROM nexus_draws),0),next_send_at=now(),
   pending=NULL,pending_bot=NULL,expires_at=NULL,failed=false
   WHERE singleton AND pending=$2 AND expires_at>now()`,[destination,s.pending]);
 if(result.rowCount!==1)throw problem(409,'綁定連結已失效，請重新確認。');
 // Only a freshly paired dedicated bot is acknowledged. Leave later updates untouched.
 const last=Math.max(...hits.map(u=>u.update_id));
 if(Number.isSafeInteger(last))void botApi(token,'getUpdates',{offset:last+1,limit:1,timeout:0}).catch(()=>{});
 return {ok:true};
}

function install(app,{getPool,json}){
 const url='/api/admin/agent/draw-telegram';
 let ready,fullScanAt=0,timer,running=false,wakeRequested=false;
 async function database(){
  const db=getPool();
  if(!db)throw problem(503,'資料庫尚未就緒，請稍後再試。');
  if(!ready)ready=db.query(schema).catch(e=>{ready=null;throw e});
  await ready;return db;
 }
 function schedule(ms){
  clearTimeout(timer);timer=setTimeout(tick,ms);timer.unref?.();
 }
 async function tick(){
  if(running){wakeRequested=true;return}
  running=true;let delay=30000;
  try{
   const db=await database();
   const row=(await db.query(`SELECT destination IS NOT NULL AS enabled,
     expires_at<=now() AS expired FROM nexus_draw_telegram WHERE singleton`)).rows[0];
   if(row?.expired)await db.query('UPDATE nexus_draw_telegram SET pending=NULL,pending_bot=NULL,expires_at=NULL WHERE singleton AND expires_at<=now()');
   if(row?.enabled){
    const full=Date.now()>=fullScanAt;
    const n=await enqueue(db,full);
    if(n===250)fullScanAt=0;
    else if(full)fullScanAt=Date.now()+60000;
    delay=(await deliver(db))?1120:2300;
   }
  }catch{
   console.warn('[nexus] draw notification worker will retry');
   delay=10000;
  }finally{
   running=false;schedule(wakeRequested?100:delay);wakeRequested=false;
  }
 }
 const root=(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(req.agentIdentity?.role!=='root')return res.status(403).json({error:'僅限最高管理員設定抽獎通知。'});
  if(req.method==='POST'&&(!req.is('application/json')||req.get('sec-fetch-site')==='cross-site'))
   return res.status(403).json({error:'請從後台設定抽獎通知。'});
  return next();
 };
 const handle=write=>async(req,res)=>{
  try{
   const db=await database();
   const value=write?await configure(db,req.body):await state(db);
   if(write){fullScanAt=0;schedule(100)}
   res.json(value);
  }catch(e){
   res.status(e.userText?e.status:503).json({error:e.userText||'抽獎通知服務暫時無法使用，請稍後重試。'});
  }
 };
 app.get(url,root,handle(false));
 app.post(url,root,json,handle(true));
 schedule(4000);
}
module.exports={install,schema,enqueue,deliver,configure,state};
