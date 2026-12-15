CREATE TABLE rnd.experiment_review_annotation (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL,
    experiment_id uuid NOT NULL,
    experiment_version_id uuid NOT NULL,
    submission_review_id uuid NOT NULL REFERENCES rnd.experiment_review(id),
    author_id uuid NOT NULL,
    author_name varchar(160) NOT NULL,
    anchor_jsonb jsonb NOT NULL,
    note varchar(2000) NOT NULL,
    handled boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, experiment_id)
        REFERENCES rnd.experiment(organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, experiment_version_id)
        REFERENCES rnd.experiment_version(organization_id, id)
);
CREATE INDEX idx_experiment_review_annotation
    ON rnd.experiment_review_annotation(organization_id, experiment_id, created_at DESC);
