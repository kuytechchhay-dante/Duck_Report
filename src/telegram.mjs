import {receipt,stamp} from './core.mjs';
export const telegramConfigured=env=>typeof env.TELEGRAM_BOT_TOKEN==='string'&&/^\d+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN)&&typeof env.TELEGRAM_CHAT_ID==='string'&&/^-?\d+$/.test(env.TELEGRAM_CHAT_ID);
export async function deliver(env,event,record){
  const configured=telegramConfigured(env);
  // Claim an event exactly once. Known failures may be explicitly retried by an admin.
  const claim=await env.DB.prepare("UPDATE events SET delivery='sending', delivery_at=? WHERE id=? AND delivery IN ('queued','failed','not_configured')").bind(stamp(),event.id).run();
  if(claim.meta.changes!==1)return {status:'already_claimed'};
  let status='not_configured',detail='Add Telegram bot token and group chat ID in Worker Secrets.';
  if(configured){
    try{
      const res=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendMessage',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:receipt(event,record)}),signal:AbortSignal.timeout(12000)
      });
      const data=await res.json();
      if(res.ok&&data.ok===true&&data.result?.message_id!=null){status='sent';detail=String(data.result.message_id);}
      else {status=res.status>=500?'unknown':'failed';detail='Telegram HTTP '+res.status;}
    }catch{status='unknown';detail='Delivery result unknown. Check Telegram before sending again.';}
  }
  await env.DB.prepare('UPDATE events SET delivery=?, delivery_detail=?, delivery_at=? WHERE id=?').bind(status,detail,stamp(),event.id).run();
  return {status,detail};
}
