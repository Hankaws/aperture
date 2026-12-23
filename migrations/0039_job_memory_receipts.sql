-- Completed Aperture model jobs retain only sealed memory selection metadata.
-- Older, unassigned, external, and unsuccessful jobs have no receipt.
alter table user_jobs add column if not exists result_memory_receipt text
  check (result_memory_receipt is null or (
    status = 'done' and kind = 'composer' and agent_id is null and project_id is not null
  ));
