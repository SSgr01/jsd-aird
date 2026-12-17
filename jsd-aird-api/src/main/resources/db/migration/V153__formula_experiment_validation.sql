CREATE TABLE ai.formula_experiment_validation (
    organization_id uuid NOT NULL,
    research_run_id uuid NOT NULL,
    research_candidate_id uuid NOT NULL,
    experiment_id uuid NOT NULL,
    experiment_version_id uuid NOT NULL,
    sample_key varchar(240) NOT NULL,
    measured_results_jsonb jsonb NOT NULL CHECK (jsonb_typeof(measured_results_jsonb) = 'array'),
    mappings_jsonb jsonb NOT NULL CHECK (jsonb_typeof(mappings_jsonb) = 'object'),
    reviewed_by uuid NOT NULL,
    reviewed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, research_run_id, experiment_version_id, sample_key),
    FOREIGN KEY (organization_id, research_run_id, research_candidate_id)
        REFERENCES ai.research_candidate_v2(organization_id, research_run_id, id),
    FOREIGN KEY (organization_id, experiment_id) REFERENCES rnd.experiment(organization_id, id),
    FOREIGN KEY (organization_id, experiment_version_id) REFERENCES rnd.experiment_version(organization_id, id)
);

CREATE TRIGGER immutable_formula_experiment_validation
    BEFORE UPDATE OR DELETE ON ai.formula_experiment_validation
    FOR EACH ROW EXECUTE FUNCTION ai.reject_immutable_change();
