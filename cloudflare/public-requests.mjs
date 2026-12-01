// Transport only. Keep wallet selection, price and freshness policy unchanged.
async function admission(env,path,body){
 if(!env.CARDS)throw Error('Shared public API admission unavailable');
 const stub=env.CARDS.get(env.CARDS.idFromName('public-requests-v1'));
 const r=await stub.fetch('https://requests.internal/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok)throw Error('Shared public API admission failed');return r.json();
}
export async function pacedRead(step,env,name,url,conditions,{read,deadline=Infinity}={}){
 const origin=new URL(url).origin;
 for(let attempt=0;attempt<3;attempt++){
  const label=name+'-attempt-'+attempt;
  const slot=await step.do(label+'-slot',()=>admission(env,'public-slot',{origin}));
  if(slot.at>deadline||Date.now()>deadline)throw Error('Public API wait exceeded scan deadline');
  await step.sleepUntil(label+'-pace',slot.at);
  const result=await step.do(label+'-fetch',{retries:{limit:0,delay:'1 second'},timeout:'45 seconds'},async()=>{
   try{return {ok:true,value:await read(url,conditions)};}
   catch(error){return {ok:false,status:error.status||0,message:error.message,code:error.code||null,retryAt:error.retryAt||Date.now()+((error.status===429||error.status===503)?30000:2000)};}
  });
  if(result.ok)return result.value;
  const transient=[429,503].includes(result.status);
  if(transient)await step.do(label+'-cooldown',()=>admission(env,'public-cooldown',{origin,until:result.retryAt}));
  if(!transient||attempt===2)throw Error(result.message);
 }
}
