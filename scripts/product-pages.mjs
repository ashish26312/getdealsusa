// One page per product at /p/<id>/: price-history chart, buy-or-wait verdict, price-drop alert form.
// Products that drop out of deals.json are kept in data/archive.json so their pages keep working
// (marked "ended" and noindex) instead of turning into 404s.
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';

export const PRODUCT_CSS=`
.pg{display:grid;gap:16px;margin:18px 0}
@media(min-width:720px){.pg{grid-template-columns:200px 1fr}}
.ph{background:#fff;border:1px solid var(--ln);border-radius:14px;padding:10px;display:flex;align-items:center;justify-content:center;min-height:200px}
.ph img{max-width:100%;max-height:220px;object-fit:contain}
.big{font-size:34px;font-weight:800;color:var(--deal);line-height:1.1}.big s{font-size:18px;font-weight:500;color:var(--mu);margin-left:6px}
.vd{border-radius:12px;padding:12px 14px;margin:10px 0;border:1px solid var(--ln);background:var(--s)}
.vd b.t{display:inline-block;padding:2px 10px;border-radius:99px;font-size:14px;color:#fff;background:var(--br);margin-right:6px}
.vd.wait b.t,.vd.skip b.t{background:#A64A00}.vd.great b.t{background:#14702F}
.cta{display:inline-block;background:var(--br);color:#fff!important;font-weight:700;text-decoration:none;padding:10px 18px;border-radius:10px;margin:6px 8px 0 0}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:14px 0}
.stats div{background:var(--s);border:1px solid var(--ln);border-radius:12px;padding:10px 12px}.stats span{display:block;font-size:12px;color:var(--mu);text-transform:uppercase;letter-spacing:.04em}.stats b{font-size:20px}
.chart{background:var(--s);border:1px solid var(--ln);border-radius:14px;padding:10px;margin:14px 0}.chart svg{width:100%;height:auto;display:block}
.chart .ln{fill:none;stroke:var(--br);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}.chart .ar{fill:var(--br);opacity:.1}
.chart .ax{stroke:var(--ln);stroke-width:1}.chart text{fill:var(--mu);font-size:11px;font-family:inherit}.chart .us{stroke:var(--mu);stroke-dasharray:4 4;stroke-width:1}
.chart .cur{fill:var(--deal)}.chart .lo{fill:#14702F}
.al{background:var(--s);border:1px solid var(--ln);border-radius:14px;padding:14px;margin:18px 0}.al h2{margin:0 0 4px;font-size:20px}
.al form{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.al input{font:inherit;padding:10px 12px;border:1px solid var(--ln);border-radius:10px;background:var(--bg);color:var(--ink);min-width:0}
.al input[type=email]{flex:2 1 220px}.al .tg{flex:1 1 120px;display:flex;align-items:center;gap:4px}.al .tg input{width:100%}
.al button{font:inherit;font-weight:700;background:var(--br);color:#fff;border:0;border-radius:10px;padding:10px 18px;cursor:pointer}.al button[disabled]{opacity:.6}
.al .msg{flex-basis:100%;margin:2px 0 0;font-size:14px}.al .msg.ok{color:#14702F}.al .msg.er{color:var(--deal)}
.ended{background:#FFF1DC;color:#7A3E00;border:1px solid #F2C98F;border-radius:12px;padding:10px 14px;margin:12px 0}
table.ht{border-collapse:collapse;font-size:14px;margin:6px 0}table.ht td,table.ht th{border-bottom:1px solid var(--ln);padding:4px 14px 4px 0;text-align:left}
details.dt{margin:8px 0 18px}details.dt summary{cursor:pointer;color:var(--br);font-weight:600}
.rel{display:grid;gap:8px;padding:0;list-style:none}.rel a{font-weight:600}`;

const median=a=>{const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
const dayLabel=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});

function chartSvg(points,money,usual){
  const W=640,H=240,L=46,R=14,T=14,B=30;
  if(points.length<2)return '';
  const t=points.map(p=>Date.parse(p[0]+'T12:00:00Z')),v=points.map(p=>p[1]);
  const t0=t[0],t1=t[t.length-1]||t0+1;
  let lo=Math.min(...v,usual||Infinity),hi=Math.max(...v,usual||0);
  const pad=(hi-lo||hi*.1||1)*.15;lo=Math.max(0,lo-pad);hi=hi+pad;
  const x=ms=>L+(t1===t0?0:(ms-t0)/(t1-t0))*(W-L-R),y=p=>T+(1-(p-lo)/(hi-lo))*(H-T-B);
  // step line: a price holds until the next observation
  let d='';points.forEach((p,i)=>{const X=x(t[i]),Y=y(p[1]);d+=i?`H${X.toFixed(1)}V${Y.toFixed(1)}`:`M${X.toFixed(1)} ${Y.toFixed(1)}`});
  const area=d+`V${H-B}H${L}Z`;
  const ticks=[lo+(hi-lo)*.1,(lo+hi)/2,hi-(hi-lo)*.1];
  const minI=v.indexOf(Math.min(...v)),lastI=v.length-1;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Price history chart from ${dayLabel(points[0][0])} to ${dayLabel(points[lastI][0])}. Current ${money(v[lastI])}, lowest ${money(Math.min(...v))}, highest ${money(Math.max(...v))}.">`
   +ticks.map(k=>`<line class="ax" x1="${L}" x2="${W-R}" y1="${y(k).toFixed(1)}" y2="${y(k).toFixed(1)}"/><text x="${L-6}" y="${(y(k)+4).toFixed(1)}" text-anchor="end">${money(Math.round(k))}</text>`).join('')
   +(usual?`<line class="us" x1="${L}" x2="${W-R}" y1="${y(usual).toFixed(1)}" y2="${y(usual).toFixed(1)}"/><text x="${W-R}" y="${(y(usual)-5).toFixed(1)}" text-anchor="end">usual ${money(Math.round(usual))}</text>`:'')
   +`<path class="ar" d="${area}"/><path class="ln" d="${d}"/>`
   +(minI!==lastI?`<circle class="lo" cx="${x(t[minI]).toFixed(1)}" cy="${y(v[minI]).toFixed(1)}" r="5"/><text x="${x(t[minI]).toFixed(1)}" y="${(y(v[minI])+18).toFixed(1)}" text-anchor="middle">low ${money(v[minI])}</text>`:'')
   +`<circle class="cur" cx="${x(t[lastI]).toFixed(1)}" cy="${y(v[lastI]).toFixed(1)}" r="6"/>`
   +`<text x="${L}" y="${H-8}" text-anchor="start">${dayLabel(points[0][0])}</text><text x="${W-R}" y="${H-8}" text-anchor="end">${dayLabel(points[lastI][0])}</text></svg>`;
}

export async function buildProducts({root,pub,site,esc,css,money,fmtTime,deals,feed,footerLinks,robots,CATS,slug,demo,updated}){
  const archPath=path.join(root,'data/archive.json');
  let arch={};try{arch=JSON.parse(await readFile(archPath,'utf8'))}catch{}
  const rawById=new Map((feed.deals||[]).map(x=>[String(x.id).replace(/[^A-Za-z0-9-]/g,'-'),x]));
  const day=updated.toISOString().slice(0,10),seen=new Set();

  // 1. merge today's deals into the archive
  for(const d of deals){
    const raw=rawById.get(d.id)||{};let hist=(raw.history||[]).filter(h=>Array.isArray(h)&&+h[1]>0).map(h=>[String(h[0]).slice(0,10),+h[1]]);
    if(!hist.length||hist[hist.length-1][1]!==d.price||hist[hist.length-1][0]<day){
      if(hist.length&&hist[hist.length-1][0]===day)hist[hist.length-1][1]=d.price;else hist.push([day,d.price]);
    }
    const prev=arch[d.id]?.history||[],merged=new Map(prev.map(h=>[h[0],h[1]]));hist.forEach(h=>merged.set(h[0],h[1]));
    arch[d.id]={id:d.id,title:d.title,store:d.store,cat:d.cat,image:d.image||'',url:d.url||'',price:d.price,orig:d.orig,
      history:[...merged].sort((a,b)=>a[0]<b[0]?-1:1).slice(-120),firstSeen:arch[d.id]?.firstSeen||day,lastSeen:day,active:true};
    seen.add(d.id);
  }
  for(const id of Object.keys(arch))if(!seen.has(id))arch[id].active=false;
  // drop entries not seen for a year
  for(const id of Object.keys(arch))if(arch[id].lastSeen<new Date(Date.now()-365*864e5).toISOString().slice(0,10))delete arch[id];
  await writeFile(archPath,JSON.stringify(arch));

  await rm(path.join(pub,'p'),{recursive:true,force:true});
  const byId=new Map(deals.map(d=>[d.id,d])),pages=[],all=Object.values(arch);
  for(const a of all){
    const live=byId.get(a.id),p=`/p/${a.id}/`,url=site.url+p;
    const pts=a.history,prices=pts.map(h=>h[1]),cur=live?live.price:a.price;
    const lo=Math.min(...prices,cur),hi=Math.max(...prices,cur),usual=prices.length>=7?median(prices):null;
    const days=pts.length?Math.max(1,Math.round((Date.parse(pts[pts.length-1][0])-Date.parse(pts[0][0]))/864e5)+1):1;
    const cat=CATS[a.cat]?a.cat:'home',catName=CATS[cat].n;
    const v=live?live.v:null,orig=live?live.orig:a.orig,pct=orig>cur?Math.round((1-cur/orig)*100):0;
    const shortTitle=a.title.length>48?a.title.slice(0,47).replace(/\s+\S*$/,'')+'…':a.title;
    const title=`${shortTitle}: Price History & Alerts | ${site.name}`;
    const desc=live
      ?`${a.store} price tracker: ${a.title} is ${money(cur)} now${pct?` (${pct}% off)`:''}, lowest tracked ${money(lo)}. See the price history, buy-or-wait advice, and get an email when the price drops.`
      :`${a.title} at ${a.store}: this deal has ended. Last seen at ${money(a.price)}. See its price history.`;
    const suggest=Math.max(1,Math.floor(cur*.9));
    const rel=deals.filter(d=>d.cat===cat&&d.id!==a.id).sort((x,y)=>y.pct-x.pct).slice(0,4);
    const chart=chartSvg(pts,money,usual);
    const ld=[{'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:[['Home','/'],[`${catName} deals`,`/deals/${cat}/`],[shortTitle,p]].map((c,i)=>({'@type':'ListItem',position:i+1,name:c[0],item:site.url+c[1]}))}];
    if(live)ld.push({'@context':'https://schema.org','@type':'Product',name:a.title,...(a.image?{image:a.image}:{}),category:catName,
      offers:{'@type':'Offer',price:cur.toFixed(2),priceCurrency:'USD',...(a.url?{url:a.url}:{}),seller:{'@type':'Organization',name:a.store}}});
    const rb=demo||!live?'noindex,follow':robots;
    const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(url)}"><meta name="robots" content="${rb}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(site.name)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${site.url}/og-image.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:image" content="${site.url}/og-image.png"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest"><meta name="theme-color" content="#1E4D38"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g,'\\u003c')}</script><style>${css}${PRODUCT_CSS}</style></head>
<body><div class="w"><nav class="c" aria-label="Breadcrumb"><a href="/">Home</a> &rsaquo; <a href="/deals/${cat}/">${esc(catName)} deals</a> &rsaquo; ${esc(shortTitle)}</nav>
<h1>${esc(a.title)} price history</h1>
${live?'':`<p class="ended"><b>This deal has ended.</b> Last seen at ${esc(money(a.price))} on ${esc(dayLabel(a.lastSeen))}. The history below is kept for reference. <a href="/deals/${cat}/">See current ${esc(catName.toLowerCase())} deals</a>.</p>`}
<div class="pg"><div class="ph">${a.image?`<img src="${esc(a.image)}" alt="${esc(a.title)}" width="200" height="200" loading="eager" referrerpolicy="no-referrer">`:''}</div>
<div><p class="st" style="margin:0;color:var(--mu)">${esc(a.store)}</p>
<p class="big" style="margin:4px 0">${esc(money(cur))}${orig>cur?` <s>${esc(money(orig))}</s>`:''}</p>
${pct?`<p style="margin:0">${pct}% off the store's list price</p>`:''}
${v?`<div class="vd ${esc(v.tier)}"><b class="t">${esc(v.take)}</b>${v.badge.toLowerCase()===v.take.toLowerCase()?'':`<b>${esc(v.badge)}.</b> `}${esc(v.reason)}</div>`:''}
${live&&a.url?`<a class="cta" href="${esc(a.url)}" rel="sponsored nofollow noopener" target="_blank">See deal at ${esc(a.store)}</a>`:''}</div></div>
<div class="stats"><div><span>Now</span><b>${esc(money(cur))}</b></div><div><span>Lowest tracked</span><b>${esc(money(lo))}</b></div><div><span>Highest tracked</span><b>${esc(money(hi))}</b></div>${usual?`<div><span>Usual price</span><b>${esc(money(Math.round(usual)))}</b></div>`:''}<div><span>Days tracked</span><b>${days}</b></div></div>
<h2>Price history</h2>
<div class="chart">${chart||`<p class="m" style="padding:8px">We started tracking this price on ${esc(dayLabel(a.firstSeen))}. The chart appears once we have a few days of data.</p>`}</div>
${pts.length?`<details class="dt"><summary>Show prices by date</summary><table class="ht"><tbody>${[...pts].reverse().slice(0,40).map(h=>`<tr><th>${esc(dayLabel(h[0]))}</th><td>${esc(money(h[1]))}</td></tr>`).join('')}</tbody></table></details>`:''}
<section class="al" aria-labelledby="alh"><h2 id="alh">Get an email when the price drops</h2>
<p class="m" style="margin:0">Free. We email you once when ${esc(a.title.length>60?'this item':a.title)} reaches your price. Unsubscribe any time.</p>
<form id="alf" data-id="${esc(a.id)}" method="post" action="/api/alert"><input type="hidden" name="id" value="${esc(a.id)}"><p hidden><label>Leave empty <input name="bot-field" tabindex="-1" autocomplete="off"></label></p>
<input type="email" name="email" required placeholder="you@email.com" aria-label="Email address" autocomplete="email">
<label class="tg"><span>$</span><input type="number" name="target" min="1" step="0.01" value="${suggest}" aria-label="Alert me when the price is at or below"></label>
<button type="submit">Alert me</button><p class="msg" id="alm" role="status" aria-live="polite"></p></form></section>
${rel.length?`<h2>More ${esc(catName.toLowerCase())} deals</h2><ul class="rel">${rel.map(r=>`<li><a href="/p/${esc(r.id)}/">${esc(r.title)}</a> &middot; ${esc(r.store)} &middot; ${esc(money(r.price))} (${r.pct}% off)</li>`).join('')}</ul>`:''}
<p class="m">Prices are checked against the store page and tracked over time. The % off compares with the store's listed regular price, which is not always what the item recently sold for. ${esc(site.name)} may earn a commission when you buy through links on this page, at no extra cost to you.</p>
<nav class="ft" aria-label="Site"><a href="/">All deals</a> ${footerLinks(site)}</nav></div>
<script>(function(){var f=document.getElementById('alf'),m=document.getElementById('alm');if(!f)return;f.addEventListener('submit',function(e){e.preventDefault();var b=f.querySelector('button');b.disabled=true;m.className='msg';m.textContent='Saving…';
var fd=new FormData(f);fetch('/api/alert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:fd.get('id'),email:fd.get('email'),target:fd.get('target'),'bot-field':fd.get('bot-field')})})
.then(function(r){return r.json().catch(function(){return{}}).then(function(j){return[r.ok,j]})}).then(function(x){if(x[0]&&x[1].ok){m.className='msg ok';m.textContent='Done! We will email you at that address when the price hits $'+(+fd.get('target')).toFixed(2)+' or lower.';f.email.value=''}else{m.className='msg er';m.textContent=(x[1]&&x[1].message)||'Could not save that. Please check the email and try again.'}}).catch(function(){m.className='msg er';m.textContent='Network problem. Please try again.'}).then(function(){b.disabled=false})})})()</script>
</body></html>
`;
    await mkdir(path.join(pub,'p',a.id),{recursive:true});await writeFile(path.join(pub,'p',a.id,'index.html'),html);
    if(live)pages.push(p);
  }
  return {pages,count:all.length};
}
