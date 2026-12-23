-- Existing approvals predate project scoping. They are ephemeral; require fresh consent.
delete from sandbox_execution_approvals;
alter table sandbox_execution_approvals add column project_id text;
alter table sandbox_execution_approvals
  add constraint sandbox_execution_approvals_project_owner_fk
  foreign key (user_id, project_id) references user_projects (user_id, id) on delete cascade;
