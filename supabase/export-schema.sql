-- Prints the whole public database schema (tables, constraints, indexes,
-- functions, the graded_picks view, triggers, row-level security, policies
-- and grants) as one block of SQL. Run it in the Supabase SQL editor and
-- copy the single result cell into supabase/schema.sql. Safe to run any
-- time: it only reads the database's own catalog, never your data.
select string_agg(stmt, E'\n\n' order by ord, name) as schema_sql
from (
  -- 1. Tables and their columns
  select 1 as ord, t.relname::text as name,
    'create table public.' || quote_ident(t.relname) || E' (\n' ||
    string_agg('  ' || quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod) ||
      coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') ||
      case when a.attnotnull then ' not null' else '' end, E',\n' order by a.attnum) || E'\n);' as stmt
  from pg_class t
  join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = t.oid and d.adnum = a.attnum
  where t.relnamespace = 'public'::regnamespace and t.relkind = 'r'
  group by t.relname

  union all
  -- 2. Primary keys, unique and check constraints; 3. foreign keys
  select case when c.contype = 'f' then 3 else 2 end, c.conrelid::regclass::text || ' ' || c.conname,
    'alter table ' || c.conrelid::regclass || ' add constraint ' || quote_ident(c.conname) || ' ' || pg_get_constraintdef(c.oid) || ';'
  from pg_constraint c
  where c.connamespace = 'public'::regnamespace and c.contype in ('p', 'u', 'c', 'f')

  union all
  -- 4. Indexes that aren't already created by a constraint
  select 4, i.indexname::text, i.indexdef || ';'
  from pg_indexes i
  where i.schemaname = 'public'
    and not exists (select 1 from pg_constraint c where c.conname = i.indexname and c.connamespace = 'public'::regnamespace)

  union all
  -- 5. Functions (e.g. is_commissioner, handle_new_user)
  select 5, p.proname::text, pg_get_functiondef(p.oid) || ';'
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'

  union all
  -- 6. Views (graded_picks)
  select 6, v.viewname::text,
    'create or replace view public.' || quote_ident(v.viewname) || E' as\n' ||
    pg_get_viewdef(('public.' || quote_ident(v.viewname))::regclass, true)
  from pg_views v
  where v.schemaname = 'public'

  union all
  -- 7. Triggers that call our functions (including the one on auth.users)
  select 7, tg.tgname::text, pg_get_triggerdef(tg.oid) || ';'
  from pg_trigger tg
  where not tg.tgisinternal
    and tg.tgfoid in (select oid from pg_proc where pronamespace = 'public'::regnamespace)

  union all
  -- 8. Row-level security switches
  select 8, c.relname::text, 'alter table public.' || quote_ident(c.relname) || ' enable row level security;'
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity

  union all
  -- 9. Row-level security policies
  select 9, pol.tablename || ' ' || pol.policyname,
    'create policy ' || quote_ident(pol.policyname) || ' on public.' || quote_ident(pol.tablename) ||
    ' as ' || lower(pol.permissive) || ' for ' || lower(pol.cmd) || ' to ' || array_to_string(pol.roles, ', ') ||
    coalesce(E'\n  using (' || pol.qual || ')', '') ||
    coalesce(E'\n  with check (' || pol.with_check || ')', '') || ';'
  from pg_policies pol
  where pol.schemaname = 'public'

  union all
  -- 10. Table grants for the API roles
  select 10, g.table_name || ' ' || g.grantee,
    'grant ' || string_agg(g.privilege_type, ', ' order by g.privilege_type) ||
    ' on public.' || quote_ident(g.table_name) || ' to ' || g.grantee || ';'
  from information_schema.role_table_grants g
  where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated', 'service_role')
  group by g.table_name, g.grantee
) s;
