'use strict';
const {ensureProgramSchema}=require('./program-access.cjs');
const jobs=new WeakMap();
function validOfficeIds(ids){return Array.isArray(ids)&&ids.length<=500&&ids.every(id=>typeof id==='string'&&/^[1-9][0-9]{0,18}$/.test(id))}
async function ensureConfig(db){
 if(!jobs.has(db))jobs.set(db,(async()=>{await ensureProgramSchema(db);await db.query("CREATE TABLE IF NOT EXISTS nexus_config (key TEXT PRIMARY KEY,value JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())")})());
 try{await jobs.get(db)}catch(e){jobs.delete(db);throw e}
}
function idsFrom(row){const ids=row?.value?.officeIds;return validOfficeIds(ids)?[...new Set(ids)]:[]}
async function officePolicy(db){
 await ensureConfig(db);
 const read=async()=> (await db.query("SELECT value FROM nexus_config WHERE key='office_access'")).rows[0];
 let row=await read();
 if(!row){
  const initial=(await db.query("SELECT id::text AS id FROM scarab_agents WHERE role='office' AND name='三組部' AND enabled=TRUE AND deleted_at IS NULL")).rows.map(o=>o.id);
  if(initial.length)await db.query("INSERT INTO nexus_config(key,value) VALUES('office_access',$1::jsonb) ON CONFLICT(key) DO NOTHING",[JSON.stringify({officeIds:initial})]);
  row=await read();
 }
 return idsFrom(row);
}
// The caller initializes the schema/policy before BEGIN; this updates only one office
// inside the same transaction as its other settings.
async function setOfficeAccess(client,officeId,enabled){
 const id=String(officeId);
 if(!validOfficeIds([id])||typeof enabled!=='boolean')throw Error('天眼權限格式不正確');
 await client.query("INSERT INTO nexus_config(key,value) VALUES('office_access',$1::jsonb) ON CONFLICT(key) DO NOTHING",[JSON.stringify({officeIds:[]})]);
 const row=(await client.query("SELECT value FROM nexus_config WHERE key='office_access' FOR UPDATE")).rows[0];
 const ids=idsFrom(row);
 const before=ids.includes(id),next=enabled?[...new Set([...ids,id])]:ids.filter(x=>x!==id);
 if(!validOfficeIds(next))throw Error('天眼辦公室授權數量超過上限');
 if(before!==enabled)await client.query("UPDATE nexus_config SET value=$1::jsonb,updated_at=NOW() WHERE key='office_access'",[JSON.stringify({officeIds:next})]);
 return before;
}
module.exports={validOfficeIds,officePolicy,setOfficeAccess};
