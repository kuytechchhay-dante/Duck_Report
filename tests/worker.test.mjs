import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,verify as verifySignature} from 'node:crypto';
import worker from '../src/worker.mjs';
import {today,prevDay,monthName,LAYOUT} from '../src/core.mjs';
import {planSheetWrite} from '../src/sheets.mjs';

class MockD1 {
  constructor(){this.db=new DatabaseSync(':memory:');this.db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));}
  prepare(sql){const db=this.db;let args=[];const p={bind(...a){args=a;return p},async first(){return db.prepare(sql).get(...args)||null},async run(){return p.exec()},exec(){const stmt=db.prepare(sql);return /^\s*SELECT/i.test(sql)?{results:stmt.all(...args),meta:{changes:0}}:{results:[],meta:{changes:Number(stmt.run(...args).changes)}}}};return p;}
  async batch(queries){this.db.exec('BEGIN');try{const a=queries.map(q=>q.exec());this.db.exec('COMMIT');return a;}catch(e){this.db.exec('ROLLBACK');throw e;}}
}
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{format:'pem',type:'pkcs8'},publicKeyEncoding:{format:'pem',type:'spki'}});
const date=today(),month=monthName(date),prior=prevDay(date);
const env={DB:new MockD1(),OWNER_KEY:'a'.repeat(64),BROTHER_KEY:'b'.repeat(64),EMPLOYEE_KEY:'c'.repeat(64),REPORT_START_DATE:'2026-01-01',GOOGLE_SHEET_ID:'test_12345678901234567890123456789',GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify({type:'service_account',client_email:'test@example.invalid',private_key:privateKey}),TELEGRAM_BOT_TOKEN:'123456:test-A',TELEGRAM_CHAT_ID:'-1000000000000'};
const d={trays:39,loose:16,broken:3,bundles:4,saleTrays:0,saleLoose:0,extra:0,blue:0,red:15,dehues:0,remaining:486,note:''};
const origin='https://duck.example.invalid',cookie={};let sheetWrites=0,telegramMessages=[],networkAmbiguous=false,telegramFail=false,missingHeader=false;
const cells=new Map();
const key=(r,c)=>r+':'+c;
const text=s=>({userEnteredValue:{stringValue:s},effectiveValue:{stringValue:s},formattedValue:s});
const num=n=>({userEnteredValue:{numberValue:n},effectiveValue:{numberValue:n},formattedValue:String(n)});
const header={2:'ពងចូល',3:'ពងចេញ1',4:'ពងចេញ2',5:'ពងសល់',18:'ចំណីចិនខៀវចេញ',19:'ចំណីចិនក្រហមចេញ',20:'De hues ចេញ'};
function seed(){for(let f=1;f<=3;f++){const l=LAYOUT[f];for(const [c,h]of Object.entries({...header,[l.broken]:'ពងបែក'}))cells.set(key(l.header,+c),text(h));
  const r=l.first+Number(date.slice(8))-1;cells.set(key(r,1),text(date));cells.set(key(r-1,1),text(prior));cells.set(key(r-1,5),num(500));cells.set(key(r-1,2),num(1000));cells.set(key(r,5),{userEnteredValue:{formulaValue:'=E'+(r-1)+'+B'+r+'-C'+r},effectiveValue:{numberValue:500}});
}}
seed();
function fakeGrid(farm){const l=LAYOUT[farm];const rows=Array.from({length:l.last-l.header+1},(_,i)=>({values:Array.from({length:43},(_,j)=>structuredClone(cells.get(key(l.header+i,j+1))||{}))}));
 if(missingHeader)rows[0].values[l.broken-1]=text('Wrong header');
 return {sheets:[{properties:{title:month,sheetId:123},data:[{startRow:l.header-1,startColumn:0,rowData:rows}]}]};
}
const realFetch=globalThis.fetch;
globalThis.fetch=async(url,init={})=>{
  const u=new URL(url);
  if(u.hostname==='oauth2.googleapis.com'){
    const jwt=init.body.get('assertion'),[head,body,sig]=jwt.split('.');
    assert(verifySignature('RSA-SHA256',Buffer.from(head+'.'+body),publicKey,Buffer.from(sig,'base64url')));
    assert.equal(JSON.parse(Buffer.from(body,'base64url')).scope,'https://www.googleapis.com/auth/spreadsheets');
    return Response.json({access_token:'test-token'});
  }
  if(u.hostname==='api.telegram.org'){
    const body=JSON.parse(init.body);assert.equal(body.chat_id,env.TELEGRAM_CHAT_ID);
    if(telegramFail)return Response.json({ok:false},{status:400});
    telegramMessages.push(body.text);return Response.json({ok:true,result:{message_id:telegramMessages.length}});
  }
  if(u.hostname==='sheets.googleapis.com'){
    assert.equal(init.headers.Authorization,'Bearer test-token');
    if(u.pathname.endsWith(':batchUpdate')){
      sheetWrites++;for(const change of JSON.parse(init.body).requests){
        const u=change.updateCells,r=u.start.rowIndex+1,c=u.start.columnIndex+1,value=u.rows[0].values[0].userEnteredValue;
        assert.equal(u.fields,'userEnteredValue');assert.notEqual(c,5);assert([2,3,4,18,19,20,29,42].includes(c));
        const n=value.numberValue??Function('return '+value.formulaValue.slice(1))();
        cells.set(key(r,c),{userEnteredValue:value,effectiveValue:{numberValue:n},formattedValue:String(n)});
      }
      if(networkAmbiguous){networkAmbiguous=false;throw Error('connection stopped after applying batch')}
      return Response.json({});
    }
    const range=u.searchParams.get('ranges'),r=Number(range.match(/!A(\d+):/)[1]),f=Object.keys(LAYOUT).find(f=>LAYOUT[f].header===r);
    return Response.json(fakeGrid(+f));
  }
  throw Error('Unknown network destination');
};
async function call(path,method='GET',payload,who,customOrigin=origin){
  const headers={};if(method==='POST'){headers['content-type']='application/json';headers.origin=customOrigin;}
  if(who)headers.cookie=cookie[who];
  const res=await worker.fetch(new Request(origin+path,{method,headers,body:payload===undefined?undefined:JSON.stringify(payload)}),env);
  const data=await res.json();return {status:res.status,data,res};
}
async function sign(role,key){const a=await call('/api/login','POST',{code:key});assert.equal(a.status,200);cookie[role]=a.res.headers.get('set-cookie').split(';')[0];assert.match(a.res.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.equal(a.data.actor,role)}
const id=f=>date.replaceAll('-','')+'-F'+f;
async function submit(f,version=0,data=d,who='employee'){return call('/api/submit','POST',{date,farm:f,data,expectedVersion:version},who)}
async function review(f,version,decision='approved',note='',who='owner'){return call('/api/review','POST',{id:id(f),version,decision,note},who)}
test('end-to-end auth, real-service request shapes, duplicate lockout, correction, rejection, same-revision sync recovery and Telegram retry',async()=>{
 try{
  assert.equal((await call('/api/state')).status,401);
  assert.equal((await call('/api/login','POST',{code:'wrong'})).status,401);
  await sign('owner',env.OWNER_KEY);await sign('brother',env.BROTHER_KEY);await sign('employee',env.EMPLOYEE_KEY);
  assert.equal((await call('/api/state','GET',undefined,'employee')).data.admin,false);
  assert.equal((await call('/api/state','GET',undefined,'owner')).data.admin,true);
  assert.equal((await call('/api/submit','POST',{date,farm:1,data:d,expectedVersion:0},'employee','https://evil.invalid')).status,403);
  assert.equal((await submit(1,0,{...d,broken:-1})).status,400);
  const future='2099-01-01';assert.equal((await call('/api/submit','POST',{date:future,farm:1,data:d,expectedVersion:0},'employee')).status,400);
  let a=await submit(1);assert.equal(a.status,201);assert.equal(a.data.delivery.status,'sent');assert.equal(sheetWrites,0);assert.equal(telegramMessages.length,1);
  assert.equal((await submit(1)).status,409);
  assert.equal((await review(1,1,'approved','','employee')).status,403);assert.equal(sheetWrites,0);
  assert.equal((await submit(1,1,{...d,remaining:487},'employee')).status,201);
  assert.equal((await review(1,2,'approved','','brother')).status,409);assert.equal(sheetWrites,0);
  a=await review(1,2,'approved','One extra egg confirmed','brother');assert.equal(a.status,200);assert.equal(a.data.record.status,'approved');assert.equal(sheetWrites,1);
  const row1=LAYOUT[1].first+Number(date.slice(8))-1;
  assert.equal(cells.get(key(row1,2)).effectiveValue.numberValue,1186);assert.equal(cells.get(key(row1,42)).effectiveValue.numberValue,3);assert.equal(cells.get(key(row1,5)).userEnteredValue.formulaValue,'=E'+(row1-1)+'+B'+row1+'-C'+row1);
  assert.equal((await submit(1,2)).status,409);
  assert.equal((await submit(2)).status,201);
  const row2=LAYOUT[2].first+Number(date.slice(8))-1;
  cells.set(key(row2,19),num(99));assert.equal((await review(2,1)).status,409);assert.equal(sheetWrites,1);assert(!cells.has(key(row2,2)));
  assert.equal((await review(2,1,'rejected','Feed report incorrect','owner')).status,200);
  cells.delete(key(row2,19));assert.equal((await submit(2,1)).status,201);
  networkAmbiguous=true;a=await review(2,2,'approved','Verified opening','owner');assert.equal(a.status,502);
  assert.equal((await call('/api/state','GET',undefined,'owner')).data.records[id(2)].status,'sync_failed');
  assert.equal((await submit(2,2)).status,409);
  const writesAfterAmbiguous=sheetWrites;a=await review(2,2,'approved','Verified opening','brother');assert.equal(a.status,200);assert.equal(sheetWrites,writesAfterAmbiguous);assert.equal(cells.get(key(row2,29)).effectiveValue.numberValue,3);
  assert(!cells.has(key(row2,42)));
  telegramFail=true;a=await submit(3);assert.equal(a.status,201);assert.equal(a.data.delivery.status,'failed');
  let state=(await call('/api/state','GET',undefined,'owner')).data;
  const event=state.outbox.find(m=>m.id===id(3)&&m.event==='submitted');assert.equal(event.delivery,'failed');
  assert.equal((await call('/api/telegram/retry','POST',{eventId:event.eventId},'employee')).status,403);
  telegramFail=false;assert.equal((await call('/api/telegram/retry','POST',{eventId:event.eventId},'owner')).data.delivery.status,'sent');
  missingHeader=true;assert.equal((await review(3,1,'approved','Checked')).status,409);missingHeader=false;
  a=await review(3,1,'approved','Checked','owner');assert.equal(a.status,200);
  const row3=LAYOUT[3].first+Number(date.slice(8))-1;assert.equal(cells.get(key(row3,42)).effectiveValue.numberValue,3);
  state=(await call('/api/state','GET',undefined,'owner')).data;assert.equal(state.records[id(1)].audit.length,3);assert.equal(state.records[id(2)].audit.length,4);
  assert.equal(state.records[id(3)].status,'approved');assert(!JSON.stringify(state).includes(env.GOOGLE_SHEET_ID));assert(!JSON.stringify(state).includes(env.OWNER_KEY));
  assert(telegramMessages.some(m=>m.includes('រង់ចាំ')));
  const original=cookie.employee;cookie.employee=original.slice(0,-1)+(original.endsWith('a')?'b':'a');assert.equal((await call('/api/state','GET',undefined,'employee')).status,401);
  cookie.employee=original;env.EMPLOYEE_KEY='d'.repeat(64);assert.equal((await call('/api/state','GET',undefined,'employee')).status,401);
 }finally{globalThis.fetch=realFetch;}
});
