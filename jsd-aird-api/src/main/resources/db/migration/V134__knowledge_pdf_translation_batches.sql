CREATE TABLE kb.pdf_translation_batch (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    document_id uuid NOT NULL REFERENCES kb.document(id) ON DELETE CASCADE,
    version_id uuid NOT NULL REFERENCES kb.document_version(id) ON DELETE CASCADE,
    revision varchar(32) NOT NULL,
    source_language varchar(8) NOT NULL,
    target_language varchar(8) NOT NULL,
    first_page integer NOT NULL CHECK (first_page >= 1),
    last_page integer NOT NULL CHECK (last_page >= first_page),
    next_page bigint NOT NULL CHECK (next_page BETWEEN first_page AND last_page::bigint + 1),
    waiting_for_page boolean NOT NULL DEFAULT false,
    translated_pages integer NOT NULL DEFAULT 0,
    failed_pages integer NOT NULL DEFAULT 0,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    next_check_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, user_id, document_id, version_id, revision, source_language, target_language, first_page, last_page)
);

CREATE INDEX idx_pdf_translation_batch_lookup ON kb.pdf_translation_batch
    (organization_id, user_id, document_id, version_id, revision, source_language, target_language, submitted_at DESC);

CREATE INDEX idx_pdf_translation_batch_pending ON kb.pdf_translation_batch (revision, next_check_at, id)
    WHERE next_page <= last_page;
