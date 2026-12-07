package com.jsd.aird.rnd.application;

import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.ops.api.WorkbookImageReadPolicy;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class ExperimentWorkbookImageReadPolicy implements WorkbookImageReadPolicy {
    private final JdbcTemplate jdbc;
    private final AuthorizationService authorization;

    public ExperimentWorkbookImageReadPolicy(JdbcTemplate jdbc, AuthorizationService authorization) {
        this.jdbc = jdbc;
        this.authorization = authorization;
    }

    @Override
    public boolean canRead(UUID organization, UUID actor, UUID original) {
        var experiments = jdbc.queryForList("""
                SELECT id FROM rnd.experiment
                WHERE organization_id=? AND source_file_id=? AND deleted=false
                """, UUID.class, organization, original);
        if (experiments.stream().anyMatch(id -> allowed(organization, actor, "eln.view.view", "EXPERIMENT", id))) {
            return true;
        }
        var uploads = jdbc.queryForList("""
                SELECT id FROM rnd.experiment_import_job WHERE organization_id=? AND source_file_id=?
                """, UUID.class, organization, original);
        if (uploads.stream().anyMatch(id -> allowed(organization, actor, "eln.upload.view", "EXPERIMENT_IMPORT", id))) {
            return true;
        }
        var dataJobs = jdbc.queryForList("""
                SELECT id FROM data.import_job WHERE organization_id=? AND source_file_id=?
                  AND source_owner='EXPERIMENT' AND hidden_at IS NULL
                """, UUID.class, organization, original);
        return dataJobs.stream().anyMatch(id -> allowed(organization, actor, "eln.upload.view", "DATA", id));
    }

    private boolean allowed(UUID organization, UUID actor, String code, String resource, UUID id) {
        return authorization.check(new PermissionCheck(organization, actor, code, resource, id, "READ")).allowed();
    }
}
