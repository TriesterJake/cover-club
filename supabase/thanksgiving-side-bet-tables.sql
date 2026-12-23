-- Tables for the separate Thanksgiving side-bet site, which shares this
-- Supabase project (tg_games, tg_meta, tg_picks, tg_players). Cover Club's
-- code doesn't use them. Saved here from the 2026-12-23 schema export so they can be
-- recreated if the database is ever rebuilt. Not part of schema.sql.

begin;

create table public.tg_games (
  id text not null,
  home_team text not null,
  away_team text not null,
  kickoff_at timestamp with time zone not null,
  status text default 'scheduled'::text not null,
  home_score integer,
  away_score integer,
  live_clock text,
  spread_home numeric,
  total numeric,
  lines_updated_at timestamp with time zone,
  updated_at timestamp with time zone default now() not null
);

create table public.tg_meta (
  key text not null,
  value jsonb
);

create table public.tg_picks (
  player_id uuid not null,
  game_id text not null,
  kind text not null,
  choice text not null,
  line numeric not null,
  updated_at timestamp with time zone default now() not null
);

create table public.tg_players (
  id uuid default gen_random_uuid() not null,
  name text not null,
  pin_hash text not null,
  tiebreaker integer,
  created_at timestamp with time zone default now() not null
);

alter table public.tg_games add constraint tg_games_pkey PRIMARY KEY (id);
alter table public.tg_games add constraint tg_games_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'live'::text, 'final'::text])));
alter table public.tg_meta add constraint tg_meta_pkey PRIMARY KEY (key);
alter table public.tg_picks add constraint tg_picks_kind_check CHECK ((kind = ANY (ARRAY['spread'::text, 'total'::text])));
alter table public.tg_picks add constraint tg_picks_pkey PRIMARY KEY (player_id, game_id, kind);
alter table public.tg_players add constraint tg_players_pkey PRIMARY KEY (id);
alter table public.tg_picks add constraint tg_picks_game_id_fkey FOREIGN KEY (game_id) REFERENCES public.tg_games(id) ON DELETE CASCADE;
alter table public.tg_picks add constraint tg_picks_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.tg_players(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX tg_players_name_key ON public.tg_players USING btree (lower(name));

-- Row-level security is on with no policies, so the browser can't read or
-- write these tables; only a server with the service role key can.
alter table public.tg_games enable row level security;
alter table public.tg_meta enable row level security;
alter table public.tg_picks enable row level security;
alter table public.tg_players enable row level security;

grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.tg_games to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.tg_meta to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.tg_picks to anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.tg_players to anon, authenticated, service_role;

commit;
