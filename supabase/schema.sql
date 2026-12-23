-- Cover Club: the complete database schema, as it exists in Supabase.
--
-- This is the source of truth for what the database looks like. The files
-- in supabase/migrations/ are the history of changes and are NOT complete
-- on their own (some columns and rules were added by hand along the way),
-- so rebuild from this file, not from the migrations.
--
-- Exported 2026-12-23 with supabase/export-schema.sql. When the database
-- changes, re-run that query and replace this file with the result.
--
-- To rebuild from scratch: create a new Supabase project, open the SQL
-- editor, and run this whole file once. It creates structure only, no data.
-- Then set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and
-- SUPABASE_SERVICE_ROLE_KEY in Vercel (and .env.local) to the new project's.

begin;

-- ─────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────

-- One row per login. display_name is what the league sees; username is
-- what people type to sign in (accounts made with just a username get a
-- placeholder email in auth.users that nobody sees).
create table public.profiles (
  id uuid not null,
  display_name text not null,
  created_at timestamp with time zone default now() not null,
  email text,
  username text
);

-- season_year is text, e.g. "2026". seeds_autofilled_at is set the one
-- time playoff seeds are filled from the standings after Week 18.
create table public.leagues (
  id uuid default gen_random_uuid() not null,
  name text not null,
  season_year text not null,
  picks_per_week integer default 5 not null,
  created_at timestamp with time zone default now() not null,
  seeds_autofilled_at timestamp with time zone
);

-- role is 'commissioner' or 'member'. playoff_seed is 1-4, or null.
create table public.league_members (
  league_id uuid not null,
  user_id uuid not null,
  role text default 'member'::text not null,
  playoff_seed integer,
  joined_at timestamp with time zone default now() not null
);

-- Old email-invite flow; kept, but no longer used by the app.
create table public.league_invites (
  id uuid default gen_random_uuid() not null,
  league_id uuid not null,
  email text not null,
  created_at timestamp with time zone default now() not null
);

-- type: regular, or playoff_r1 (Wild Card), playoff_r2 (Divisional),
-- playoff_r3 (Conference Championships), playoff_r4 (Super Bowl).
-- start_date/end_date decide which week a synced game lands in.
-- tiebreaker_game_id: the game whose total points breaks ties (empty =
-- the week's last game).
create table public.weeks (
  id uuid default gen_random_uuid() not null,
  league_id uuid not null,
  week_number integer not null,
  label text not null,
  type text default 'regular'::text not null,
  created_at timestamp with time zone default now() not null,
  start_date date,
  end_date date,
  tiebreaker_game_id uuid
);

-- Games come from the ESPN schedule sync and the DraftKings odds sync (or
-- the commissioner). ref_spread_home is the current line, home team's side.
-- possession_team / ball_yard / down_distance are live-game display only.
create table public.games (
  id uuid default gen_random_uuid() not null,
  week_id uuid not null,
  home_team text not null,
  away_team text not null,
  kickoff_at timestamp with time zone not null,
  status text default 'scheduled'::text not null,
  home_score integer,
  away_score integer,
  live_clock text,
  ref_spread_home numeric(4,1),
  espn_event_id text,
  created_at timestamp with time zone default now() not null,
  possession_team text,
  ball_yard integer,
  down_distance text
);

-- One pick per person per game. line is that person's line at the moment
-- they locked in, from the picked team's side.
create table public.picks (
  id uuid default gen_random_uuid() not null,
  game_id uuid not null,
  user_id uuid not null,
  team text not null,
  line numeric(4,1) not null,
  source text default 'member_submitted'::text not null,
  entered_by uuid,
  locked_at timestamp with time zone default now() not null
);

-- Total-points tiebreaker guesses for playoff weeks. Server-only table.
create table public.tiebreakers (
  week_id uuid not null,
  user_id uuid not null,
  total_points integer not null,
  entered_by uuid,
  locked_at timestamp with time zone default now() not null
);

-- ─────────────────────────────────────────────────────────────────────────
-- Keys and checks
-- ─────────────────────────────────────────────────────────────────────────
alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);
alter table public.profiles add constraint profiles_username_format CHECK (((username IS NULL) OR (username ~ '^[a-z0-9._-]{2,30}$'::text)));

alter table public.leagues add constraint leagues_pkey PRIMARY KEY (id);

alter table public.league_members add constraint league_members_pkey PRIMARY KEY (league_id, user_id);
alter table public.league_members add constraint league_members_role_check CHECK ((role = ANY (ARRAY['commissioner'::text, 'member'::text])));

alter table public.league_invites add constraint league_invites_pkey PRIMARY KEY (id);
alter table public.league_invites add constraint league_invites_league_id_email_key UNIQUE (league_id, email);

alter table public.weeks add constraint weeks_pkey PRIMARY KEY (id);
alter table public.weeks add constraint weeks_league_id_week_number_key UNIQUE (league_id, week_number);
alter table public.weeks add constraint weeks_type_check CHECK ((type = ANY (ARRAY['regular'::text, 'playoff_r1'::text, 'playoff_r2'::text, 'playoff_r3'::text, 'playoff_r4'::text])));

alter table public.games add constraint games_pkey PRIMARY KEY (id);
alter table public.games add constraint games_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'live'::text, 'final'::text])));
alter table public.games add constraint games_week_teams_unique UNIQUE (week_id, home_team, away_team);

alter table public.picks add constraint picks_pkey PRIMARY KEY (id);
alter table public.picks add constraint picks_game_id_user_id_key UNIQUE (game_id, user_id);
alter table public.picks add constraint picks_source_check CHECK ((source = ANY (ARRAY['member_submitted'::text, 'commissioner_backfill'::text, 'commissioner_correction'::text])));

alter table public.tiebreakers add constraint tiebreakers_pkey PRIMARY KEY (week_id, user_id);
alter table public.tiebreakers add constraint tiebreakers_total_points_check CHECK (((total_points >= 0) AND (total_points <= 200)));

-- Foreign keys
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.league_members add constraint league_members_league_id_fkey FOREIGN KEY (league_id) REFERENCES public.leagues(id) ON DELETE CASCADE;
alter table public.league_members add constraint league_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
alter table public.league_invites add constraint league_invites_league_id_fkey FOREIGN KEY (league_id) REFERENCES public.leagues(id) ON DELETE CASCADE;
alter table public.weeks add constraint weeks_league_id_fkey FOREIGN KEY (league_id) REFERENCES public.leagues(id) ON DELETE CASCADE;
alter table public.games add constraint games_week_id_fkey FOREIGN KEY (week_id) REFERENCES public.weeks(id) ON DELETE CASCADE;
alter table public.weeks add constraint weeks_tiebreaker_game_id_fkey FOREIGN KEY (tiebreaker_game_id) REFERENCES public.games(id) ON DELETE SET NULL;
alter table public.picks add constraint picks_game_id_fkey FOREIGN KEY (game_id) REFERENCES public.games(id) ON DELETE CASCADE;
alter table public.picks add constraint picks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
alter table public.picks add constraint picks_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES public.profiles(id);
alter table public.tiebreakers add constraint tiebreakers_week_id_fkey FOREIGN KEY (week_id) REFERENCES public.weeks(id) ON DELETE CASCADE;
alter table public.tiebreakers add constraint tiebreakers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
alter table public.tiebreakers add constraint tiebreakers_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES public.profiles(id);

-- Login names are unique (stored lowercase).
CREATE UNIQUE INDEX profiles_username_key ON public.profiles USING btree (username);

-- ─────────────────────────────────────────────────────────────────────────
-- Functions (used by the row-level security policies below)
-- ─────────────────────────────────────────────────────────────────────────

-- Makes a profile row whenever an auth account is created.
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
begin
  insert into public.profiles (id, display_name, email)
  values (new.id, split_part(new.email, '@', 1), new.email);
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.is_commissioner(p_league_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  select exists (
    select 1 from league_members
    where league_id = p_league_id and user_id = auth.uid() and role = 'commissioner'
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_league_member(p_league_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  select exists (
    select 1 from league_members
    where league_id = p_league_id and user_id = auth.uid()
  );
$function$
;

CREATE OR REPLACE FUNCTION public.league_member_count(p_league_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  select count(*) from league_members where league_id = p_league_id;
$function$
;

CREATE OR REPLACE FUNCTION public.my_pick_count_for_week(p_game_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  select count(*) from picks p2
  join games g2 on g2.id = p2.game_id
  where p2.user_id = auth.uid()
    and g2.week_id = (select week_id from games where id = p_game_id);
$function$
;

CREATE OR REPLACE FUNCTION public.picks_per_week_for_game(p_game_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  select l.picks_per_week from leagues l
  join weeks w on w.league_id = l.id
  join games g3 on g3.week_id = w.id
  where g3.id = p_game_id
  limit 1;
$function$
;

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ─────────────────────────────────────────────────────────────────────────
-- graded_picks: every pick with its result. win = 1, push = 0.5, loss = 0.
-- All standings and scoreboards add these up.
-- ─────────────────────────────────────────────────────────────────────────
create or replace view public.graded_picks as
 SELECT p.id,
    p.game_id,
    p.user_id,
    p.team,
    p.line,
    p.source,
    p.entered_by,
    p.locked_at,
    g.week_id,
    g.status AS game_status,
        CASE
            WHEN g.status <> 'final'::text THEN NULL::numeric
            ELSE
            CASE
                WHEN p.team = g.home_team THEN (g.home_score - g.away_score)::numeric + p.line
                ELSE (g.away_score - g.home_score)::numeric + p.line
            END
        END AS margin,
        CASE
            WHEN g.status <> 'final'::text THEN NULL::text
            WHEN
            CASE
                WHEN p.team = g.home_team THEN (g.home_score - g.away_score)::numeric + p.line
                ELSE (g.away_score - g.home_score)::numeric + p.line
            END > 0::numeric THEN 'win'::text
            WHEN
            CASE
                WHEN p.team = g.home_team THEN (g.home_score - g.away_score)::numeric + p.line
                ELSE (g.away_score - g.home_score)::numeric + p.line
            END = 0::numeric THEN 'push'::text
            ELSE 'loss'::text
        END AS grade,
        CASE
            WHEN g.status <> 'final'::text THEN 0::numeric
            WHEN
            CASE
                WHEN p.team = g.home_team THEN (g.home_score - g.away_score)::numeric + p.line
                ELSE (g.away_score - g.home_score)::numeric + p.line
            END > 0::numeric THEN 1::numeric
            WHEN
            CASE
                WHEN p.team = g.home_team THEN (g.home_score - g.away_score)::numeric + p.line
                ELSE (g.away_score - g.home_score)::numeric + p.line
            END = 0::numeric THEN 0.5
            ELSE 0::numeric
        END AS points
   FROM picks p
     JOIN games g ON g.id = p.game_id;

-- ─────────────────────────────────────────────────────────────────────────
-- Row-level security. The app's server routes use the service role (which
-- skips these); the browser uses these rules directly in a few places
-- (Commissioner Tools, Profile).
-- ─────────────────────────────────────────────────────────────────────────
alter table public.profiles enable row level security;
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
alter table public.league_invites enable row level security;
alter table public.weeks enable row level security;
alter table public.games enable row level security;
alter table public.picks enable row level security;
alter table public.tiebreakers enable row level security;

create policy "profiles are readable by anyone signed in" on public.profiles as permissive for select to public
  using ((auth.role() = 'authenticated'::text));

create policy "users can insert their own profile" on public.profiles as permissive for insert to public
  with check ((auth.uid() = id));

create policy "users can update their own profile" on public.profiles as permissive for update to public
  using ((auth.uid() = id));

create policy "members can see their own leagues" on public.leagues as permissive for select to public
  using ((EXISTS ( SELECT 1
   FROM league_members lm
  WHERE ((lm.league_id = leagues.id) AND (lm.user_id = auth.uid())))));

create policy "signed-in users can create a league" on public.leagues as permissive for insert to public
  with check ((auth.uid() IS NOT NULL));

create policy "commissioners can delete their league" on public.leagues as permissive for delete to public
  using (is_commissioner(id));

create policy "members can see other members of their leagues" on public.league_members as permissive for select to public
  using (is_league_member(league_id));

create policy "creator can seat themselves as founding commissioner" on public.league_members as permissive for insert to public
  with check (((user_id = auth.uid()) AND (role = 'commissioner'::text) AND (league_member_count(league_id) = 0)));

create policy "commissioners can add members to their league" on public.league_members as permissive for insert to public
  with check (is_commissioner(league_id));

create policy "commissioners can remove members" on public.league_members as permissive for delete to public
  using (is_commissioner(league_id));

create policy "members can remove themselves" on public.league_members as permissive for delete to public
  using ((user_id = auth.uid()));

create policy "members can see weeks in their leagues" on public.weeks as permissive for select to public
  using ((EXISTS ( SELECT 1
   FROM league_members lm
  WHERE ((lm.league_id = weeks.league_id) AND (lm.user_id = auth.uid())))));

create policy "commissioners manage weeks" on public.weeks as permissive for all to public
  using (is_commissioner(league_id))
  with check (is_commissioner(league_id));

create policy "members can see games in their leagues" on public.games as permissive for select to public
  using ((EXISTS ( SELECT 1
   FROM (weeks w
     JOIN league_members lm ON ((lm.league_id = w.league_id)))
  WHERE ((w.id = games.week_id) AND (lm.user_id = auth.uid())))));

create policy "commissioners manage games" on public.games as permissive for all to public
  using ((EXISTS ( SELECT 1
   FROM weeks w
  WHERE ((w.id = games.week_id) AND is_commissioner(w.league_id)))))
  with check ((EXISTS ( SELECT 1
   FROM weeks w
  WHERE ((w.id = games.week_id) AND is_commissioner(w.league_id)))));

create policy "picks visible to owner, or to anyone once the game has started" on public.picks as permissive for select to public
  using (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM games g
  WHERE ((g.id = picks.game_id) AND ((g.status <> 'scheduled'::text) OR (g.kickoff_at <= now())))))));

-- (Postgres cuts policy names at 63 characters, hence "up to the wee".)
create policy "members can submit their own pick before kickoff, up to the wee" on public.picks as permissive for insert to public
  with check (((user_id = auth.uid()) AND (source = 'member_submitted'::text) AND (EXISTS ( SELECT 1
   FROM games g
  WHERE ((g.id = picks.game_id) AND (g.status = 'scheduled'::text) AND (g.kickoff_at > now())))) AND (my_pick_count_for_week(game_id) < picks_per_week_for_game(game_id))));

create policy "commissioners can write any pick in their league" on public.picks as permissive for all to public
  using ((EXISTS ( SELECT 1
   FROM (games g
     JOIN weeks w ON ((w.id = g.week_id)))
  WHERE ((g.id = picks.game_id) AND is_commissioner(w.league_id)))))
  with check (((source = ANY (ARRAY['commissioner_backfill'::text, 'commissioner_correction'::text])) AND (EXISTS ( SELECT 1
   FROM (games g
     JOIN weeks w ON ((w.id = g.week_id)))
  WHERE ((g.id = picks.game_id) AND is_commissioner(w.league_id))))));

-- league_invites and tiebreakers have no policies on purpose: only the
-- server (service role) may touch them.

-- ─────────────────────────────────────────────────────────────────────────
-- Data API access. New Supabase projects no longer grant this
-- automatically, so it's spelled out.
-- ─────────────────────────────────────────────────────────────────────────
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.profiles to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.leagues to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.league_members to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.weeks to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.games to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.picks to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.league_invites to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.tiebreakers to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.graded_picks to service_role;

commit;

-- ─────────────────────────────────────────────────────────────────────────
-- Not included on purpose:
--  * tg_games, tg_meta, tg_picks, tg_players: these tables are in the same
--    Supabase project but belong to the separate Thanksgiving side-bet site,
--    not Cover Club. They're saved in supabase/thanksgiving-side-bet-tables.sql.
--  * rls_auto_enable(): a Supabase-managed function that switches on
--    row-level security for new tables; Supabase sets it up itself.
-- ─────────────────────────────────────────────────────────────────────────
