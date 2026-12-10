CREATE TABLE mfg.production_return_slip (
    upload_id uuid PRIMARY KEY REFERENCES mfg.production_upload(id),
    organization_id uuid NOT NULL,
    file_id uuid REFERENCES ops.file_object(id),
    status varchar(24) NOT NULL DEFAULT 'EMPTY',
    revision integer NOT NULL DEFAULT 0,
    rows_jsonb jsonb NOT NULL DEFAULT '[]'::jsonb,
    approved_rows_jsonb jsonb NOT NULL DEFAULT '[]'::jsonb,
    outputs_jsonb jsonb NOT NULL DEFAULT '[]'::jsonb,
    recognition_jsonb jsonb NOT NULL DEFAULT '{}'::jsonb,
    audit_jsonb jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    approved_at timestamptz,
    CONSTRAINT production_return_slip_status_check CHECK (status IN ('EMPTY','RECOGNIZING','REVIEW','CONFIRMED','SUBMITTED','REJECTED','APPROVED'))
);

CREATE TABLE mfg.production_return_slip_line (
    upload_id uuid NOT NULL REFERENCES mfg.production_upload(id),
    line_key text NOT NULL,
    planned_transaction_id uuid NOT NULL REFERENCES mfg.inventory_transaction(id),
    PRIMARY KEY (upload_id,line_key),
    UNIQUE (planned_transaction_id)
);

CREATE TABLE mfg.production_return_slip_posting (
    upload_id uuid NOT NULL REFERENCES mfg.production_upload(id),
    revision integer NOT NULL,
    line_key text NOT NULL,
    transaction_id uuid NOT NULL REFERENCES mfg.inventory_transaction(id),
    PRIMARY KEY (upload_id,revision,line_key),
    UNIQUE (transaction_id)
);
