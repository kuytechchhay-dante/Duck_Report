import {error,AppError,stamp,today,reportId,prevDay,dayMinus,cleanReport,validDate,totals,receipt} from './core.mjs';
import {authorize,login,logoutCookie,isAdmin} from './auth.mjs';
import {sheetConfigured,syncSheet} from './sheets.mjs';
import {telegramConfigured,deliver} from './telegram.mjs';

const security={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",'Permissions-Policy':'camera=(), microphone=(), geolocation=()'};
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}});
const startDate=env=>env.REPORT_START_DATE||'2026-12-01';
const findReport=(env,id)=>env.DB.prepare('SELECT * FROM reports WHERE id=?').bind(id).first();
const eventById=(env,id)=>env.DB.prepare('SELECT * FROM events WHERE id=?').bind(id).first();
const rid=/^\d{8}-F[123]$/;
const eid=/^[0-9a-f-]{36}$/i;
const nowEpoch=()=>Math.floor(Date.now()/1000);
function publicRecord(row,actor){return {id:row.id,date:row.report_date,farm:row.farm,data:JSON.parse(row.data_json),version:row.revision,status:row.status,createdAt:row.created_at,lastUpdated:row.updated_at,actor:row.actor,decisionNote:row.decision_note, ...(isAdmin(actor)?{syncError:row.sync_error,sheetLocation:row.sheet_location,canRetry:row.status==='sync_failed'||(row.status==='syncing'&&row.lock_until<nowEpoch())}:{})};}
function eventRecord(e,r){return {...r,data:JSON.parse(e.data_json)}}
async function body(req){
  if(!req.headers.get('content-type')?.includes('application/json'))throw error(415,'Send JSON.');
  const reader=req.body?.getReader();if(!reader)throw error(400,'Missing request.');
  let size=0,chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();throw error(413,'Request too large.')}chunks.push(value)}
  let buf=new Uint8Array(size),offset=0;for(const c of chunks){buf.set(c,offset);offset+=c.length;}
  try{return JSON.parse(new TextDecoder().decode(buf));}catch{throw error(400,'Invalid JSON.')}
}
function postOrigin(req){
  if(req.headers.get('origin')!==new URL(req.url).origin)throw error(403,'Invalid request origin.');
}
function snapshotInsert(env,id,eventId,action,actor,time){
  // The conditional insert shares the transaction with the report CAS update.
  return env.DB.prepare("INSERT INTO events(id,report_id,action,revision,actor,at,data_json,decision_note) SELECT ?,id,?,revision,?,?,data_json,decision_note FROM reports WHERE id=? AND last_event_id=?").bind(eventId,action,actor,time,id,eventId)
}
async function state(env,actor,requested){
  validDate(requested,startDate(env));
  const since=dayMinus(today(),120),prior=prevDay(requested);
  // Recent history plus all open reports and the selected date/previous day.
  const [reportResult,eventResult]=await env.DB.batch([
    env.DB.prepare("SELECT * FROM reports WHERE report_date>=? OR status IN ('pending','syncing','sync_failed') OR report_date IN (?,?) ORDER BY updated_at DESC").bind(since,requested,prior),
    env.DB.prepare("SELECT e.* FROM events e JOIN reports r ON r.id=e.report_id WHERE r.report_date>=? OR r.status IN ('pending','syncing','sync_failed') OR r.report_date IN (?,?) ORDER BY e.at DESC,e.rowid DESC").bind(since,requested,prior)
  ]);
  const records={},outbox=[];
  for(const row of reportResult.results){const r=publicRecord(row,actor);r.audit=[];records[r.id]=r;}
  for(const e of eventResult.results){
    const r=records[e.report_id];if(!r)continue;
    const snap=JSON.parse(e.data_json);
    r.audit.push({event:e.action,actor:e.actor,version:e.revision,at:e.at,data:snap,note:e.decision_note,delivery:e.delivery});
    if(outbox.length<50)outbox.push({id:r.id,event:e.action,eventId:e.id,actor:e.actor,version:e.revision,at:e.at,delivery:e.delivery,detail:e.delivery_detail,text:receipt(e,eventRecord(e,r))});
  }
  for(const r of Object.values(records))r.audit.reverse();
  return {actor,admin:isAdmin(actor),today:today(),minDate:startDate(env),records,outbox,telegramConfigured:telegramConfigured(env),sheetConfigured:sheetConfigured(env)};
}
async function notify(env,eventId,record){
  try{const e=await eventById(env,eventId);if(!e)return {status:'unknown'};return await deliver(env,e,eventRecord(e,record));}catch{return {status:'unknown',detail:'Report saved. Check notification history before retrying.'}}
}
async function submit(env,actor,input){
  const p=cleanReport(input,startDate(env)),version=input.expectedVersion;
  if(!Number.isSafeInteger(version)||version<0)throw error(400,'Invalid revision.');
  const old=await findReport(env,p.id);
  if((old?.revision||0)!==version)throw error(409,'A newer report exists. Refresh before correcting.');
  if(old&&!['pending','rejected'].includes(old.status))throw error(409,'Report is approved or being synchronized; contact an administrator.');
  const eventId=crypto.randomUUID(),time=stamp(),action=old?'corrected':'submitted',data=JSON.stringify(p.data);
  const change=old?
    env.DB.prepare("UPDATE reports SET data_json=?,revision=revision+1,status='pending',updated_at=?,actor=?,last_event_id=?,decision_note='',sync_error=NULL WHERE id=? AND revision=? AND status IN ('pending','rejected')").bind(data,time,actor,eventId,p.id,version):
    env.DB.prepare("INSERT INTO reports(id,report_date,farm,data_json,revision,status,created_at,updated_at,actor,last_event_id) VALUES(?,?,?,?,1,'pending',?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(p.id,p.date,p.farm,data,time,time,actor,eventId);
  const results=await env.DB.batch([change,snapshotInsert(env,p.id,eventId,action,actor,time)]);
  if(results[0].meta.changes!==1||results[1].meta.changes!==1)throw error(409,'Report changed. Refresh and try again.');
  const r=publicRecord(await findReport(env,p.id),actor),delivery=await notify(env,eventId,r);
  return {record:r,delivery};
}
function reviewInput(input){
  if(!rid.test(input.id||'')||!Number.isSafeInteger(input.version)||input.version<1||!['approved','rejected'].includes(input.decision))throw error(400,'Invalid review request.');
  if(typeof input.note!=='string'||input.note.length>500)throw error(400,'Review note must be at most 500 characters.');
  return {id:input.id,version:input.version,decision:input.decision,note:input.note.trim()};
}
async function decide(env,actor,input){
  const {id,version,decision,note}=reviewInput(input);
  const row=await findReport(env,id);
  if(!row||row.revision!==version)throw error(409,'Report changed or is missing. Refresh.');
  const r=publicRecord(row,actor),time=stamp(),eventId=crypto.randomUUID();
  if(decision==='rejected'){
    if(row.status!=='pending'||!note)throw error(409,'Only pending reports can be rejected. Enter a reason.');
    const updated=await env.DB.batch([
      env.DB.prepare("UPDATE reports SET status='rejected',decision_note=?,actor=?,updated_at=?,last_event_id=? WHERE id=? AND revision=? AND status='pending'").bind(note,actor,time,eventId,id,version),
      snapshotInsert(env,id,eventId,'rejected',actor,time)
    ]);
    if(updated[0].meta.changes!==1||updated[1].meta.changes!==1)throw error(409,'Another administrator changed this report.');
    return {record:publicRecord(await findReport(env,id),actor),delivery:await notify(env,eventId,r)};
  }
  const recovery=row.status==='sync_failed'||(row.status==='syncing'&&row.lock_until<nowEpoch());
  if(row.status!=='pending'&&!recovery)throw error(409,'Report is already approved or another administrator is synchronizing it.');
  if(!sheetConfigured(env))throw error(503,'Google Sheets integration is not configured. No report was approved.');
  if(recovery&&row.sync_target!==env.GOOGLE_SHEET_ID)throw error(409,'The original sync target has changed. Restore the previous sheet configuration before retrying.');
  const previous=await findReport(env,reportId(prevDay(r.date),r.farm));
  if(previous?.status==='approved'){
    const data=JSON.parse(previous.data_json),t=totals(r.data),diff=r.data.remaining-(data.remaining+t.production-t.sales-r.data.extra);
    if(diff!==0&&!note)throw error(409,'Previous approved physical count implies an egg-stock discrepancy of '+diff+'. Enter a review note.');
  }
  const syncId=crypto.randomUUID(),target=env.GOOGLE_SHEET_ID,lockUntil=nowEpoch()+120;
  const claim=await env.DB.prepare("UPDATE reports SET status='syncing',sync_id=?,sync_target=?,lock_until=?,decision_note=?,actor=?,updated_at=?,sync_error=NULL WHERE id=? AND revision=? AND (status='pending' OR status='sync_failed' OR (status='syncing' AND lock_until<?))").bind(syncId,target,lockUntil,note,actor,time,id,version,nowEpoch()).run();
  if(claim.meta.changes!==1)throw error(409,'Another administrator is reviewing this report.');
  let result;
  try{result=await syncSheet(env,r,note,target)}
  catch(e){
    const knownNoWrite=e instanceof AppError&&e.beforeWrite&&!recovery;
    const msg=e instanceof AppError?e.message:'Sheet result unknown. Check and retry this revision.';
    // Only a proven, first-attempt pre-write failure releases the report for correction.
    // On recovery, the previous attempt may already have written data: leave it locked.
    if(knownNoWrite)await env.DB.prepare("UPDATE reports SET status='pending',sync_id=NULL,sync_target=NULL,lock_until=0,sync_error=? WHERE id=? AND sync_id=?").bind(msg,id,syncId).run();
    else await env.DB.prepare("UPDATE reports SET status='sync_failed',lock_until=0,sync_error=? WHERE id=? AND sync_id=?").bind(msg,id,syncId).run();
    throw error(e.status||502,msg);
  }
  // If the DB commit fails after the Sheets write, the record stays locked; same-revision
  // recovery preflights matching cells and completes without silently changing data.
  const final=await env.DB.batch([
    env.DB.prepare("UPDATE reports SET status='approved',updated_at=?,actor=?,last_event_id=?,decision_note=?,sheet_location=?,sync_error=NULL,lock_until=0 WHERE id=? AND revision=? AND status='syncing' AND sync_id=?").bind(stamp(),actor,eventId,note,result.location,id,version,syncId),
    snapshotInsert(env,id,eventId,'approved',actor,stamp())
  ]);
  if(final[0].meta.changes!==1||final[1].meta.changes!==1)throw error(409,'Sheet may have been updated. Refresh and recover the same revision; never enter it again manually.');
  const updated=publicRecord(await findReport(env,id),actor);
  return {record:updated,delivery:await notify(env,eventId,updated)};
}
async function retry(env,eventId,actor){
  if(!eid.test(eventId||''))throw error(400,'Invalid event ID.');
  const e=await eventById(env,eventId);
  if(!e||!['queued','failed','not_configured'].includes(e.delivery))throw error(409,'This delivery cannot be retried safely. Check the Telegram group first.');
  const row=await findReport(env,e.report_id);if(!row)throw error(404,'Report missing.');
  return {delivery:await deliver(env,e,eventRecord(e,publicRecord(row,actor)))};
}
async function route(req,env){
  const url=new URL(req.url),path=url.pathname;
  if(!path.startsWith('/api/')){
    const asset=await env.ASSETS.fetch(req);const headers=new Headers(asset.headers);
    for(const [k,v]of Object.entries(security))headers.set(k,v);
    return new Response(asset.body,{status:asset.status,headers});
  }
  if(req.method==='POST')postOrigin(req);
  if(path==='/api/login'&&req.method==='POST'){const input=await body(req),result=await login(env,input.code);return json({actor:result.actor,admin:isAdmin(result.actor)},200,{'Set-Cookie':result.cookie});}
  if(path==='/api/logout'&&req.method==='POST')return json({ok:true},200,{'Set-Cookie':logoutCookie});
  const adminOnly=['/api/review','/api/telegram/retry'].includes(path);
  const actor=await authorize(req,env,adminOnly);
  if(path==='/api/state'&&req.method==='GET')return json(await state(env,actor,url.searchParams.get('date')||today()));
  if(path==='/api/submit'&&req.method==='POST')return json(await submit(env,actor,await body(req)),201);
  if(path==='/api/review'&&req.method==='POST')return json(await decide(env,actor,await body(req)));
  if(path==='/api/telegram/retry'&&req.method==='POST'){const p=await body(req);return json(await retry(env,p.eventId,actor));}
  return json({error:'Not found.'},404);
}
export default {async fetch(req,env){
  try{return await route(req,env);}
  catch(e){if(e instanceof AppError)return json({error:e.message},e.status);
    // Never expose raw exceptions (URLs can contain bot tokens).
    console.error('Duck Report request failed:',e?.name||'Error');return json({error:'Server operation could not be confirmed. Refresh before retrying.'},500);
  }
}};
