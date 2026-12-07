INSERT INTO iam.role_menu_binding (id, organization_id, role_id, menu_key)
SELECT gen_random_uuid(), source.organization_id, source.role_id, 'ai.performance'
FROM iam.role_menu_binding source
WHERE source.menu_key = 'ai.qa'
  AND NOT EXISTS (
    SELECT 1 FROM iam.role_menu_binding existing
    WHERE existing.organization_id = source.organization_id
      AND existing.role_id = source.role_id
      AND existing.menu_key = 'ai.performance'
  );

INSERT INTO iam.user_menu_override (organization_id, user_id, menu_key, effect)
SELECT source.organization_id, source.user_id, 'ai.performance', 'ALLOW'
FROM iam.user_menu_override source
WHERE source.menu_key = 'ai.qa' AND source.effect = 'ALLOW'
  AND NOT EXISTS (
    SELECT 1 FROM iam.user_menu_override existing
    WHERE existing.organization_id = source.organization_id
      AND existing.user_id = source.user_id
      AND existing.menu_key = 'ai.performance'
  );

UPDATE iam.permission_level_binding
SET menu_key = 'ai.performance'
WHERE menu_key = 'ai.qa' AND permission_code = 'ai.performance.predict';

UPDATE iam.user_operation_override
SET menu_key = 'ai.performance'
WHERE menu_key = 'ai.qa' AND permission_code = 'ai.performance.predict';

UPDATE iam.user_scope_override
SET menu_key = 'ai.performance'
WHERE menu_key = 'ai.qa' AND permission_code = 'ai.performance.predict';
