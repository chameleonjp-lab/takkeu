-- Optional reviewed guard. Do not apply without exact release-contract update.
begin;
-- Prevent a second classification when a new anonymous start was already
-- accepted. Historical guest IDs and other games are not changed.
create function private.takkeu_guard_named_start_identity_candidate_v1()
returns trigger language plpgsql security definer set search_path='' as $guard$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.start_id::text,0::bigint));
 if exists(select 1 from private.takkeu_guest_batch_origin_day where start_id=new.start_id) then
   raise exception 'start_id_conflict' using errcode='23505';
 end if;
 return new;
end
$guard$;
revoke all on function private.takkeu_guard_named_start_identity_candidate_v1() from public,anon,authenticated,service_role;
create trigger takkeu_guard_named_start_identity_candidate_v1
 before insert on private.game_play_sessions
 for each row when (new.game_slug='takkeu')
 execute function private.takkeu_guard_named_start_identity_candidate_v1();

commit;
