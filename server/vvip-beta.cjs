'use strict';
// Both services use the existing TZ wallet and its immutable balance history.
const opensAt='2027-01-01T00:00:00+08:00';
const opening=Date.parse(opensAt);
const canUse=m=>!!(m?.token_hash&&m.id&&m.username&&(!('platform' in m)||m.platform==='TZ'));
const canDraw=(m,now=Date.now())=>canUse(m)&&(m.username==='dino0209'||now>=opening);
const fail=(code,status=409)=>Object.assign(new Error(code),{status,code});
function requireMember(m){if(!canUse(m))throw fail('login_required',403);return m}
const schema=`
CREATE TABLE IF NOT EXISTS nexus_jan27_wallet (
 username text PRIMARY KEY, balance integer NOT NULL DEFAULT 0 CHECK(balance>=0)
);
CREATE TABLE IF NOT EXISTS nexus_jan27_ledger (
 id bigserial PRIMARY KEY, username text NOT NULL REFERENCES nexus_jan27_wallet(username),
 request_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('grant','spin','task')), delta integer NOT NULL,
 balance integer NOT NULL CHECK(balance>=0), actor text NOT NULL, prize_id text, method text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(username,request_id)
);
ALTER TABLE nexus_jan27_ledger ADD COLUMN IF NOT EXISTS draw_id bigint REFERENCES nexus_draws(id);
CREATE UNIQUE INDEX IF NOT EXISTS nexus_jan27_draw_id ON nexus_jan27_ledger(draw_id) WHERE draw_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS nexus_jan27_history ON nexus_jan27_ledger(username,id DESC);
`;
const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{16,64}$/.test(id);
async function balance(c,username,lock=false){
 if(typeof username!=='string'||!username||username.length>128)throw fail('invalid_account',400);
 if(lock)await c.query('INSERT INTO nexus_jan27_wallet(username) VALUES($1) ON CONFLICT(username) DO NOTHING',[username]);
 const {rows:[row]}=await c.query('SELECT balance FROM nexus_jan27_wallet WHERE username=$1'+(lock?' FOR UPDATE':''),[username]);
 if(!row&&lock)throw fail('vvip_unavailable');
 return row?.balance??0;
}
async function post(c,username,key,kind,delta,actor,prize=null,expected){
 const current=await balance(c,username,true);
 const prev=(await c.query('SELECT * FROM nexus_jan27_ledger WHERE username=$1 AND request_id=$2',[username,key])).rows[0];
 if(prev){
  if(prev.kind!==kind||prev.delta!==delta||prev.actor!==actor)throw fail('grant_conflict');
  return {balance:current,row:prev,already:true};
 }
 if(expected!==undefined&&expected!==current)throw fail('diamond_stale');
 const next=current+delta;
 if(next<0)throw fail('diamond_insufficient');
 if(!Number.isSafeInteger(next)||next>2147483647)throw fail('points_overflow');
 if(typeof prize==='function')prize=await prize();
 const {rows:[row]}=await c.query(`INSERT INTO nexus_jan27_ledger(username,request_id,kind,delta,balance,actor,prize_id)
  VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[username,key,kind,delta,next,actor,prize]);
 await c.query('UPDATE nexus_jan27_wallet SET balance=$1 WHERE username=$2',[next,username]);
 return {balance:next,row,already:false};
}
async function grant(c,body,actor,recall=false){
 const {username,amount,requestId,expectedBalance}=body||{};
 if(!valid(requestId)||!Number.isSafeInteger(amount)||amount<1||amount>100000||
    !Number.isSafeInteger(expectedBalance)||expectedBalance<0)throw fail('diamond_invalid_grant',400);
 const delta=recall?-amount:amount;
 const x=await post(c,username,'grant:'+requestId,'grant',delta,actor,null,expectedBalance);
 if(!x.already)await c.query(`INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data)
  VALUES($1,$2,$3,$4,$5)`,[actor,recall?'回收鑽石':'派發鑽石',username,{balance:x.balance-delta},{delta,balance:x.balance,requestId}]);
 return {ok:true,already:x.already,balance:x.balance};
}
async function ledger(c,username){
 const {rows}=await c.query(`SELECT id::text,kind,delta,balance,actor,prize_id,method,created_at
  FROM nexus_jan27_ledger WHERE username=$1 ORDER BY nexus_jan27_ledger.id DESC LIMIT 100`,[username]);
 return {username,balance:await balance(c,username),records:rows};
}
module.exports={schema,opensAt,canUse,canDraw,requireMember,balance,post,grant,ledger,valid};
