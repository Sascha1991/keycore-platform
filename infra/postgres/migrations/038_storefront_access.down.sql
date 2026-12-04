DO $$
DECLARE storefront_state text;
BEGIN
  SELECT state INTO storefront_state FROM operations_controls WHERE capability = 'STOREFRONT_ACCESS' FOR UPDATE;
  IF storefront_state = 'PAUSED' THEN
    RAISE EXCEPTION 'Storefront maintenance must be ended explicitly before rollback';
  END IF;
END $$;

ALTER TABLE operations_control_events DISABLE TRIGGER operations_control_events_no_delete;
DELETE FROM operations_control_events WHERE capability = 'STOREFRONT_ACCESS';
ALTER TABLE operations_control_events ENABLE TRIGGER operations_control_events_no_delete;
DELETE FROM operations_controls WHERE capability = 'STOREFRONT_ACCESS';

ALTER TABLE operations_controls
  DROP CONSTRAINT operations_controls_capability_check;

ALTER TABLE operations_controls
  ADD CONSTRAINT operations_controls_capability_check CHECK (
    capability IN (
      'GLOBAL_COMMERCE_MUTATIONS', 'CHECKOUT_CREATE', 'PROCUREMENT_CREATE',
      'SUPPLIER_KEY_RETRIEVAL', 'CUSTOMER_KEY_DELIVERY', 'SUPPLIER_CLAIM_SUBMISSION'
    )
  );
