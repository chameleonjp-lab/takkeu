// Unwired candidate: caller provides the already authorized fetch wrapper and
// exact reviewed receiver URL. Do not enable it before server/readers are ready.
export function createTakkeuBatchTransport({ receiver, request, clientVersion,
  timeoutMs=12000,setTimer=setTimeout,cancelTimer=clearTimeout }) {
  const href=new URL(receiver);
  const loopback=href.protocol==='http:'&&href.hostname==='127.0.0.1';
  if((href.protocol!=='https:'&&!loopback)||href.username||href.password||href.search||href.hash)
    throw TypeError('expected a fixed HTTPS or local fixture URL');
  if(typeof clientVersion!=='string'||clientVersion.trim()!==clientVersion||!clientVersion.length||
     clientVersion.length>80||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>=30000)
    throw TypeError('invalid staged transport settings');
  const statuses=new Set(['ok','retry_limit','retry_busy','retry_gap','retry_day_pending','retry_clock_skew','hold','rejected','invalid']);
  return async function send(q) {
    const controller=new AbortController();
    let timer;
    const deadline=new Promise(resolve=>{
      timer=setTimer(()=>{controller.abort();resolve({status:'retry_network'});},timeoutMs);
    });
    const read=async()=>{
      try {
        const res=await request(href.href,{
          method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({p_producer:q.producer,p_from:q.from,p_ids:q.ids,p_days:q.days,p_version:clientVersion}),
          signal:controller.signal,keepalive:true,credentials:'omit',redirect:'error',
        });
        if(!res.ok)return {status:'retry_network'};
        const value=await res.json();
        return value&&typeof value==='object'&&!Array.isArray(value)&&statuses.has(value.status)
          ? value : {status:'retry_network'};
      } catch { return {status:'retry_network'}; }
    };
    try { return await Promise.race([read(),deadline]); }
    finally { cancelTimer(timer); }
  };
}
