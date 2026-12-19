-- Scope CRM: run this once in Supabase (SQL Editor > New query > paste > Run).
-- Every CRM record (users.json, config.json, leads/<id>.json) is one row. "sha" changes on every save,
-- so two people saving the same lead at once can't overwrite each other.
create table if not exists public.crm_files (
  path       text primary key,
  data       jsonb not null,
  sha        text not null,
  updated_at timestamptz not null default now()
);
create index if not exists crm_files_dir on public.crm_files ((split_part(path, '/', 1)));

-- History: one row per save, like the commit history in the old GitHub data repo.
create table if not exists public.crm_history (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  message text,
  paths   text[]
);

-- Only the CRM server (service role key) may read or write. The public anon key gets nothing.
alter table public.crm_files enable row level security;
alter table public.crm_history enable row level security;

-- Newer Supabase projects no longer give the API roles access to new tables automatically.
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.crm_files, public.crm_history to service_role;
revoke all on table public.crm_files, public.crm_history from anon, authenticated;

-- Save several records in one transaction. expected: {"path": "<sha>" | null} (null = must not exist yet).
create or replace function public.crm_put_many(files jsonb, expected jsonb, message text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f jsonb; p text; cur text; out jsonb := '{}'::jsonb; newsha text;
begin
  for p in select jsonb_object_keys(coalesce(expected, '{}'::jsonb)) loop
    select sha into cur from crm_files where path = p for update;
    if (expected->>p) is distinct from cur then raise exception 'crm_conflict' using errcode = 'P0409'; end if;
  end loop;
  for f in select * from jsonb_array_elements(files) loop
    newsha := md5(random()::text || clock_timestamp()::text || (f->>'path'));
    insert into crm_files (path, data, sha, updated_at) values (f->>'path', f->'data', newsha, now())
      on conflict (path) do update set data = excluded.data, sha = excluded.sha, updated_at = now();
    out := out || jsonb_build_object(f->>'path', newsha);
  end loop;
  insert into crm_history (message, paths) select message, array(select x->>'path' from jsonb_array_elements(files) x);
  return out;
end $$;
revoke all on function public.crm_put_many(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.crm_put_many(jsonb, jsonb, text) to service_role;
