-- The project editor stores member names; IAM checks stable account IDs. Keep the
-- projection transactional with project saves. Ambiguous/unmatched names grant nothing.
CREATE OR REPLACE FUNCTION iam.refresh_project_member_identities(
    target_org uuid, target_project uuid, members jsonb, owner_id uuid, is_deleted boolean
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM iam.project_member
      WHERE organization_id = target_org AND project_id = target_project;
    IF is_deleted THEN RETURN; END IF;

    INSERT INTO iam.project_member (organization_id, project_id, user_id, member_role)
    SELECT target_org, target_project, u.id, 'MEMBER'
    FROM iam.app_user u
    WHERE u.organization_id = target_org AND u.status = 'ACTIVE'
      AND u.display_name IN (
        SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(members) = 'array'
                                             THEN members ELSE '[]'::jsonb END))
      AND (SELECT count(*) FROM iam.app_user same_name
           WHERE same_name.organization_id = target_org AND same_name.display_name = u.display_name) = 1
    ON CONFLICT (organization_id, project_id, user_id) DO NOTHING;

    INSERT INTO iam.project_member (organization_id, project_id, user_id, member_role)
    SELECT target_org, target_project, id, 'OWNER' FROM iam.app_user
      WHERE id = owner_id AND organization_id = target_org AND status = 'ACTIVE'
    ON CONFLICT (organization_id, project_id, user_id) DO UPDATE SET member_role = 'OWNER';
END;
$$;

CREATE OR REPLACE FUNCTION iam.sync_project_member_identities()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.team_members IS NOT DISTINCT FROM OLD.team_members
           AND NEW.owner_user_id IS NOT DISTINCT FROM OLD.owner_user_id
           AND NEW.deleted IS NOT DISTINCT FROM OLD.deleted THEN RETURN NEW; END IF;
    END IF;
    PERFORM iam.refresh_project_member_identities(
        NEW.organization_id, NEW.id, NEW.team_members, NEW.owner_user_id, NEW.deleted);
    RETURN NEW;
END;
$$;

CREATE TRIGGER project_member_identity_sync
AFTER INSERT OR UPDATE OF team_members, owner_user_id, deleted ON mdm.project
FOR EACH ROW EXECUTE FUNCTION iam.sync_project_member_identities();

SELECT iam.refresh_project_member_identities(organization_id, id, team_members, owner_user_id, deleted)
FROM mdm.project;
