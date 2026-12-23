-- Playoff format: four rounds, matching the NFL's four playoff weekends.
--   playoff_r1  Wild Card: seeds 3 and 4 pick 5 of the 6 games.
--   playoff_r2  Divisional: seeds 1 and 2 plus the round 1 winner pick all 4 games.
--   playoff_r3  Conference Championships: only used if round 2 ends tied for first.
--   playoff_r4  Super Bowl: only used if round 3 is still tied.
-- Round 1 and the Super Bowl round also use a total-points tiebreaker.
--
-- Run this in the Supabase SQL editor.

alter table public.weeks drop constraint if exists weeks_type_check;
alter table public.weeks add constraint weeks_type_check
  check (type in ('regular', 'playoff_r1', 'playoff_r2', 'playoff_r3', 'playoff_r4'));

-- When the playoff seeds were filled in automatically from the standings
-- (after Week 18). Set once, so it never refills seeds the commissioner
-- has changed or cleared.
alter table public.leagues add column if not exists seeds_autofilled_at timestamptz;

-- Which game's combined score is the tiebreaker for a week. Empty means
-- the week's last game to kick off.
alter table public.weeks add column if not exists tiebreaker_game_id uuid
  references public.games(id) on delete set null;

-- Each person's total-points guess for a week's tiebreaker game. Locks
-- at that game's kickoff and stays hidden from others until then, the
-- same as picks.
create table if not exists public.tiebreakers (
  week_id uuid not null references public.weeks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  total_points int not null check (total_points between 0 and 200),
  entered_by uuid references public.profiles(id),
  locked_at timestamptz not null default now(),
  primary key (week_id, user_id)
);

-- Only the server (service role) reads or writes this table: the hide-until-
-- kickoff rule is enforced in the app's API routes.
alter table public.tiebreakers enable row level security;
revoke all on public.tiebreakers from anon, authenticated;
grant select, insert, update, delete on public.tiebreakers to service_role;
