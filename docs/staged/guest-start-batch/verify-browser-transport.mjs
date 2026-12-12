import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE ?? '@playwright/test');
const fixture=path=>new URL(path,import.meta.url);
const core=await readFile(fixture('./browser-core.mjs'));
const store=await readFile(fixture('./browser-store.mjs'));
const transport=await readFile(fixture('./browser-transport.mjs'));
const lifecycle=await readFile(fixture('./browser-lifecycle.mjs'));
const day=Date.parse('2026-12-06T14:59:59Z');
const id=i=>'11111111-1111-4111-8111-'+String(i).padStart(12,'0');
const {PGlite}=await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');
const db=await PGlite.create();
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema private;
 create table public.games(game_slug text primary key,is_active boolean,submission_mode text);
 create table private.game_play_sessions(start_id uuid primary key, game_slug text default 'takkeu');
 create function private.get_game_player_counts_v1(text) returns table(play_count integer)
 language sql stable as $$ select v from (values (2),(4)) t(v) $$;
 insert into public.games values ('takkeu',true,'shared'),('other',true,'shared');`);
 await db.exec(await readFile(fixture('./fixtures/legacy-guest.sql'),'utf8'));

await db.exec(await readFile(fixture('./01-start-batch.sql'),'utf8'));
await db.exec("update private.takkeu_guest_batch_policy set accepting=true,first_day='2026-12-06'");
await db.query("insert into private.game_play_sessions values ($1::uuid)",[id(2)]);
const requests=[];let ack=0,lose=true,offline=true;

const server=createServer(async(req,res)=>{
 if(req.url==='/core.mjs'){res.setHeader('content-type','text/javascript');return res.end(core)}
 if(req.url==='/transport.mjs'){res.setHeader('content-type','text/javascript');return res.end(transport)}
 if(req.url==='/lifecycle.mjs'){res.setHeader('content-type','text/javascript');return res.end(lifecycle)}
 if(req.url==='/store.mjs'){res.setHeader('content-type','text/javascript');return res.end(store)}
 if(req.url==='/receiver'&&req.method==='POST'){
  let body='';for await(const chunk of req)body+=chunk;
  const wire=JSON.parse(body);
  const q={producer:wire.p_producer,from:wire.p_from,ids:wire.p_ids,days:wire.p_days,version:wire.p_version};requests.push(q);
  if(offline){ res.writeHead(503);res.end();return; }

  const accepted=(await db.query("select public.takkeu_guest_start_batch_candidate_v1($1::uuid,$2::bigint,$3::uuid[],$4::date[],'fixture') as answer",[q.producer,q.from,q.ids,q.days])).rows[0].answer;
  ack=accepted.accepted;
  if(lose&&accepted.status==='ok'){lose=false;res.writeHead(200,{'content-type':'application/json','content-length':'100'});res.write('{');setTimeout(()=>res.destroy(),450);return;}
  res.setHeader('content-type','application/json');res.end(JSON.stringify(accepted));return;
 }
 res.setHeader('content-type','text/html');res.end(`<script type="module">
 import {createTakkeuBatchCandidate} from "/core.mjs";import {createTakkeuBatchStore} from "/store.mjs";import * as lifecycle from "/lifecycle.mjs";
 import {createTakkeuBatchTransport} from "/transport.mjs";
 const store=createTakkeuBatchStore({indexedDB,keyRange:IDBKeyRange});
 let fail=location.search.includes('retry');
 window.time=${day};window.timers={};
 window.client=createTakkeuBatchCandidate({store,now:()=>window.time,uuid:()=>crypto.randomUUID(),enabled:true,
 send:createTakkeuBatchTransport({receiver:location.origin+'/receiver',clientVersion:'fixture',request:fetch,timeoutMs:200})});
 window.bridge=lifecycle.createTakkeuBatchLifecycle({journal:lifecycle.createTakkeuStartJournal?.(localStorage),win:window,doc:document,now:()=>window.time,uuid:()=>"${id(1)}",
 candidate:{...client,record:(...args)=>{if(fail){return Promise.reject(new Error('simulated first write failure'));}return client.record(...args)}},
 setTimer:(fn,delay)=>{timers.next={fn,delay};return 1},cancelTimer:()=>{delete timers.next}});
 </script>`);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
try{
 const ctx=await browser.newContext({serviceWorkers:'block'});
 await ctx.route('**/*',rq=>rq.request().url().startsWith(origin+'/')?rq.continue():rq.abort());
 async function open(path='/'){const p=await ctx.newPage();await p.goto(origin+path);await p.waitForFunction(()=>!!window.bridge);await p.evaluate(()=>bridge.wake());return p;}
 const a=await open('/?retry');
 assert.equal(requests.length,0);assert.equal(await a.evaluate(()=>!!timers.next),false);
 await a.evaluate(()=>bridge.record()); // every first-tab write rejects
 assert.equal(requests.length,0);assert.equal(await a.evaluate(()=>timers.next.delay),60000);
 await a.close();  // no successful IndexedDB write or network response
 const b=await open();
 assert.equal(requests.length,0);
 // Offline exit can attempt delivery, but only after the journal was
 // rehydrated with the original ID/time and committed to IndexedDB.
 await b.evaluate(()=>{window.dispatchEvent(new Event('pagehide'));});
 await b.evaluate(()=>bridge.wake());
 assert.equal(requests.length,1,'start must survive closing the first tab');
 assert.equal(ack,0);
 await b.close();
 offline=false;
 const c=await open();
 await c.evaluate(()=>{window.time+=122100;window.dispatchEvent(new Event('pageshow'));});
 await c.evaluate(()=>bridge.wake());
 assert.equal(requests.length,2);assert.equal(ack,1);  // 200 response body lost
 await c.close();
 const d=await open();
 await d.evaluate(()=>{window.time+=400100;window.dispatchEvent(new Event('pageshow'));});
 await d.evaluate(()=>bridge.wake());
 assert.equal(requests.length,3);assert.equal(ack,1);
 const valid=(await db.query('select start_id,play_day::text as day from private.takkeu_guest_batch_origin_day order by start_id')).rows;
 assert.deepEqual(valid.map(x=>[x.start_id,x.day]),[[id(1),'2026-12-06']]);
 assert.deepEqual(requests[0].ids,requests[1].ids);
 assert.deepEqual(requests[1].ids,requests[2].ids);
 assert.ok(requests.every(x=>x.version==='fixture'));
 assert.equal(await d.evaluate(()=>!!timers.next),false);
 assert.equal(await d.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("takkeu.batch-start-journal.v1.")).length),0);
 console.log('PASS Chromium lifecycle: idle/no requests, write failure and close before IndexedDB commit, retained original JST day, exit send, timed-out ACK, reopen/retry, exactly one database count');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await db.close();}
