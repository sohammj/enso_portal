begin;

-- Existing attachments remain client-level documents.
alter table public.attachments
  add column appointment_id uuid,
  add constraint attachment_session_client_fk
    foreign key (appointment_id, client_id)
    references public.appointments (id, client_id);

create index attachments_client_created_idx
  on public.attachments (client_id, created_at desc);
create index attachments_appointment_client_idx
  on public.attachments (appointment_id, client_id)
  where appointment_id is not null;

commit;
