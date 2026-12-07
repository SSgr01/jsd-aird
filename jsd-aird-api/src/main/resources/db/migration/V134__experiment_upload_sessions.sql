CREATE TABLE ops.experiment_upload_session (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    size_bytes bigint NOT NULL CHECK (size_bytes > 209715200 AND size_bytes <= 536870912),
    fingerprint char(64) NOT NULL,
    part_hashes jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    staged_sha256 char(64),
    staged_name text,
    staged_type text,
    UNIQUE (organization_id, actor_id, fingerprint, file_name, size_bytes)
);

CREATE INDEX experiment_upload_session_expiry ON ops.experiment_upload_session (expires_at);

CREATE TABLE ops.experiment_upload_part (
    session_id uuid NOT NULL REFERENCES ops.experiment_upload_session(id) ON DELETE CASCADE,
    part_no integer NOT NULL CHECK (part_no BETWEEN 1 AND 64),
    sha256 char(64) NOT NULL,
    PRIMARY KEY (session_id, part_no)
);

CREATE TABLE ops.experiment_workbook_copy (
    organization_id uuid NOT NULL,
    source_sha256 char(64) NOT NULL,
    object_key text NOT NULL,
    PRIMARY KEY (organization_id, source_sha256)
);

CREATE TABLE ops.experiment_workbook_image (
    organization_id uuid NOT NULL,
    source_file_id uuid NOT NULL,
    image_name text NOT NULL,
    PRIMARY KEY (organization_id, source_file_id, image_name)
);

CREATE TABLE ops.experiment_workbook_rows (
    organization_id uuid NOT NULL,
    source_file_id uuid NOT NULL,
    workbook_sha256 char(64) NOT NULL,
    batch_name text NOT NULL,
    object_key text NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (organization_id, source_file_id, workbook_sha256, batch_name)
);

CREATE INDEX experiment_workbook_rows_expiry ON ops.experiment_workbook_rows (expires_at);
