-- PostgreSQL: retain usernames starting with jsd or test, plus admin and 11.
-- Target organization: 00000000-0000-0000-0000-000000000001.
-- Template ownership requiring a user is reassigned to admin before deletion.
BEGIN;

CREATE TEMP TABLE users_to_remove ON COMMIT DROP AS
SELECT id, username
FROM iam.app_user
WHERE organization_id = '00000000-0000-0000-0000-000000000001'
  AND username !~ '^jsd'
  AND username !~ '^test'
  AND username NOT IN ('admin', '11');

DO $$
BEGIN
    IF (SELECT count(*) FROM iam.app_user
        WHERE organization_id = '00000000-0000-0000-0000-000000000001'
          AND username = 'admin') <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one admin user in target organization';
    END IF;
END $$;

UPDATE tpl.template
SET created_by = (SELECT id FROM iam.app_user
                  WHERE organization_id = '00000000-0000-0000-0000-000000000001'
                    AND username = 'admin')
WHERE created_by IN (SELECT id FROM users_to_remove);

UPDATE tpl.template_version
SET created_by = (SELECT id FROM iam.app_user
                  WHERE organization_id = '00000000-0000-0000-0000-000000000001'
                    AND username = 'admin')
WHERE created_by IN (SELECT id FROM users_to_remove);

UPDATE tpl.template_import_contract
SET created_by = NULL
WHERE created_by IN (SELECT id FROM users_to_remove);

UPDATE tpl.template_version_review
SET reviewed_by = NULL
WHERE reviewed_by IN (SELECT id FROM users_to_remove);

DELETE FROM iam.app_user
WHERE id IN (SELECT id FROM users_to_remove);

SELECT username
FROM iam.app_user
WHERE organization_id = '00000000-0000-0000-0000-000000000001'
ORDER BY username;

COMMIT;
