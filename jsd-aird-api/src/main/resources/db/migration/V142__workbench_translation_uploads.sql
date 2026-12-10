CREATE TABLE kb.translation_upload (
    id uuid PRIMARY KEY REFERENCES ops.file_object(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    original_name text NOT NULL,
    content_type text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 text NOT NULL
);

ALTER TABLE kb.pdf_translation_batch
    ALTER COLUMN document_id DROP NOT NULL,
    ALTER COLUMN version_id DROP NOT NULL,
    ADD COLUMN upload_id uuid REFERENCES kb.translation_upload(id) ON DELETE CASCADE,
    ADD CHECK ((upload_id IS NULL AND document_id IS NOT NULL AND version_id IS NOT NULL)
        OR (upload_id IS NOT NULL AND document_id IS NULL AND version_id IS NULL)),
    ADD UNIQUE (organization_id, user_id, upload_id, revision, source_language, target_language, first_page, last_page);
