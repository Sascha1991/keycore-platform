ALTER TABLE operations_controls
  DROP CONSTRAINT operations_controls_capability_check;

ALTER TABLE operations_controls
  ADD CONSTRAINT operations_controls_capability_check CHECK (
    capability IN (
      'GLOBAL_COMMERCE_MUTATIONS', 'CHECKOUT_CREATE', 'PROCUREMENT_CREATE',
      'SUPPLIER_KEY_RETRIEVAL', 'CUSTOMER_KEY_DELIVERY',
      'SUPPLIER_CLAIM_SUBMISSION', 'STOREFRONT_ACCESS'
    )
  );

INSERT INTO operations_controls(capability, state, reason_code, record_version, created_at, updated_at)
VALUES ('STOREFRONT_ACCESS', 'ENABLED', NULL, 1, statement_timestamp(), statement_timestamp());

INSERT INTO operations_control_events(
  id, capability, event_type, from_state, to_state, reason_code,
  actor_reference, operation_id, correlation_id, occurred_at
) VALUES (
  gen_random_uuid(), 'STOREFRONT_ACCESS', 'CONTROL_INITIALIZED', 'ENABLED', 'ENABLED', NULL,
  'MIGRATION_038', 'storefront-access:init', 'storefront-access-migration', statement_timestamp()
);
