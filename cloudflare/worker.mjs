import {pacedRead} from './public-requests.mjs';
import {POLICY,REVIEW_AFTER,RULES,cardGate,cardId,cardDay} from './policy.mjs';
import {CardGate} from './card-gate.mjs';
export {CardGate};
import {WorkflowEntrypoint} from 'cloudflare:workers';
import E from '../engine.js';
import {scanReport} from './scan-report.mjs';
import {selectWatchlist,freezeRun,putPrepared,journalKey,publicationKey,settlementKey,closeKey} from './journal.mjs';
import {handle,report,convictionReport,predictionsReport,editReply} from './discord.mjs';
import {CORE,roster,collect,quote,assessOne,rankUnique,readPublic,buildHistory,pool,fetchWallet,compactWalletPage,postable,fitResult,alertFlow,timelyQuote,validateOptions} from './scanner.mjs';

import {predictionsRoster,fetchPredictionsWallet,rankPredictions} from './predictions.mjs';
import {LATEST,RESULTS,LEDGER,ledgerKey,alertKey,ledgerEntries,appendLedger,firstPerGame,summarize,scorecardPayload} from './scorecard.mjs';

// The timer directly launches the scan: no GitHub scheduler or duplicate pre-scan.
async function scheduled(event,env){
 const at=event?.scheduledTime||Date.now(),d=new Date(at);
 if(event?.cron==='*/15 * * * *'){
  const id='alert-'+Math.floor(at/(15*60000));
  try{
   if(!env.CARDS||!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(String(env.DASHBOARD_WEBHOOK_URL||'')))throw Error('Watcher dependencies unavailable');
   await env.SCANS.create({id,params:{source:'alert',webhook:env.DASHBOARD_WEBHOOK_URL,receivedAt:at,options:validateOptions([])}});
   await env.CACHE.put('watcher/v1/tick',JSON.stringify({at,queued:true,id,policy:POLICY}));
  }catch{
   // Duplicate bucket means another trigger already queued this scan; never launch a second one.
   let existing=false;try{await (await env.SCANS.get(id)).status();existing=true;}catch{}
   await env.CACHE.put('watcher/v1/tick',JSON.stringify({at,queued:existing,id,policy:POLICY,error:existing?null:'Alert scan could not be queued'}));
  }return;
 }
 try{await env.SCANS.create({id:'scorecard-'+d.toISOString().slice(0,10),params:{kind:'scorecard',post:d.getUTCDay()===1}});}catch{}
}
async function alertOutcome(step,env,value){
 await step.do('record-alert-outcome',()=>env.CACHE.put('watcher/v1/completed',JSON.stringify({...value,at:Date.now(),policy:POLICY})));
 return value;
}
export default {fetch:handle,scheduled};
const opts={retries:{limit:2,delay:'10 seconds',backoff:'exponential'},timeout:'45 seconds'};
async function digest(text){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('').slice(0,32);}
function durableGet(step,phase,deadline=Infinity,budget={used:0,limit:40},env){
 const maxCalls=phase==='scan'?25:phase==='final-quote'?20:40;let calls=0,failed=false;const conditions=new Set();
 const get=async (url,conditionIds)=>{
  if(Date.now()>deadline||++calls>maxCalls){failed=true;throw Error('Public query budget exceeded');}
  try{const name=phase+'-'+await digest(url);const selected=conditionIds||(phase==='history'&&new URL(url).hostname==='gamma-api.polymarket.com'?new Set(conditions):undefined);
   await step.sleep(name+'-pace','1 second');
   if(++budget.used>budget.limit)throw Error('Invocation request budget exhausted');
   const value=env&&new URL(url).hostname==='data-api.polymarket.com'?await pacedRead(step,env,name,url,selected,{read:readPublic,deadline}):await step.do(name,opts,()=>readPublic(url,selected));
   for(const row of value?.data||[])if(row.condition_id)conditions.add(row.condition_id);
   return value;
  }catch(e){failed=true;throw e;}
 };get.failed=()=>failed;get.exhausted=()=>calls>maxCalls;return get;
}
async function launchBatch(step,env,name,jobs){
 for(let offset=0;offset<jobs.length;offset+=100){
  const part=jobs.slice(offset,offset+100),label=name+(offset?'-'+offset:'');
  await step.sleep(label+'-admission-pace','1 second');
  await step.do(label,opts,async()=>{
   // Array-form batches can silently omit entries. The object form exposes individual admission failures.
   const r=await env.SCANS.createBatch({instances:part}),known=new Set((r.created||[]).map(x=>x.id));
   for(const e of r.errors||[]){if(e.code!==10405&&e.code!==10415)throw Error('Child batch admission failed: '+e.code);known.add(e.id||part[e.index]?.id);}
   if(part.some(j=>!known.has(j.id)))throw Error('Child batch admission incomplete');
   return part.map(j=>j.id);
  });
 }
}
async function result(step,env,id,deadline=Infinity){
 for(let i=0;i<100;i++){
  if(Date.now()>deadline)throw Error('Scan deadline reached');
  const value=await step.do('read-'+id+'-'+i,()=>env.CACHE.get('result/'+id,{type:'json',cacheTtl:30}));
  if(value){if(!value.ok)throw Error('Complete child scan unavailable');return value.value;}
  await step.sleep('wait-'+id+'-'+i,'5 seconds');
 }throw Error('Child scan timed out');
}
function historyGet(step,env,job){
 let requests=0,exhausted=false,failed=false;const conditions=new Set();
 const get=async url=>{
  const hash=await digest(job.trader.wallet+'|'+job.asOf+'|'+url),key='history-page/'+hash;
  const slim=value=>job.kind==='wallet'&&new URL(url).pathname==='/v2/positions'&&value?compactWalletPage(value):value;
  const cached=await step.do('cached-'+hash,async()=>slim(await env.CACHE.get(key,{type:'json',cacheTtl:30})));
  let value=cached;
  if(value===null){
   if(requests>=20){exhausted=true;throw Error('Continue history in next bounded job');}
   requests++;
   try{
    await step.sleep('pace-'+hash,job.kind==='wallet'?'1 second':'2 seconds');
    const ids=new URL(url).hostname==='gamma-api.polymarket.com'?new Set(conditions):undefined;
    value=new URL(url).hostname==='data-api.polymarket.com'?slim(await pacedRead(step,env,'public-'+hash,url,ids,{read:readPublic,deadline:job.kind==='wallet'?job.asOf+10*60000:Infinity})):await step.do('public-'+hash,{...opts,retries:{limit:1,delay:'15 seconds',backoff:'exponential'}},async()=>slim(await readPublic(url,ids)));
    await step.do('cache-'+hash,()=>env.CACHE.put(key,JSON.stringify(value),{expirationTtl:86400}));
   }catch(e){failed=true;throw e;}
  }
  for(const row of value?.data||[])if(row.condition_id)conditions.add(row.condition_id);
  return value;
 };get.exhausted=()=>exhausted;get.failed=()=>failed;return get;
}
const historyKey=w=>'history-v6/'+w.toLowerCase();
async function loadEvidence(step,env,traders,asOf){
 const rows=await pool(traders,3,t=>step.do('history-cache-'+t.wallet,()=>env.CACHE.get(historyKey(t.wallet),'json')));
 const history=[],missing=[],manifest=[];
 for(let i=0;i<traders.length;i++){
  const r=rows[i];
  if(r?.ready===true&&r.builtAt<=asOf&&asOf-r.builtAt<24*3600000&&Array.isArray(r.records)){history.push(...r.records);manifest.push({wallet:traders[i].wallet,builtAt:r.builtAt,key:'evidence/v1/'+traders[i].wallet.toLowerCase()+'/'+r.builtAt,records:r.records.length});}
  if(!r||r.ready!==true||!Array.isArray(r.records)||r.builtAt>asOf||asOf-r.builtAt>24*3600000)missing.push(traders[i]);
 }
 return {evidence:{version:1,odds:[],history,clusters:{}},missing,manifest};
}
async function warmHistory(step,env,traders,asOf){
 const day=new Date(asOf).toISOString().slice(0,10);
 const jobs=traders.map((t,i)=>({id:`history-v6-${day}-${t.wallet}`,params:{kind:'history',trader:t,asOf,delay:720000+i*20000}}));
 try{await launchBatch(step,env,'warm-histories',jobs);return jobs.length;}catch{return 0;}
}
export class PolysharpWorkflow extends WorkflowEntrypoint{
 async run(event,step){
  const job=event.payload;
  if(job.kind==='transport-check'&&job.source==='verification'){
   if(!/^0x[0-9a-f]{40}$/.test(job.wallet||''))throw Error('Invalid probe wallet');
   const get=durableGet(step,'transport-check',Date.now()+120000,undefined,this.env);
   try{const page=await get('https://data-api.polymarket.com/v2/positions?user='+job.wallet+'&status=OPEN&limit=1000&filter_type=TOKENS&filter_amount=0&sort_by=CURRENT_VALUE');return{ok:true,rows:page.data?.length};}catch(error){return{ok:false,error:error.message};}
  }
  if(job.kind==='close'||job.kind==='settlement')return observeMarket(job,step,this.env);
  if(job.kind==='scorecard')return scorecardJob(job,step,this.env);
  if(job.kind==='wallet'||job.kind==='quote'){
   if(job.delay)await step.sleep('stagger-start',job.delay);
   let output;
   try{
    const get=job.kind==='wallet'?historyGet(step,this.env,job):durableGet(step,'child',Infinity,undefined,this.env);
    let value;
    try{value=job.kind==='wallet'?await (job.predictions?fetchPredictionsWallet:fetchWallet)(job.trader,get,job.asOf):await quote(job.position,get);}
    catch(error){
     if(job.kind==='wallet'&&get.exhausted()&&!get.failed()&&(job.sequence||0)<10){
      const sequence=(job.sequence||0)+1,id='wallet-more-'+await digest((job.resultId||event.instanceId)+'|'+sequence);
      await step.do('continue-wallet',()=>this.env.SCANS.create({id,params:{...job,sequence,resultId:job.resultId||event.instanceId,delay:1000}}).then(()=>true));
      return {continuing:true,sequence};
     }throw error;
    }
    output={ok:true,value:job.kind==='wallet'&&!job.predictions?fitResult(value):value};
   }catch{output={ok:false};}
   await step.do('save-child-result',()=>this.env.CACHE.put('result/'+(job.resultId||event.instanceId),JSON.stringify(output),{expirationTtl:900}));
   return {ok:output.ok};
  }
  if(job.kind==='history'){
   await step.sleep('defer-history',job.delay||'12 minutes');
   const get=historyGet(step,this.env,job);
   try{
    const result=await buildHistory(job.trader,get,Math.max(1,Math.min(100,Number(this.env.HISTORY_MAX_PAGES)||30)),job.asOf);
    if(get.exhausted()&&!get.failed()&&(job.sequence||0)<30){
     const sequence=(job.sequence||0)+1,id='history-more-'+await digest(job.trader.wallet+'|'+job.asOf+'|'+sequence);
     await step.do('continue-history',()=>this.env.SCANS.create({id,params:{...job,sequence,delay:'5 seconds'}}).then(()=>true));
     return {continuing:true,sequence};
    }
    if(get.exhausted()||get.failed()||result.counts.failedWallets)throw Error('Complete wallet history could not be analyzed');
    await step.do('save-history',async()=>{const body=JSON.stringify(result);await this.env.CACHE.put('evidence/v1/'+job.trader.wallet.toLowerCase()+'/'+result.builtAt,body);await this.env.CACHE.put(historyKey(job.trader.wallet),body,{expirationTtl:3*86400});return true;});
    return {records:result.records.length,missingClosing:result.counts.missingClose};
   }catch{
    await step.do('save-history-failure',()=>this.env.CACHE.put('history-error/'+job.trader.wallet,JSON.stringify({at:job.asOf,reason:'Incomplete or unavailable public history; previous complete cache retained'}),{expirationTtl:86400}));
    return {records:0,incomplete:true};
   }
  }
  const deadline=job.receivedAt+10*60000,publicBudget={used:0,limit:40},get=durableGet(step,'scan',deadline,publicBudget,this.env),warnings=[];
  try{
   const predictions=job.options.ranking==='predictions';
   const traders=await (predictions?predictionsRoster:roster)(get,warnings);
   if(job.source!=='dashboard'&&job.source!=='verification'&&job.source!=='alert')await step.do('show-progress',opts,()=>editReply(job,{content:`☘ Scanning ${traders.length} ${predictions?'smart money':traders.some(t=>t.sharp)?'top-ranked sports':'tracked sports'} wallets and current Polymarket prices. Large wallets can take several minutes; this message will update with the result.`,embeds:[],allowed_mentions:{parse:[]}}));
   const {evidence,missing,manifest}=predictions?{evidence:{history:[],clusters:{}},missing:[],manifest:[]}:await loadEvidence(step,this.env,traders,job.receivedAt);
   const historyPending=!predictions?await warmHistory(step,this.env,missing,job.receivedAt):0;
   const walletIds=new Map();
   const walletJobs=await Promise.all(traders.map(async(t,i)=>{const id='wallet-'+await digest(event.instanceId+'|'+t.wallet);walletIds.set(t.wallet,id);return{id,params:{kind:'wallet',predictions,trader:t,asOf:job.receivedAt,delay:1000+i*2500}}}));
   await launchBatch(step,this.env,'launch-wallets',walletJobs);
   const walletData=new Map(),retry=[];
   await pool(traders,3,async t=>{try{walletData.set(t.wallet,await result(step,this.env,walletIds.get(t.wallet),deadline));}catch{retry.push(t);}});
   // Freeze membership before launching: a resumed Workflow must wait only for the batch it actually admitted.
   const retryWallets=await step.do('freeze-wallet-retry-list',()=>retry.map(t=>t.wallet).sort());
   const retries=retryWallets.map(wallet=>traders.find(t=>t.wallet===wallet)).filter(Boolean),retryIds=new Map();
   const retryJobs=await Promise.all(retries.map(async(t,i)=>{const id='retry-'+await digest(event.instanceId+'|'+t.wallet);retryIds.set(t.wallet,id);return{id,params:{kind:'wallet',predictions,trader:t,asOf:job.receivedAt,delay:1000+i*3000}}}));
   await launchBatch(step,this.env,'retry-missing-wallets',retryJobs);
   await pool(retries,3,async t=>{try{walletData.set(t.wallet,await result(step,this.env,retryIds.get(t.wallet),deadline));}catch{}});
   if(predictions){
    if(walletData.size<traders.length)warnings.push('Some wallets could not be loaded');
    const loaded=[...walletData.values()];
    const plays=await rankPredictions(get,loaded.flatMap(wallet=>wallet.positions),warnings);
    const count=loaded.reduce((total,wallet)=>total+wallet.count,0);
    await step.do('send-predictions-result',opts,()=>editReply(job,predictionsReport(plays,loaded.length,traders.length,count,warnings)));
    return {mode:'predictions',published:plays.length,complete:!warnings.length};
   }
   const scan=await collect(get,traders,{...job.options,asOf:job.receivedAt},(_fn,t)=>{if(!walletData.has(t.wallet))throw Error('Wallet unavailable after retry');return walletData.get(t.wallet);});
   if(warnings.length)scan.complete=false;warnings.push(...scan.warnings);
   // Only High and Solid cards are posted. Lean ones are counted so the reply can say how many were held back.
   let watchlist=selectWatchlist(scan.candidates,{now:Date.now(),limit:job.options.limit,keep:postable});
   const heldBack=Math.max(0,selectWatchlist(scan.candidates,{now:Date.now(),limit:100}).length-selectWatchlist(scan.candidates,{now:Date.now(),limit:100,keep:postable}).length);
   if(job.source==='alert'){
    const fresh=[];
    for(const p of watchlist.filter(p=>p.sharp&&p.trust?.alert&&alertFlow(p,scan.activities?.[p.wallet],job.receivedAt))){const seen=await step.do('alerted-'+await digest(alertKey(p)),()=>this.env.CACHE.get(alertKey(p)).then(Boolean));if(!seen)fresh.push(p);}
    watchlist=fresh.slice(0,3);
    if(!watchlist.length||!scan.complete)return alertOutcome(step,this.env,{mode:'alert',published:0,complete:scan.complete,reason:!scan.complete?'incomplete_scan':'no_new_recent_qualifying_bets',wallets:scan.scannedWallets,roster:traders.length,positions:scan.positions.length,candidates:scan.candidates.length,postable:scan.candidates.filter(postable).length,fresh:watchlist.length,warnings:scan.warnings.slice(0,5)});
   }
   if(missing.length>historyPending)warnings.push(`${missing.length-historyPending} wallet histories are unavailable or exceeded the background budget.`);
   if(evidence.history.length===0)warnings.push('Trader history has not warmed yet. No wallet can qualify without sufficient prior observations.');
   const assessments=[];
   // Price up to 40 evidence-qualified outcome groups plus the separate observed watchlist.
   const keys=[...new Set(scan.candidates.filter(p=>E.quality(p.wallet,p.sport,evidence.history,job.receivedAt,job.options.settings.minGames).qualified).sort((a,b)=>b.conv-a.conv).map(E.key))].slice(0,40),selected=new Set(keys);
   const candidates=[...new Map([...scan.candidates.filter(p=>selected.has(E.key(p))),...watchlist].map(p=>[p.wallet+'|'+p.asset,p])).values()];
   const quoteCache=new Map();
   const unique=[...new Map(candidates.map(p=>[p.asset,p])).values()];
   const quoteIds=new Map();
   const quoteJobs=await Promise.all(unique.map(async (p,i)=>{const id='quote-'+await digest(event.instanceId+'|'+p.asset);quoteIds.set(p.asset,id);return {id,params:{kind:'quote',position:p,delay:1000+i*1000}};}));
   await launchBatch(step,this.env,'launch-quotes',quoteJobs);
   for(const p of candidates){
    if(Date.now()>deadline)throw Error('Scan timed out');
    try{
     if(!quoteCache.has(p.asset))quoteCache.set(p.asset,await result(step,this.env,quoteIds.get(p.asset),deadline));
     const q=quoteCache.get(p.asset);
     const a=await step.do('assess-'+p.wallet+'-'+p.asset.slice(-30),()=>({...assessOne(p,scan,evidence,job.options,q),quoteAt:q.quoteAt}));
     assessments.push(a);
    }catch{warnings.push('One candidate could not be priced or assessed.');}
   }
   // Read final books directly in durable steps. KV negative-cache propagation can itself exceed the 30-second quote limit.
   // At most ten displayed assets / twenty public requests, with three books in flight.
   const leading=rankUnique(assessments).slice(0,job.options.limit),refreshPositions=[...new Map([...leading.map(a=>a.p),...watchlist].map(p=>[p.asset,p])).values()].slice(0,job.options.limit);
   const refreshAssets=new Set(refreshPositions.map(p=>p.asset)),finalGet=durableGet(step,'final-quote',deadline,publicBudget,this.env);
   quoteCache.clear();
   await pool(refreshPositions,3,async p=>{try{quoteCache.set(p.asset,await quote(p,finalGet));}catch{}});
   const freshAssessments=[];
   for(const p of candidates.filter(p=>refreshAssets.has(p.asset))){const q=quoteCache.get(p.asset);
    try{if(!q)throw Error('No quote');const a=await step.do('refresh-assess-'+p.wallet+'-'+p.asset.slice(-30),()=>({...assessOne(p,scan,evidence,job.options,q),quoteAt:q.quoteAt}));freshAssessments.push(a);}
    catch{quoteCache.delete(p.asset);freshAssessments.push({p,eligible:false,reasons:['Executable quote unavailable']});}
   }
   const bets=rankUnique(freshAssessments).filter(a=>Date.now()-a.quoteAt<=30000&&a.p.game>Date.now()).slice(0,job.options.limit);
   const outcome=await finishScan({step,env:this.env,job,runId:event.instanceId,scan,traders,watchlist,heldBack,bets,assessments:[...new Map([...assessments,...freshAssessments].map(a=>[a.p.wallet+'|'+a.p.asset,a])).values()],quotes:quoteCache,evidenceManifest:manifest,historyCount:evidence.history.length,historyPending,warnings});
   return job.source==='alert'?alertOutcome(step,this.env,outcome):outcome;
  }catch{
   if(job.source==='verification')return{published:0,incomplete:true,verification:true};
   if(job.source==='alert')return alertOutcome(step,this.env,{mode:'alert',published:0,complete:false,incomplete:true,reason:'scan_error'});
   await step.do('send-failure',opts,()=>editReply(job,{content:`☘ /${job.options.ranking==='predictions'?'predictions':'polysharp'} could not finish a complete scan. No picks were promoted. Please try again shortly; public API failures or platform limits may have interrupted this run.`,embeds:[],allowed_mentions:{parse:[]}}));
   return {published:0,incomplete:true};
  }
 }
}

async function finishScan({step,env,job,runId,scan,traders,watchlist,heldBack=0,bets,assessments,quotes,evidenceManifest,historyCount,historyPending,warnings}){
 const snapshotAt=await step.do('paper-snapshot-time',()=>Date.now());
 let scorecard=null;try{scorecard=await step.do('read-scorecard',()=>env.CACHE.get(LATEST,'json'));}catch{}
 // Recheck at the actual displayed price, including fees and depth, immediately before reserving.
 const suitable=p=>(job.source!=='alert'||watchlist.some(x=>x.wallet===p.wallet&&x.asset===p.asset))&&(!p.sharp||(postable(p)&&timelyQuote(p,assessments.find(a=>a.p.wallet===p.wallet&&a.p.asset===p.asset),quotes.get(p.asset),snapshotAt,job.source==='alert'?alertFlow(p,scan.activities?.[p.wallet],snapshotAt):null)&&
  (job.source!=='alert'||!!alertFlow(p,scan.activities?.[p.wallet],snapshotAt))));
 const input={scorecard,heldBack,alert:job.source==='alert',bets:bets.filter(a=>a.p.game>snapshotAt&&suitable(a.p)),watchlist:scan.complete?watchlist.filter(p=>p.game>snapshotAt&&suitable(p)):[],scan,rosterCount:traders.length,ranked:traders.some(t=>t.sharp),historyCount,historyPending,options:job.options,assessments,quotes,now:snapshotAt};
 let rendered=scanReport(input);
 const draft=[...rendered.watchlist,...rendered.candidates.map(a=>a.p)];
 if(job.source!=='verification'&&draft.length){
  const quota=await step.do('reserve-card-slots',opts,async()=>{
   const seed=[];
   // An Eastern day can span two UTC-month ledgers (e.g. Nov 30 at 8pm). Seed both before applying the daily cap.
   for(const key of new Set([ledgerKey(snapshotAt),ledgerKey(snapshotAt-86400000)])){const rows=await env.CACHE.get(key,'json');if(Array.isArray(rows))seed.push(...rows);}
   return cardGate(env,'reserve',{runId,at:snapshotAt,source:job.source,cards:draft.map(p=>({wallet:p.wallet,asset:p.asset})),seed});
  });
  const accepted=new Set(quota.accepted),keep=p=>accepted.has(cardId(runId,p));
  rendered=scanReport({...input,bets:rendered.candidates.filter(a=>keep(a.p)),watchlist:rendered.watchlist.filter(keep)});
 }
 if(job.source==='alert'&&!rendered.watchlist.length&&!rendered.candidates.length)return{mode:'alert',published:0,complete:scan.complete,reason:'price_or_daily_limit',wallets:scan.scannedWallets,roster:traders.length,positions:scan.positions.length,quoteEligible:input.watchlist.length};
 const key=journalKey(runId,job.receivedAt),record=freezeRun({runId,job:{...job,rosterCount:traders.length},scan,watchlist:rendered.watchlist,candidates:rendered.candidates,assessments,quotes,evidenceManifest,payload:rendered.payload,now:snapshotAt});
 const prepared=await step.do('freeze-paper-signal',opts,async()=>{if(new TextEncoder().encode(JSON.stringify(record)).length>850000)throw Error('Frozen signal exceeds safe storage size');const saved=await putPrepared(env.CACHE,key,record);return{payload:saved.payload,preparedAt:saved.preparedAt,entries:saved.entries.map(e=>({kind:e.kind,ranked:!!e.position.sharp,signalAt:job.source==='alert'?alertFlow(e.position,scan.activities?.[e.position.wallet],snapshotAt)?.lastBuy:null,asset:e.position.asset,conditionId:e.position.conditionId,game:e.position.game,quoteAt:e.quote?.quoteAt}))};});
 const settled=new Map(),closes=new Map();
 for(const e of prepared.entries){settled.set(e.conditionId,{id:'settle-v1-'+e.conditionId.slice(2),params:{kind:'settlement',conditionId:e.conditionId,game:e.game}});closes.set(e.asset,{id:'close-v1-'+await digest(e.asset+'|'+e.game),params:{kind:'close',asset:e.asset,game:e.game}});}
 const verification=job.source==='verification';let trackingQueued=!verification;if(!verification)try{await launchBatch(step,env,'schedule-paper-observations',[...settled.values(),...closes.values()]);}catch{trackingQueued=false;}
 // Webhook POSTs are not idempotent. An ambiguous response must not retry a card beyond its daily slot.
 const sendOptions=job.source==='alert'||job.source==='dashboard'?{...opts,retries:{limit:0,delay:'10 seconds'}}:opts;
 const receipt=await step.do('send-result',sendOptions,()=>{if(verification)return{delivered:false,verification:true};if(prepared.entries.length&&cardDay(Date.now())!==cardDay(snapshotAt))throw Error('Card day changed before publication');if(prepared.entries.some(e=>e.game<=Date.now()||((e.kind==='candidate'||e.ranked)&&(!e.quoteAt||e.quoteAt>Date.now()||Date.now()-e.quoteAt>RULES.quoteMaxAgeMs))||(job.source==='alert'&&(!e.signalAt||Date.now()-e.signalAt>RULES.alertMinutes*60000))))throw Error('Game, signal or quote expired before publication');return editReply(job,prepared.payload);});
 let receiptSaved=true;
 try{await step.do('record-publication',opts,()=>env.CACHE.put(publicationKey(key),JSON.stringify({runId,delivered:receipt.delivered===true,verification,observedAt:Date.now(),trackingQueued,messageId:receipt.messageId||null,channelId:receipt.channelId||job.channelId||null})));}catch{receiptSaved=false;}
 // Compact ledger of the ranked-bettor cards that were actually posted; the scorecard is built from it.
 if(receipt.delivered===true){
  const rows=ledgerEntries(record);
  if(rows.length)try{await step.do('commit-card-slots',opts,()=>cardGate(env,'commit',{entries:rows}));}catch{receiptSaved=false;}
  if(rows.length)try{await step.do('ledger-append',opts,async()=>{const key=ledgerKey(snapshotAt);await env.CACHE.put(key,JSON.stringify(appendLedger(await env.CACHE.get(key,'json'),rows)));return true;});}catch{}
  if(job.source==='alert')try{await step.do('mark-alerted',opts,async()=>{for(const p of rendered.watchlist)await env.CACHE.put(alertKey(p),String(snapshotAt),{expirationTtl:14*86400});return true;});}catch{}
 }
 return{mode:'paper',verification,published:prepared.entries.filter(e=>e.kind==='candidate').length,watched:prepared.entries.filter(e=>e.kind==='watchlist').length,complete:scan.complete,positions:scan.positions.length,wallets:scan.scannedWallets,roster:traders.length,journal:key,receiptSaved,trackingQueued};
}
async function scorecardJob(job,step,env){
 const now=await step.do('scorecard-time',()=>Date.now());
 const months=[0,1,2].map(i=>{const d=new Date(now);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-i);return LEDGER+d.toISOString().slice(0,7);});
 const entries=[];for(const key of months){const rows=await step.do('ledger-'+key.slice(-7),()=>env.CACHE.get(key,'json'));if(Array.isArray(rows))entries.push(...rows);}
 const gated=await step.do('scorecard-card-ledger',()=>cardGate(env,'entries',{since:now-100*86400000}));
 entries.splice(0,entries.length,...appendLedger(entries,gated.entries));
 // Recover raw execution prices from immutable journals for older ledger rows. Never infer fees from a sport default.
 const entryQuotes=await step.do('scorecard-entry-quotes',()=>env.CACHE.get('scorecard/v1/entry-quotes','json'))||{},runs=new Map();
 for(const e of firstPerGame(entries).filter(e=>e.allIn!=null&&e.rawEntry==null&&!entryQuotes[cardId(e.runId,e)]).sort((a,b)=>b.at-a.at).slice(0,150)){
  const key=journalKey(e.runId,e.at);
  if(!runs.has(key))runs.set(key,await step.do('entry-journal-'+await digest(key),()=>env.CACHE.get(key,'json')));
  const run=runs.get(key),row=run?.entries?.find(x=>x.position?.asset===e.asset&&x.position?.wallet===e.wallet),ex=row?.assessment?.execution;
  if(run?.stage==='paper'&&run.policy===e.policy&&run.preparedAt===e.at&&ex?.known&&ex.filled&&ex.cost>0&&ex.shares>0&&Math.abs(ex.allIn-e.allIn)<1e-7)entryQuotes[cardId(e.runId,e)]={rawEntry:ex.cost/ex.shares,quoteAt:row.quote?.quoteAt??null};
 }
 for(const e of entries)if(e.rawEntry==null&&entryQuotes[cardId(e.runId,e)])Object.assign(e,entryQuotes[cardId(e.runId,e)]);
 await step.do('save-entry-quotes',()=>env.CACHE.put('scorecard/v1/entry-quotes',JSON.stringify(entryQuotes)).then(()=>true));
 const results=await step.do('scorecard-results',()=>env.CACHE.get(RESULTS,'json'))||{};
 const need=[...new Set(firstPerGame(entries).filter(e=>e.game<now&&!results[e.conditionId]).map(e=>e.conditionId))].slice(0,150);
 let changed=false;
 for(const condition of need){const r=await step.do('settlement-'+condition.slice(2,34),()=>env.CACHE.get(settlementKey(condition),'json'));if(r?.status==='resolved'&&Array.isArray(r.payouts)){results[condition]=r.payouts;changed=true;}}
 if(changed)await step.do('save-results',()=>env.CACHE.put(RESULTS,JSON.stringify(results)).then(()=>true));
 const closes=await step.do('scorecard-closes',()=>env.CACHE.get('scorecard/v1/closes','json'))||{};
 for(const e of firstPerGame(entries).filter(e=>e.game<now&&!closes[e.asset+'|'+e.game]).sort((a,b)=>b.game-a.game).slice(0,150)){const r=await step.do('closing-'+await digest(e.asset+'|'+e.game),()=>env.CACHE.get(closeKey(e.asset,e.game),'json'));if(r?.point)closes[e.asset+'|'+e.game]=r;}
 await step.do('save-scorecard-closes',()=>env.CACHE.put('scorecard/v1/closes',JSON.stringify(closes)).then(()=>true));
 const summary=summarize(entries,results,now,closes);
 await step.do('save-scorecard',()=>env.CACHE.put(LATEST,JSON.stringify(summary)).then(()=>true));
 const webhook=String(env.DASHBOARD_WEBHOOK_URL||'');let posted=false;
 if(job.post&&summary.overall.bets>0&&/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook)){await step.do('post-scorecard',opts,()=>editReply({source:'dashboard',webhook},scorecardPayload(summary)));posted=true;}
 return{mode:'scorecard',cards:summary.overall.bets+summary.overall.pending,settled:summary.overall.bets,posted};
}
async function observeMarket(job,step,env){
 if(job.kind==='close'){
  await step.sleepUntil('wait-for-pregame-close',job.game+60000);
  const get=durableGet(step,'closing-observation',Infinity,undefined,env);let point=null,error=null;
  try{const j=await get(`https://data-api.polymarket.com/v2/prices-history?token_id=${job.asset}&as_of=${Math.floor(job.game/1000)-1}`);point=(j.data||[]).filter(p=>Number.isFinite(p.resolution_seconds)&&p.resolution_seconds>=0&&p.timestamp*1000>=job.game-15*60000&&(p.timestamp+p.resolution_seconds)*1000<job.game&&p.price>0&&p.price<1).sort((a,b)=>b.timestamp-a.timestamp)[0]||null;}catch{error='Pregame closing observation unavailable';}
  await step.do('save-pregame-close',()=>env.CACHE.put(closeKey(job.asset,job.game),JSON.stringify({asset:job.asset,game:job.game,observedAt:Date.now(),point,error,source:'Polymarket v2 strictly pregame price bucket'})));return{observed:Boolean(point)};
 }
 await step.sleepUntil('wait-for-game-result',job.game+3*3600000);
 for(let attempt=0;attempt<16;attempt++){
  const get=durableGet(step,'settlement-observation-'+attempt,Infinity,undefined,env);let resolution;
  try{const j=await get('https://data-api.polymarket.com/v2/resolutions?condition='+job.conditionId);resolution=j.data?.find(r=>r.condition_id===job.conditionId&&r.status==='resolved'&&Number.isFinite(Date.parse(r.resolved_at))&&Date.parse(r.resolved_at)<=Date.now()&&Array.isArray(r.payouts)&&r.payouts.length>=2&&r.payouts.every(x=>Number.isFinite(x)&&x>=0&&x<=1e6)&&r.payouts.reduce((s,x)=>s+x,0)===1e6);}catch{}
  if(resolution){await step.do('save-market-settlement',()=>env.CACHE.put(settlementKey(job.conditionId),JSON.stringify({conditionId:job.conditionId,status:'resolved',resolvedAt:resolution.resolved_at,payouts:resolution.payouts,observedAt:Date.now(),source:'Polymarket v2 resolution'})));return{settled:true};}
  if(attempt<15)await step.sleep('wait-for-resolution-'+attempt,'12 hours');
 }
 return{settled:false,reason:'Resolution unavailable after bounded retries; paper return remains unknown'};
}
