'use strict';
const path = require('node:path');
const THEMES = ['default','christmas','new-year','lunar-new-year','lantern','valentine','dragon-boat','mid-autumn','halloween','national-day'];
const PLATFORMS = ['scarab','nexus'];
const baseline = {theme:'default',schedule:false,start:'',end:'',background:true,logo:true,cards:true,announcement:true,intensity:'high'};
const initial = {...baseline,theme:'christmas',schedule:true,start:'2026-12-24T00:00',end:'2026-12-26T23:59'};
const flags = ['schedule','background','logo','cards','announcement'];
function taipeiDate(v) {
  if(typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return NaN;
  const t = Date.parse(v+'+08:00');
  return Number.isFinite(t) && new Date(t+28800000).toISOString().slice(0,16) === v ? t : NaN;
}
function validate(v) {
  if(!v || !THEMES.includes(v.theme) || !['low','medium','high'].includes(v.intensity) || flags.some(k=>typeof v[k]!=='boolean')) throw Error('主題或特效設定有誤');
  if(typeof v.start!=='string'||typeof v.end!=='string'||(v.start&&!Number.isFinite(taipeiDate(v.start)))||(v.end&&!Number.isFinite(taipeiDate(v.end)))) throw Error('請輸入有效的台灣日期時間');
  if(v.schedule && (!Number.isFinite(taipeiDate(v.start)) || !Number.isFinite(taipeiDate(v.end)) || taipeiDate(v.start)>taipeiDate(v.end))) throw Error('請確認排程開始與結束時間');
  return Object.fromEntries(Object.keys(baseline).map(k=>[k,v[k]]));
}
function active(v, now=Date.now()){
  const cfg=validate(v);
  const start=taipeiDate(cfg.start), end=taipeiDate(cfg.end)+60000;
  const enabled=cfg.theme!=='default'&&(!cfg.schedule||(now>=start&&now<end));
  return {theme:enabled?cfg.theme:'default',background:cfg.background,logo:cfg.logo,cards:cfg.cards,announcement:cfg.announcement,intensity:cfg.intensity,expiresAt:enabled&&cfg.schedule?end:null};
}
function register(app,{getPool,requireAdmin,express}){
  let ready;
  async function db(){
    const pool=getPool();
    if(!pool) throw Error('database unavailable');
    if(!ready) ready=pool.query("CREATE TABLE IF NOT EXISTS scarab_seasonal_theme (platform TEXT PRIMARY KEY, config JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_by TEXT NOT NULL DEFAULT '')").catch(e=>{ready=null;throw e});
    await ready;return pool;
  }
  async function read(platform){
    const pool=await db();
    const result=await pool.query('SELECT config FROM scarab_seasonal_theme WHERE platform=$1',[platform]);
    return result.rows[0]?.config||{...initial};
  }
  function noStore(res){res.set('Cache-Control','no-store');}
  app.get('/api/seasonal-theme',async(req,res)=>{
    noStore(res); const platform=req.query.platform||'scarab';
    if(!PLATFORMS.includes(platform))return res.status(400).json({error:'invalid_platform'});
    try{res.json(active(await read(platform)));}catch(e){res.status(503).json({error:'theme_unavailable'});}
  });
  app.get('/admin/seasonal-theme',requireAdmin,(_req,res)=>{noStore(res);res.sendFile(path.join(__dirname,'seasonal-theme-admin.html'));});
  app.get('/api/admin/seasonal-theme',requireAdmin,async(_req,res)=>{
    noStore(res);
    try{const entries=await Promise.all(PLATFORMS.map(async p=>[p,await read(p)]));res.json(Object.fromEntries(entries));}catch(e){res.status(503).json({error:'目前無法讀取設定'});}
  });
  app.put('/api/admin/seasonal-theme',requireAdmin,express.json({limit:'8kb'}),async(req,res)=>{
    noStore(res);
    if(req.get('x-seasonal-admin')!=='1'||!req.is('application/json'))return res.status(403).json({error:'invalid_request'});
    const p=req.body?.platform;
    if(!['both',...PLATFORMS].includes(p))return res.status(400).json({error:'請選擇平台'});
    let cfg;
    try{cfg=validate(req.body.config);}catch(e){return res.status(400).json({error:e.message});}
    try{
      const pool=await db();
      const targets=p==='both'?PLATFORMS:[p];
      await pool.query("INSERT INTO scarab_seasonal_theme(platform,config,updated_by) SELECT unnest($1::text[]),$2::jsonb,$3 ON CONFLICT(platform) DO UPDATE SET config=EXCLUDED.config,updated_by=EXCLUDED.updated_by,updated_at=NOW()",[targets,JSON.stringify(cfg),req.nexusAdmin||'root']);
      res.json({ok:true,config:cfg,active:active(cfg)});
    }catch(e){res.status(503).json({error:'儲存失敗，請稍後再試'});}
  });
}
module.exports={register,validate,active,taipeiDate,initial,baseline,THEMES};
