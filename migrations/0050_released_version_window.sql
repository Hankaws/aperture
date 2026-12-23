-- A deploy migrates first and moves traffic after, so the version with one saved
-- workspace per account keeps running on this schema for a while. 0028 copied each
-- workspace into a project once. Without this, anything that version saves
-- afterwards never reaches the project the new one opens.
--
-- A save follows the copy it belongs to for as long as nobody has changed that
-- copy in the new version. Once somebody has, neither side overwrites the other:
-- the save becomes its own project.
create function aperture_follow_workspace_save(
  saved user_workspaces, from_revision bigint, from_updated timestamptz
)
returns void language plpgsql volatile as $$
declare copy_id text;
begin
  -- Every save in either version sets a new updated_at. Re-encryption does not,
  -- so a copy that was only re-encrypted still counts as unchanged.
  update project_workspaces w
    set files = saved.files, revision = saved.revision, updated_at = saved.updated_at
    where w.project_id = (
        select c.project_id from project_workspaces c
        where c.user_id = saved.user_id and c.project_id like 'prj\_legacy\_%'
          and c.revision = from_revision and c.updated_at = from_updated
        order by c.project_id limit 1)
      and w.revision = from_revision and w.updated_at = from_updated
    returning w.project_id into copy_id;
  if copy_id is not null then
    update user_projects set name = saved.name, updated_at = saved.updated_at
      where id = copy_id and user_id = saved.user_id;
    return;
  end if;
  copy_id := 'prj_legacy_' || gen_random_uuid();
  insert into user_projects (id, user_id, name, updated_at)
    values (copy_id, saved.user_id, saved.name, saved.updated_at);
  insert into project_workspaces (project_id, user_id, files, revision, updated_at)
    values (copy_id, saved.user_id, saved.files, saved.revision, saved.updated_at);
end;
$$;

create function aperture_workspace_saved()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    perform aperture_follow_workspace_save(new, null, null);
  elsif new.revision is distinct from old.revision then
    perform aperture_follow_workspace_save(new, old.revision, old.updated_at);
  end if;
  return null;
end;
$$;

-- Saves made between 0028 and here. 0028 gave each project the workspace's own
-- timestamp as created_at, so a later one on the workspace is a save it missed,
-- and an equal one on the copy means nobody has edited that copy since.
lock table user_workspaces in share row exclusive mode;
create trigger workspace_saved_by_released_version after insert or update on user_workspaces
  for each row execute function aperture_workspace_saved();
select aperture_follow_workspace_save(s, w.revision, w.updated_at)
from user_workspaces s
left join user_projects p on p.id = 'prj_legacy_' || md5(s.user_id) and p.user_id = s.user_id
left join project_workspaces w on w.project_id = p.id and w.updated_at = p.created_at
where p.id is null or s.updated_at > p.created_at;

-- That version deletes an account table by table and has never heard of projects,
-- so it would leave the person's files behind, with no fence against stale writes.
-- Its last statement removes the identity: finish the deletion there.
create function aperture_identity_deleted()
returns trigger language plpgsql as $$
begin
  if old."id" <> '' and old."id" <> 'dev-user' and old."id" not like 'visitor:%' then
    perform aperture_purge_account(old."id");
  end if;
  return null;
end;
$$;
create trigger account_identity_deleted after delete on "user"
  for each row execute function aperture_identity_deleted();
