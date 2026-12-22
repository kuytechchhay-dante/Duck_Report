import {error,LAYOUT,monthName,totals,prevDay} from './core.mjs';
import {b64u,json64} from './auth.mjs';
const encoder=new TextEncoder();
const API='https://sheets.googleapis.com/v4/spreadsheets/';
const TOKEN_URL='https://oauth2.googleapis.com/token';
export function sheetConfigured(env){return typeof env.GOOGLE_SHEET_ID==='string'&&/^[A-Za-z0-9_-]{20,}$/.test(env.GOOGLE_SHEET_ID)&&typeof env.GOOGLE_SERVICE_ACCOUNT_JSON==='string'&&env.GOOGLE_SERVICE_ACCOUNT_JSON.length>100}
async function tokenFor(env){
  let creds;
  try{creds=JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);if(creds.type!=='service_account'||typeof creds.client_email!=='string'||typeof creds.private_key!=='string')throw Error();}
  catch{throw error(503,'Invalid Google service account configuration.',{beforeWrite:true})}
  try{
    const pem=creds.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
    const bytes=Uint8Array.from(atob(pem),x=>x.charCodeAt(0));
    const key=await crypto.subtle.importKey('pkcs8',bytes,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
    const iat=Math.floor(Date.now()/1000),body=json64({iss:creds.client_email,scope:'https://www.googleapis.com/auth/spreadsheets',aud:TOKEN_URL,iat,exp:iat+3600});
    const unsigned=json64({alg:'RS256',typ:'JWT'})+'.'+body;
    const assertion=unsigned+'.'+b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(unsigned)));
    const response=await fetch(TOKEN_URL,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000)});
    const data=await response.json();if(!response.ok||typeof data.access_token!=='string')throw Error();
    return data.access_token;
  }catch{throw error(502,'Google authentication failed. Check service account key and Sheets API.',{beforeWrite:true})}
}
function norm(x){return String(x||'').replace(/[\u200b\u200c\u200d\uFEFF]/g,'').replace(/\s+/g,' ').trim().toLowerCase()}
const parseDate=x=>{
  const n=x?.effectiveValue?.numberValue;
  if(typeof n==='number'&&Number.isFinite(n)&&n>=1&&n<100000){const d=new Date(Date.UTC(1899,11,30)+Math.floor(n)*86400000);return d.toISOString().slice(0,10)}
  const s=String(x?.effectiveValue?.stringValue??x?.formattedValue??'').trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;
  const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):'';
};
function colName(n){let x='';while(n){n--;x=String.fromCharCode(65+n%26)+x;n=Math.floor(n/26)}return x;}
function hasInput(cell){const u=cell?.userEnteredValue;return !!u&&Object.keys(u).length>0&&u.stringValue!==''}
function numeric(cell){const n=cell?.effectiveValue?.numberValue;return typeof n==='number'&&Number.isFinite(n)?n:null;}
export function planSheetWrite(google,record,note){
  const tab=monthName(record.date),layout=LAYOUT[record.farm],s=google.sheets?.find(x=>x.properties?.title===tab);
  if(!s||!Number.isInteger(s.properties.sheetId)||s.data?.length!==1)throw error(409,'Missing monthly tab or unexpected sheet layout: '+tab,{beforeWrite:true});
  const grid=s.data[0],first=(grid.startRow||0)+1,firstCol=(grid.startColumn||0)+1;
  const cell=(r,c)=>grid.rowData?.[r-first]?.values?.[c-firstCol]||{};
  const expected={2:'ពងចូល',3:'ពងចេញ1',4:'ពងចេញ2',5:'ពងសល់',18:'ចំណីចិនខៀវចេញ',19:'ចំណីចិនក្រហមចេញ',20:'De hues ចេញ',[layout.broken]:'ពងបែក'};
  for(const [c,header]of Object.entries(expected)){const x=cell(layout.header,Number(c));if(norm(x.formattedValue??x.effectiveValue?.stringValue)!==norm(header))throw error(409,'Unexpected header in '+tab+'!'+colName(Number(c))+layout.header+'. No cells changed.',{beforeWrite:true});}
  const matches=[];for(let row=layout.first;row<=layout.last;row++)if(parseDate(cell(row,1))===record.date)matches.push(row);
  if(matches.length!==1)throw error(409,'Report date missing or duplicated in '+tab+'. No cells changed.',{beforeWrite:true});
  const row=matches[0],d=record.data,t=totals(d),stock=numeric(cell(row-1,5)),priorDate=cell(row-1,1),priorProduction=numeric(cell(row-1,2));
  // Opening balance (first date of month) may legitimately lack production. On other days,
  // a numeric previous production is required so a carry-forward is not mistaken for a real report.
  if(!cell(row,5).userEnteredValue?.formulaValue)throw error(409,'Calculated stock formula is missing at '+tab+'!E'+row+'. No cells changed.',{beforeWrite:true});
  const priorOK=stock!==null&&parseDate(priorDate)===prevDay(record.date)&&(row===layout.first||priorProduction!==null);
  const expectedStock=priorOK?stock+t.production-t.sales-d.extra:null;
  const diff=expectedStock===null?null:d.remaining-expectedStock;
  if((expectedStock===null||diff!==0)&&!note)throw error(409,expectedStock===null?'No verified opening egg stock in Google Sheets. Enter a review note before approving.':'Google Sheet expected '+expectedStock+' eggs; physical count '+d.remaining+' (difference '+diff+'). Enter a review note before approving.',{beforeWrite:true});
  const entries=[
    [2,t.production,{formulaValue:'=(('+d.trays+'*30)+'+d.loose+')'}],
    [3,t.sales,{formulaValue:'=('+d.bundles+'*300+'+d.saleTrays+'*30+'+d.saleLoose+')'}],
    [4,d.extra,{numberValue:d.extra}],[18,d.blue,{numberValue:d.blue}],[19,d.red,{numberValue:d.red}],[20,d.dehues,{numberValue:d.dehues}],[layout.broken,d.broken,{numberValue:d.broken}]
  ];
  const requests=[];
  for(const [c,value,entered]of entries){
    const x=cell(row,c);
    if(hasInput(x)){
      if(numeric(x)===null||Math.abs(numeric(x)-value)>1e-8)throw error(409,'Different existing input at '+tab+'!'+colName(c)+row+'. No overwrite. Resolve manually before retrying.',{beforeWrite:true});
      continue;
    }
    // A cell without userEnteredValue can still be part of a spill or array formula.
    if(x.effectiveValue&&Object.keys(x.effectiveValue).length>0&&x.effectiveValue.stringValue!=='')throw error(409,'Unexpected generated value at '+tab+'!'+colName(c)+row+'. No overwrite.',{beforeWrite:true});
    requests.push({updateCells:{start:{sheetId:s.properties.sheetId,rowIndex:row-1,columnIndex:c-1},rows:[{values:[{userEnteredValue:entered}]}],fields:'userEnteredValue'}});
  }
  return {requests,location:tab+'!'+row,expectedStock,diff};
}
export async function syncSheet(env,record,note,target){
  if(!sheetConfigured(env)||env.GOOGLE_SHEET_ID!==target)throw error(503,'Google Sheet is not configured or the target changed. No cells changed.',{beforeWrite:true});
  const access=await tokenFor(env),headers={'Authorization':'Bearer '+access,'Content-Type':'application/json'};
  const l=LAYOUT[record.farm],tab=monthName(record.date),range="'"+tab+"'!A"+l.header+":AQ"+l.last;
  const query=new URLSearchParams({ranges:range,fields:'sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue,formattedValue))) )'.replace(/ /g,'')});
  let google;
  try{const res=await fetch(API+encodeURIComponent(target)+'?'+query,{headers,signal:AbortSignal.timeout(15000)});if(!res.ok)throw Error();google=await res.json();}
  catch{throw error(502,'Could not read the monthly Google Sheet. Check sharing, sheet name and API permissions.',{beforeWrite:true})}
  const plan=planSheetWrite(google,record,note);
  if(plan.requests.length){
    let res;
    try{res=await fetch(API+encodeURIComponent(target)+':batchUpdate',{method:'POST',headers,body:JSON.stringify({requests:plan.requests}),signal:AbortSignal.timeout(15000)});}
    catch{throw error(502,'Google Sheets write result unknown; retry the same approved revision after checking the sheet.');}
    if(!res.ok){
      if([400,401,403,404,429].includes(res.status))throw error(502,'Google Sheets rejected the write (HTTP '+res.status+'). No batch updates were applied.',{beforeWrite:true});
      throw error(502,'Google Sheets write result unknown (HTTP '+res.status+'). Check the sheet and retry the same revision.');
    }
  }
  return {location:plan.location,expectedStock:plan.expectedStock,diff:plan.diff};
}
