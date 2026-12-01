import {POLICY,REVIEW_AFTER} from './policy.mjs';
import {command,validateOptions} from './scanner.mjs';
export const APPLICATION_ID='1566896795152416808';
export const PUBLIC_KEY='75bc1b110835a39b8f77a6bb0416124159860b7a2e6e64b61fc74b8b599e3cec';
const encoder=new TextEncoder();
export async function verifyDiscord(request,body,key=PUBLIC_KEY,now=Date.now()){
 const signature=request.headers.get('x-signature-ed25519'),timestamp=request.headers.get('x-signature-timestamp');
 if(!/^[0-9a-f]{128}$/i.test(signature||'')||!/^\d+$/.test(timestamp||'')||Math.abs(now/1000-Number(timestamp))>300||!/^[0-9a-f]{64}$/i.test(key))return false;
 try{const bytes=s=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));const k=await crypto.subtle.importKey('raw',bytes(key),{name:'Ed25519'},false,['verify']);return await crypto.subtle.verify('Ed25519',k,bytes(signature),encoder.encode(timestamp+body));}catch{return false;}
}
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const ephemeral=content=>json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const DASHBOARD_ORIGIN='https://lucksociety.github.io';
const DASHBOARD_COOLDOWN_MS=3*60000;
const cors={'Access-Control-Allow-Origin':DASHBOARD_ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'86400','Vary':'Origin','Cache-Control':'no-store'};
const corsJson=(body,status=200)=>Response.json(body,{status,headers:cors});
// Dashboard SCAN button: run the default /polysharp conviction scan and post the top 10 to the channel webhook.
export async function dashboardScan(request,env,now=Date.now()){
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(request.method!=='POST')return corsJson({ok:false,error:'Method not allowed'},405);
 if(request.headers.get('Origin')!==DASHBOARD_ORIGIN)return new Response('Forbidden',{status:403});
 const webhook=String(env.DASHBOARD_WEBHOOK_URL||'');
 if(!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook))return corsJson({ok:false,error:'Discord channel webhook is not configured'},503);
 if(!env.SCANS||!env.CACHE)return corsJson({ok:false,error:'Background scanner is not ready'},503);
 const bucket=Math.floor(now/DASHBOARD_COOLDOWN_MS),id=`dash-${bucket}`;
 try{
  await env.SCANS.create({id,params:{source:'dashboard',webhook,receivedAt:now,options:validateOptions([])}});
  return corsJson({ok:true,queued:true},202);
 }catch{
  return corsJson({ok:false,cooldown:Math.ceil(((bucket+1)*DASHBOARD_COOLDOWN_MS-now)/1000)},429);
 }
}
// Alert trigger, called by the scheduled watcher (scripts/watch.mjs) when it sees a new big bet. The worker rescans and posts
// only cards it has not alerted before, so calling this cannot make it repeat or invent a post. Bounded per 15 minutes and per day.
const ALERT_COOLDOWN_MS=15*60000,ALERT_DAILY_LIMIT=16;
export async function alertScan(request,env,now=Date.now()){
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 const webhook=String(env.DASHBOARD_WEBHOOK_URL||'');
 if(!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook))return json({ok:false,error:'Discord channel webhook is not configured'},503);
 if(!env.SCANS||!env.CACHE)return json({ok:false,error:'Background scanner is not ready'},503);
 const budgetKey='alert-budget/'+new Date(now).toISOString().slice(0,10),used=Number(await env.CACHE.get(budgetKey))||0;
 if(used>=ALERT_DAILY_LIMIT)return json({ok:false,error:'Daily alert scan limit reached'},429);
 const bucket=Math.floor(now/ALERT_COOLDOWN_MS);
 try{
  await env.SCANS.create({id:`alert-${bucket}`,params:{source:'alert',webhook,receivedAt:now,options:{...validateOptions([]),limit:10}}});
  await env.CACHE.put(budgetKey,String(used+1),{expirationTtl:2*86400});
  return json({ok:true,queued:true},202);
 }catch{return json({ok:false,cooldown:Math.ceil(((bucket+1)*ALERT_COOLDOWN_MS-now)/1000)},429);}
}
// Aggregate paper results only; no wallets' private data, journal entries or credentials.
export async function scorecard(request,env){
 if(request.method!=='GET')return json({ok:false,error:'Method not allowed'},405);
 const body=env.CACHE?await env.CACHE.get('scorecard/v1/latest','json'):null;
 return Response.json(body||{empty:true},{headers:{'Access-Control-Allow-Origin':DASHBOARD_ORIGIN,'Vary':'Origin','Cache-Control':'public, max-age=300'}});
}
export async function handle(request,env){
 const url=new URL(request.url);
 if(request.method==='GET'&&url.pathname==='/health'){
  const tick=env.CACHE?await env.CACHE.get('watcher/v1/tick','json'):null,completed=env.CACHE?await env.CACHE.get('watcher/v1/completed','json'):null;
  const late=!tick?.queued||Date.now()-tick.at>25*60000||!completed||Date.now()-completed.at>40*60000;
  return json({ok:true,command:'polysharp',ready:Boolean(env.SCANS&&env.CACHE),mode:'paper',signalJournal:true,dashboardRelay:Boolean(env.DASHBOARD_WEBHOOK_URL),cardGate:Boolean(env.CARDS),policy:POLICY,reviewAfter:REVIEW_AFTER,watcher:{intervalMinutes:15,tick,completed,late,healthy:!late&&completed?.complete===true}});
 }
 if(url.pathname==='/scan')return dashboardScan(request,env);
 if(url.pathname==='/alert')return alertScan(request,env);
 if(url.pathname==='/scorecard')return scorecard(request,env);
 if(request.method!=='POST'||url.pathname!=='/interactions')return new Response('Not found',{status:404});
 if(Number(request.headers.get('Content-Length'))>65536)return new Response('Too large',{status:413});
 const body=await request.text();if(encoder.encode(body).length>65536)return new Response('Too large',{status:413});
 if(!await verifyDiscord(request,body,env.DISCORD_PUBLIC_KEY||PUBLIC_KEY))return new Response('Invalid signature',{status:401});
 let interaction;try{interaction=JSON.parse(body);}catch{return new Response('Invalid JSON',{status:400});}
 if(interaction.type===1)return json({type:1});
 if(interaction.application_id!==(env.DISCORD_APPLICATION_ID||APPLICATION_ID))return new Response('Wrong application',{status:403});
 const name=interaction.data?.name;
 if(interaction.type!==2||!['polysharp','predictions'].includes(name))return ephemeral('This endpoint handles /polysharp and /predictions.');
 if(!/^\d{16,22}$/.test(interaction.id||'')||!interaction.token||!/^\d{16,22}$/.test(interaction.guild_id||''))return ephemeral('Use /polysharp in a server where the app is installed.');
 const allowed=String(env.ALLOWED_GUILD_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);if(allowed.length&&!allowed.includes(interaction.guild_id))return ephemeral('This server is not enabled for /polysharp.');
 let options;try{options=name==='predictions'?{ranking:'predictions'}:validateOptions(interaction.data.options||[]);}catch{return ephemeral('Invalid options. Use the choices and numeric ranges shown by Discord.');}
 if(!env.SCANS||!env.CACHE)return ephemeral('Polysharp is being configured. The background scanner is not ready yet.');
 const receivedAt=Date.now(),id=`${name==='predictions'?'pred':'scan'}-${interaction.guild_id}-${Math.floor(receivedAt/60000)}`;
 try{
  await env.SCANS.create({id,params:{applicationId:interaction.application_id,token:interaction.token,interactionId:interaction.id,guildId:interaction.guild_id,channelId:interaction.channel_id||null,receivedAt,options}});
  // Public deferred response; the workflow edits this same message, without extra channel posts.
  return json({type:5});
 }catch{
  try{const previous=await env.SCANS.get(id);const status=await previous.status();if(status.status)return ephemeral('A scan was already requested in this server during this minute. Please try again in a minute.');}catch{}
  return ephemeral('The background scan could not be queued. Please try again shortly.');
 }
}
const DASHBOARD='https://lucksociety.github.io/polymarket-sharp-scanner/';
const safe=x=>String(x??'').replace(/([\\`*_{}\[\]()<>~|])/g,'\\$1').replace(/@/g,'@\u200b').slice(0,180);
const percent=x=>Number.isFinite(x)?(100*x).toFixed(1)+'%':'unknown';
export function report({bets=[],warnings=[],positionCount=0,rosterCount=0,scannedWallets=rosterCount,candidateCount=0,historyCount=0,historyPending=0,options,complete=true,now=Date.now()}){
 const description=complete?(bets.length?'Qualifying **model candidates**, ranked by conservative expected return after fees.':'**No bets passed the configured filters.** No fallback picks were promoted.'):'**Scan incomplete — no qualifying picks published.** Missing wallet or market data prevents a reliable support/opposition check.';
 const embeds=[{title:'☘ Luck Society · /polysharp',color:0xd4b259,description:description+`\n${positionCount} positions loaded · ${scannedWallets}/${rosterCount} wallets scanned · ${candidateCount} upcoming candidates\nSport: ${safe(options.sport)} · Budget: $${options.settings.budget.toFixed(0)} · Min edge: ${(options.settings.minEdge*100).toFixed(1)}¢ · Min estimated win: ${percent(options.settings.minWin)}`,
  fields:[{name:'History coverage',value:`${historyCount} modeled observations available.${historyPending?' '+historyPending+' wallet histories are building or refreshing in the background.':''}`.slice(0,1000)},{name:'Method',value:'Polymarket-only historical model, not independent sportsbook odds. Historical trader entries use an assumed fee scenario; they do not prove copy-fill profitability. Current quotes include market fees and depth.'}],timestamp:new Date(now).toISOString()}];
 if(complete)for(const [i,a]of bets.slice(0,options.limit).entries()){
  const p=a.p,cl=a.cons;
  embeds.push({title:`${i+1}. ${safe(p.title)}`.slice(0,240),url:'https://polymarket.com/event/'+encodeURIComponent(p.eventSlug),color:0x24844b,
   description:`**${safe(p.outcome)}** · ${safe(p.sport)}\nAll-in entry **${(a.ex.allIn*100).toFixed(2)}¢** · conservative edge **${(a.edge*100).toFixed(2)}¢**\nEstimated win: **${percent(a.b.fair)}**; conservative: **${percent(a.b.low)}**\nModeled return on cost: **${percent(a.roi)}**\nQualified support / opposition: **${cl.qualified} / ${cl.opposingQualified}**\nRepresentative: ${safe(p.trader)} · ${a.b.games} prior games in price bucket\nStarts <t:${Math.floor(p.game/1000)}:f> · Quote <t:${Math.floor(a.quoteAt/1000)}:R>`,footer:{text:'Estimate, not a guaranteed winner. Quotes can change immediately.'}});
 }
 if(warnings.length)embeds[0].fields.push({name:'Data notes',value:warnings.slice(0,5).map(x=>safe(x)).join('\n').slice(0,1000)});
 const size=()=>embeds.reduce((n,e)=>n+(e.title?.length||0)+(e.description?.length||0)+(e.footer?.text?.length||0)+(e.fields||[]).reduce((s,f)=>s+f.name.length+f.value.length,0),0);
 while(size()>5800&&embeds.length>1)embeds.pop();
 return {content:'',embeds,allowed_mentions:{parse:[]}};
}
export function convictionReport({plays=[],positions=[],warnings=[],positionCount=positions.length,rosterCount=0,scannedWallets=0,complete=true,options,asOf=Date.now()}){
 const summary=complete?'Highest-conviction upcoming bets from the dashboard.':'Partial scan — highest conviction among loaded wallets; missing wallets may change the ranking.';
 const embeds=[{title:'☘ Luck Society · Highest Conviction',color:0xd4b259,description:summary+`\n${positionCount.toLocaleString()} positions loaded · ${scannedWallets}/${rosterCount} wallets scanned\nSport: ${safe(options.sport)} · Minimum $1,000 position / 4% open cost share · $25,000 minimum book`,fields:[{name:'Ranking',value:'Net directional entry cost ÷ the bettor’s total open entry cost, highest first. One bet per bettor and market, matching the dashboard’s top cards. Conviction measures concentration; it is not a verified edge or win probability.'}],timestamp:new Date(asOf).toISOString()}];
 if(!plays.length)embeds[0].fields.push({name:'No matching upcoming bets',value:'No loaded positions match the dashboard’s conviction filters.'});
 for(const [i,p]of plays.slice(0,options.limit).entries()){
  const supporters=new Set(positions.filter(x=>x.conditionId===p.conditionId&&x.outcomeIndex===p.outcomeIndex&&x.netShares>0).map(x=>x.wallet));
  const opponents=new Set(positions.filter(x=>x.conditionId===p.conditionId&&x.outcomeIndex!==p.outcomeIndex&&x.netShares>0).map(x=>x.wallet));
  const tier=p.conv>=.1?'MAX':p.conv>=.04?'HIGH':p.conv>=.01?'MEDIUM':'LOW';
  embeds[0].fields.push({name:`${i+1}. ${safe(p.title).slice(0,120)}`,value:`**${safe(p.outcome).slice(0,100)}** · **${percent(p.conv)} · ${tier} conviction** · **Price: ${Number.isFinite(Number(p.curPrice))&&p.curPrice!=null?(Number(p.curPrice)*100).toFixed(1)+'¢':'unavailable'}**\n${safe(p.trader).slice(0,80)} · $${p.remainingCost.toLocaleString('en-US',{maximumFractionDigits:0})} net entry cost\nSupport / opposition: ${supporters.size} / ${opponents.size} · Starts <t:${Math.floor(p.game/1000)}:f>`});
 }
 if(warnings.length)embeds[0].fields.push({name:'Data notes',value:warnings.slice(0,3).map(safe).join('\n').slice(0,700)});
 return {content:`[Open the Luck Society dashboard](${DASHBOARD})`,embeds,allowed_mentions:{parse:[]}};
}
export function predictionsReport(plays,wallets,total,count,warnings){
 const description=[
  warnings.length?'Partial scan. Missing data may change the rankings.':'Highest conviction among tracked non-sports positions resolving within 30 days.',
  `${wallets}/${total} wallets scanned · ${count.toLocaleString()} open positions`,
  'Conviction is the position’s share of the trader’s open book.',
  ...warnings.slice(0,4).map(safe)
 ].join('\n');
 const fields=plays.map((p,i)=>({
  name:`${i+1}. ${safe(p.title).slice(0,120)}`,
  value:`**${safe(p.outcome).slice(0,100)} · ${percent(p.conv)} of book** · Price: ${Number.isFinite(Number(p.curPrice))&&p.curPrice!=null?(Number(p.curPrice)*100).toFixed(1)+'¢':'unavailable'}\n${safe(p.trader).slice(0,80)} · $${p.currentValue.toLocaleString('en-US',{maximumFractionDigits:0})} · ${p.category} · Ends <t:${Math.floor(p.end/1000)}:d>`
 }));
 if(!fields.length)fields.push({name:'No matching plays',value:'No loaded positions met the scanner’s filters.'});
 return {content:'[Open the Smart Money Scanner](https://lucksociety.github.io/polymarket-smart-money-scanner/)',embeds:[{title:'☘ Luck Society · Smart Money Predictions',color:0xd4b259,description,fields}],allowed_mentions:{parse:[]}};
}
export async function editReply(job,payload,fetcher=fetch){
 if(job.source==='dashboard'||job.source==='alert'){
  // Dashboard-triggered scans post one new message to the configured channel webhook.
  const r=await fetcher(job.webhook+'?wait=true',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,content:payload.content||'☘ Triggered from the dashboard SCAN button',allowed_mentions:{parse:[]}}),signal:AbortSignal.timeout(15000)});
  if(!r.ok){await r.body?.cancel();throw Error('Discord webhook HTTP '+r.status);}let message;try{message=await r.json();}catch{}return {delivered:true,messageId:message?.id||null,channelId:message?.channel_id||null};
 }
 const url=`https://discord.com/api/v10/webhooks/${job.applicationId}/${encodeURIComponent(job.token)}/messages/@original`;
 const r=await fetcher(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
 if(!r.ok){await r.body?.cancel();throw Error('Discord response HTTP '+r.status);}let message;try{message=await r.json();}catch{}return {delivered:true,messageId:message?.id||null,channelId:message?.channel_id||null};
}
export async function register(token,fetcher=fetch,definition=command,applicationId=APPLICATION_ID){
 const r=await fetcher(`https://discord.com/api/v10/applications/${applicationId}/commands`,{method:'POST',headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},body:JSON.stringify(definition),signal:AbortSignal.timeout(20000)});
 if(!r.ok){await r.body?.cancel();throw Error('Command registration HTTP '+r.status);}const result=await r.json();return {id:result.id,name:result.name,application_id:result.application_id};
}
