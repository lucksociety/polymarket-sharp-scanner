import {RULES,cardDay,cardId} from './policy.mjs';
// One strongly consistent object covers slash commands, the dashboard and automatic alerts.
// A reservation consumes a slot even if Discord's response is lost: never risk a third post.
export class CardGate{
 constructor(state){this.storage=state.storage;this.sql=state.storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, day TEXT NOT NULL, wallet TEXT NOT NULL, asset TEXT NOT NULL, at INTEGER NOT NULL, published INTEGER NOT NULL DEFAULT 0, body TEXT)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS public_limits (origin TEXT PRIMARY KEY, next_at INTEGER NOT NULL, cooldown_until INTEGER NOT NULL)');
  this.sql.exec('CREATE INDEX IF NOT EXISTS cards_day_wallet ON cards(day,wallet)');
  this.sql.exec('CREATE INDEX IF NOT EXISTS cards_wallet_asset ON cards(wallet,asset,at)');
 }
 async fetch(request){
  const b=await request.json(),path=new URL(request.url).pathname;
  // Used on a separate Durable Object ID: shared API admission never touches publication quotas.
  if(path==='/public-slot'||path==='/public-cooldown'){
   if(b.origin!=='https://data-api.polymarket.com')return new Response('Unsupported origin',{status:400});
   return Response.json(this.storage.transactionSync(()=>{
    const now=Date.now(),row=[...this.sql.exec('SELECT * FROM public_limits WHERE origin=?',b.origin)][0]||{next_at:0,cooldown_until:0};
    const until=path==='/public-cooldown'?Math.max(row.cooldown_until,Number(b.until)||0):row.cooldown_until;
    const at=Math.max(now,row.next_at,until),next=path==='/public-slot'?at+1000:Math.max(row.next_at,until);
    this.sql.exec('INSERT OR REPLACE INTO public_limits(origin,next_at,cooldown_until) VALUES(?,?,?)',b.origin,next,until);
    return {at,cooldownUntil:until};
   }));
  }
  if(path==='/reserve'){
   const accepted=this.storage.transactionSync(()=>{
    const day=cardDay(b.at);
    for(const e of b.seed||[])if(cardDay(e.at)===day)this.sql.exec('INSERT OR IGNORE INTO cards(id,day,wallet,asset,at,published,body) VALUES(?,?,?,?,?,1,?)',cardId(e.runId,e),day,e.wallet.toLowerCase(),e.asset,e.at,JSON.stringify(e));
    const ids=[];
    for(const p of b.cards||[]){
     const id=cardId(b.runId,p),wallet=p.wallet.toLowerCase();
     if([...this.sql.exec('SELECT id FROM cards WHERE id=?',id)].length){ids.push(id);continue;}
     if([...this.sql.exec('SELECT COUNT(*) AS n FROM cards WHERE day=? AND wallet=?',day,wallet)][0].n>=RULES.maxCardsPerBettorDay)continue;
     if(b.source==='alert'&&[...this.sql.exec('SELECT id FROM cards WHERE wallet=? AND asset=? AND at>=? LIMIT 1',wallet,p.asset,b.at-14*86400000)].length)continue;
     this.sql.exec('INSERT INTO cards(id,day,wallet,asset,at) VALUES(?,?,?,?,?)',id,day,wallet,p.asset,b.at);ids.push(id);
    }return ids;
   });return Response.json({accepted});
  }
  if(path==='/commit'){
   this.storage.transactionSync(()=>{for(const e of b.entries||[])this.sql.exec('UPDATE cards SET published=1,body=? WHERE id=?',JSON.stringify(e),cardId(e.runId,e));});
   return Response.json({ok:true});
  }
  if(path==='/entries')return Response.json({entries:[...this.sql.exec('SELECT body FROM cards WHERE published=1 AND at>=? AND body IS NOT NULL',b.since)].map(x=>JSON.parse(x.body))});
  return new Response('Not found',{status:404});
 }
}
