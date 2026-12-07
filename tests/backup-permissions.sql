-- Run on a disposable database with the test bootstrap and all migrations applied.
begin;
insert into auth.users(id)
values ('175bbfc3-7fdf-4320-92e7-16bf7841dd35'),
       ('175bbfc3-7fdf-4320-92e7-16bf7841dd36');
insert into public.therapist(user_id)
values ('175bbfc3-7fdf-4320-92e7-16bf7841dd35');
insert into public.app_sessions(session_id, user_id)
values ('175bbfc3-7fdf-4320-92e7-16bf7841dd37', '175bbfc3-7fdf-4320-92e7-16bf7841dd35');
insert into public.clients(id, code, status, payload)
values ('175bbfc3-7fdf-4320-92e7-16bf7841dd38', 'ENSO-9001', 'active', '{"v":"1"}'),
       ('175bbfc3-7fdf-4320-92e7-16bf7841dd39', 'ENSO-9002', 'active', '{"v":"1"}');

set local role anon;
do $$
begin
  begin
    perform public.read_backup_snapshot(null, null);
    raise exception 'Anonymous backup access was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"175bbfc3-7fdf-4320-92e7-16bf7841dd35","aal":"aal1","session_id":"175bbfc3-7fdf-4320-92e7-16bf7841dd37"}', true);
do $$
begin
  if public.read_backup_snapshot(null, null) is not null then
    raise exception 'AAL1 backup access was allowed';
  end if;
end $$;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"175bbfc3-7fdf-4320-92e7-16bf7841dd36","aal":"aal2","session_id":"175bbfc3-7fdf-4320-92e7-16bf7841dd37"}', true);
do $$
begin
  if public.read_backup_snapshot(null, null) is not null then
    raise exception 'Different account backup access was allowed';
  end if;
end $$;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"175bbfc3-7fdf-4320-92e7-16bf7841dd35","aal":"aal2","session_id":"175bbfc3-7fdf-4320-92e7-16bf7841dd37"}', true);
do $$
declare result jsonb;
begin
  result := public.read_backup_snapshot('175bbfc3-7fdf-4320-92e7-16bf7841dd38', null);
  if jsonb_array_length(result->'clients') is distinct from 1 then
    raise exception 'Per-client snapshot crossed its scope';
  end if;
  begin
    perform public.claim_backup_month('2026-11');
    raise exception 'Therapist was allowed to claim the scheduled job';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$
declare token uuid;
declare prefix text;
begin
  token := public.claim_backup_month('2026-11');
  if token is null then raise exception 'Service claim did not get a lease'; end if;
  if public.claim_backup_month('2026-11') is not null then
    raise exception 'Concurrent backup job got a second lease';
  end if;
  prefix := 'snapshots/2026-11/' || token || '/';
  begin
    perform public.finish_backup_month('2026-11', token, null);
    raise exception 'Missing archive manifest was accepted';
  exception when others then
    if sqlerrm <> 'Both archives are required' then raise; end if;
  end;
  if not public.finish_backup_month('2026-11', token, jsonb_build_array(
    jsonb_build_object('kind','monthly','size',100,'paths',jsonb_build_array(prefix || 'monthly-part-1.enso')),
    jsonb_build_object('kind','full','size',200,'paths',jsonb_build_array(prefix || 'full-part-1.enso'))
  )) then raise exception 'Service could not publish a complete backup pair'; end if;
  if public.claim_backup_month('2026-11') is not null then
    raise exception 'A ready backup month was claimed again';
  end if;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"175bbfc3-7fdf-4320-92e7-16bf7841dd35","aal":"aal2","session_id":"175bbfc3-7fdf-4320-92e7-16bf7841dd37"}', true);
do $$
begin
  if (select count(*) from public.backup_archives where month = '2026-11') <> 2 then
    raise exception 'Therapist could not see the completed backup pair';
  end if;
end $$;
rollback;
