import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {digest} from './guards.mjs';

// The original snapshot is also used to reproduce previously reviewed SQL.
// Keep it immutable; describe the separately reviewed statistics update here.
export function octoberDatabaseContract() {
  const contract=JSON.parse(readFileSync('scripts/release/expected-contract.json','utf8'));
  const update=JSON.parse(readFileSync('scripts/release/reviewed-stats-20261031.json','utf8'));
  const entry=contract.readonly_routines.find(r=>r.schema==='public'&&r.name==='get_game_play_stats'&&r.args==='p_game_slug text');
  if(!entry||!isDeepStrictEqual(entry,{...update.metadata,body:digest(update.before)}))
    throw Error('Reviewed statistics update precondition does not match');
  entry.body=digest(update.after);
  return contract;
}

// Offline, versioned expectations only. Never derive the expected values from a live response.
export function rankingDatabaseContract() {
  const contract=octoberDatabaseContract();
  const {updates,statsBody}=JSON.parse(readFileSync('scripts/release/reviewed-ranking-20261212.json','utf8'));
  const seen=new Set();
  if(updates.length!==6)throw Error('Expected six reviewed ranking changes');
  for(const {group,schema,name,args,before,after} of updates){
    if(!['functions','readonly_routines'].includes(group) || !/^[0-9a-f]{64}$/.test(after) || after===before)
      throw Error('Invalid ranking update');
    const matches=contract[group].filter(r=>r.schema===schema && r.name===name && r.args===args);
    if(matches.length!==1 || matches[0].body!==before || seen.has(matches[0]))
      throw Error('Reviewed ranking precondition does not match');
    if(name==='get_game_play_stats' && digest(statsBody)!==after)throw Error('Statistics fixture mismatch');
    seen.add(matches[0]);
    matches[0].body=after;
  }
  return contract;
}

// The two Supabase schema-cache notifications are separate from the game updates.
// Pin only the upstream bodies, leaving the project-specific ownership and settings intact.
export function watcherDatabaseContract() {
  const contract=rankingDatabaseContract();
  const {updates}=JSON.parse(readFileSync('scripts/release/reviewed-watchers-20261212.json','utf8'));
  if(updates.length!==2)throw Error('Expected two schema watcher updates');
  for(const {name,event,before,after} of updates){
    const matches=contract.event_triggers.filter(r=>r.name===name && r.event===event &&
      r.function_schema==='extensions' && r.function_name===name && r.function_args==='' &&
      r.owner==='supabase_admin' && r.function_owner==='supabase_admin' && r.definer===false);
    if(matches.length!==1 || matches[0].body!==before || !/^[0-9a-f]{64}$/.test(after) || before===after)
      throw Error('Schema watcher update precondition does not match');
    matches[0].body=after;
  }
  return contract;
}

// Reviewed independently in chameleonjp_lab, PR #313. Source pinned to
// fabea7feabf249a20f71accd182070c2dea1ef3b, docs/chameleonjp-lab/sql/lab-compact-counts-v2.sql.
// Change only the body of the existing reader, with both hashes fixed offline.
export function compactDatabaseContract() {
  const contract=watcherDatabaseContract();
  const matches=contract.readonly_routines.filter(r=>r.schema==='public' &&
    r.name==='get_game_play_stats' && r.args==='p_game_slug text');
  const body=readFileSync('scripts/release/reviewed-compact-stats.sql','utf8');
  const expected='f1db26d65987ed6995df8dbfa8574e6739c7074fcfb3438b6aebe1027b55f6b6';
  if(matches.length!==1 || matches[0].body!=='560bc7a597229cc14e22db6d38409c08465e503dceb3c655fe2aebebb2efd5a2' ||
    digest(body)!==expected) throw Error('Reviewed compact statistics precondition does not match');
  matches[0].body=expected;
  return contract;
}

// Supabase release b532485d6886f662105a572c8fa30bc30afc2e65
// migrations/db/migrations/20261016000001_search_path_for_supa_functions.sql
// Keep checking the exact six upstream search paths, with every other field unchanged.
export function currentDatabaseContract() {
  const contract=compactDatabaseContract();
  for(const name of ['grant_pg_graphql_access','grant_pg_cron_access','grant_pg_net_access',
    'pgrst_ddl_watch','pgrst_drop_watch','set_graphql_placeholder']){
    const matches=contract.event_triggers.filter(t=>t.function_schema==='extensions' &&
      t.function_name===name && t.function_args==='' && t.owner==='supabase_admin' &&
      t.function_owner==='supabase_admin');
    if(matches.length!==1||!isDeepStrictEqual(matches[0].config,['search_path=""']))
      throw Error('Supabase search path precondition does not match');
    matches[0].config=['search_path=pg_catalog, pg_temp'];
  }
  return contract;
}
