CREATE TABLE mfg.inventory_lot_balance (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL,
    product_id uuid NOT NULL,
    inventory_scope varchar(20) NOT NULL,
    batch_no varchar(64) NOT NULL,
    storage_location varchar(120) NOT NULL,
    quantity_kg numeric(20,6) NOT NULL DEFAULT 0,
    display_unit varchar(12) NOT NULL DEFAULT 'KG',
    version bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT inventory_lot_balance_key UNIQUE (organization_id, product_id, inventory_scope, batch_no, storage_location),
    CONSTRAINT inventory_lot_balance_product_fk FOREIGN KEY (organization_id, product_id)
        REFERENCES mfg.inventory_product (organization_id, id),
    CONSTRAINT inventory_lot_batch_format CHECK (batch_no COLLATE "C" ~ '^[!-~]+$'),
    CONSTRAINT inventory_lot_location_required CHECK (length(trim(storage_location)) > 0),
    CONSTRAINT inventory_lot_scope_check CHECK (inventory_scope IN ('RND', 'PRODUCTION')),
    CONSTRAINT inventory_lot_unit_check CHECK (display_unit IN ('KG', 'G', 'T'))
);

ALTER TABLE mfg.inventory_transaction
    ADD COLUMN batch_no varchar(64) NOT NULL DEFAULT 'LEGACY',
    ADD COLUMN storage_location varchar(120) NOT NULL DEFAULT 'UNASSIGNED',
    ADD COLUMN source_quantity numeric(20,6),
    ADD COLUMN source_unit varchar(12) NOT NULL DEFAULT 'KG';

ALTER TABLE mfg.inventory_transaction
    ADD CONSTRAINT inventory_transaction_batch_format
        CHECK (batch_no COLLATE "C" ~ '^[!-~]+$'),
    ADD CONSTRAINT inventory_transaction_location_required CHECK (length(trim(storage_location)) > 0),
    ADD CONSTRAINT inventory_transaction_source_unit_check CHECK (source_unit IN ('KG', 'G', 'T'));

INSERT INTO mfg.inventory_lot_balance
    (id, organization_id, product_id, inventory_scope, batch_no, storage_location, quantity_kg)
SELECT gen_random_uuid(), organization_id, product_id, inventory_scope, 'LEGACY', 'UNASSIGNED', quantity_kg
FROM mfg.inventory_stock_balance;

INSERT INTO mfg.inventory_lot_balance
    (id, organization_id, product_id, inventory_scope, batch_no, storage_location, quantity_kg)
SELECT gen_random_uuid(), organization_id, product_id, inventory_scope, 'LEGACY', 'UNASSIGNED', 0
FROM mfg.inventory_transaction
GROUP BY organization_id, product_id, inventory_scope
ON CONFLICT (organization_id, product_id, inventory_scope, batch_no, storage_location) DO NOTHING;

CREATE TABLE mfg.inventory_lot_allocation (
    transaction_id uuid NOT NULL REFERENCES mfg.inventory_transaction (id),
    organization_id uuid NOT NULL,
    product_id uuid NOT NULL,
    inventory_scope varchar(20) NOT NULL,
    batch_no varchar(64) NOT NULL,
    storage_location varchar(120) NOT NULL,
    quantity_kg numeric(20,6) NOT NULL,
    PRIMARY KEY (transaction_id, batch_no, storage_location)
);

INSERT INTO mfg.inventory_lot_allocation
    (transaction_id, organization_id, product_id, inventory_scope, batch_no, storage_location, quantity_kg)
SELECT id, organization_id, product_id, inventory_scope, 'LEGACY', 'UNASSIGNED', quantity_kg
FROM mfg.inventory_transaction;

ALTER TABLE mfg.inventory_transaction
    ALTER COLUMN batch_no DROP DEFAULT,
    ALTER COLUMN storage_location DROP DEFAULT;

ALTER TABLE mfg.inventory_sample_dispatch
    ADD COLUMN batch_no varchar(64),
    ADD COLUMN storage_location varchar(120);
ALTER TABLE mfg.inventory_shipment
    ADD COLUMN storage_location varchar(120);

UPDATE mfg.inventory_sample_dispatch
SET batch_no='LEGACY', storage_location='UNASSIGNED'
WHERE status='COMPLETED';
UPDATE mfg.inventory_shipment
SET storage_location='UNASSIGNED'
WHERE status='COMPLETED';

CREATE INDEX inventory_transaction_product_date
    ON mfg.inventory_transaction (organization_id, product_id, business_date);
CREATE INDEX inventory_lot_allocation_lookup
    ON mfg.inventory_lot_allocation (organization_id, product_id, inventory_scope, batch_no, storage_location);

ALTER TABLE mfg.inventory_stock_import ADD COLUMN file_sha256 varchar(64);
CREATE UNIQUE INDEX inventory_stock_import_file_once
    ON mfg.inventory_stock_import (organization_id, file_sha256)
    WHERE file_sha256 IS NOT NULL;
