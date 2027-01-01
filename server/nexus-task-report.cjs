'use strict';
const {createHmac}=require('node:crypto');

const pageSize=100;
const taskKinds=['all','day','week','forum'];

// scopeSql already includes the authenticated agent, office filters and literal account search.
// Use the posted ledger delta, never the current reward setting or an approval alone.
function taskSql(scopeSql,parameterCount){
 const kind='$'+(parameterCount+1),offset='$'+(parameterCount+2);
 return `${scopeSql}, activity AS (
   SELECT t.id,t.member_id,t.period_kind,t.period_start::text AS period_start,
          t.threshold,t.nc,t.created_at AS observed_at
   FROM nexus_turnover_claims t WHERE ${kind}='all' OR t.period_kind=${kind}
   UNION ALL
   SELECT l.id,l.member_id,'forum',substr(l.event_key,7),NULL,l.delta,l.created_at
   FROM nexus_ledger l WHERE ${kind} IN ('all','forum') AND l.delta>0
     AND l.event_key ~ '^forum:[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 )
 SELECT s.username,s.office_name,s.agent_name,a.id,a.period_kind,a.period_start,
        a.threshold,a.nc,a.observed_at
 FROM scoped s JOIN activity a ON a.member_id=s.mid
 ORDER BY a.observed_at DESC,a.period_kind,a.id DESC LIMIT ${pageSize+1} OFFSET ${offset}`;
}

// Only the current authorized page can initiate a lookup. Never serialize a
// secret, a forum link or a verification token in the agent response.
async function addArticleDetails(pool,rows,request){
 const targets=new Map(rows.filter(x=>x.period_kind==='forum').map(x=>[String(x.id),x]));
 if(!targets.size)return;
 const {rows:receipts}=await pool.query(`SELECT l.id,r.approved_at,r.proof,f.subject
   FROM nexus_ledger l JOIN nexus_forum_rewards r
    ON r.member_id=l.member_id AND l.event_key='forum:'||r.reward_day::text
   JOIN nexus_forum_links f ON f.member_id=r.member_id
   WHERE l.id=ANY($1::bigint[]) AND l.delta>0`,[[...targets.keys()]]);
 const issuedAt=Date.now(),items=[],selected=[];
 for(const {id,approved_at,proof,subject} of receipts){
  const target=targets.get(String(id)),at=new Date(approved_at).getTime();
  if(!target||!Number.isSafeInteger(at)||!/^[a-f0-9]{64}$/.test(proof)||!/^[a-f0-9]{64}$/.test(subject))continue;
  const tag=createHmac('sha256',Buffer.from(proof,'hex'))
   .update(`forum-display-v1|${subject}|${at}|${issuedAt}`).digest('hex');
  items.push({at,tag});
  selected.push(target);
 }
 if(!items.length)return;
 const response=await request('https://yuleba.scarabheart.com/api/forum-reward-details',{
  method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
  body:JSON.stringify({issuedAt,items}),signal:AbortSignal.timeout(2200)
 });
 if(!response.ok)return;
 const {items:details}=await response.json();
 if(!Array.isArray(details)||details.length!==selected.length)return;
 selected.forEach((row,i)=>{
  const item=details[i];
  if(item?.hidden===true)row.hidden=true;
  else if(typeof item?.nickname==='string'&&typeof item.title==='string'){
   row.nickname=[...item.nickname].slice(0,18).join('');
   row.title=[...item.title].slice(0,100).join('');
  }
 });
}

async function taskReport(pool,scopeSql,params,kind,offset,request=fetch){
 const result=await pool.query(taskSql(scopeSql,params.length),[...params,kind,offset]);
 const rows=result.rows.slice(0,pageSize);
 // Forum downtime must not block viewing an existing payment or other tasks.
 try{await addArticleDetails(pool,rows,request)}
 catch{console.warn('[nexus-tasks] article details unavailable')}
 return {rows,more:result.rows.length>pageSize};
}
module.exports={taskReport,taskKinds,taskSql};
