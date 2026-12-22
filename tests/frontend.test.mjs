import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),js=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
test('frontend uses API instead of local demo and hides review from employees',async()=>{
 const nodes={},callbacks={},classes=new Set();
 const newElement=(id)=>({value:'',textContent:'',innerHTML:'',disabled:false,dataset:{},classList:{add(x){classes.add(id+':'+x)},remove(x){classes.delete(id+':'+x)},toggle(x,v){v?classes.add(id+':'+x):classes.delete(id+':'+x)}},addEventListener(x,fn){callbacks[id+':'+x]=fn},focus(){},scrollIntoView(){}});
 for(const m of html.matchAll(/id="([^"]+)"/g))nodes[m[1]]=newElement(m[1]);
 const review=newElement('reviewTab');
 const doc={getElementById:id=>nodes[id],querySelectorAll:()=>[],querySelector:()=>review,addEventListener(){}};
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 let records={},apiCalls=[];
 const fetcher=async(path,options)=>{apiCalls.push({path,options});if(path.startsWith('/api/state'))return Response.json({actor:'employee',admin:false,today:date,minDate:'2026-12-01',records,outbox:[],telegramConfigured:true,sheetConfigured:true});
  if(path==='/api/submit'){const p=JSON.parse(options.body);records[p.id]={...p,version:1,status:'pending',createdAt:new Date().toISOString(),lastUpdated:new Date().toISOString(),audit:[]};return Response.json({record:records[p.id],delivery:{status:'sent'}});}
  throw Error(path)};
 const ctx=vm.createContext({document:doc,window:{scrollTo(){},confirm(){return true}},location:{pathname:'/',search:'',hash:''},history:{replaceState(){}},fetch:fetcher,setTimeout(){},clearTimeout(){},URLSearchParams,console});
 vm.runInContext(js,ctx);
 await new Promise(r=>setTimeout(r,20));
 assert(classes.has('reviewTab:hidden'));assert(!classes.has('appShell:hidden'));
 Object.assign(nodes.trays,{value:'39'});Object.assign(nodes.loose,{value:'16'});nodes.broken.value='3';nodes.bundles.value='4';nodes.red.value='15';nodes.remaining.value='436';
 callbacks['reportForm:submit']({preventDefault(){}});
 callbacks['submitReport:click']();
 await new Promise(r=>setTimeout(r,30));
 const call=apiCalls.find(x=>x.path==='/api/submit');assert(call);const payload=JSON.parse(call.options.body);assert.equal(payload.data.trays,39);assert.equal(payload.data.red,15);assert.equal(payload.expectedVersion,0);assert.equal(Object.keys(records).length,1);
 assert.match(nodes.operationNotice.textContent,/Telegram: sent/);
 assert(!js.includes('localStorage'));assert(!js.includes('api.telegram.org'));assert(!js.includes('GOOGLE_SERVICE_ACCOUNT_JSON'));
});
