CREATE TABLE ai.orthogonal_optimization_task (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES iam.organization(id),
    created_by uuid NOT NULL REFERENCES iam.app_user(id),
    title varchar(120) NOT NULL,
    status varchar(24) NOT NULL CHECK (status IN ('DRAFT', 'GENERATED', 'IN_PROGRESS', 'COMPLETED')),
    definition jsonb NOT NULL,
    matrix jsonb NOT NULL DEFAULT '[]'::jsonb,
    observations jsonb NOT NULL DEFAULT '[]'::jsonb,
    experiment_id uuid,
    archived boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    method varchar(16) NOT NULL DEFAULT 'ORTHOGONAL',
    CONSTRAINT orthogonal_optimization_task_method CHECK (method IN ('ORTHOGONAL', 'TAGUCHI'))
);

CREATE INDEX idx_orthogonal_optimization_owner
    ON ai.orthogonal_optimization_task (organization_id, created_by, archived, updated_at DESC, id);

CREATE INDEX idx_historical_optimization_owner
    ON ai.research_run_v2 (organization_id, created_by, updated_at DESC, id)
    WHERE run_type = 'EXPERIMENT_OPTIMIZATION' AND request_jsonb->>'mode' = 'HISTORICAL_GP_BO';

CREATE TABLE ai.orthogonal_optimization_history (
    task_id uuid NOT NULL REFERENCES ai.orthogonal_optimization_task(id),
    revision bigint NOT NULL,
    event varchar(32) NOT NULL CHECK (event IN (
        'CREATED', 'DEFINITION_SAVED', 'MATRIX_GENERATED', 'OBSERVATIONS_SAVED',
        'DRAFT_LINKED', 'COMPLETED', 'ARCHIVED', 'RESTORED'
    )),
    changes jsonb NOT NULL DEFAULT '[]'::jsonb,
    actor_id uuid NOT NULL REFERENCES iam.app_user(id),
    actor_name text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (task_id, revision)
);

CREATE TABLE ai.bayesian_task_ending (
    organization_id uuid NOT NULL,
    task_id uuid NOT NULL,
    ended_by uuid NOT NULL,
    ended_at timestamptz NOT NULL DEFAULT now(),
    reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''),
    PRIMARY KEY (organization_id, task_id),
    FOREIGN KEY (organization_id, task_id) REFERENCES ai.research_run_v2 (organization_id, id)
);

CREATE TABLE ai.bayesian_group_skip (
    organization_id uuid NOT NULL,
    research_run_id uuid NOT NULL,
    candidate_id uuid NOT NULL,
    skipped_by uuid NOT NULL,
    skipped_at timestamptz NOT NULL DEFAULT now(),
    reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''),
    PRIMARY KEY (organization_id, research_run_id, candidate_id),
    FOREIGN KEY (organization_id, research_run_id, candidate_id)
        REFERENCES ai.research_candidate_v2 (organization_id, research_run_id, id)
);

CREATE INDEX research_run_v2_bayesian_parent_idx
    ON ai.research_run_v2 (organization_id, created_by, parent_run_id, created_at DESC, id)
    WHERE run_type = 'EXPERIMENT_OPTIMIZATION' AND request_jsonb->>'mode' = 'HISTORICAL_GP_BO';

-- An active or successful attempt takes precedence over failed attempts at the same round.
CREATE VIEW ai.bayesian_task_round AS
WITH RECURSIVE rounds AS (
    SELECT organization_id, created_by, id AS task_id, id AS run_id, 1 AS round_number
    FROM ai.research_run_v2
    WHERE run_type = 'EXPERIMENT_OPTIMIZATION' AND request_jsonb->>'mode' = 'HISTORICAL_GP_BO'
      AND parent_run_id IS NULL
    UNION ALL
    SELECT parent.organization_id, parent.created_by, parent.task_id, child.id, parent.round_number + 1
    FROM rounds parent
    CROSS JOIN LATERAL (
        SELECT r.id
        FROM ai.research_run_v2 r
        WHERE r.organization_id = parent.organization_id AND r.created_by = parent.created_by
          AND r.parent_run_id = parent.run_id AND r.run_type = 'EXPERIMENT_OPTIMIZATION'
          AND r.request_jsonb->>'mode' = 'HISTORICAL_GP_BO'
        ORDER BY (r.execution_status IN ('QUEUED', 'RUNNING', 'SUCCEEDED')) DESC, r.created_at DESC, r.id
        LIMIT 1
    ) child
)
SELECT * FROM rounds;

CREATE TABLE ai.research_source_table (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES iam.organization(id),
    created_by uuid NOT NULL REFERENCES iam.app_user(id),
    name varchar(240) NOT NULL,
    content_hash char(64) NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, created_by, content_hash)
);
