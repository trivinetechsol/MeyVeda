-- Audit logs: append-only + indexes for the Admin Portal audit log page.
--
-- Doctor availability changes (and every other audited action) are written to
-- public.audit_logs. This migration makes sure a stored audit record can't be
-- overwritten or deleted by normal application activity:
--
--   * UPDATE is rejected. The one exception is a foreign-key clean-up that only
--     clears actor_user_id / patient_id to NULL (ON DELETE SET NULL below), so
--     deleting a user or patient keeps their audit history instead of failing
--     or cascading the history away.
--   * DELETE is rejected unless the session explicitly opts in with
--       set local app.allow_audit_log_delete = 'on';
--     (for a deliberate, supervised clean-up such as the pre-launch data wipe).
--     TRUNCATE is not affected by row triggers.
--
-- Not applied automatically: run it against the YurCore Supabase project (SQL editor or CLI).

create or replace function public.audit_logs_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('app.allow_audit_log_delete', true), '') = 'on' then
      return old;
    end if;
    raise exception 'audit_logs is append-only: audit records cannot be deleted'
      using errcode = '42501';
  end if;

  -- UPDATE: only allow foreign keys being cleared by ON DELETE SET NULL.
  if new.id = old.id
     and new.action is not distinct from old.action
     and new.entity_type is not distinct from old.entity_type
     and new.entity_id is not distinct from old.entity_id
     and new.ip_address is not distinct from old.ip_address
     and new.user_agent is not distinct from old.user_agent
     and new.metadata is not distinct from old.metadata
     and new.created_at is not distinct from old.created_at
     and (new.actor_user_id is not distinct from old.actor_user_id or new.actor_user_id is null)
     and (new.patient_id is not distinct from old.patient_id or new.patient_id is null)
  then
    return new;
  end if;

  raise exception 'audit_logs is append-only: audit records cannot be modified'
    using errcode = '42501';
end;
$$;

drop trigger if exists audit_logs_append_only on public.audit_logs;
create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function public.audit_logs_guard();

-- Keep the history when a user / patient row is deleted.
alter table public.audit_logs drop constraint if exists audit_logs_actor_user_id_fkey;
alter table public.audit_logs
  add constraint audit_logs_actor_user_id_fkey
  foreign key (actor_user_id) references public.users(id) on delete set null;

alter table public.audit_logs drop constraint if exists audit_logs_patient_id_fkey;
alter table public.audit_logs
  add constraint audit_logs_patient_id_fkey
  foreign key (patient_id) references public.patients(id) on delete set null;

-- Admin audit log page: newest first, filtered by module and/or actor.
create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_entity_type_created_at_idx on public.audit_logs (entity_type, created_at desc);
create index if not exists audit_logs_actor_user_id_idx on public.audit_logs (actor_user_id);
