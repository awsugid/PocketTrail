-- Projects: role templates get the same additive grants that 0031 gave existing roles, so roles
-- stamped from a template (platform.ts) keep creating purposes and managing projects.
-- Additive and idempotent (ADR 0007): only adds permissions that are missing.
UPDATE role_templates SET permissions = json_insert(permissions, '$[#]', 'ManagePurposes')
WHERE json_valid(permissions)
  AND (EXISTS (SELECT 1 FROM json_each(role_templates.permissions) WHERE value = 'DocumentTransactions')
    OR EXISTS (SELECT 1 FROM json_each(role_templates.permissions) WHERE value = 'ManageRoles'))
  AND NOT EXISTS (SELECT 1 FROM json_each(role_templates.permissions) WHERE value = 'ManagePurposes');

UPDATE role_templates SET permissions = json_insert(permissions, '$[#]', 'ManageProjects')
WHERE json_valid(permissions)
  AND EXISTS (SELECT 1 FROM json_each(role_templates.permissions) WHERE value = 'ManageRoles')
  AND NOT EXISTS (SELECT 1 FROM json_each(role_templates.permissions) WHERE value = 'ManageProjects');
