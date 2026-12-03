DROP TRIGGER staging_owner_employee_number ON admin_identities;
DROP FUNCTION assign_staging_owner_employee_number();
DROP SEQUENCE admin_employee_number_seq;

UPDATE admin_identities SET employee_number = NULL
WHERE provider = 'STAGING_SYNTHETIC'
  AND provider_subject = 'keyrano-staging-project-owner'
  AND employee_number = '1001'
  AND first_name IS NULL AND last_name IS NULL;

ALTER TABLE admin_identities DROP CONSTRAINT admin_identities_staff_profile_check;
ALTER TABLE admin_identities ADD CONSTRAINT admin_identities_staff_profile_check CHECK (
  (first_name IS NULL AND last_name IS NULL AND employee_number IS NULL)
  OR (
    first_name = btrim(first_name)
    AND last_name = btrim(last_name)
    AND employee_number = btrim(employee_number)
    AND length(first_name) BETWEEN 1 AND 80
    AND length(last_name) BETWEEN 1 AND 80
    AND length(employee_number) BETWEEN 1 AND 64
    AND first_name !~ '[[:cntrl:]]'
    AND last_name !~ '[[:cntrl:]]'
    AND employee_number ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
  )
);
