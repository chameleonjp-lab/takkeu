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
export function currentDatabaseContract() {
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
