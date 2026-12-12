import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createTakkeuBatchCandidate} from './browser-core.mjs';

const {PGlite}=await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
const db=await PGlite.create();
const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
let time=Date.parse('2026-12-06T14:59:58Z'), serial=100;
const responses=[];
let st=null;
const rows=[];
const store={write: f=>f({
 state:()=>st, setState:v=>st=v, marked:k=>rows.some(r=>r.id===k),
 add:r=>rows.push(r),range:(a,b)=>rows.slice(a-1,b)
})};
const call=async(producer,from,ids,days)=>(await db.query(
 "select public.takkeu_guest_start_batch_candidate_v1($1::uuid,$2::bigint,$3::uuid[],$4::date[],'fixture') as answer",
 [producer,from,ids,days])).rows[0].answer;
try {
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema private;
 create table public.games(game_slug text primary key,is_active boolean,submission_mode text);
 create table private.game_play_sessions(start_id uuid primary key,game_slug text);
 create function private.get_game_player_counts_v1(text) returns table(play_count integer)
 language sql stable as $$ select 1 $$;
 insert into public.games values ('takkeu',true,'shared');`);
 await db.exec(await read('./fixtures/legacy-guest.sql'));
 // Isolate the receiver clock without changing wall time or exposing a clock
 // argument. The rest of the candidate SQL is identical to the staged file.
 const source=await read('./01-start-batch.sql');
 const fake="current_setting('fixture.instant')::timestamptz";
 assert.ok(source.includes('statement_timestamp()'));
 await db.exec(source.replaceAll('statement_timestamp()', '('+fake+')'));
 const clock=async date=>db.query("select set_config('fixture.instant',$1,false)",[date]);
 await clock('2026-12-06T14:59:58Z');
 await db.exec("update private.takkeu_guest_batch_policy set accepting=true,first_day='2026-12-06';");
 const browser=createTakkeuBatchCandidate({enabled:true,store,uuid:()=>id(++serial),now:()=>time,
   send:async q=>{const r=await call(q.producer,q.from,q.ids,q.days);responses.push(r);return r;}});
 await browser.record(id(1),Date.parse('2026-12-06T15:00:01Z'));
 await browser.flush({early:true});
 assert.equal(responses[0].status,'retry_day_pending');
 assert.equal(responses[0].retry_after_seconds,2);
 assert.equal(await browser.nextWake(),time+2000);
 await browser.record(id(2),Date.parse('2026-12-06T14:59:59Z'));
 assert.equal(await browser.flush({early:true}),null);
 assert.equal(responses.length,1);
 time+=3000;
 await clock('2026-12-06T15:00:01Z');
 assert.equal((await browser.flush()).accepted,2);
 assert.equal(await browser.nextWake(),null);
 const got=await db.query('select start_id,play_day::text as day from private.takkeu_guest_batch_origin_day order by start_id');
 assert.deepEqual(got.rows.map(r=>[r.start_id,r.day]),[[id(1),'2026-12-07'],[id(2),'2026-12-06']]);
 const far=await call(id(200),0,[id(201)],['2026-12-12']);
 assert.deepEqual(far,{status:'retry_clock_skew',retry_after_seconds:480});
 const invalid=await call(id(200),0,[id(201)],['infinity']);
 assert.equal(invalid.status,'invalid');
 assert.equal((await db.query('select count(*) as n from private.takkeu_guest_batch_origin_day')).rows[0].n,2);
 console.log('PASS JST midnight: bounded retry, same identities, both starts drain once and preserve different original days; long clock skew distinct from invalid date');
}finally{await db.close()}
