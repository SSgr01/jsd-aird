package com.jsd.aird.iam.infrastructure;

import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class CreatorDeleteResolver {
    private static final Map<String, String> TABLES = Map.ofEntries(
            Map.entry("projects", "mdm.project"),
            Map.entry("experiments", "rnd.experiment"),
            Map.entry("business-partners", "mdm.business_partner"),
            Map.entry("production-orders", "mfg.production_order"),
            Map.entry("production-uploads", "mfg.production_upload"),
            Map.entry("template-imports", "tpl.template_import_job"),
            Map.entry("experiment-imports", "rnd.experiment_import_job"),
            Map.entry("quotations", "rnd.quotation_record"),
            Map.entry("quality/records", "quality.data_record"),
            Map.entry("quality/uploads", "quality.upload_file"),
            Map.entry("data/import-jobs", "data.import_job"),
            Map.entry("data/experiment-import-jobs", "data.import_job"),
            Map.entry("knowledge/documents", "kb.document"),
            Map.entry("knowledge/upload-tasks", "kb.upload_task"),
            Map.entry("spc/charts", "spc.chart_asset"),
            Map.entry("comprehensive-reports", "rnd.research_test_record"),
            Map.entry("test-standards", "rnd.research_test_record"),
            Map.entry("comprehensive-reports/uploads", "rnd.research_test_upload"),
            Map.entry("test-standards/uploads", "rnd.research_test_upload"));

    private final JdbcTemplate jdbc;

    public CreatorDeleteResolver(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public boolean owns(String path, UUID organizationId, UUID userId) {
        if (path.matches("^/api/v1/experiments/[0-9a-fA-F-]{36}/eln-delete$")) {
            path = path.substring(0, path.length() - "/eln-delete".length());
        }
        var match = java.util.regex.Pattern.compile("^/api/v1/([a-z-/]+)/([0-9a-fA-F-]{36})$").matcher(path);
        if (!match.matches()) return false;
        var table = TABLES.get(match.group(1));
        if (table == null) return false;
        var creatorColumn = "knowledge/upload-tasks".equals(match.group(1)) ? "actor_id" : "created_by";
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM " + table + " WHERE organization_id = ? AND id = ? AND " + creatorColumn + " = ?)",
                Boolean.class, organizationId, UUID.fromString(match.group(2)), userId));
    }
}
