begin;

-- Clinical data remains in the original tables. This ledger contains only
-- backup month, size and opaque Storage paths for published archives.
create table public.backup_runs (
  month text primary key check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status text not null check (status in ('running', 'ready', 'failed')),
  lease_token uuid not null,
  lease_until timestamptz not null,
  last_error text,
  updated_at timestamptz not null default now()
);
create table public.backup_archives (
  id uuid primary key default gen_random_uuid(),
  month text not null references public.backup_runs(month),
  kind text not null check (kind in ('monthly', 'full')),
  size_bytes bigint not null check (size_bytes > 0),
  paths text[] not null check (cardinality(paths) between 1 and 1000),
  created_at timestamptz not null default now(),
  unique(month, kind)
);

alter table public.backup_runs enable row level security;
alter table public.backup_runs force row level security;
alter table public.backup_archives enable row level security;
alter table public.backup_archives force row level security;
revoke all on public.backup_runs, public.backup_archives from anon, authenticated;
grant select on public.backup_runs, public.backup_archives to authenticated;
create policy backup_runs_owner on public.backup_runs for select to authenticated
  using (public.is_therapist());
create policy backup_archives_owner on public.backup_archives for select to authenticated
  using (public.is_therapist());

-- The archive scope is selected from one database snapshot. A staged purge is
-- excluded so creating a backup cannot resurrect data pending deletion.
create function public.read_backup_snapshot(target_client uuid, change_since timestamptz)
returns jsonb
language sql stable security definer set search_path=''
as $$
  with selected_clients as (
    select * from public.clients
    where purge_pending_at is null and (target_client is null or id = target_client)
  ), selected_notes as (
    select n.* from public.notes n join selected_clients c on c.id = n.client_id
  )
  select jsonb_build_object(
    'createdAt', statement_timestamp(),
    'clients', coalesce((select jsonb_agg(c order by c.code) from selected_clients c), '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(a order by a.starts_at, a.id)
      from public.appointments a
      where (a.client_id is null and target_client is null)
         or exists (select 1 from selected_clients c where c.id = a.client_id)), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(n order by n.id) from selected_notes n), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(v order by v.note_id, v.version)
      from public.note_versions v join selected_notes n on n.id = v.note_id), '[]'::jsonb),
    'submissions', coalesce((select jsonb_agg(s order by s.received_at, s.id)
      from public.form_submissions s
      where (s.client_id is null and target_client is null)
         or exists (select 1 from selected_clients c where c.id = s.client_id)), '[]'::jsonb),
    'attachments', coalesce((select jsonb_agg(a order by a.created_at, a.id)
      from public.attachments a join selected_clients c on c.id = a.client_id), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(jsonb_build_object(
      'at', a.at, 'action', a.action, 'entityId', a.entity_id))
      from public.audit_log a
      where change_since is not null and target_client is null and a.at >= change_since
       and a.action in ('clients:INSERT', 'clients:UPDATE', 'appointments:INSERT',
                        'appointments:UPDATE', 'form_submissions:INSERT', 'form_submissions:UPDATE')), '[]'::jsonb)
  )
  where coalesce(public.is_therapist(), false) or coalesce(auth.role() = 'service_role', false);
$$;
revoke all on function public.read_backup_snapshot(uuid, timestamptz) from public;
grant execute on function public.read_backup_snapshot(uuid, timestamptz) to authenticated, service_role;

create function public.claim_backup_month(backup_month text)
returns uuid
language plpgsql security definer set search_path=''
as $$
declare token uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Access denied'; end if;
  insert into public.backup_runs(month, status, lease_token, lease_until)
  values (backup_month, 'running', gen_random_uuid(), now() + interval '12 minutes')
  on conflict(month) do update set status = 'running',
    lease_token = gen_random_uuid(), lease_until = now() + interval '12 minutes',
    updated_at = now(), last_error = null
  where public.backup_runs.status = 'failed'
     or (public.backup_runs.status = 'running' and public.backup_runs.lease_until <= now())
  returning lease_token into token;
  return token;
end;
$$;

create function public.finish_backup_month(backup_month text, backup_token uuid, archives jsonb)
returns boolean
language plpgsql security definer set search_path=''
as $$
declare item jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Access denied'; end if;
  if jsonb_typeof(archives) is distinct from 'array' then
    raise exception 'Both archives are required';
  end if;
  if jsonb_array_length(archives) <> 2 then
    raise exception 'Both archives are required';
  end if;
  perform 1 from public.backup_runs
    where month = backup_month and lease_token = backup_token and status = 'running'
      and lease_until > now() for update;
  if not found then return false; end if;
  for item in select jsonb_array_elements(archives) loop
    if jsonb_typeof(item->'paths') is distinct from 'array'
      or coalesce(item->>'kind', '') not in ('monthly', 'full') then
      raise exception 'Invalid archive metadata';
    end if;
    if exists (
      select 1 from jsonb_array_elements_text(item->'paths') as parts(path)
      where path is null or path !~ (
        '^snapshots/' || backup_month || '/' || backup_token::text || '/' ||
        (item->>'kind') || '-part-[1-9][0-9]*[.]enso$'
      )
    ) then raise exception 'Invalid archive path'; end if;
    insert into public.backup_archives(month, kind, size_bytes, paths)
    values (backup_month, item->>'kind', (item->>'size')::bigint,
      array(select jsonb_array_elements_text(item->'paths')));
  end loop;
  update public.backup_runs set status = 'ready', updated_at = now(), last_error = null
    where month = backup_month and lease_token = backup_token;
  insert into public.audit_log(actor, action, entity_id)
    values (null, 'monthly_backup_created', backup_month);
  return true;
end;
$$;

create function public.fail_backup_month(backup_month text, backup_token uuid)
returns void
language plpgsql security definer set search_path=''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Access denied'; end if;
  update public.backup_runs set status = 'failed', updated_at = now(),
    last_error = 'ARCHIVE_NOT_PUBLISHED'
  where month = backup_month and lease_token = backup_token and status = 'running';
end;
$$;
revoke all on function public.claim_backup_month(text),
  public.finish_backup_month(text, uuid, jsonb), public.fail_backup_month(text, uuid) from public;
grant execute on function public.claim_backup_month(text),
  public.finish_backup_month(text, uuid, jsonb), public.fail_backup_month(text, uuid) to service_role;

commit;
