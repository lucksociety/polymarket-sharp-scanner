import test from 'node:test';
import assert from 'node:assert/strict';
import {pacedRead} from './public-requests.mjs';
import {memoryGate} from './test-card-gate.mjs';
import {readPublic,DATA} from './scanner.mjs';
import {cardGate} from './policy.mjs';
const url=DATA+'/v2/positions?user=public-wallet';
function setup(){const sleeps=[],slots=[],env={CARDS:memoryGate()},step={do:async(n,options,fn)=>{const r=await(fn||options)();if(n.endsWith('-slot'))slots.push(r.at);return r;},sleep:async(n,delay)=>sleeps.push({n,delay}),sleepUntil:async()=>{throw Error('past timestamp sleep must not be used');}};return{env,step,sleeps,slots};}
test('sixty concurrent wallet jobs reserve distinct API slots one second apart',async()=>{
 const h=setup();
 const values=await Promise.all(Array.from({length:60},(_,i)=>pacedRead(h.step,h.env,'wallet-'+i,url,null,{read:async()=>({wallet:i})})));
 assert.equal(values.length,60);const times=h.slots.sort((a,b)=>a-b);assert.equal(new Set(times).size,60);
 for(let i=1;i<times.length;i++)assert.ok(times[i]-times[i-1]>=1000);
});
test('Retry-After delays the failed request and all later jobs sharing the origin',async()=>{
 const h=setup(),until=Date.now()+45000;let calls=0;
 const value=await pacedRead(h.step,h.env,'busy',url,null,{read:async()=>{if(++calls===1)throw Object.assign(Error('busy'),{status:429,retryAt:until});return{data:[]};}});
 assert.deepEqual(value,{data:[]});assert.equal(calls,2);assert.ok(h.slots[1]>=until);
 await pacedRead(h.step,h.env,'other-wallet',url,null,{read:async()=>({})});assert.ok(h.slots[2]>=until+1000);
});
test('503 requests retry after the server wait; exhausted requests never become data',async()=>{
 const h=setup();let calls=0;
 await assert.rejects(pacedRead(h.step,h.env,'unavailable',url,null,{read:async()=>{calls++;throw Object.assign(Error('unavailable'),{status:503,retryAt:Date.now()+10000});}}),/unavailable/);
 assert.equal(calls,3);assert.equal(h.slots.length,3);
});
test('nonretryable responses do not consume repeated requests',async()=>{
 const h=setup();let calls=0;
 await assert.rejects(pacedRead(h.step,h.env,'invalid',url,null,{read:async()=>{calls++;throw Object.assign(Error('bad request'),{status:400});}}),/bad request/);assert.equal(calls,1);
});
test('an API cooldown longer than the scan deadline fails closed',async()=>{
 const h=setup();let calls=0;
 await assert.rejects(pacedRead(h.step,h.env,'expired',url,null,{deadline:Date.now()+30000,read:async()=>{calls++;throw Object.assign(Error('busy'),{status:429,retryAt:Date.now()+60000});}}),/deadline/);assert.equal(calls,1);
});
test('HTTP metadata preserves Retry-After seconds, HTTP dates, codes and trace IDs',async()=>{
 const fetcher=globalThis.fetch,now=Date.now();
 try{
  globalThis.fetch=async()=>Response.json({code:'rate_limited'},{status:429,headers:{'Retry-After':'17','x-trace-id':'test-trace'}});
  await assert.rejects(readPublic(url),e=>e.status===429&&e.retryAt>=now+17000&&e.code==='rate_limited'&&e.traceId==='test-trace');
  const date=new Date(now+60000).toUTCString();globalThis.fetch=async()=>Response.json({code:'request_timeout'},{status:503,headers:{'Retry-After':date}});
  await assert.rejects(readPublic(url),e=>e.status===503&&e.retryAt===Date.parse(date));
 }finally{globalThis.fetch=fetcher;}
});
test('API admission consumes no bettor card quota',async()=>{
 const h=setup();for(let i=0;i<3;i++)await pacedRead(h.step,h.env,'api-'+i,url,null,{read:async()=>({})});
 const r=await cardGate(h.env,'reserve',{runId:'posted',at:Date.now(),source:'discord',seed:[],cards:[{wallet:'w',asset:'1'},{wallet:'w',asset:'2'}]});assert.equal(r.accepted.length,2);
});

test('an idle admission slot never asks Cloudflare to sleep into the past',async()=>{
 const h=setup();let reads=0;await pacedRead(h.step,h.env,'idle',url,null,{read:async()=>{reads++;return{};}});assert.equal(reads,1);assert.equal(h.sleeps.length,0);
});
