'use strict';
const crypto=require('node:crypto');

// Only the paired private account can select a group. Neither destination is exposed to members.
const schema=`
CREATE TABLE IF NOT EXISTS nexus_draw_telegram(
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 generation bigint NOT NULL DEFAULT 1,
 active_since timestamptz, first_id bigint NOT NULL DEFAULT 0,
 destination text, bot text, pending text, pending_bot text, expires_at timestamptz,
 next_send_at timestamptz NOT NULL DEFAULT now(), failed boolean NOT NULL DEFAULT false
);
ALTER TABLE nexus_draw_telegram
 ADD COLUMN IF NOT EXISTS group_generation bigint NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS group_destination text,
 ADD COLUMN IF NOT EXISTS group_pending text,
 ADD COLUMN IF NOT EXISTS group_expires_at timestamptz,
 ADD COLUMN IF NOT EXISTS group_active_since timestamptz,
 ADD COLUMN IF NOT EXISTS group_first_id bigint NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS group_next_send_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN IF NOT EXISTS group_failed boolean NOT NULL DEFAULT false;

ALTER TABLE nexus_draw_telegram
 ADD COLUMN IF NOT EXISTS group2_generation bigint NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS group2_destination text,
 ADD COLUMN IF NOT EXISTS group2_pending text,
 ADD COLUMN IF NOT EXISTS group2_expires_at timestamptz,
 ADD COLUMN IF NOT EXISTS group2_active_since timestamptz,
 ADD COLUMN IF NOT EXISTS group2_first_id bigint NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS group2_next_send_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN IF NOT EXISTS group2_failed boolean NOT NULL DEFAULT false;
INSERT INTO nexus_draw_telegram(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexus_draw_telegram_queue(
 draw_id bigint PRIMARY KEY, generation bigint NOT NULL,
 sent_at timestamptz, retry_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0, lease text
);
CREATE INDEX IF NOT EXISTS nexus_draw_telegram_due
 ON nexus_draw_telegram_queue(generation,retry_at,draw_id) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS nexus_draw_telegram_group_queue(
 draw_id bigint PRIMARY KEY, generation bigint NOT NULL,
 sent_at timestamptz, retry_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0, lease text
);
CREATE INDEX IF NOT EXISTS nexus_draw_telegram_group_due
 ON nexus_draw_telegram_group_queue(generation,retry_at,draw_id) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS nexus_draw_telegram_group2_queue(
 draw_id bigint PRIMARY KEY, generation bigint NOT NULL,
 sent_at timestamptz, retry_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0, lease text
);
CREATE INDEX IF NOT EXISTS nexus_draw_telegram_group2_due
 ON nexus_draw_telegram_group2_queue(generation,retry_at,draw_id) WHERE sent_at IS NULL;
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
// HTML is limited to our own markup. Names and account strings are data.
const html=value=>plain(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function message(d,channel=false){
 const diamond=d.art==='vvip',loss=d.status==='not_won'||d.prize_id==='none';
 const type=diamond?'💎 鑽石轉盤':'🪙 NC 幣抽獎';
 const amount='NT$ '+Number(d.face_value).toLocaleString('en-US');
 const name=html(d.prize_name);
 const result=loss?'本次未中獎':d.art==='diamond1'?'💎 1 顆鑽石已入帳':!diamond?'🎉 '+amount+'  ·  '+name:
   /^vvip-\d+$/.test(d.prize_id)?'🎉 '+amount:'🎁 '+name+'\n等值 '+amount;
 const branch=d.office_name?html(d.office_name)+' ／ '+html(d.agent_name||(d.agent_id?'未分配':'直屬')):'未分配';
 const when=clock.format(new Date(d.created_at)).replaceAll('-','/');
 return ['<b>'+type+'   |   天眼 Nexus</b>',
  '<blockquote><b>'+result+'</b></blockquote>',
  ...(channel?[]:['會員　　<code>'+html(d.username)+'</code>','代理線　'+branch]),
  '消耗　　'+html(d.cost)+(diamond?' 顆鑽石':' NC 幣'),
  '', '<i>'+when+' 台灣時間</i>'+(channel?'':'  ·  <code>#'+html(d.draw_id)+'</code>')].join('\n');
}

// Both channels use the same committed draws. Separate leases, retries and
// throttles ensure an unavailable group cannot pause or duplicate private sends.
async function enqueueGroup(db,full,slot){
 const col=slot===2?'group2_':'group_';
 return db.query(`INSERT INTO nexus_draw_telegram_${col}queue(draw_id,generation)
  SELECT q.draw_id,t.${col}generation FROM nexus_draw_telegram t
  JOIN nexus_draw_telegram_queue q ON q.generation=t.generation AND q.draw_id>t.${col}first_id
  JOIN nexus_draws d ON d.id=q.draw_id AND d.created_at>=t.${col}active_since
  WHERE t.singleton AND t.destination IS NOT NULL AND t.${col}destination IS NOT NULL
    AND ($1::boolean OR q.draw_id>COALESCE((SELECT max(draw_id)-128 FROM nexus_draw_telegram_${col}queue),0))
    AND NOT EXISTS(SELECT 1 FROM nexus_draw_telegram_${col}queue g WHERE g.draw_id=q.draw_id)
  ORDER BY q.draw_id LIMIT 250 ON CONFLICT DO NOTHING`,[full]);
}

// Claim one row before contacting Telegram. A second worker cannot send the
// same row during the lease. No connection or draw lock is held across HTTP.
async function deliver(db,send=sendMessage,group=false){
 // Column and table names come solely from this internal channel switch.
 const col=group===2?'group2_':group?'group_':'';
 const queue='nexus_draw_telegram_'+col+'queue',interval=group?3150:1100;
 const lease=crypto.randomUUID();
 const row=(await db.query(`WITH item AS (
   SELECT q.draw_id,q.generation FROM ${queue} q JOIN nexus_draw_telegram t ON t.${col}generation=q.generation
    WHERE t.singleton AND t.${col}destination IS NOT NULL AND t.${col}next_send_at<=now()
    AND q.sent_at IS NULL AND q.retry_at<=now()
    ORDER BY q.retry_at,q.draw_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
  ), throttle AS (
   UPDATE nexus_draw_telegram t SET ${col}next_send_at=now()+interval '${interval} milliseconds'
   FROM item WHERE t.singleton AND t.${col}generation=item.generation AND t.${col}next_send_at<=now()
   RETURNING t.${col}destination AS destination,t.${col}generation AS generation,item.draw_id
  ), reserved AS (
   UPDATE ${queue} q SET lease=$1,attempts=q.attempts+1,retry_at=now()+interval '45 seconds'
   FROM throttle t WHERE q.draw_id=t.draw_id AND q.sent_at IS NULL
    RETURNING q.draw_id,q.generation,q.attempts,t.destination
  )
  SELECT q.*,d.prize_id,d.prize_name,d.art,d.status,d.face_value,d.cost,d.created_at,m.username,line.office_name,line.agent_name,line.agent_id
  FROM reserved q JOIN nexus_draws d ON d.id=q.draw_id JOIN nexus_members m ON m.id=d.member_id
  LEFT JOIN LATERAL (
    SELECT o.name AS office_name,g.name AS agent_name,w.agent_id
    FROM tz_whitelist w LEFT JOIN scarab_agents o ON o.id=w.office_id
    LEFT JOIN scarab_agents g ON g.id=w.agent_id
    WHERE upper(w.platform)='TZ' AND lower(w.username)=lower(m.username)
    ORDER BY w.id DESC LIMIT 1
  ) line ON true`,[lease])).rows[0];
 if(!row)return false;
 try{await send(row.destination,message(row,group===2&&unseal(row.destination,'recipient').channel===true))}
 catch(err){
  const delay=Math.min(86400,Math.max(Number(err?.retryAfter)||0,Math.min(900,2**Math.min(10,row.attempts))));
  await db.query(`WITH released AS (
    UPDATE ${queue} SET lease=NULL,retry_at=now()+$3::int*interval '1 second'
     WHERE draw_id=$1 AND lease=$2 RETURNING generation)
   UPDATE nexus_draw_telegram t SET ${col}failed=true,${col}next_send_at=now()+$3::int*interval '1 second'
    FROM released WHERE t.${col}generation=released.generation`,[row.draw_id,lease,delay]);
  return false;
 }
 await db.query(`WITH sent AS (
   UPDATE ${queue} SET sent_at=now(),lease=NULL WHERE draw_id=$1 AND lease=$2 RETURNING generation)
  UPDATE nexus_draw_telegram t SET ${col}failed=false FROM sent WHERE t.${col}generation=sent.generation AND t.${col}failed`,[row.draw_id,lease]);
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
 return botApi(token,'sendMessage',{chat_id:chat,text,parse_mode:'HTML',link_preview_options:{is_disabled:true},protect_content:true});
}
const resetGroup=col=>`${col}generation=${col}generation+1,${col}destination=NULL,${col}failed=false,
 ${col}pending=NULL,${col}expires_at=NULL,${col}active_since=NULL,${col}first_id=0`;
const clearGroup=resetGroup('group_')+','+resetGroup('group2_');
const groupExpired=()=>problem(409,'群組綁定已失效，請重新開始綁定群組。');
const isGroup=chat=>['group','supergroup'].includes(chat?.type)&&Number.isSafeInteger(chat.id)&&chat.id<0;
async function checkChannel(token,chat,botId,owner){
 const member=await botApi(token,'getChatMember',{chat_id:chat,user_id:botId});
 if(member?.user?.id!==botId||member.status!=='administrator'||member.can_post_messages!==true)
  throw problem(409,'請將私訊通知機器人設為頻道管理員並允許發布訊息。');
 const admin=await botApi(token,'getChatMember',{chat_id:chat,user_id:owner});
 if(admin?.user?.id!==owner||!(admin.status==='creator'||(admin.status==='administrator'&&admin.can_post_messages===true)))
  throw problem(409,'綁定私訊的帳號須為頻道擁有者或可發文的管理員。');
}
async function groupSettings(db,body){
 const action=body.action;
 if(body.slot!==undefined&&![1,2].includes(body.slot))throw problem(400,'群組編號錯誤');
 const col=body.slot===2?'group2_':'group_',other=body.slot===2?'group_':'group2_';
 if(action==='group-disable'){
  await db.query(`UPDATE nexus_draw_telegram SET ${resetGroup(col)} WHERE singleton`);
  return {ok:true};
 }
 const s=(await db.query(`SELECT destination,bot,generation,${other}destination AS sibling,
   CASE WHEN ${col}expires_at>now() THEN ${col}pending END AS pairing
   FROM nexus_draw_telegram WHERE singleton AND destination IS NOT NULL`)).rows[0];
 if(!s)throw problem(409,'請先綁定 Telegram 私訊。');
 const {token,chat:owner}=unseal(s.destination,'recipient');
 if(action==='group-start'){
  const me=await botApi(token,'getMe');
  const channel=body.slot===2&&body.channel===true;
  if(channel)await botApi(token,'getUpdates',{timeout:0,limit:1,allowed_updates:['message','channel_post']});
  if(!channel&&me.can_join_groups===false)throw problem(409,'請到 @BotFather 輸入 /setjoingroups，選取這個機器人並按 Enable。');
  if(!me.is_bot||!Number.isSafeInteger(me.id)||!/^\w{5,32}$/.test(me.username||'')||me.username.toLowerCase()!==s.bot.toLowerCase())throw problem(409,'機器人資料已變更，請重新綁定私訊。');
  const code=crypto.randomBytes(24).toString('base64url');
  const pending=seal({code,channel,bot:me.username,botId:me.id},'group-pairing');
  const start=await db.query(`UPDATE nexus_draw_telegram SET ${col}pending=$1,${col}expires_at=now()+interval '10 minutes'
    WHERE singleton AND generation=$2 AND destination IS NOT NULL`,[pending,s.generation]);
  if(!start.rowCount)throw groupExpired();
  return {ok:true,channel,url:'https://t.me/'+me.username+'?startgroup='+code,command:'/bind@'+me.username+' '+code};
 }
 if(!s.pairing)throw groupExpired();
 const pending=unseal(s.pairing,'group-pairing');
 const channel=body.slot===2&&pending.channel===true;
 if(action==='group-preview'){
  const {code,bot}=pending;
  // A group command is visible to others. Only the paired private account
  // may issue it. A separate, private proof is needed to confirm the title.
  const updates=await botApi(token,'getUpdates',{offset:-100,timeout:0,limit:100,allowed_updates:['message','channel_post']});
  const hits=new Map();
  for(const update of updates){
   const m=channel?update.channel_post:update.message;
   if(channel){
    if(m?.chat?.type!=='channel'||!Number.isSafeInteger(m.chat.id)||m.chat.id>=0||
       m.forward_origin||m.via_bot||m.text!=='/bind@'+bot+' '+code)continue;
    hits.set(m.chat.id,m.chat);
    continue;
   }
   if(!isGroup(m?.chat)||m.from?.id!==owner||m.from.is_bot||m.sender_chat||m.forward_origin||m.via_bot)continue;
   const parts=(m.text||'').trim().split(/\s+/);
   if(parts.length!==2||parts[1]!==code||!['/start@'+bot,'/bind@'+bot].some(c=>c.toLowerCase()===parts[0].toLowerCase()))continue;
   hits.set(m.chat.id,m.chat);
  }
  if(channel&&hits.size!==1)throw problem(409,hits.size?'偵測到多個頻道，請重新綁定。':'尚未收到頻道貼文。請先將私訊機器人設為頻道管理員，再直接發布最新指令，請勿轉傳。');
  if(hits.size===0)throw problem(409,'還沒收到群組指令。請用綁定私訊的同一個帳號，在群組中貼上指令，並以個人身分送出。');
  if(hits.size!==1)throw problem(409,'收到多個群組的指令，請重新開始並只選一個群組。');
  const chat=[...hits.values()][0];
  if(channel)await checkChannel(token,chat.id,pending.botId,owner);
  const title=plain(chat.title||'').trim();
  if(!title)throw problem(409,'無法辨識群組名稱，請重新選擇群組。');
  const proof=crypto.randomBytes(24).toString('base64url');
  const next=seal({code,channel,bot,botId:pending.botId,chat:chat.id,title,proof},'group-pairing');
  const r=await db.query(`UPDATE nexus_draw_telegram SET ${col}pending=$1
   WHERE singleton AND ${col}pending=$2 AND ${col}expires_at>now() AND generation=$3`,[next,s.pairing,s.generation]);
  if(!r.rowCount)throw groupExpired();
  return {ok:true,title,proof};
 }
 if(action!=='group-confirm'||!pending.proof||body.proof!==pending.proof)throw groupExpired();
 const [info,member]=await Promise.all([
  botApi(token,'getChat',{chat_id:pending.chat}),
  channel?checkChannel(token,pending.chat,pending.botId,owner):botApi(token,'getChatMember',{chat_id:pending.chat,user_id:pending.botId})
 ]);
 if((channel?info?.type!=='channel':!isGroup(info))||info.id!==pending.chat||plain(info.title||'').trim()!==pending.title)
  throw problem(409,'名稱或身分已變更，請重新綁定。');
 if(!channel){
 const canSend=member?.status==='administrator'||
  (member?.status==='member'&&info.permissions?.can_send_messages!==false)||
  (member?.status==='restricted'&&member.is_member&&member.can_send_messages);
 if(member?.user?.id!==pending.botId||!canSend)
  throw problem(409,'請確認機器人已加入群組，並開啟在群組傳送訊息的權限。');
 }
 if(s.sibling&&unseal(s.sibling,'recipient').chat===pending.chat)
  throw problem(409,'這個群組已綁定，請選擇另一個群組。');
 const destination=seal({token,channel,chat:pending.chat,title:pending.title},'recipient');
 const r=await db.query(`UPDATE nexus_draw_telegram SET ${col}generation=${col}generation+1,
  ${col}destination=$1,${col}active_since=clock_timestamp(),${col}first_id=COALESCE((SELECT max(id) FROM nexus_draws),0),
  ${col}next_send_at=now(),${col}pending=NULL,${col}expires_at=NULL,${col}failed=false
  WHERE singleton AND ${other}destination IS NOT DISTINCT FROM $4::text AND generation=$2 AND ${col}pending=$3 AND ${col}expires_at>now() AND destination IS NOT NULL`,
  [destination,s.generation,s.pairing,s.sibling??null]);
 if(!r.rowCount)throw groupExpired();
 return {ok:true};
}
async function state(db){
 const {rows:[s]}=await db.query(`SELECT destination IS NOT NULL AS enabled,COALESCE(bot,'') AS bot,failed,
   (pending IS NOT NULL AND expires_at>now()) AS pending,
   group2_destination AS second,group2_failed AS "group2Failed",group_destination AS recipient,group_failed AS "groupFailed",
   CASE WHEN expires_at>now() THEN pending_bot ELSE '' END AS "pendingBot"
   FROM nexus_draw_telegram WHERE singleton`);
 const {recipient,second,...status}=s;
 const target=second?unseal(second,'recipient'):null;
 return {...status,group2Channel:target?.channel===true,group2Enabled:!!second,group2Title:target?.title||'',groupEnabled:!!recipient,groupTitle:recipient?unseal(recipient,'recipient').title:''};
}
async function configure(db,body){
 const action=body?.action;
 if(['group-start','group-preview','group-confirm','group-disable'].includes(action))return groupSettings(db,body);
 if(action==='disable'){
  await db.query(`UPDATE nexus_draw_telegram SET ${clearGroup},active_since=NULL,destination=NULL,bot=NULL,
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
 const updates=await botApi(token,'getUpdates',{timeout:0,limit:100,allowed_updates:['message','channel_post']});
 const hits=updates.filter(({message:m})=>m?.text==='/start '+code&&m.chat?.type==='private'&&
   Number.isSafeInteger(m.chat.id)&&m.chat.id>0&&m.chat.id===m.from?.id&&!m.from?.is_bot);
 const users=new Set(hits.map(u=>u.message.chat.id));
 if(!users.size)throw problem(409,'還沒收到啟動訊息。請用綁定連結開啟 Telegram，按下「開始」後再確認。');
 if(users.size!==1)throw problem(409,'有多位使用者開啟此連結，請重新綁定並自行操作。');
 const destination=seal({token,chat:hits[0].message.chat.id},'recipient');
 const result=await db.query(`UPDATE nexus_draw_telegram SET ${clearGroup},generation=generation+1,destination=$1,bot=pending_bot,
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
     expires_at<=now() AS expired,group_destination IS NOT NULL AS grouped,
     group2_destination IS NOT NULL AS grouped2,group2_expires_at<=now() AS expired2,group_expires_at<=now() AS group_expired FROM nexus_draw_telegram WHERE singleton`)).rows[0];
   if(row?.expired)await db.query('UPDATE nexus_draw_telegram SET pending=NULL,pending_bot=NULL,expires_at=NULL WHERE singleton AND expires_at<=now()');
   if(row?.group_expired)await db.query('UPDATE nexus_draw_telegram SET group_pending=NULL,group_expires_at=NULL WHERE singleton AND group_expires_at<=now()');
   if(row?.expired2)await db.query('UPDATE nexus_draw_telegram SET group2_pending=NULL,group2_expires_at=NULL WHERE singleton AND group2_expires_at<=now()');
   if(row?.enabled){
    const full=Date.now()>=fullScanAt;
    const n=await enqueue(db,full);
    if(n===250)fullScanAt=0;
    else if(full)fullScanAt=Date.now()+60000;
    const groupTick=async(slot,enabled)=>{
     if(!enabled)return;
     const g=await enqueueGroup(db,full,slot);
     if(g.rowCount===250)fullScanAt=0;
     await deliver(db,sendMessage,slot);
    };
    const [direct,group,second]=await Promise.allSettled([deliver(db),groupTick(1,row.grouped),groupTick(2,row.grouped2)]);
    if(group.status==='rejected'||second.status==='rejected')console.warn('[nexus] draw group notification will retry');
    if(direct.status==='rejected')throw direct.reason;
    delay=direct.value||row.grouped||row.grouped2?1120:2300;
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
 require('./nightcat.cjs').install(app,{database,unseal,root});
 schedule(4000);
}
module.exports={install,schema,enqueue,deliver,configure,state};
