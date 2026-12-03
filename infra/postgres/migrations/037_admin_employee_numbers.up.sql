-- Reserve 1001 for the synthetic project owner and preserve other staff IDs.
ALTER TABLE admin_identities DROP CONSTRAINT admin_identities_staff_profile_check;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM admin_identities
    WHERE employee_number = '1001'
      AND (provider, provider_subject) <> ('STAGING_SYNTHETIC', 'keyrano-staging-project-owner')
  ) THEN
    RAISE EXCEPTION 'Employee number 1001 is already assigned to another identity';
  END IF;
END;
$$;

ALTER TABLE admin_identities ADD CONSTRAINT admin_identities_staff_profile_check CHECK (
  (first_name IS NULL AND last_name IS NULL AND (
    employee_number IS NULL OR (
      provider = 'STAGING_SYNTHETIC'
      AND provider_subject = 'keyrano-staging-project-owner'
      AND employee_number = '1001'
    )
  ))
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

UPDATE admin_identities SET employee_number = '1001'
WHERE provider = 'STAGING_SYNTHETIC'
  AND provider_subject = 'keyrano-staging-project-owner'
  AND employee_number IS NULL;

CREATE SEQUENCE admin_employee_number_seq AS bigint START WITH 1002;
SELECT setval(
  'admin_employee_number_seq',
  GREATEST(1001, COALESCE(MAX(
    CASE WHEN employee_number ~ '^[1-9][0-9]{0,18}$'
      THEN LEAST(employee_number::numeric, 9223372036854775807) END
  ), 1001))::bigint,
  true
) FROM admin_identities;

CREATE FUNCTION assign_staging_owner_employee_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.employee_number := '1001';
  RETURN NEW;
END;
$$;

CREATE TRIGGER staging_owner_employee_number
BEFORE INSERT ON admin_identities FOR EACH ROW
WHEN (NEW.provider = 'STAGING_SYNTHETIC'
  AND NEW.provider_subject = 'keyrano-staging-project-owner'
  AND NEW.employee_number IS NULL)
EXECUTE FUNCTION assign_staging_owner_employee_number();
