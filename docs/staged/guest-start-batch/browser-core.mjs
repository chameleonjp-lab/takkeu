
const maxPacket=12, minute=60000, leaseMs=30000;
const idre=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'});
const initial=()=>({producer:null,ack:0,total:0,due:null,attempts:0,holdUntil:null,lease:null,terminal:null,blocked:null,rejected:[]});
/** Core with an injected transactional durable store and a mockable receiver. */
export function createTakkeuBatchCandidate({store,send,uuid,now=Date.now,interval=minute,enabled=false,sendEnabled=enabled}) {
  // Never create new records unless explicitly enabled. Existing records
  // can be drained separately after stopping new allocation.
  async function record(id, startedAt) {
    if(!enabled)return false;
    if(!idre.test(id)||!Number.isSafeInteger(startedAt)||startedAt<0||startedAt>8640000000000000)throw TypeError('invalid play identity');
    const day=fmt.format(startedAt);
    return store.write(async tx=>{
      if(await tx.marked(id))return false;
      const st=(await tx.state())??initial();
      if(!st.producer){st.producer=uuid();if(!idre.test(st.producer))throw Error('invalid producer')}
      if(st.total>=1000000000000)throw RangeError('start sequence capacity');
      if(!st.terminal&&st.ack===st.total)st.due=now()+interval;
      const n=++st.total;
      await tx.add({id,day,n});
      await tx.setState(st);
      return true;
    });
  }
  async function claim(early) {
    return store.write(async tx=>{
      const st=await tx.state(), t=now();
      if(!st||st.terminal||st.ack>=st.total||st.due===null||
           (!(early&&!st.attempts)&&st.due>t)||(st.holdUntil!=null&&st.holdUntil>t)||(st.lease?.until>t))return null;
      const normalMax=Math.min(st.total,st.ack+maxPacket);
      const until=st.blocked?.n===st.ack+1?st.blocked.n:
        st.blocked?.n>st.ack+1?Math.min(normalMax,st.blocked.n-1):normalMax;
      const rows=await tx.range(st.ack+1,until);
      if(rows.length!==until-st.ack||rows.some((r,i)=>r.n!==st.ack+i+1))throw Error('durable queue gap');
      const token=uuid();if(!idre.test(token))throw Error('invalid lease token');
      st.lease={token,until:t+leaseMs};
      await tx.setState(st);
      return {token,from:st.ack,producer:st.producer,queuedAtClaim:st.total,ids:rows.map(r=>r.id),days:rows.map(r=>r.day),blocked:st.blocked?.n===st.ack+1?st.blocked:null};
    });
  }
  async function flush({early=false}={}) {
    if(!sendEnabled)return null;
    const req=await claim(early);
    if(!req)return null;
    let reply;
    try{reply=await send(req)}catch{reply={status:'retry_network'}}
    return store.write(async tx=>{
      const st=await tx.state();
      if(!st||st.producer!==req.producer||st.lease?.token!==req.token||st.ack!==req.from)return null;
      st.lease=null;
      const max=req.from+req.ids.length;
      if(reply?.status==='invalid'){
        if(Number.isSafeInteger(reply.sequence)&&reply.sequence>req.from&&reply.sequence<=max&&reply.accepted===req.from&&!req.blocked){
          st.blocked={n:reply.sequence,id:req.ids[reply.sequence-req.from-1]}; st.due=now();
        }else{st.terminal={sequence:reply.sequence??null}; st.due=null;}
      }else if((['ok','retry_limit'].includes(reply?.status)||(reply?.status==='rejected'&&req.ids.length===1&&reply.sequence===req.from+1&&reply.accepted===req.from+1))&&Number.isSafeInteger(reply.accepted)&&
          reply.accepted>=req.from&&reply.accepted<=st.total){
        st.ack=Math.min(max,reply.accepted);
        const rejected=reply.status==='rejected'?{n:req.from+1,id:req.ids[0]}:req.blocked;
        if(rejected&&st.ack>=rejected.n){
          // Keep original ID and sequence for diagnosis; only the verified
          // single receipt is skipped without changing the producer.
          st.rejected=[...(st.rejected??[]),rejected];st.blocked=null;
        }
        const partial=st.ack<max;
        const advanced=st.ack>req.from;
        st.attempts=advanced?0:st.attempts+1;
        const hinted=reply.retry_after_seconds;
        const retryWait=Number.isSafeInteger(hinted)&&hinted>=1&&hinted<=480?hinted*1000:interval*Math.min(8,2**st.attempts);
        const backlog=req.queuedAtClaim>max;
        const settledAt=now();
        // The blocked receipt can be isolated immediately only after its entire valid prefix was accepted.
        const readyToIsolate=st.blocked?.n===st.ack+1&&!partial;
        const wait=readyToIsolate?0:partial?retryWait:backlog?1000:interval;
        // A close may expedite an idle queue, not skip a confirmed packet's spacing.
        st.holdUntil=settledAt+wait;
        st.due=st.ack===st.total?null:st.holdUntil;
      }else if(['retry_day_pending','retry_clock_skew'].includes(reply?.status)){
        const seconds=reply.retry_after_seconds;
        st.attempts++;
        st.due=now()+(Number.isInteger(seconds)&&seconds>=1&&seconds<=480?seconds*1000:interval*Math.min(8,2**st.attempts));
      }else{
        st.attempts++;st.due=now()+interval*Math.min(8,2**st.attempts);
      }
      await tx.setState(st);
      return {accepted:st.ack,total:st.total,terminal:st.terminal};
    });
  }
  async function nextWake() {
    if (!sendEnabled) return null;
    return store.write(async tx => {
      const st = await tx.state();
      if (!st || st.terminal || st.ack >= st.total || st.due === null) return null;
      return Math.max(st.due, st.holdUntil ?? 0, st.lease?.until ?? 0);
    });
  }
  const isRecorded = id => store.write(async tx => Boolean(await tx.marked(id)));
  return {record,flush,nextWake,isRecorded};
}
