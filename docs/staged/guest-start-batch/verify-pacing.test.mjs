
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createTakkeuBatchCandidate} from './browser-core.mjs';

const base=Date.UTC(2026,11,9,14,59,59);
function fixture(replies) {
 let state, now=base;
 const rows=[];
 const calls=[];
 const create=()=>createTakkeuBatchCandidate({store:{write:action=>action({
   state:async()=>structuredClone(state),setState:async v=>{state=structuredClone(v);},
   marked:async id=>rows.some(r=>r.id===id),add:async r=>rows.push(r),
   range:async (lo,hi)=>rows.filter(r=>r.n>=lo&&r.n<=hi)
 })},send:async request=>{calls.push(request);const response=replies.shift();return (typeof response==='function'?await response(request):response)??
   {status:'ok',accepted:request.from+request.ids.length};},
 uuid:randomUUID,now:()=>now,enabled:true});
 return {a:create(),b:create(),calls,at:n=>{now=base+n;}};
}
test('a closing tab cannot skip the cooldown of a drained prior packet',async()=>{
 const {a,b,calls,at}=fixture([]);
 await a.record(randomUUID(),base);
 await a.flush({early:true});
 at(1000);
 const fresh=randomUUID();
 await b.record(fresh,base+1000);
 assert.equal(await b.flush({early:true}),null);
 assert.equal(calls.length,1);
 at(60000);
 await b.flush({early:true});
 assert.deepEqual(calls[1].ids,[fresh]);
 assert.deepEqual(calls.map(q=>q.days),[['2026-12-09'],['2026-12-10']]);
});
test('closing cannot bypass the one-second delay for backlog already queued at claim',async()=>{
 const {a,b,at,calls}=fixture([]);
 for(let i=0;i<13;i++) await a.record(randomUUID(),base);
 await a.flush({early:true});
 at(999);
 assert.equal(await b.flush({early:true}),null);
 at(1000);
 await b.flush({early:true});
 assert.deepEqual(calls.map(p=>[p.from,p.ids.length]),[[0,12],[12,1]]);
});
test('partial progress restores normal spacing when server wait is absent',async()=>{
 const {a,b,at,calls}=fixture([{status:'retry_limit',accepted:1,retry_after_seconds:90},{status:'retry_limit',accepted:2}]);
 for(let i=0;i<4;i++) await a.record(randomUUID(),base);
 await a.flush({early:true});
 at(89999);assert.equal(await b.flush({early:true}),null);
 at(90000);await b.flush({early:true});
 at(149999);assert.equal(await a.flush({early:true}),null);
 at(150000);await a.flush({early:true});
 assert.deepEqual(calls.map(p=>p.from),[0,1,2]);
});

test('a start during sending is not counted as pre-existing backlog',async()=>{
 let release, began;
 const gate=new Promise(r=>{release=r;}), sent=new Promise(r=>{began=r;});
 const {a,b,at,calls}=fixture([async p=>{began();await gate;return {status:'ok',accepted:p.from+p.ids.length};}]);
 await a.record(randomUUID(),base);
 const sending=a.flush({early:true});
 await sent;
 at(1000);
 const next=randomUUID();
 await b.record(next,base+1000);
 assert.equal(await b.flush({early:true}),null);
 release();await sending;
 at(60999);assert.equal(await b.flush({early:true}),null);
 at(61000);await b.flush({early:true});
 assert.deepEqual(calls[1].ids,[next]);
});

test('a blocked later receipt cannot bypass a rate limit on the valid prefix', async()=>{
 const reply=[
   {status:'invalid',accepted:0,sequence:3},
   {status:'retry_limit',accepted:1,retry_after_seconds:90},
   {status:'ok',accepted:2},
   {status:'rejected',accepted:3,sequence:3}
 ];
 const {a,b,at,calls}=fixture(reply);
 for(let i=0;i<4;i++) await a.record(randomUUID(),base);
 await a.flush({early:true});
 await b.flush({early:true});
 at(89999);assert.equal(await a.flush({early:true}),null);
 at(90000);await a.flush({early:true});
 await b.flush({early:true});
 assert.deepEqual(calls.map(p=>[p.from,p.ids.length]),[[0,4],[0,2],[1,1],[2,1]]);
 at(90999);assert.equal(await a.flush({early:true}),null);
 at(91000);assert.equal((await b.flush({early:true})).accepted,4);
});
