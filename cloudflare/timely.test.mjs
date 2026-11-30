import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryGate} from './test-card-gate.mjs';
import {cardGate,cardId,cardDay,POLICY} from './policy.mjs';
import {postable,alertFlow,timelyQuote,DEFAULTS,collect} from './scanner.mjs';
import {summarize,ledgerEntries} from './scorecard.mjs';
const now=Date.UTC(2026,10,30,18),game=now-3600000;
const p=(o={})=>({wallet:'0xabc',asset:'a',sport:'Soccer',game:now+3600000,avgPrice:.5,curPrice:.5,remainingCost:1000,sharp:{sports:{Soccer:{winRate:.6,proven:false,cold:false}}},trust:{tier:'Solid',score:.04,estWin:.54},...o});
const env=()=>({CARDS:memoryGate()});
const reserve=(e,runId,at,cards,source='discord',seed=[])=>cardGate(e,'reserve',{runId,at,cards,source,seed});
const trade=(o={})=>({token_id:'a',type:'TRADE',side:'BUY',timestamp:now/1000-60,price:.5,size:200,...o});
const entry=(i,o={})=>({runId:'run'+i,at:game-3600000,policy:POLICY,wallet:'w'+i,trader:'T'+i,sport:'Soccer',asset:'a'+i,conditionId:'c'+i,outcomeIndex:0,game,gameKey:'g'+i,allIn:.52,rawEntry:.50,...o});
const close=(price=.55,o={})=>({observedAt:game+60000,point:{timestamp:game/1000-120,resolution_seconds:60,price,...o}});
test('60% is sport-specific, inclusive, and cannot be bypassed by a High label or an overall record',()=>{
 assert.equal(postable(p()),true);
 for(const rate of [.5999,NaN,null,undefined])assert.equal(postable(p({sharp:{winRate:.9,sports:{Soccer:{winRate:rate}}}})),false);
 assert.equal(postable(p({sharp:{sports:{NBA:{winRate:.9}}},trust:{tier:'High'}})),false);
 assert.equal(postable(p({sharp:{sports:{Soccer:{winRate:.45,proven:true}}}})),true);
 assert.equal(postable(p({sharp:{sports:{Soccer:{winRate:.9,proven:true,cold:true}}}})),false);
 assert.equal(postable(p({trust:{tier:'Lean'}})),false);
});
test('alerts need a meaningful recent net buy; no future timestamps, missing records, sells or dust refreshes',()=>{
 assert.equal(alertFlow(p(),[trade()],now).lastBuy,now-60000);
 for(const activity of [[],[trade({side:'SELL'})],[trade({timestamp:now/1000+1})],[trade({timestamp:now/1000-1801})],[trade({size:1})],[trade(),trade({side:'SELL',size:200})],[trade({price:null})]])assert.equal(alertFlow(p(),activity,now),null);
 assert.equal(alertFlow(p(),[trade({size:100})],now).netBuyValue,50); // exactly 5% of book
 assert.equal(alertFlow(p({remainingCost:20}),[trade({size:49})],now),null); // $25 absolute floor
});
test('quote check uses all-in entry, expires promptly, and compares alerts with the new buy',()=>{
 const q={quoteAt:now},a={ex:{known:true,filled:true,allIn:.52}};
 assert.equal(timelyQuote(p(),a,q,now),true);
 assert.equal(timelyQuote(p(),{ex:{...a.ex,allIn:.5201}},q,now),false);
 for(const quote of [null,{quoteAt:now+1},{quoteAt:now-30001}])assert.equal(timelyQuote(p(),a,quote,now),false);
 assert.equal(timelyQuote(p(),{ex:{known:true,filled:false,allIn:.5}},q,now),false);
 assert.equal(timelyQuote(p({avgPrice:null}),a,q,now),false);
 assert.equal(timelyQuote(p({game:now}),a,q,now),false);
 const flow={lastBuy:now-60000,latestBuyPrice:.49};
 assert.equal(timelyQuote(p(),a,q,now,flow),false);
 assert.equal(timelyQuote(p(),a,q,now,{lastBuy:now-1800001,latestBuyPrice:.5}),false);
});
test('simultaneous dashboard, command and timer requests share a hard two-card daily limit',async()=>{
 const e=env(),requests=Array.from({length:20},(_,i)=>reserve(e,'r'+i,now,[p({asset:'a'+i})],['dashboard','discord','alert'][i%3]));
 const results=await Promise.all(requests);
 assert.equal(results.reduce((n,r)=>n+r.accepted.length,0),2);
 assert.equal((await reserve(e,'other-wallet',now,[p({wallet:'other',asset:'b'})])).accepted.length,1);
 // An uppercase spelling of the same wallet cannot evade the cap.
 assert.equal((await reserve(e,'case',now,[p({wallet:'0xABC',asset:'new'})])).accepted.length,0);
});
test('slots are idempotent, seed actual cards once, and uncertain delivery never refunds quota',async()=>{
 const e=env(),seed=[entry(1,{at:now,wallet:'0xabc',asset:'old'})];
 const first=await reserve(e,'new',now,[p()], 'discord',seed);
 assert.deepEqual(first.accepted,[cardId('new',p())]);
 assert.deepEqual((await reserve(e,'new',now,[p()],'discord',seed)).accepted,first.accepted);
 assert.equal((await reserve(e,'third',now,[p({asset:'third'})],'discord',seed)).accepted.length,0);
 // No commit means delivery is uncertain. It still counts against the limit.
 assert.equal((await reserve(e,'fourth',now,[p({asset:'fourth'})])).accepted.length,0);
});
test('daily slots reset at Eastern midnight, not UTC midnight',async()=>{
 const e=env(),before=Date.UTC(2026,11,1,4,59),after=Date.UTC(2026,11,1,5,0);
 assert.equal(cardDay(before),'2026-11-30');assert.equal(cardDay(after),'2026-12-01');
 assert.equal((await reserve(e,'eve',before,[p(),p({asset:'b'})])).accepted.length,2);
 assert.equal((await reserve(e,'next',after,[p({asset:'c'}),p({asset:'d'})])).accepted.length,2);
});
test('alerts do not repeat a command card on later days, and authoritative ledger retains concurrent publications',async()=>{
 const e=env();
 await reserve(e,'command',now,[p()]);
 await cardGate(e,'commit',{entries:[entry(1,{runId:'command',at:now,wallet:'0xabc',asset:'a'})]});
 assert.equal((await reserve(e,'timer',now+86400000,[p()],'alert')).accepted.length,0);
 await reserve(e,'other',now,[p({wallet:'other',asset:'b'})]);
 await cardGate(e,'commit',{entries:[entry(2,{runId:'other',at:now,wallet:'other',asset:'b'})]});
 const {entries}=await cardGate(e,'entries',{since:now-1});assert.equal(entries.length,2);
 assert.equal((await reserve(e,'later',now+15*86400000,[p()],'alert')).accepted.length,1);
});
test('CLV covers started but unresolved games and separates fee-adjusted entry from raw price',()=>{
 const rows=[entry(1),entry(2),entry(3,{game:now+3600000}),entry(4,{allIn:null,indicative:.5})];
 const s=summarize(rows,{},now,{['a1|'+game]:close(), ['a4|'+game]:close(.6)});
 assert.equal(s.overall.pending,4);assert.equal(s.closingPrice.started,3);assert.equal(s.closingPrice.observed,2);assert.equal(s.closingPrice.missing,1);
 assert.equal(s.closingPrice.exact,1);assert.equal(s.closingPrice.estimated,1);assert.equal(s.closingPrice.meanNetClvPoints,3);assert.equal(s.closingPrice.meanRawClvPoints,5);
 assert.equal(s.closingPrice.beat,1);assert.equal(s.closingPrice.byRules['Current rules'].exact,1);
});
test('bad, late and missing closing buckets never become zero-valued CLV observations',()=>{
 for(const c of [undefined,close(.6,{timestamp:game/1000-30,resolution_seconds:60}),close(.6,{timestamp:game/1000-901}),close(.6,{resolution_seconds:-1}),close(1),{...close(),observedAt:now+1}]){
  const s=summarize([entry(1)],{},now,{['a1|'+game]:c});assert.equal(s.closingPrice.observed,0);assert.equal(s.closingPrice.meanNetClvPoints,null);
 }
});
test('new and prior rules stay separate and all ranked displayed card kinds enter the ledger',()=>{
 const s=summarize([entry(1),entry(2,{policy:'sharp-sport-v2'}),entry(3,{policy:'old'})],{c1:[1e6,0],c2:[0,1e6]},now);
 assert.equal(s.byRules['Current rules'].wins,1);assert.equal(s.byRules['Nov 24 rules'].losses,1);assert.equal(s.byRules['Earlier rules'].pending,1);
 const rows=ledgerEntries({runId:'r',preparedAt:now,policy:POLICY,source:'discord',entries:[{kind:'candidate',position:p(),quote:{quoteAt:now},assessment:{execution:{known:true,filled:true,allIn:.52,cost:50,shares:100}}}]});
 assert.equal(rows.length,1);assert.equal(rows[0].winRate,.6);assert.equal(rows[0].rawEntry,.5);assert.equal(rows[0].allIn,.52);
});
test('missing publication gate fails closed',async()=>{
 await assert.rejects(cardGate({},'reserve',{}),/unavailable/);
});
