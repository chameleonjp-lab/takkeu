-- Read-only projection illustrating the replacement Takkeu leg.
-- Use only for an isolated check. Existing Lab reader and ranges are untouched.
select 'takkeu' as slug,
       coalesce(m.play_day::timestamp at time zone 'Asia/Tokyo',g.started_at) as played_at
from private.takkeu_guest_plays_v1 g
left join private.takkeu_guest_batch_origin_day m using (start_id);
