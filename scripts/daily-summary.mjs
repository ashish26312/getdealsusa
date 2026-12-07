#!/usr/bin/env node
// Emails the site owner a short daily summary of new sign-ups (price alerts + newsletter).
// Runs once a day from .github/workflows/daily-summary.yml. Skips the email on days with nothing new.
//
// Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, RESEND_API_KEY, OWNER_EMAIL (secrets),
//      MAIL_FROM (variable), SUMMARY_HOURS (optional, default 24), SEND_EMPTY=1 to email even with nothing new.
// This repo is public, so logs never show email addresses.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const env=process.env,SITE=(env.SITE_URL||'https://www.getdealsusa.com').replace(/\/$/,'');
const FROM=env.MAIL_FROM||'GetDealsUSA <alerts@mail.getdealsusa.com>';
const HOURS=+env.SUMMARY_HOURS||24,since=Date.now()-HOURS*36e5;
const money=n=>'$'+(Math.round(n*100)/100).toLocaleString('en-US',{minimumFractionDigits:n%1?2:0,maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

const t=await readFile(path.join(root,'wrangler.toml'),'utf8');
const ns=env.KV_NAMESPACE_ID||(t.match(/id\s*=\s*"([0-9a-f]{32})"/)||[])[1];
const acct=env.CLOUDFLARE_ACCOUNT_ID,tok=env.CLOUDFLARE_API_TOKEN;
if(!acct||!tok||!ns){console.log('Missing Cloudflare credentials; nothing to do.');process.exit(0)}
const api=`https://api.cloudflare.com/client/v4/accounts/${acct}/storage/kv/namespaces/${ns}`;
const cf=async(url,opt={})=>{const r=await fetch(url,{...opt,headers:{authorization:`Bearer ${tok}`,...(opt.headers||{})}});if(!r.ok)throw new Error(`Cloudflare API ${r.status}: ${(await r.text()).slice(0,200)}`);return r};

// every key except rate-limit counters
const keys=[];let cursor='';
do{const j=await(await cf(`${api}/keys?limit=1000${cursor?`&cursor=${cursor}`:''}`)).json();keys.push(...j.result.map(k=>k.name).filter(k=>!k.startsWith('rl:')));cursor=j.result_info?.cursor||''}while(cursor);

const alerts=[],subs=[];
for(let i=0;i<keys.length;i+=100){
  const chunk=keys.slice(i,i+100);
  const j=await(await cf(`${api}/bulk/get`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({keys:chunk})})).json();
  for(const k of chunk){
    let v=j.result.values?.[k];if(!v)continue;
    try{v=typeof v==='string'?JSON.parse(v):v}catch{continue}
    if(k.startsWith('alert:'))alerts.push(v);else if(k.includes('@'))subs.push(v);
  }
}
const isNew=ts=>ts&&Date.parse(ts)>=since;
const newAlerts=alerts.filter(a=>isNew(a.createdAt)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
const newSubs=subs.filter(s=>isNew(s.subscribedAt));
const people=new Set(alerts.map(a=>a.email));
console.log(`Last ${HOURS}h: ${newAlerts.length} new alert(s), ${newSubs.length} new newsletter sign-up(s). Totals: ${alerts.length} alerts from ${people.size} people, ${subs.length} newsletter.`);

if(!newAlerts.length&&!newSubs.length&&!env.SEND_EMPTY){console.log('Nothing new; no email sent.');process.exit(0)}
if(!env.RESEND_API_KEY||!env.OWNER_EMAIL){console.log('RESEND_API_KEY or OWNER_EMAIL not set; not sending.');process.exit(0)}

// most-watched products overall
const watch=new Map();
for(const a of alerts){const w=watch.get(a.id)||{id:a.id,title:a.title,store:a.store,n:0};w.n++;watch.set(a.id,w)}
const top=[...watch.values()].sort((a,b)=>b.n-a.n).slice(0,5);

const day=new Date().toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'America/New_York'});
const subject=`GetDealsUSA daily: ${newAlerts.length} new alert${newAlerts.length===1?'':'s'}, ${newSubs.length} new subscriber${newSubs.length===1?'':'s'}`;
const td='padding:6px 8px;border-bottom:1px solid #DDE3DA;vertical-align:top';
const alertRows=newAlerts.map(a=>`<tr><td style="${td}"><a href="${SITE}/p/${esc(a.id)}/" style="color:#1E4D38">${esc(a.title)}</a><br><span style="color:#58665C">${esc(a.store)} · was ${money(a.priceAtSignup)} · wants ${money(a.target)}</span></td><td style="${td}">${esc(a.email)}</td></tr>`).join('');
const subRows=newSubs.map(s=>`<tr><td style="${td}">${esc(s.email)}</td><td style="${td}">${esc(s.country||'')}</td></tr>`).join('');
const topRows=top.map(w=>`<li><a href="${SITE}/p/${esc(w.id)}/" style="color:#1E4D38">${esc(w.title)}</a> (${esc(w.store)}): ${w.n} watching</li>`).join('');
const html=`<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:620px;margin:0 auto;color:#14201A">
<h2 style="margin:0 0 4px">Daily sign-ups · ${esc(day)}</h2>
<p style="color:#58665C;margin:0 0 16px">Last ${HOURS} hours. Totals now: <b>${alerts.length}</b> active price alerts from <b>${people.size}</b> people, <b>${subs.length}</b> newsletter subscribers.</p>
<h3 style="margin:16px 0 6px">New price alerts (${newAlerts.length})</h3>${newAlerts.length?`<table width="100%" cellspacing="0" cellpadding="0" style="font-size:14px">${alertRows}</table>`:'<p style="color:#58665C">None.</p>'}
<h3 style="margin:16px 0 6px">New newsletter sign-ups (${newSubs.length})</h3>${newSubs.length?`<table width="100%" cellspacing="0" cellpadding="0" style="font-size:14px">${subRows}</table>`:'<p style="color:#58665C">None.</p>'}
${top.length?`<h3 style="margin:16px 0 6px">Most-watched products</h3><ol style="padding-left:20px;font-size:14px">${topRows}</ol>`:''}
<p style="color:#58665C;font-size:12px;margin-top:18px">Sent to the site owner only. Subscriber details are private; don't forward this email.</p></div>`;
const text=`Daily sign-ups, ${day} (last ${HOURS}h)
Totals: ${alerts.length} alerts from ${people.size} people, ${subs.length} newsletter subscribers.

New price alerts (${newAlerts.length}):
${newAlerts.map(a=>`- ${a.title} (${a.store}) was ${money(a.priceAtSignup)}, wants ${money(a.target)} - ${a.email}`).join('\n')||'None.'}

New newsletter sign-ups (${newSubs.length}):
${newSubs.map(s=>`- ${s.email}${s.country?` (${s.country})`:''}`).join('\n')||'None.'}

Most-watched:
${top.map(w=>`- ${w.title} (${w.store}): ${w.n}`).join('\n')||'None.'}
`;
const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:`Bearer ${env.RESEND_API_KEY}`,'content-type':'application/json'},
  body:JSON.stringify({from:FROM,to:[env.OWNER_EMAIL],subject,html,text})});
if(!r.ok){console.log(`Resend ${r.status}: ${(await r.text()).slice(0,200)}`);process.exit(1)}
console.log('Summary emailed to the owner.');
