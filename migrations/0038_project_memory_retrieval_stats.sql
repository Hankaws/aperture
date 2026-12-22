-- Bounded per-note aggregates, separate from the encrypted notes and edit
-- revision. The owning project row already cascades on project deletion.
alter table project_agent_memory
  add column if not exists retrieval_stats jsonb not null default '{}'::jsonb
  check (jsonb_typeof(retrieval_stats) = 'object');
