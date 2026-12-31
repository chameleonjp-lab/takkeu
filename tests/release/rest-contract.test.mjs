import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fingerprintContract, pgJsonbText, checkDatabaseRest } from '../../scripts/release/rest-contract.mjs';
import { digest } from '../../scripts/release/guards.mjs';
import { inspectorMetadata, prepareInspectorSql, inspectorMigrationFile } from '../../scripts/release/prepare-rest-inspector.mjs';
import { currentDatabaseContract, rankingDatabaseContract, watcherDatabaseContract, compactDatabaseContract } from '../../scripts/release/current-database-contract.mjs';
const contract=currentDatabaseContract();
const nonce='40bf07e9-f27f-4717-b336-39ff1965241c';
const now=Date.now();
test('reviewable API migration equals deterministic catalog-only generator',()=>{
  assert.equal(readFileSync(inspectorMigrationFile,'utf8'),prepareInspectorSql());
});
const valid=()=>({format:2,project:'mlpnjgezrnhdxsxolyzj',read_only:true,nonce,observed_at:new Date(now).toISOString(),fingerprints:fingerprintContract(contract),inspector_sha256:digest(pgJsonbText(inspectorMetadata()))});
function transport(body=valid(),{status=200,fail=false}={}) {
  return async(url,options)=>{
    if(options.method==='HEAD')return new Response(null,{status:url.includes('takkeu_release_missing_v1')?404:200});
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers['x-takkeu-probe'],nonce);
    assert.ok(options.signal instanceof AbortSignal);assert.match(url,/^https:\/\/mlpnjgezrnhdxsxolyzj\.supabase\.co\/rest\/v1\//);
    assert.ok(!url.includes('?'));assert.ok(!options.headers.Authorization);
    if(fail)throw Error('network timeout');
    const response=new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
    return response;
  };
}
test('Postgres jsonb serialization is canonical including Unicode key byte length',()=>{
  assert.equal(pgJsonbText({aa:1,b:'x',あ:true,a:null,list:[{z:2,a:1}]}),'{'+'"a": null, "b": "x", "aa": 1, "あ": true, "list": [{"a": 1, "z": 2}]'+'}');
});
test('fixed GET request checks real contract digests, owner metadata, freshness and response schema',async()=>{
  assert.equal((await checkDatabaseRest({fetcher:transport(),nonce,now})).result,'matched');
  const mutations=[x=>x.format=1,x=>x.project='wrong',x=>x.read_only=false,x=>x.nonce='replayed',x=>x.observed_at=new Date(now-60000).toISOString(),x=>x.observed_at=new Date(now+60000).toISOString(),x=>x.fingerprints.migrations='0'.repeat(64),x=>delete x.fingerprints.functions,x=>x.fingerprints.extra='data',x=>x.inspector_sha256='0'.repeat(64),x=>x.inspector={owner:'postgres'},x=>x.internal_rows=['secret']];
  for(const mutate of mutations){const body=valid();mutate(body);await assert.rejects(checkDatabaseRest({fetcher:transport(body),nonce,now}));}
});
test('the older statistics definition is rejected after its explicit reviewed update',async()=>{
  const body=valid();
  body.fingerprints.readonly_routines=fingerprintContract(JSON.parse(readFileSync('scripts/release/expected-contract.json'))).readonly_routines;
  await assert.rejects(checkDatabaseRest({fetcher:transport(body),nonce,now}),/readonly_routines/);
});
test('auth/timeout/malformed/non-json/oversized errors never become ready',async()=>{
  for(const status of [401,403,404,429,500])await assert.rejects(checkDatabaseRest({fetcher:transport({}, {status}),nonce,now}));
  await assert.rejects(checkDatabaseRest({fetcher:transport({}, {fail:true}),nonce,now}));
  for(const response of [new Response('garbled',{headers:{'content-type':'application/json'}}),new Response('{}'),new Response('x'.repeat(17000),{headers:{'content-type':'application/json'}})])await assert.rejects(checkDatabaseRest({fetcher:async()=>response,nonce,now}));
});
test('missing or stale PostgREST RPC cache and unexpected gateway responses fail closed',async()=>{
  for(const status of [401,403,404,500])await assert.rejects(checkDatabaseRest({nonce,now,fetcher:async(u,o)=>o.method==='HEAD'?new Response(null,{status}):transport()(u,o)}));
  await assert.rejects(checkDatabaseRest({nonce,now,fetcher:async(u,o)=>o.method==='HEAD'?new Response(null,{status:200}):transport()(u,o)}));
});
test('all six exact contract classes and every RPC body/ACL/constraint change alter fingerprints',()=>{
  const original=fingerprintContract(contract);
  for(const field of ['migrations','game','tables','functions','readonly_routines','event_triggers']){
    const altered=structuredClone(contract);altered[field]=null;assert.notEqual(fingerprintContract(altered)[field],original[field]);
  }
  for(const field of ['body','args','result','owner','config','privileges','public_execute']){const c=structuredClone(contract);c.functions[0][field]='drift';assert.notEqual(fingerprintContract(c).functions,original.functions);}
});

test('each pre-migration body, unknown change and privilege change still blocks release',async()=>{
  const original=JSON.parse(readFileSync('scripts/release/expected-contract.json'));
  const changes=JSON.parse(readFileSync('scripts/release/reviewed-ranking-20261212.json')).updates;
  assert.deepEqual(changes.map(r=>[r.group,r.schema,r.name]),[
    ['functions','public','get_best_score_ranking'],
    ['functions','public','get_takkeu_player_position_v1'],
    ['functions','public','submit_score_idempotent_v1'],
    ['readonly_routines','private','get_game_player_counts_v1'],
    ['readonly_routines','public','get_first_try_ranking'],
    ['readonly_routines','public','get_game_play_stats']
  ]);
  const restored=rankingDatabaseContract();
  for(const {group,schema,name,args,before,after} of changes){
    const find=c=>c[group].find(r=>r.schema===schema && r.name===name && r.args===args);
    assert.equal(find(restored).body,after);
    find(restored).body=find(original).body;
    for(const mutate of [r=>r.body=before,r=>r.body='0'.repeat(64),r=>r.public_execute=!r.public_execute]){
      const drift=structuredClone(contract);
      mutate(find(drift));
      const body=valid();
      body.fingerprints=fingerprintContract(drift);
      await assert.rejects(checkDatabaseRest({fetcher:transport(body),nonce,now}),new RegExp('DB contract mismatch: '+group));
    }
  }
  assert.deepEqual(restored,original,'no other fields or permissions may change');
  const stale=valid();
  stale.fingerprints=fingerprintContract(original);
  await assert.rejects(checkDatabaseRest({fetcher:transport(stale),nonce,now}),/DB contract mismatch: functions/);
});

test('only the two upstream watcher bodies change, and old bodies or settings block release',async()=>{
  const previous=rankingDatabaseContract();
  const restored=watcherDatabaseContract();
  const changed=[];
  for(const [index,trigger] of restored.event_triggers.entries()){
    const before=previous.event_triggers[index];
    if(trigger.body===before.body)continue;
    changed.push(trigger.name);
    for(const mutate of [r=>r.body=before.body,r=>r.body='f'.repeat(64),r=>r.config=null,
      r=>r.owner='other',r=>r.definer=true,r=>r.enabled='D']){
      const drift=structuredClone(contract);
      mutate(drift.event_triggers[index]);
      const body=valid();
      body.fingerprints=fingerprintContract(drift);
      await assert.rejects(checkDatabaseRest({fetcher:transport(body),nonce,now}),/DB contract mismatch: event_triggers/);
    }
    trigger.body=before.body;
  }
  assert.deepEqual(changed,['pgrst_ddl_watch','pgrst_drop_watch']);
  assert.deepEqual(restored,previous);
});

test('reviewed compact totals only update the existing reader body and reject stale or unexpected changes',async()=>{
  const previous=watcherDatabaseContract(), restored=compactDatabaseContract();
  const find=c=>c.readonly_routines.find(r=>r.name==='get_game_play_stats' && r.schema==='public');
  const {statsBody}=JSON.parse(readFileSync('scripts/release/reviewed-ranking-20261212.json'));
  const extra="       + coalesce((select sum(d.play_count)::bigint from private.lab_play_batch_days_v1 d\n"+
    "             where d.game_slug=m.game_slug and m.game_slug <> 'head_spinner'),0)\n";
  const source=readFileSync('scripts/release/reviewed-compact-stats.sql','utf8');
  assert.equal(source.replace(extra,''),statsBody);
  assert.equal(find(restored).body,digest(source));
  find(restored).body=find(previous).body;
  assert.deepEqual(restored,previous);
  for(const mutate of [r=>r.body=find(previous).body, r=>r.body='0'.repeat(64), r=>r.public_execute=!r.public_execute]){
    const altered=structuredClone(contract);
    mutate(find(altered));
    const body=valid();
    body.fingerprints=fingerprintContract(altered);
    await assert.rejects(checkDatabaseRest({fetcher:transport(body),nonce,now}),/DB contract mismatch: readonly_routines/);
  }
});

test('only six Supabase event trigger search paths change and the previous settings still block release',async()=>{
  const previous=compactDatabaseContract(), restored=structuredClone(contract);
  const changed=[];
  for(const [index,r] of restored.event_triggers.entries()){
    const before=previous.event_triggers[index];
    if(r.function_schema!=='extensions')continue;
    changed.push(r.name);
    assert.deepEqual(before.config,['search_path=""']);
    assert.deepEqual(r.config,['search_path=pg_catalog, pg_temp']);
    for (const config of [before.config, null, ['search_path=public']]){
      const drift=structuredClone(contract);
      drift.event_triggers[index].config=config;
      const body=valid();
      body.fingerprints=fingerprintContract(drift);
      await assert.rejects(checkDatabaseRest({fetcher:transport(body),nonce,now}),/DB contract mismatch: event_triggers/);
    }
    r.config=before.config;
  }
  assert.deepEqual(changed,['issue_graphql_placeholder','issue_pg_cron_access','issue_pg_graphql_access','issue_pg_net_access','pgrst_ddl_watch','pgrst_drop_watch']);
  assert.deepEqual(restored,previous);
});
