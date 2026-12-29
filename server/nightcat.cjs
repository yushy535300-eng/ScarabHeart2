'use strict';
const {createHash,randomUUID}=require('node:crypto');
const brand='夜貓行館3.0';
const schema=`
CREATE TABLE IF NOT EXISTS nightcat_posts(
 id bigserial PRIMARY KEY, version integer NOT NULL DEFAULT 1,
 title text NOT NULL, body text NOT NULL, url text NOT NULL, label text NOT NULL, photo text NOT NULL,
 status text NOT NULL CHECK(status IN ('draft','queued','sending','failed','uncertain','sent')),
 digest text NOT NULL, target_generation bigint, scheduled_at timestamptz, due_at timestamptz,
 lease uuid, started_at timestamptz, attempts integer NOT NULL DEFAULT 0,
 sent_at timestamptz, message_id bigint, error text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS nightcat_due ON nightcat_posts(due_at,id) WHERE status='queued';
CREATE UNIQUE INDEX IF NOT EXISTS nightcat_active ON nightcat_posts(digest) WHERE status IN ('queued','sending');
CREATE TABLE IF NOT EXISTS nightcat_requests(
 request_id uuid PRIMARY KEY, post_id bigint, created_at timestamptz DEFAULT now()
);`;
const fields=`id::text AS id,version,title,body AS text,url,label,photo<>'' AS "hasPhoto",
 status,scheduled_at AS "scheduledAt",sent_at AS "sentAt",error`;
const problem=(status,userText)=>Object.assign(new Error(userText),{status,userText});
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function format(p){
 return '<b>'+brand+'</b>\n<b>'+escape(p.title)+'</b>\n\n'+escape(p.text)+
  (p.url?'\n\n<a href="'+escape(p.url)+'">'+escape(p.label)+'</a>':'');
}
function validate(input,now=Date.now()){
 const bad=msg=>{throw problem(400,msg)};
 if(!['publish','schedule','save'].includes(input?.action))bad('操作無效');
 const read=k=>{
  const value=input[k]??'';
  if(typeof value!=='string'||value.includes('\0'))bad('欄位格式有誤');
  return value.trim();
 };
 const title=read('title'),text=read('text'),url=read('url'),photo=read('photo'),label=read('label')||'查看詳情';
 if(!title||title.length>80||/[\r\n]/.test(title))bad('請填寫 80 字以內的單行標題');
 if(!text)bad('請填寫內文');
 if(label.length>30||/[\r\n]/.test(label))bad('連結文字限 30 字以內');
 if(url){
  let u;try{u=new URL(url)}catch{}
  if(!u||u.protocol!=='https:'||!/^https:\/\//i.test(url)||u.username||u.password||url.length>1024||/\s/.test(url))
   bad('請輸入完整的 HTTPS 連結');
 }
 if(photo){
  if(photo.length>1250000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo))bad('請重新選擇 JPG 圖片');
  const bytes=Buffer.from(photo.slice(23),'base64');
  if(bytes.length<4||bytes.readUInt16BE(bytes.length-2)!==0xffd9)bad('圖片資料不完整');
 }
 const len=brand.length+title.length+text.length+3+(url?label.length+2:0);
 if(len>(photo?1024:4096))bad('內容過長，含標題及連結文字最多 '+(photo?1024:4096)+' 字');
 let scheduledAt=null;
 if(input.action==='schedule'){
  const time=Date.parse(read('scheduledAt'));
  if(!Number.isFinite(time)||time<=now)bad('請選擇未來的發布時間');
  scheduledAt=new Date(time).toISOString();
 }else if(input.action==='publish')scheduledAt=new Date(now).toISOString();
 return {title,text,url,label,photo,scheduledAt};
}
function key(value){
 if(!/^[1-9][0-9]{0,17}$/.test(String(value)))throw problem(400,'貼文編號錯誤');
 return String(value);
}
async function target(db,unseal,lock=false){
 const {rows:[s]}=await db.query(`SELECT bot,group2_destination AS sealed,group2_generation AS generation
  FROM nexus_draw_telegram WHERE singleton AND destination IS NOT NULL`+(lock?' FOR SHARE':''));
 if(!s?.sealed)return null;
 const t=unseal(s.sealed,'recipient');
 if(!t?.channel||!t.token||!Number.isSafeInteger(t.chat)||t.chat>=0||t.title?.normalize('NFKC').replace(/\s/g,'')!==brand)return null;
 return {...t,bot:s.bot,generation:s.generation};
}
async function list(db,q,unseal){
 if(q.id!==undefined){
  const {rows:[post]}=await db.query('SELECT '+fields+',photo FROM nightcat_posts WHERE id=$1',[key(q.id)]);
  if(!post)throw problem(404,'找不到貼文');
  return {post};
 }
 const t=await target(db,unseal);
 const {rows}=await db.query('SELECT '+fields+' FROM nightcat_posts WHERE ($1::bigint IS NULL OR id<$1) ORDER BY id DESC LIMIT 41',[q.before?key(q.before):null]);
 return {ready:!!t,channel:t?.title||'',bot:t?.bot||'',posts:rows.slice(0,40),next:rows.length>40?rows[39].id:null};
}
async function write(db,input,unseal){
 const action=input?.action,id=input?.id?key(input.id):null;
 const stale=()=>problem(409,'貼文狀態已變更，請重新整理後再操作');
 if(id&&(!Number.isInteger(input.version)||input.version<1))throw stale();
 if(action==='delete'||action==='cancel'){
  if(!id)throw stale();
  const sql=action==='delete'?"DELETE FROM nightcat_posts WHERE status IN ('draft','failed')":
   "UPDATE nightcat_posts SET status='draft',version=version+1,due_at=NULL,scheduled_at=NULL,target_generation=NULL,error='' WHERE status='queued'";
  if(!(await db.query(sql+' AND id=$1 AND version=$2 RETURNING id',[id,input.version])).rows.length)throw stale();
  return {ok:true,id};
 }
 const p=validate(input);
 if(typeof input.requestId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.requestId))throw problem(400,'請重新開啟編輯器');
 const digest=createHash('sha256').update(format(p)).update('\0').update(p.photo).digest('hex');
 const client=await db.connect();
 try{
  await client.query('BEGIN');
  const claim=await client.query('INSERT INTO nightcat_requests(request_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING request_id',[input.requestId]);
  if(!claim.rows.length){
   const prev=await client.query('SELECT post_id FROM nightcat_requests WHERE request_id=$1',[input.requestId]);
   await client.query('COMMIT');
   return {ok:true,id:String(prev.rows[0].post_id)};
  }
  const queued=action!=='save';
  const t=queued?await target(client,unseal,true):null;
  if(queued&&!t)throw problem(409,'請先在抽獎通知的「群組 2／頻道」綁定夜貓行館3.0');
  if(queued&&(await client.query("SELECT 1 FROM nightcat_posts WHERE digest=$1 AND (status='uncertain' OR sent_at>now()-interval '10 minutes') LIMIT 1",[digest])).rows.length)
   throw problem(409,'相同貼文剛發布或送達狀態未確認，請先查看頻道');
  const values=[p.title,p.text,p.url,p.label,p.photo,digest,queued?'queued':'draft',p.scheduledAt,t?.generation??null];
  const result=id?await client.query(`UPDATE nightcat_posts SET title=$1,body=$2,url=$3,label=$4,photo=$5,digest=$6,
   status=$7,scheduled_at=$8,due_at=$8,target_generation=$9,version=version+1,error='',attempts=0,started_at=NULL
   WHERE id=$10 AND version=$11 AND status IN ('draft','failed') RETURNING id`,[...values,id,input.version]):
   await client.query(`INSERT INTO nightcat_posts(title,body,url,label,photo,digest,status,scheduled_at,due_at,target_generation)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) RETURNING id`,values);
  if(!result.rows.length)throw stale();
  const postId=String(result.rows[0].id);
  await client.query('UPDATE nightcat_requests SET post_id=$1 WHERE request_id=$2',[postId,input.requestId]);
  await client.query('COMMIT');
  return {ok:true,id:postId};
 }catch(e){
  await client.query('ROLLBACK').catch(()=>{});
  if(e.code==='23505')throw problem(409,'相同貼文已在排程中');
  throw e;
 }finally{client.release()}
}
async function transmit(t,p,fetchFn=fetch){
 const photo=!!p.photo;
 const method=photo?'sendPhoto':'sendMessage';
 const form=new FormData();
 form.set('chat_id',String(t.chat));form.set('parse_mode','HTML');
 form.set(photo?'caption':'text',format(p));
 if(photo)form.set('photo',new Blob([Buffer.from(p.photo.slice(23),'base64')],{type:'image/jpeg'}),'cover.jpg');
 else form.set('link_preview_options',JSON.stringify({is_disabled:true}));
 // A timeout after upload does not tell us whether Telegram accepted the post.
 const response=await fetchFn('https://api.telegram.org/bot'+t.token+'/'+method,
  {method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(25000)});
 const data=await response.json();
 if(response.ok&&data?.ok===true&&Number.isSafeInteger(data.result?.message_id))return data.result.message_id;
 if(data?.ok===false&&data.error_code===429){
  const delay=Math.max(5,Number(data.parameters?.retry_after)||30);
  throw Object.assign(problem(429,'Telegram 暫時限制發送頻率'),{retry:delay});
 }
 if(data?.ok===false&&data.error_code>=400&&data.error_code<500)
  throw problem(400,data.error_code===400?'Telegram 拒絕貼文，請檢查圖片、內容及頻道設定':'無法發文，請檢查機器人的頻道權限');
 throw Error('unconfirmed');
}
const unknown='未能確認送達，請先查看頻道，系統不會自動重送。';
async function runOne(db,unseal,send=transmit){
 const lease=randomUUID();
 const {rows:[post]}=await db.query(`UPDATE nightcat_posts SET status='sending',lease=$1,started_at=now(),
  attempts=attempts+1,version=version+1,error=''
  WHERE id=(SELECT id FROM nightcat_posts WHERE status='queued' AND due_at<=now()
    ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) AND status='queued'
  RETURNING id,title,body AS text,url,label,photo,attempts,target_generation`,[lease]);
 if(!post)return false;
 let status='failed',note='',messageId=null,retry=0;
 const t=await target(db,unseal);
 if(!t||String(t.generation)!==String(post.target_generation))note='頻道已變更或解除綁定，請檢查後重新排程。';
 else{
  try{
   messageId=await send(t,post);
   status='sent';
  }catch(e){
   if(e.retry&&post.attempts<5&&e.retry<=86400){
    status='queued';retry=Math.ceil(e.retry);note='發送頻率受限，將自動重試。';
   }else if(e.userText)note=e.userText;
   else{status='uncertain';note=unknown}
  }
 }
 await db.query(`UPDATE nightcat_posts SET status=$1,error=$2,message_id=$3,
  sent_at=CASE WHEN $1='sent' THEN now() END,lease=NULL,version=version+1,
  due_at=CASE WHEN $1='queued' THEN now()+$4::int*interval '1 second' END
  WHERE id=$5 AND lease=$6 AND status='sending'`,[status,note,messageId,retry,post.id,lease]);
 return true;
}
function install(app,{database,unseal,root}){
 const url='/api/admin/agent/nightcat';
 let ready,active=false,timer,lastSweep=0;
 async function connect(){
  const db=await database();
  if(!ready)ready=db.query(schema).catch(err=>{ready=null;throw err});
  await ready;return db;
 }
 function arm(delay){
  clearTimeout(timer);
  timer=setTimeout(tick,delay);timer.unref?.();
 }
 async function tick(){
  if(active)return;
  active=true;
  let delay=10000;
  try{
   const db=await connect();
   if(Date.now()-lastSweep>60000){
    await db.query("UPDATE nightcat_posts SET status='uncertain',lease=NULL,error=$1,version=version+1 WHERE status='sending' AND started_at<now()-interval '3 minutes'",[unknown]);
    lastSweep=Date.now();
   }
   if(await runOne(db,unseal))delay=3500;
  }catch{console.warn('[nightcat] worker unavailable');delay=20000}
  finally{active=false;arm(delay)}
 }
 const endpoint=async(req,res)=>{
  try{
   const db=await connect();
   if(req.method==='GET')return res.json(await list(db,req.query,unseal));
   const result=await write(db,req.body,unseal);
   if(req.body.action==='publish'&&!active)arm(100);
   return res.json(result);
  }catch(e){
   if(!e.userText)console.warn('[nightcat] request unavailable');
   return res.status(e.userText?e.status:503).json({error:e.userText||'發文服務暫時無法使用，請稍後查看紀錄。'});
  }
 };
 app.get(url,root,endpoint);
 app.post(url,root,require('express').json({limit:'1400kb'}),endpoint);
 arm(6500);
}
module.exports={install,validate,format,transmit,runOne,write,list,schema};
