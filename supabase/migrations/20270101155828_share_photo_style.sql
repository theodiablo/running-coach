-- The share builder's Photo style: the counter's CHECKs take 'photo' (docs/share-card.md, "Photo").
-- The RPC validates nothing itself. admin_metrics() is unchanged: its 'share_card' block still
-- counts the three run styles, so photo rows are stored but not yet in the digest.

alter table public.share_card_counts drop constraint if exists share_card_counts_preselected_check;
alter table public.share_card_counts drop constraint if exists share_card_counts_chosen_check;

alter table public.share_card_counts
  add constraint share_card_counts_preselected_check
    check (preselected in ('route', 'number', 'week', 'photo', 'badge', 'badges', 'stats', 'year')),
  add constraint share_card_counts_chosen_check
    check (chosen in ('route', 'number', 'week', 'photo', 'badge', 'badges', 'stats', 'year'));
