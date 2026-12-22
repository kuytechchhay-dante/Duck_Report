import {error} from './core.mjs';
const encoder=new TextEncoder(), decoder=new TextDecoder();
export const b64u=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const fromB64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
export const json64=obj=>b64u(encoder.encode(JSON.stringify(obj)));
const keyName={owner:'OWNER_KEY',brother:'BROTHER_KEY',employee:'EMPLOYEE_KEY'};
function configured(env){
  const keys=Object.values(keyName).map(k=>env[k]);
  if(keys.some(k=>typeof k!=='string'||!/^([a-f0-9]{64})$/i.test(k))||new Set(keys).size!==3)throw error(503,'Access is not configured. Ask the administrator.');
}
async function same(a,b){
  const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',encoder.encode(a)),crypto.subtle.digest('SHA-256',encoder.encode(b))]);
  const xx=new Uint8Array(x),yy=new Uint8Array(y);let difference=0;for(let i=0;i<xx.length;i++)difference|=xx[i]^yy[i];return difference===0;
}
async function mac(key,text){const k=await crypto.subtle.importKey('raw',encoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);return b64u(await crypto.subtle.sign('HMAC',k,encoder.encode(text)))}
export function isAdmin(actor){return actor==='owner'||actor==='brother'}
export async function login(env,code){
  configured(env);if(typeof code!=='string'||!/^([a-f0-9]{64})$/i.test(code))throw error(401,'Incorrect access code.');
  let actor='';for(const [role,k] of Object.entries(keyName))if(await same(code,env[k]))actor=role;
  if(!actor)throw error(401,'Incorrect access code.');
  const lifetime=isAdmin(actor)?43200:2592000;
  const body=json64({actor,exp:Math.floor(Date.now()/1000)+lifetime,nonce:crypto.randomUUID()});
  const token=body+'.'+await mac(env[keyName[actor]],body);
  return {actor,cookie:'duck_session='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+lifetime};
}
export const logoutCookie='duck_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0';
export async function authorize(req,env,admin=false){
  configured(env);
  const token=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('duck_session='))?.slice(13);
  if(!token||token.length>1024)throw error(401,'Please sign in.');
  let actor;
  try{
    const [body,signature,...rest]=token.split('.');if(!body||!signature||rest.length)throw Error();
    const p=JSON.parse(decoder.decode(fromB64u(body)));
    if(!Object.hasOwn(keyName,p.actor)||!Number.isSafeInteger(p.exp)||p.exp<=Math.floor(Date.now()/1000)||!(await same(signature,await mac(env[keyName[p.actor]],body))))throw Error();
    actor=p.actor;
  }catch(e){throw error(401,'Session expired. Please sign in.')}
  if(admin&&!isAdmin(actor))throw error(403,'Only the owner and brother may approve or reject.');
  return actor;
}
