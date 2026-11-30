import {DatabaseSync} from 'node:sqlite';
import {CardGate} from './card-gate.mjs';
export function memoryGate(){
 const db=new DatabaseSync(':memory:');
 const state={storage:{sql:{exec:(q,...args)=>db.prepare(q).all(...args)},transactionSync:fn=>{db.exec('BEGIN');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}}};
 const gate=new CardGate(state);
 return{get:()=>({fetch:(url,init)=>gate.fetch(new Request(url,init))}),idFromName:x=>x};
}
