#!/usr/bin/env node
// Checks every saved price alert against public/deals.json and emails people whose price was reached.
// One digest email per person per run. Runs in GitHub Actions after each deploy and once a day.
//
// Env (set as GitHub secrets / variables):
//   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID   read/write the KV namespace that holds alerts
//   KV_NAMESPACE_ID                               optional, read from wrangler.toml when missing
//   UNSUB_SECRET                                  same value as the Pages secret; signs unsubscribe links
//   RESEND_API_KEY                                optional; without it the script only reports what it WOULD send
//   MAIL_FROM                                     e.g. "GetDealsUSA <alerts@getdealsusa.com>"
//   MAIL_POSTAL_ADDRESS                           optional street address shown in the email footer
//   SITE_URL                                      default https://www.getdealsusa.com
//
// This repo is public, so logs never show full email addresses.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {unsubToken} from '../lib/token.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const env=process.env,SITE=(env.SITE_URL||'https://www.getdealsusa.com').replace(/\/$/,'');
const DRY=!env.RESEND_API_KEY,FROM=env.MAIL_FROM||'GetDealsUSA <alerts@getdealsusa.com>';
const mask=e=>e.replace(/^(.).*(@.*)$/,'$1***$2');
const money=n=>'$'+(Math.round(n*100)/100).toLocaleString('en-US',{minimumFractionDigits:n%1?2:0,maximumFractionDigits:2});
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

let ns=env.KV_NAMESPACE_ID;
if(!ns){const t=await readFile(path.join(root,'wrangler.toml'),'utf8');ns=(t.match(/id\s*=\s*"([0-9a-f]{32})"/)||[])[1]}
const acct=env.CLOUDFLARE_ACCOUNT_ID,tok=env.CLOUDFLARE_API_TOKEN;
if(!acct||!tok||!ns){console.log('Missing Cloudflare credentials or KV namespace; nothing to do.');process.exit(0)}
const api=`https://api.cloudflare.com/client/v4/accounts/${acct}/storage/kv/namespaces/${ns}`;
const H={authorization:`Bearer ${tok}`};
const cf=async(url,opt={})=>{const r=await fetch(url,{...opt,headers:{...H,...(opt.headers||{})}});if(!r.ok)throw new Error(`Cloudflare API ${r.status}: ${(await r.text()).slice(0,200)}`);return r};

// current prices
const feed=JSON.parse(await readFile(path.join(root,'public/deals.json'),'utf8'));
const now=new Map((feed.deals||[]).map(d=>[String(d.id).replace(/[^A-Za-z0-9-]/g,'-'),d]));

// list alert keys
const keys=[];let cursor='';
do{const j=await(await cf(`${api}/keys?prefix=alert:&limit=1000${cursor?`&cursor=${cursor}`:''}`)).json();keys.push(...j.result.map(k=>k.name));cursor=j.result_info?.cursor||''}while(cursor);
console.log(`${keys.length} saved alert(s); ${now.size} current deal(s).`);
if(!keys.length)process.exit(0);

// read values (100 per request)
const alerts=[];
for(let i=0;i<keys.length;i+=100){
  const chunk=keys.slice(i,i+100);
  const j=await(await cf(`${api}/bulk/get`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({keys:chunk})})).json();
  for(const k of chunk){const v=j.result.values?.[k];if(v)alerts.push({key:k,a:typeof v==='string'?JSON.parse(v):v})}
}

// decide which alerts fire
const byEmail=new Map(),updates=[];
for(const {key,a} of alerts){
  const d=now.get(a.id);if(!d)continue;
  const price=+d.price;
  if(price>a.target){ // price is above target again: re-arm so a later drop notifies again
    if(a.lastNotifiedPrice!=null){a.lastNotifiedPrice=null;updates.push({key,a})}
    continue;
  }
  if(a.lastNotifiedPrice!=null&&price>=a.lastNotifiedPrice*0.97)continue; // already told them about this price
  const list=byEmail.get(a.email)||[];list.push({key,a,d,price});byEmail.set(a.email,list);
}
console.log(`${byEmail.size} recipient(s) to notify${DRY?' (DRY RUN: no RESEND_API_KEY set, nothing will be sent)':''}.`);

async function send(email,items){
  const t=await unsubToken(env.UNSUB_SECRET||'',email);
  const unsub=`${SITE}/api/unsubscribe?e=${encodeURIComponent(email)}&t=${t}`;
  const n=items.length,subject=n===1?`Price drop: ${items[0].d.title.slice(0,70)} is now ${money(items[0].price)}`:`${n} price drops on items you are watching`;
  const rows=items.map(({a,d,price})=>{
    const pct=d.was>price?Math.round((1-price/d.was)*100):0;
    return {text:`${d.title} (${d.store})\nNow ${money(price)}${pct?` (${pct}% off ${money(d.was)})`:''} | your alert: ${money(a.target)}\n${SITE}/p/${a.id}/`,
      html:`<tr><td style="padding:12px 0;border-bottom:1px solid #DDE3DA"><a href="${SITE}/p/${esc(a.id)}/" style="color:#1E4D38;font-weight:700;font-size:16px;text-decoration:none">${esc(d.title)}</a><br><span style="color:#58665C">${esc(d.store)}</span><br><b style="color:#B71C3C;font-size:20px">${money(price)}</b>${pct?` <span style="color:#58665C">(${pct}% off ${money(d.was)})</span>`:''}<br><span style="color:#58665C;font-size:13px">Your alert price: ${money(a.target)}</span><br><a href="${SITE}/p/${esc(a.id)}/" style="display:inline-block;margin-top:6px;background:#1E4D38;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none;font-weight:700">See price history and deal</a></td></tr>`};
  });
  const foot=`You are getting this because you set a price alert on getdealsusa.com. ${env.MAIL_POSTAL_ADDRESS?env.MAIL_POSTAL_ADDRESS+'. ':''}Prices change quickly, so confirm at the store. We may earn a commission on purchases.`;
  const html=`<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;color:#14201A"><h2 style="margin:0 0 4px">Your price alert hit</h2><table width="100%" cellspacing="0" cellpadding="0">${rows.map(r=>r.html).join('')}</table><p style="color:#58665C;font-size:12px;margin-top:18px">${esc(foot)}<br><a href="${unsub}" style="color:#58665C">Unsubscribe</a></p></div>`;
  const text=`${rows.map(r=>r.text).join('\n\n')}\n\n${foot}\nUnsubscribe: ${unsub}\n`;
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:`Bearer ${env.RESEND_API_KEY}`,'content-type':'application/json'},
    body:JSON.stringify({from:FROM,to:[email],subject,html,text,headers:{'List-Unsubscribe':`<${unsub}>`,'List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}})});
  if(!r.ok)throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0,200)}`);
}

let sent=0,failed=0;
for(const [email,items] of byEmail){
  if(DRY){console.log(`  would email ${mask(email)}: ${items.map(i=>`${i.a.id.slice(0,28)} @ ${money(i.price)}`).join('; ')}`);continue}
  try{
    await send(email,items);sent++;
    for(const {key,a,price} of items){a.lastNotifiedPrice=price;a.lastNotifiedAt=new Date().toISOString();updates.push({key,a})}
  }catch(e){failed++;console.log(`  failed for ${mask(email)}: ${e.message}`)}
}

// write back state (keep the original 120-day expiry window from creation)
for(const {key,a} of updates){
  const left=Math.max(86400,Math.floor((Date.parse(a.createdAt)+120*864e5-Date.now())/1000));
  await cf(`${api}/values/${encodeURIComponent(key)}?expiration_ttl=${left}`,{method:'PUT',headers:{'content-type':'text/plain'},body:JSON.stringify(a)});
}
console.log(`Done. sent=${sent} failed=${failed} state-updates=${updates.length}`);
if(failed)process.exitCode=1;
