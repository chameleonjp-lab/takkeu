-- Local candidate; do not add to automatic migrations. Existing reader check is required before enabling.
begin;
do $guard$
begin
  if (select md5(prosrc) from pg_catalog.pg_proc
      where oid='public.start_takkeu_guest_play_v1(uuid,text,text)'::regprocedure)
       is distinct from 'e30116213e7b7a8c994299dc92c78ed6' then
    raise exception 'Takkeu legacy writer does not match the reviewed commit';
  end if;
end
$guard$;
create table private.takkeu_guest_batch_policy (
  singleton boolean primary key check(singleton),
  accepting boolean not null default false,
  first_day date,
  budget_minute timestamptz,
  used integer not null default 0 check(used between 0 and 120),
  check(not accepting or first_day is not null)
);
insert into private.takkeu_guest_batch_policy(singleton) values(true);
create table private.takkeu_guest_batch_cursor (
  producer_id uuid primary key,
  accepted bigint not null check(accepted between 0 and 1000000000012)
);
create table private.takkeu_guest_batch_origin_day (
  start_id uuid primary key references private.takkeu_guest_plays_v1(start_id),
  play_day date not null check(isfinite(play_day))
);
create index on private.takkeu_guest_batch_origin_day(play_day);
create table private.takkeu_guest_batch_rejection (
 producer_id uuid not null, ordinal bigint not null, rejected_id uuid not null,
 primary key(producer_id,ordinal)
);
alter table private.takkeu_guest_batch_rejection enable row level security;
revoke all on table private.takkeu_guest_batch_rejection from public,anon,authenticated;
alter table private.takkeu_guest_batch_policy enable row level security;
alter table private.takkeu_guest_batch_cursor enable row level security;
alter table private.takkeu_guest_batch_origin_day enable row level security;
revoke all on table private.takkeu_guest_batch_policy,private.takkeu_guest_batch_cursor,private.takkeu_guest_batch_origin_day from public,anon,authenticated;

create function public.takkeu_guest_start_batch_candidate_v1(
 p_producer uuid,p_from bigint,p_ids uuid[],p_days date[],p_version text
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 n integer := coalesce(cardinality(p_ids),0);
 k integer;
 pos bigint;
 first_idx integer;
 slots integer;
 added integer := 0;
 v_day date := (statement_timestamp() at time zone 'Asia/Tokyo')::date;
 edge timestamptz;
 future_day date;
 policy private.takkeu_guest_batch_policy%rowtype;
begin
 if p_producer is null or p_from is null or p_from<0 or p_from>1000000000000
    or n not between 1 and 12 or p_days is null or cardinality(p_days)<>n
    or array_ndims(p_ids) is distinct from 1 or array_ndims(p_days) is distinct from 1
    or array_lower(p_ids,1) is distinct from 1 or array_lower(p_days,1) is distinct from 1
    or p_version is null or trim(p_version)<>p_version or length(p_version) not between 1 and 80
    or exists(select 1 from unnest(p_ids,p_days) as q(id,day)
      where id is null or day is null or not isfinite(day))
    or (select count(distinct id) from unnest(p_ids) as u(id))<>n then
  return jsonb_build_object('status','invalid');
 end if;
 select * into policy from private.takkeu_guest_batch_policy where singleton for update nowait;
 if not found or not policy.accepting then return jsonb_build_object('status','hold'); end if;
 -- Use time sampled under the lock and never move the committed budget backward.
 edge := greatest(date_trunc('minute',clock_timestamp()),policy.budget_minute);
 if not exists(select 1 from public.games where game_slug='takkeu' and is_active and submission_mode='shared') then
  return jsonb_build_object('status','hold');
 end if;
 select accepted into pos from private.takkeu_guest_batch_cursor where producer_id=p_producer;
 pos := coalesce(pos,0);
 if p_from>pos then return jsonb_build_object('status','retry_gap','accepted',pos); end if;
 if p_from+n<=pos then
  if n=1 and exists(select 1 from private.takkeu_guest_batch_rejection
                 where producer_id=p_producer and ordinal=p_from+1 and rejected_id=p_ids[1]) then
   return jsonb_build_object('status','rejected','accepted',p_from+1,'sequence',p_from+1,'added',0);
  end if;
  return jsonb_build_object('status','ok','accepted',pos,'added',0);
 end if;
 first_idx := (pos-p_from+1)::integer;
 -- A valid calendar date that is early according to the server is not
 -- terminal. Preserve the UUID/day and let the client try again.
 select max(d) into future_day from unnest(p_days[first_idx:n]) as t(d);
 if future_day>v_day then
  if future_day>v_day+1 then
   return jsonb_build_object('status','retry_clock_skew','retry_after_seconds',480);
  end if;
  return jsonb_build_object('status','retry_day_pending','retry_after_seconds',
    least(480,greatest(1,ceil(extract(epoch from (((v_day+1)::timestamp at time zone 'Asia/Tokyo')-statement_timestamp())))))::integer);
 end if;
 for k in first_idx..n loop
  if not pg_try_advisory_xact_lock(hashtextextended(p_ids[k]::text,0::bigint)) then
    return jsonb_build_object('status','retry_busy','accepted',pos);
  end if;
 end loop;
 for k in first_idx..n loop
  if exists(select 1 from private.game_play_sessions where start_id=p_ids[k])
   or exists(select 1 from private.takkeu_guest_plays_v1 where start_id=p_ids[k] and client_version<>p_version)
   or exists(select 1 from private.takkeu_guest_batch_origin_day where start_id=p_ids[k] and play_day<>p_days[k])
   or (p_days[k]<policy.first_day and not exists(select 1 from private.takkeu_guest_plays_v1 where start_id=p_ids[k])) then
    if n=1 and p_from=pos then
     -- A single sequenced rejection is acknowledged for this exact UUID,
     -- but never inserted into the count or assigned a play day.
     insert into private.takkeu_guest_batch_rejection values(p_producer,pos+1,p_ids[k])
     on conflict(producer_id,ordinal) do nothing;
     insert into private.takkeu_guest_batch_cursor values(p_producer,pos+1)
     on conflict(producer_id) do update set accepted=greatest(takkeu_guest_batch_cursor.accepted,excluded.accepted);
     return jsonb_build_object('status','rejected','accepted',pos+1,'sequence',pos+1,'added',0);
    end if;
    return jsonb_build_object('status','invalid','accepted',pos,'sequence',p_from+k);
  end if;
 end loop;
 slots := 120-case when policy.budget_minute=edge then policy.used else 0 end;
 for k in first_idx..n loop
  if not exists(select 1 from private.takkeu_guest_plays_v1 where start_id=p_ids[k]) then
   if added>=slots then exit; end if;
   insert into private.takkeu_guest_plays_v1(start_id,client_version) values(p_ids[k],p_version);
   insert into private.takkeu_guest_batch_origin_day values(p_ids[k],p_days[k]);
   added := added+1;
  end if;
  pos := pos+1;
 end loop;
 insert into private.takkeu_guest_batch_cursor values(p_producer,pos)
 on conflict(producer_id) do update set accepted=greatest(takkeu_guest_batch_cursor.accepted,excluded.accepted);
 if added>0 then update private.takkeu_guest_batch_policy set used=120-slots+added,budget_minute=edge where singleton; end if;
 if pos<p_from+n then return jsonb_build_object('status','retry_limit','accepted',pos,'added',added,
   'retry_after_seconds',greatest(1,ceil(extract(epoch from edge+interval '1 minute'-clock_timestamp())))::integer);
 end if;
 return jsonb_build_object('status','ok','accepted',pos,'added',added);
exception when lock_not_available then return jsonb_build_object('status','retry_busy');
end
$fn$;
-- No client grants at this stage. Owner-only test in a local database.
revoke all on function public.takkeu_guest_start_batch_candidate_v1(uuid,bigint,uuid[],date[],text) from public,anon,authenticated,service_role;
commit;
