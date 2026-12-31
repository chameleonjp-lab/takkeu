
  with game as (
    select pg_catalog.lower(pg_catalog.btrim(coalesce(p_game_slug, ''))) as slug
  ), named as (
    select coalesce(sum(pc.play_count), 0)::bigint as total, count(*)::bigint as players
    from private.get_game_player_counts_v1(p_game_slug) as pc
  )
  select coalesce(
    (select m.legacy_play_count + coalesce(c.accepted_count, 0)
       + coalesce((select sum(d.play_count)::bigint from private.lab_play_batch_days_v1 d
             where d.game_slug=m.game_slug and m.game_slug <> 'head_spinner'),0)
     from private.lab_counted_start_modes_v1 m
     left join private.lab_counted_start_totals_v1 c using (game_slug)
     where m.game_slug = game.slug),
    named.total + case game.slug
      when 'takkeu' then (select count(*) from private.takkeu_guest_plays_v1)
      when 'iroate' then (select count(*) from private.iroate_guest_plays_v1)
      when 'ironarabe' then (select count(*) from private.ironarabe_guest_plays_v1)
      else 0::bigint end), named.players
  from game cross join named;
