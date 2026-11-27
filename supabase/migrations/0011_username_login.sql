-- Name + password login: each person gets a login name (e.g. "diane").
-- Supabase still needs an email behind every account, so accounts made
-- with just a login name get a placeholder address nobody ever sees;
-- the login name is what people actually type.
--
-- Run this in the Supabase SQL editor.
alter table public.profiles add column if not exists username text;

-- Login names are stored lowercase, so "Diane" and "diane" are the same.
create unique index if not exists profiles_username_key on public.profiles (username);

alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format
  check (username is null or username ~ '^[a-z0-9._-]{2,30}$');
