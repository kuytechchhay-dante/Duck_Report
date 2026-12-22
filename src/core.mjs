export const FARMS={1:"រោងខាងជើង",2:"រោងខាងត្បូង",3:"រោងខាងក្រោយ"};
export const LAYOUT={1:{header:1,first:3,last:45,broken:42},2:{header:49,first:51,last:93,broken:29},3:{header:97,first:99,last:141,broken:42}};
export const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
export const TZ='Asia/Phnom_Penh';
export class AppError extends Error{constructor(status,message,opts={}){super(message);this.status=status;this.beforeWrite=!!opts.beforeWrite;}}
export const error=(status,message,opts)=>new AppError(status,message,opts);
export const stamp=()=>new Date().toISOString();
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const reportId=(date,farm)=>date.replaceAll('-','')+'-F'+farm;
export function prevDay(date){let d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10)}
export function dayMinus(date,n){let d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-n);return d.toISOString().slice(0,10)}
export function monthName(date){return MONTHS[Number(date.slice(5,7))-1]+' '+date.slice(2,4)}
export function validDate(date,start='2026-12-01'){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<start||date>today())throw error(400,'Invalid report date. Select today or an earlier allowed date.');
  const d=new Date(date+'T12:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)throw error(400,'Invalid calendar date.');
}
export function cleanReport(payload,start){
  if(!payload||!payload.data||typeof payload.data!=='object')throw error(400,'Report details are required.');
  validDate(payload.date,start);if(![1,2,3].includes(payload.farm))throw error(400,'Select a valid farm.');
  const d={};
  for(const k of ['trays','loose','broken','bundles','saleTrays','saleLoose','extra','remaining','blue','red','dehues','note']){
    const v=payload.data[k];
    if(k==='note'){if(typeof v!=='string'||v.length>500)throw error(400,'Note must be at most 500 characters.');d[k]=v.trim();continue}
    if(['blue','red','dehues'].includes(k)){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>10000||Math.abs(v*100-Math.round(v*100))>1e-7)throw error(400,'Invalid feed bags. Use up to two decimals.');d[k]=v;continue}
    if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||v>(k==='remaining'?1000000:100000))throw error(400,'Invalid egg quantity. Enter whole, non-negative numbers.');
    d[k]=v;
  }
  return {id:reportId(payload.date,payload.farm),date:payload.date,farm:payload.farm,data:d};
}
export const totals=d=>({production:d.trays*30+d.loose,sales:d.bundles*300+d.saleTrays*30+d.saleLoose,feed:d.blue+d.red+d.dehues});
export function receipt(event,record){
  const d=record.data,t=totals(d),label={submitted:'របាយការណ៍ថ្មី — រង់ចាំអនុម័ត',corrected:'របាយការណ៍កែប្រែ — រង់ចាំអនុម័ត',approved:'របាយការណ៍បានអនុម័ត',rejected:'របាយការណ៍បានបដិសេធ'}[event.action];
  return [label,FARMS[record.farm]+' | '+record.date,'ពងល្អ: '+t.production+' គ្រាប់','ពងបែក: '+d.broken+' គ្រាប់','លក់: '+t.sales+' គ្រាប់','លក់រាយ: '+d.extra+' គ្រាប់','ចំណីខៀវ: '+d.blue+' បាវ','ចំណីក្រហម: '+d.red+' បាវ','De Hues: '+d.dehues+' បាវ','ពងសល់: '+d.remaining+' គ្រាប់',d.note?'កំណត់ចំណាំ: '+d.note:'',event.decision_note?'Owner: '+event.decision_note:'','ID: '+record.id+' | Revision '+event.revision,'By: '+event.actor,'Event: '+event.id.slice(0,12)].filter(Boolean).join('\n')
}
