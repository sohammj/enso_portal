begin;

alter table public.integration_state add column external_source_id text;

-- Keep imported confirmed bookings even if the calendars conflict. Manual records
-- keep their existing overlap exclusion and are also checked against Google slots.
alter table public.appointments drop constraint appointment_no_overlap;
alter table public.appointments add constraint appointment_no_overlap
  exclude using gist (tstzrange(starts_at,ends_at,'[)') with &&)
  where (source <> 'calendar' and status in ('requested','confirmed','completed')) deferrable initially deferred;

create function private.guard_manual_calendar_overlap() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.source='calendar' or new.status='cancelled' then return new;end if;
  if tg_op='UPDATE' and old.starts_at=new.starts_at and old.ends_at=new.ends_at and old.status<>'cancelled' then return new;end if;
  if exists(select 1 from public.appointments a where a.id<>new.id and a.source='calendar' and a.status<>'cancelled'
    and tstzrange(a.starts_at,a.ends_at,'[)') && tstzrange(new.starts_at,new.ends_at,'[)')) then
    raise exception 'Manual appointment overlaps a Google booking' using errcode='23P01';
  end if;
  return new;
end $$;
create trigger protect_manual_calendar_slots before insert or update of starts_at,ends_at,status
on public.appointments for each row execute function private.guard_manual_calendar_overlap();

-- Read IDs only, without exposing note or attachment contents to the scheduler.
create function public.calendar_appointments_with_records() returns uuid[]
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_therapist() and auth.role()<>'service_role' then raise exception 'Access denied';end if;
  return array(select a.id from public.appointments a where a.source='calendar' and
    (exists(select 1 from public.notes n where n.appointment_id=a.id) or
     exists(select 1 from public.attachments f where f.appointment_id=a.id)));
end $$;
revoke all on function public.calendar_appointments_with_records() from public, anon;
grant execute on function public.calendar_appointments_with_records() to authenticated, service_role;

-- The retention trigger locks the linked client row to prevent writes during
-- purge. Execute only that check as its owner so integration inserts do not
-- require UPDATE permission on client profiles.
alter function private.block_pending_client() security definer;
revoke all on function private.block_pending_client() from public;

grant insert on public.clients to service_role;
-- The deletion guard takes a row lock. Let that narrow trigger use its owner's
-- privileges so the integration account does not need permission to update clients.
alter function private.block_pending_client() security definer;

create or replace function public.commit_workspace(expected_revision bigint, changes jsonb) returns bigint language plpgsql security invoker set search_path='' as $$
declare current_revision bigint; r jsonb; new_revision bigint;
begin
 if not public.is_therapist() and auth.role()<>'service_role' then raise exception 'Access denied';end if;
 if auth.role()='service_role' and (jsonb_array_length(changes->'notes')<>0 or jsonb_array_length(changes->'versions')<>0 or exists(select 1 from jsonb_array_elements(changes->'appointments') e where e->>'source'<>'calendar')) then raise exception 'Integration write denied';end if;
 select revision into current_revision from public.workspace_revision where id=true for update;
 if current_revision<>expected_revision then raise exception 'Revision conflict' using errcode='40001';end if;
 for r in select * from jsonb_array_elements(changes->'clients') loop
 if auth.role()='service_role' then
  if r->>'status' IS DISTINCT FROM 'active' or not exists(select 1 from jsonb_array_elements(changes->'submissions') s where s->>'client_id' = r->>'id' and s->>'status' = 'matched') then raise exception 'Integration write denied';end if;
  insert into public.clients(id,code,status,created_at,payload) values((r->>'id')::uuid,r->>'code',r->>'status',(r->>'created_at')::timestamptz,r->'payload');
 else
  insert into public.clients(id,code,status,created_at,payload) values((r->>'id')::uuid,r->>'code',r->>'status',(r->>'created_at')::timestamptz,r->'payload') on conflict(id) do update set status=excluded.status,payload=excluded.payload;
 end if;end loop;
 for r in select * from jsonb_array_elements(changes->'appointments') loop
 insert into public.appointments(id,client_id,starts_at,ends_at,status,source,external_id,payload) values((r->>'id')::uuid,(r->>'client_id')::uuid,(r->>'starts_at')::timestamptz,(r->>'ends_at')::timestamptz,r->>'status',r->>'source',r->>'external_id',r->'payload') on conflict(id) do update set client_id=excluded.client_id,starts_at=excluded.starts_at,ends_at=excluded.ends_at,status=excluded.status,payload=excluded.payload;end loop;
 for r in select * from jsonb_array_elements(changes->'notes') loop
 insert into public.notes(id,client_id,appointment_id) values((r->>'id')::uuid,(r->>'client_id')::uuid,(r->>'appointment_id')::uuid) on conflict(id) do nothing;end loop;
 for r in select * from jsonb_array_elements(changes->'versions') loop
 insert into public.note_versions(note_id,version,payload) values((r->>'note_id')::uuid,(r->>'version')::int,r->'payload');end loop;
 for r in select * from jsonb_array_elements(changes->'submissions') loop
 insert into public.form_submissions(id,external_id,client_id,status,received_at,payload) values((r->>'id')::uuid,r->>'external_id',(r->>'client_id')::uuid,r->>'status',(r->>'received_at')::timestamptz,r->'payload') on conflict(id) do update set client_id=excluded.client_id,status=excluded.status,payload=excluded.payload;end loop;
 update public.workspace_revision set revision=revision+1 where id=true returning revision into new_revision;
 return new_revision;
end $$;

commit;
