CREATE TABLE kb.pdf_translation_ocr (
    organization_id uuid NOT NULL,
    version_id uuid NOT NULL REFERENCES kb.document_version(id) ON DELETE CASCADE,
    source_sha256 char(64) NOT NULL,
    page_number integer NOT NULL CHECK (page_number > 0),
    revision varchar(32) NOT NULL,
    owner uuid NOT NULL,
    lease_until timestamptz NOT NULL,
    page_text jsonb,
    PRIMARY KEY (organization_id, version_id, source_sha256, page_number, revision)
);
