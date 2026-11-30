// Frozen for forward evaluation; review after three weeks, not after a losing day.
export const POLICY='timely-cards-v3';
export const REVIEW_AFTER='2026-12-21';
export const RULES=Object.freeze({unprovenWinRate:.60,maxCardsPerBettorDay:2,alertMinutes:30,maxChase:.02,quoteMaxAgeMs:30000,timeZone:'America/New_York'});
export const cardId=(runId,p)=>runId+'|'+p.asset;
export const cardDay=at=>new Intl.DateTimeFormat('en-CA',{timeZone:RULES.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
export function sportEligible(p){const r=p.sharp?.sports?.[p.sport];return !!r&&!r.cold&&(r.proven===true||(Number.isFinite(r.winRate)&&r.winRate>=RULES.unprovenWinRate));}
export async function cardGate(env,path,body){
 if(!env.CARDS)throw Error('Card publication gate unavailable');
 const stub=env.CARDS.get(env.CARDS.idFromName('publication-v1'));
 const r=await stub.fetch('https://cards.internal/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok)throw Error('Card publication gate rejected request');return r.json();
}
