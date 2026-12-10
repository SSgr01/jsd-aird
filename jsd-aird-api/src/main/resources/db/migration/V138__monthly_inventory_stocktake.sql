CREATE TABLE mfg.inventory_stocktake (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL,
    inventory_scope varchar(20) NOT NULL CHECK (inventory_scope IN ('RND', 'PRODUCTION')),
    month varchar(7) NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    document_no varchar(40) NOT NULL,
    status varchar(12) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    counted_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid NOT NULL,
    closed_at timestamptz,
    review_status varchar(12) NOT NULL DEFAULT 'DRAFT'
        CHECK (review_status IN ('DRAFT', 'SUBMITTED', 'REJECTED', 'APPROVED')),
    submitted_by uuid,
    submitted_at timestamptz,
    reviewed_by uuid,
    reviewed_at timestamptz,
    review_comment varchar(1000),
    UNIQUE (organization_id, inventory_scope, month),
    UNIQUE (organization_id, document_no)
);

CREATE TABLE mfg.inventory_stocktake_line (
    id uuid PRIMARY KEY,
    stocktake_id uuid NOT NULL REFERENCES mfg.inventory_stocktake(id),
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    product_code varchar(120) NOT NULL,
    product_name varchar(500) NOT NULL,
    batch_no varchar(64) NOT NULL,
    storage_location varchar(120) NOT NULL,
    snapshot_kg numeric(20,6) NOT NULL,
    recognized_kg numeric(20,6),
    recognition_issue varchar(200),
    recognition_confidence numeric(6,5),
    recognized_file_id uuid,
    actual_kg numeric(20,6),
    adjustment_kg numeric(20,6),
    transaction_id uuid,
    confirmed_by uuid,
    confirmed_at timestamptz,
    UNIQUE (stocktake_id, line_no),
    UNIQUE (stocktake_id, product_id, batch_no, storage_location),
    CHECK (actual_kg IS NULL OR actual_kg >= 0),
    CHECK (recognized_kg IS NULL OR recognized_kg >= 0)
);

CREATE TABLE mfg.inventory_stocktake_photo (
    stocktake_id uuid NOT NULL REFERENCES mfg.inventory_stocktake(id),
    file_id uuid NOT NULL,
    status varchar(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'FAILED')),
    issue varchar(500),
    recognition_jsonb jsonb,
    uploaded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (stocktake_id, file_id)
);

CREATE TABLE mfg.inventory_stocktake_import (
    stocktake_id uuid NOT NULL REFERENCES mfg.inventory_stocktake(id),
    file_id uuid NOT NULL,
    imported_by uuid NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT now(),
    imported_count integer NOT NULL,
    PRIMARY KEY (stocktake_id, file_id)
);

CREATE TABLE mfg.inventory_stocktake_review_event (
    id uuid PRIMARY KEY,
    stocktake_id uuid NOT NULL REFERENCES mfg.inventory_stocktake(id),
    action varchar(12) NOT NULL CHECK (action IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
    actor_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    comment varchar(1000),
    lines_jsonb jsonb NOT NULL
);

INSERT INTO iam.permission_definition (code,module,name,risk,default_scope)
VALUES ('inventory.stocktake.confirm','inventory','确认月度盘点实盘数','HIGH','ALL')
ON CONFLICT (code) DO NOTHING;

INSERT INTO iam.role_permission_binding
    (id,organization_id,role_id,permission_code,effect,scope_type,target_ids)
SELECT gen_random_uuid(),r.organization_id,r.id,'inventory.stocktake.confirm','ALLOW','ALL','[]'::jsonb
FROM iam.role r
WHERE r.code IN ('SYSTEM_ADMIN','RND_MANAGER','RND_ENGINEER','PRODUCTION_OPERATOR')
ON CONFLICT (organization_id,role_id,permission_code) DO NOTHING;

INSERT INTO iam.permission_definition (code,module,name,risk,default_scope)
VALUES ('inventory.stocktake.review','inventory','审核月度盘点差额','HIGH','ALL')
ON CONFLICT (code) DO NOTHING;

INSERT INTO iam.role_permission_binding
    (id,organization_id,role_id,permission_code,effect,scope_type,target_ids)
SELECT gen_random_uuid(),r.organization_id,r.id,'inventory.stocktake.review','ALLOW','ALL','[]'::jsonb
FROM iam.role r
WHERE r.code IN ('SYSTEM_ADMIN','RND_MANAGER')
ON CONFLICT (organization_id,role_id,permission_code) DO NOTHING;
