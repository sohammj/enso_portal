begin;
revoke create on schema public from public;
create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public;
create table public.therapist (user_id uuid primary key references auth.users(id), singleton boolean not null default true unique check(singleton));
alter table public.therapist enable row level security;
revoke all on public.therapist from anon, authenticated;
create or replace function public.is_therapist() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.therapist where user_id=auth.uid()) and (auth.jwt()->>'aal')='aal2' $$;
revoke all on function public.is_therapist() from public;
grant execute on function public.is_therapist() to authenticated;
create table public.workspace_revision (id boolean primary key default true check(id), revision bigint not null default 0);
insert into public.workspace_revision values (true,0);
create table public.clients(id uuid primary key, code text not null unique check(code ~ '^ENSO-[0-9]{4,}$'), status text not null check(status in ('active','inactive','archived')), created_at timestamptz not null default now(), payload jsonb not null check(payload->>'v'='1'));
create table public.appointments(id uuid primary key,client_id uuid references public.clients(id),starts_at timestamptz not null, ends_at timestamptz not null,status text not null check(status in ('requested','confirmed','completed','cancelled')),source text not null check(source in ('manual','calendar','booking-form')),external_id text,payload jsonb not null,check(ends_at=starts_at+interval '60 minutes'),check((source='calendar' and external_id is not null) or source<>'calendar'),unique(source,external_id),unique(id,client_id));
-- One therapist: exclusion constraint prevents races on overlapping manual and confirmed appointments.
create extension if not exists btree_gist;
alter table public.appointments add constraint appointment_no_overlap exclude using gist (tstzrange(starts_at,ends_at,'[)') with &&) where (status in ('requested','confirmed','completed')) deferrable initially deferred;
create table public.notes(id uuid primary key,client_id uuid not null references public.clients(id),appointment_id uuid,unique(id,client_id),foreign key(appointment_id,client_id) references public.appointments(id,client_id));
create table public.note_versions(note_id uuid not null references public.notes(id),version integer not null check(version>0),created_at timestamptz not null default now(),payload jsonb not null check(payload->>'v'='1'),primary key(note_id,version));
create table public.form_submissions(id uuid primary key,external_id text not null unique,client_id uuid references public.clients(id),status text not null check(status in ('review','matched','rejected')),received_at timestamptz not null,payload jsonb not null check(payload->>'v'='1'),check((status='matched')=(client_id is not null)));
create table public.attachments(id uuid primary key default gen_random_uuid(),client_id uuid not null references public.clients(id),object_path text not null unique,payload jsonb not null,created_at timestamptz not null default now());
create table public.integration_state(source text primary key check(source in ('calendar','intake')),cursor text,last_success_at timestamptz,last_error_code text,lease_until timestamptz);
create table public.audit_log(id uuid primary key default gen_random_uuid(),at timestamptz not null default now(),actor uuid,action text not null,entity_id text not null);
create or replace function private.audit_change() returns trigger language plpgsql security definer set search_path='' as $$ begin insert into public.audit_log(actor,action,entity_id) values(auth.uid(),TG_TABLE_NAME||':'||TG_OP,coalesce(to_jsonb(NEW)->>'id',to_jsonb(NEW)->>'note_id',to_jsonb(NEW)->>'source','workspace')); return null;end; $$;
do $$ declare t text;begin foreach t in array array['clients','appointments','notes','note_versions','form_submissions','attachments','integration_state','workspace_revision'] loop execute format('alter table public.%I enable row level security',t);execute format('alter table public.%I force row level security',t);execute format('create policy therapist_access on public.%I to authenticated using (public.is_therapist()) with check (public.is_therapist())',t);execute format('grant select,insert,update on public.%I to authenticated',t);execute format('create trigger audit_change after insert or update or delete on public.%I for each row execute function private.audit_change()',t);end loop;end $$;
alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
create policy audit_read on public.audit_log for select to authenticated using(public.is_therapist());
grant select on public.audit_log to authenticated;
revoke update,delete on public.note_versions from authenticated;
-- Entire workspace diff commits atomically under optimistic concurrency; notes append only.
create function public.commit_workspace(expected_revision bigint, changes jsonb) returns bigint language plpgsql security invoker set search_path='' as $$
declare current_revision bigint; r jsonb; new_revision bigint;
begin
 if not public.is_therapist() and auth.role()<>'service_role' then raise exception 'Access denied';end if;
 if auth.role()='service_role' and (jsonb_array_length(changes->'clients')<>0 or jsonb_array_length(changes->'notes')<>0 or jsonb_array_length(changes->'versions')<>0 or exists(select 1 from jsonb_array_elements(changes->'appointments') e where e->>'source'<>'calendar')) then raise exception 'Integration write denied';end if;
 select revision into current_revision from public.workspace_revision where id=true for update;
 if current_revision<>expected_revision then raise exception 'Revision conflict' using errcode='40001';end if;
 for r in select * from jsonb_array_elements(changes->'clients') loop
 insert into public.clients(id,code,status,created_at,payload) values((r->>'id')::uuid,r->>'code',r->>'status',(r->>'created_at')::timestamptz,r->'payload') on conflict(id) do update set status=excluded.status,payload=excluded.payload;end loop;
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
revoke all on function public.commit_workspace(bigint,jsonb) from public;
grant execute on function public.commit_workspace(bigint,jsonb) to authenticated;
-- Never expose clinical storage publicly. Object path is client UUID / random UUID.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('clinical','clinical',false,3145728,array['application/pdf','image/png','image/jpeg']) on conflict(id) do nothing;
create policy clinical_read on storage.objects for select to authenticated using(bucket_id='clinical' and public.is_therapist() and exists(select 1 from public.clients where id::text=(storage.foldername(name))[1]));
create policy clinical_insert on storage.objects for insert to authenticated with check(bucket_id='clinical' and public.is_therapist() and exists(select 1 from public.clients where id::text=(storage.foldername(name))[1]));
-- Deletion uses the narrowly scoped server workflow after retention review; no browser delete policy.
commit;

begin;
create function public.read_workspace() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('revision',(select revision from public.workspace_revision where id=true),'clients',coalesce((select jsonb_agg(c order by created_at) from public.clients c),'[]'::jsonb),'appointments',coalesce((select jsonb_agg(a order by starts_at) from public.appointments a),'[]'::jsonb),'notes',coalesce((select jsonb_agg(n) from public.notes n),'[]'::jsonb),'versions',coalesce((select jsonb_agg(v order by version) from public.note_versions v),'[]'::jsonb),'submissions',coalesce((select jsonb_agg(s order by received_at) from public.form_submissions s),'[]'::jsonb),'audit',coalesce((select jsonb_agg(l order by at desc) from (select * from public.audit_log order by at desc limit 200) l),'[]'::jsonb)) where public.is_therapist();
$$;
revoke all on function public.read_workspace() from public;
grant execute on function public.read_workspace() to authenticated;
commit;
begin;
create function public.acquire_sync_lease(sync_source text) returns boolean language plpgsql security invoker set search_path='' as $$ declare acquired text;begin if not public.is_therapist() and auth.role()<>'service_role' then raise exception 'Access denied';end if;insert into public.integration_state(source) values(sync_source) on conflict do nothing;update public.integration_state set lease_until=now()+interval '10 minutes' where source=sync_source and (lease_until is null or lease_until<now()) returning source into acquired;return acquired is not null;end $$;
revoke all on function public.acquire_sync_lease(text) from public;
grant execute on function public.acquire_sync_lease(text) to authenticated;
commit;
begin;
create policy clinical_orphan_cleanup on storage.objects for delete to authenticated using(bucket_id='clinical' and public.is_therapist() and not exists(select 1 from public.attachments where object_path=name));
create table public.app_sessions(session_id uuid primary key, user_id uuid not null references auth.users(id),created_at timestamptz not null default now(),last_seen_at timestamptz not null default now(),revoked_at timestamptz);
alter table public.app_sessions enable row level security;
alter table public.app_sessions force row level security;
create policy own_sessions on public.app_sessions to authenticated using(public.is_therapist() and user_id=auth.uid()) with check(public.is_therapist() and user_id=auth.uid());
grant select,insert,update on public.app_sessions to authenticated;
create trigger audit_session after insert or update on public.app_sessions for each row execute function private.audit_change();
create function public.authorize_session(session_uuid uuid) returns boolean language plpgsql security invoker set search_path='' as $$ declare found_id uuid;begin update public.app_sessions set last_seen_at=now() where session_id=session_uuid and user_id=auth.uid() and revoked_at is null and last_seen_at>now()-interval '15 minutes' and created_at>now()-interval '12 hours' and session_uuid=(auth.jwt()->>'session_id')::uuid returning session_id into found_id;return found_id is not null;end $$;
revoke all on function public.authorize_session(uuid) from public;
grant execute on function public.authorize_session(uuid) to authenticated;
create function public.record_access(access_action text,entity text) returns void language plpgsql security definer set search_path='' as $$ begin if not public.is_therapist() or access_action not in ('workspace_read','attachment_download','report_export','login_verified','login_failed','workspace_export') or length(entity)>100 then raise exception 'Access denied';end if;insert into public.audit_log(actor,action,entity_id) values(auth.uid(),access_action,entity);end $$;
revoke all on function public.record_access(text,text) from public;
grant execute on function public.record_access(text,text) to authenticated;
commit;
-- Gate direct REST/database access on an active application session as well as MFA.
begin;
create function public.is_therapist_identity() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.therapist where user_id=auth.uid()) and auth.jwt()->>'aal'='aal2'$$;
revoke all on function public.is_therapist_identity() from public;
grant execute on function public.is_therapist_identity() to authenticated;
drop policy own_sessions on public.app_sessions;
create policy own_sessions_read on public.app_sessions for select to authenticated using(public.is_therapist_identity() and user_id=auth.uid());
create policy own_sessions_insert on public.app_sessions for insert to authenticated with check(public.is_therapist_identity() and user_id=auth.uid() and session_id=(auth.jwt()->>'session_id')::uuid and revoked_at is null and created_at>=now()-interval '1 minute' and last_seen_at>=now()-interval '1 minute' and created_at<=now()+interval '5 seconds' and last_seen_at<=now()+interval '5 seconds');
create policy own_sessions_revoke on public.app_sessions for update to authenticated using(public.is_therapist_identity() and user_id=auth.uid()) with check(user_id=auth.uid() and revoked_at is not null);
revoke update on public.app_sessions from authenticated;
grant update(revoked_at) on public.app_sessions to authenticated;
create or replace function public.is_therapist() returns boolean language sql stable security definer set search_path='' as $$select public.is_therapist_identity() and exists(select 1 from public.app_sessions where session_id=(auth.jwt()->>'session_id')::uuid and user_id=auth.uid() and revoked_at is null and last_seen_at>now()-interval '15 minutes' and created_at>now()-interval '12 hours')$$;
-- Only this function can refresh activity; expired/revoked sessions cannot be revived.
create or replace function public.authorize_session(session_uuid uuid) returns boolean language plpgsql security definer set search_path='' as $$declare found_id uuid;begin if not public.is_therapist_identity() then return false;end if;update public.app_sessions set last_seen_at=now() where session_id=session_uuid and user_id=auth.uid() and revoked_at is null and last_seen_at>now()-interval '15 minutes' and created_at>now()-interval '12 hours' and session_uuid=(auth.jwt()->>'session_id')::uuid returning session_id into found_id;return found_id is not null;end $$;
commit;
begin;
create table public.practice_settings(id boolean primary key default true check(id),settings jsonb not null);
insert into public.practice_settings(id,settings) values(true,'{"retentionDays":null,"intakeMapping":{},"backupRestoreVerifiedAt":null,"profileName":"Parul Hande"}');
alter table public.practice_settings enable row level security;
alter table public.practice_settings force row level security;
create policy therapist_settings on public.practice_settings to authenticated using(public.is_therapist()) with check(public.is_therapist());
grant select,update on public.practice_settings to authenticated;
create trigger audit_settings after update on public.practice_settings for each row execute function private.audit_change();
commit;

begin;
create function public.read_integration_workspace() returns jsonb language sql stable security invoker set search_path='' as $$select jsonb_build_object('revision',(select revision from public.workspace_revision where id=true),'clients',coalesce((select jsonb_agg(c) from public.clients c),'[]'::jsonb),'appointments',coalesce((select jsonb_agg(a) from public.appointments a),'[]'::jsonb),'submissions',coalesce((select jsonb_agg(s) from public.form_submissions s),'[]'::jsonb),'notes','[]'::jsonb,'versions','[]'::jsonb,'audit','[]'::jsonb) where auth.role()='service_role'$$;
revoke all on function public.read_integration_workspace() from public;
grant execute on function public.read_integration_workspace() to service_role;
grant execute on function public.commit_workspace(bigint,jsonb),public.acquire_sync_lease(text) to service_role;
grant select on public.clients,public.appointments,public.form_submissions,public.workspace_revision,public.practice_settings to service_role;
grant insert,update on public.appointments,public.form_submissions,public.integration_state,public.workspace_revision to service_role;
grant select on public.integration_state to service_role;
commit;
-- A staged deletion blocks new clinical writes while private objects are removed.
begin;
alter table public.clients add column archived_at timestamptz, add column purge_pending_at timestamptz;
create function private.track_archive() returns trigger language plpgsql set search_path='' as $$begin if NEW.status='archived' and (TG_OP='INSERT' or OLD.status<>'archived') then NEW.archived_at=now();elsif NEW.status<>'archived' then NEW.archived_at=null;end if;return NEW;end$$;
create trigger track_archive before insert or update of status on public.clients for each row execute function private.track_archive();
create function private.block_pending_client() returns trigger language plpgsql set search_path='' as $$declare client_uuid uuid;pending_at timestamptz;begin client_uuid=coalesce((to_jsonb(NEW)->>'client_id')::uuid,(to_jsonb(NEW)->>'id')::uuid);if TG_TABLE_NAME='note_versions' then select client_id into client_uuid from public.notes where id=NEW.note_id;end if;select purge_pending_at into pending_at from public.clients where id=client_uuid for share;if pending_at is not null then raise exception 'Client deletion in progress';end if;return NEW;end$$;
do $$declare t text;begin foreach t in array array['appointments','notes','note_versions','form_submissions','attachments'] loop execute format('create trigger block_pending_client before insert or update on public.%I for each row execute function private.block_pending_client()',t);end loop;end$$;
create function public.prepare_client_purge(client_uuid uuid,confirmation text) returns text[] language plpgsql security definer set search_path='' as $$declare c public.clients;days integer;paths text[];begin if not public.is_therapist() then raise exception 'Access denied';end if;perform 1 from public.workspace_revision where id=true for update;select * into c from public.clients where id=client_uuid for update;if not found or c.code<>confirmation then raise exception 'Confirmation mismatch';end if;select (settings->>'retentionDays')::integer into days from public.practice_settings where id=true;if days is null or days<1 or c.status<>'archived' or c.archived_at is null or c.archived_at>now()-make_interval(days=>days) then raise exception 'Retention policy does not permit deletion';end if;if exists(select 1 from public.appointments where client_id=client_uuid and starts_at>now() and status<>'cancelled') then raise exception 'Future appointment exists';end if;update public.clients set purge_pending_at=now() where id=client_uuid;select array_agg(name) into paths from storage.objects where bucket_id='clinical' and (storage.foldername(name))[1]=client_uuid::text;insert into public.audit_log(actor,action,entity_id) values(auth.uid(),'client_purge_started',client_uuid::text);return coalesce(paths,array[]::text[]);end$$;
create function public.finish_client_purge(client_uuid uuid) returns void language plpgsql security definer set search_path='' as $$begin if not public.is_therapist() then raise exception 'Access denied';end if;perform 1 from public.workspace_revision where id=true for update;perform 1 from public.clients where id=client_uuid and purge_pending_at is not null for update;if not found then raise exception 'Purge not prepared';end if;if exists(select 1 from storage.objects where bucket_id='clinical' and (storage.foldername(name))[1]=client_uuid::text) then raise exception 'Private file deletion incomplete';end if;delete from public.attachments where client_id=client_uuid;delete from public.note_versions where note_id in(select id from public.notes where client_id=client_uuid);delete from public.notes where client_id=client_uuid;delete from public.form_submissions where client_id=client_uuid;delete from public.appointments where client_id=client_uuid;delete from public.clients where id=client_uuid;update public.workspace_revision set revision=revision+1 where id=true;insert into public.audit_log(actor,action,entity_id) values(auth.uid(),'client_purge_completed',client_uuid::text);end$$;
revoke all on function public.prepare_client_purge(uuid,text),public.finish_client_purge(uuid) from public;
grant execute on function public.prepare_client_purge(uuid,text),public.finish_client_purge(uuid) to authenticated;
create policy clinical_retention_delete on storage.objects for delete to authenticated using(bucket_id='clinical' and public.is_therapist() and exists(select 1 from public.clients where id::text=(storage.foldername(name))[1] and purge_pending_at is not null));
commit;

begin;
create function private.guard_purge_profile() returns trigger language plpgsql set search_path='' as $$begin if OLD.purge_pending_at is not null and (NEW.status<>OLD.status or NEW.payload<>OLD.payload or NEW.code<>OLD.code) then raise exception 'Client deletion in progress';end if;return NEW;end$$;
create trigger guard_purge_profile before update on public.clients for each row execute function private.guard_purge_profile();
commit;

begin;
grant execute on function public.is_therapist() to service_role;
commit;

begin;
create function private.guard_storage_client() returns trigger language plpgsql security definer set search_path='' as $$declare pending_at timestamptz;begin if NEW.bucket_id='clinical' then select purge_pending_at into pending_at from public.clients where id::text=(storage.foldername(NEW.name))[1] for share;if not found or pending_at is not null then raise exception 'Client unavailable';end if;end if;return NEW;end$$;
create trigger guard_storage_client before insert on storage.objects for each row execute function private.guard_storage_client();
commit;
