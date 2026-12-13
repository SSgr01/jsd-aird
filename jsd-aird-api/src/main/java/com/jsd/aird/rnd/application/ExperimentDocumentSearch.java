package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.jsd.aird.shared.business.SearchTerms;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.StringJoiner;
import java.util.UUID;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class ExperimentDocumentSearch {
    record Hit(UUID id, String fileName, boolean exactFileName) {}
    private record Version(UUID id, UUID organization, String model, String template) {}
    private record Fragment(String sheet, int location, String text) {}

    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;
    private final ObjectMapper json;

    ExperimentDocumentSearch(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.named = new NamedParameterJdbcTemplate(jdbc);
        this.json = json;
    }

    static List<String> terms(JsonNode args, String query) {
        var terms = new LinkedHashSet<String>();
        var supplied = args.path("content_terms");
        if (args.has("content_terms") && (!supplied.isArray() || supplied.size() > 12))
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "正文搜索最多接受 12 个检索词");
        for (var term : supplied) {
            if (!term.isTextual() || term.asText().isBlank() || term.asText().length() > 160)
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "正文检索词必须为 1–160 字符");
            terms.add(term.asText().strip());
        }
        if (!query.isEmpty()) terms.add(query);
        var patterns = new LinkedHashSet<>(terms.stream().map(SearchTerms::contains).toList());
        patterns.addAll(SearchTerms.keywords(query));
        return List.copyOf(patterns);
    }

    List<Hit> find(UUID organization, UUID project, String query, List<String> terms, JsonNode filters) {
        var titleWords = SearchTerms.keywords(query);
        var nameKey = query.replaceAll("(?i)\\.(xlsx?|docx?|csv|pdf)$", "")
            .replaceAll("[\\s（）()《》的]+", "").toLowerCase(java.util.Locale.ROOT);
        var parameters = new MapSqlParameterSource("org", organization).addValue("query", query)
            .addValue("pattern", SearchTerms.contains(query)).addValue("terms", terms).addValue("nameKey", nameKey)
            .addValue("titleWords", titleWords.isEmpty() ? List.of(SearchTerms.contains(query)) : titleWords)
            .addValue("splitTitle", !titleWords.isEmpty());
        var sql = new StringBuilder("""
            WITH matched AS (
                SELECT id FROM rnd.experiment
                 WHERE organization_id=:org AND NOT deleted AND :query<>''
                   AND (title ILIKE :pattern OR experiment_no ILIKE :pattern
                     OR (:splitTitle AND title ILIKE ANY(ARRAY[:titleWords])))
                UNION
                SELECT e.id FROM rnd.experiment_document_fragment f
                JOIN rnd.experiment e ON e.current_version_id=f.version_id AND e.organization_id=f.organization_id
                 WHERE f.organization_id=:org AND NOT e.deleted
                   AND (f.search_text ILIKE ANY(ARRAY[:terms])
                     OR (f.ordinal=0 AND :query<>'' AND f.file_name ILIKE :pattern))
                   AND NOT EXISTS (SELECT 1 FROM rnd.experiment_document_queue q WHERE q.version_id=f.version_id)
            )
            SELECT e.id, coalesce(f.file_name,'') AS file_name,
                   (:query<>'' AND (lower(f.file_name)=lower(:query)
                       OR regexp_replace(regexp_replace(lower(f.file_name), '\\.(xlsx?|docx?|csv|pdf)$', ''),
                           '[[:space:]（）()《》的]+', '', 'g')=:nameKey)) AS exact_file
            FROM matched m JOIN rnd.experiment e ON e.id=m.id
            LEFT JOIN rnd.experiment_document_fragment f ON f.version_id=e.current_version_id AND f.ordinal=0
                 AND NOT EXISTS (SELECT 1 FROM rnd.experiment_document_queue q WHERE q.version_id=f.version_id)
            WHERE e.organization_id=:org AND NOT e.deleted
            """);
        if (project != null) {
            sql.append(" AND e.project_id=:project");
            parameters.addValue("project", project);
        }
        for (var field : List.of("updated_from", "updated_before")) {
            if (filters.hasNonNull(field)) {
                sql.append(" AND e.updated_at").append("updated_from".equals(field) ? ">=" : "<").append(':').append(field);
                parameters.addValue(field, Timestamp.from(Instant.parse(filters.path(field).asText())));
            }
        }
        if (filters.path("project_ids").isArray() && !filters.path("project_ids").isEmpty()) {
            if (filters.path("project_ids").size() > 20) throw new ApiException(ApiErrorCode.BAD_REQUEST);
            var projects = new ArrayList<UUID>();
            filters.path("project_ids").forEach(id -> projects.add(UUID.fromString(id.asText())));
            sql.append(" AND e.project_id IN (:projects)");
            parameters.addValue("projects", projects);
        }
        sql.append("""
             ORDER BY exact_file DESC NULLS LAST,
                (:query<>'' AND (lower(e.title)=lower(:query) OR lower(e.experiment_no)=lower(:query))) DESC,
                (:query<>'' AND (e.title ILIKE :pattern OR e.experiment_no ILIKE :pattern)) DESC,
                (SELECT count(*) FROM unnest(ARRAY[:titleWords]) term WHERE :splitTitle AND e.title ILIKE term) DESC,
                e.updated_at DESC,e.id
            """);
        return named.query(sql.toString(), parameters,
            (row, n) -> new Hit(row.getObject("id", UUID.class), row.getString("file_name"), row.getBoolean("exact_file")));
    }

    ArrayNode matches(UUID version, List<String> terms) {
        var matches = json.createArrayNode();
        var parameters = new MapSqlParameterSource("version", version).addValue("terms", terms);
        named.query("""
            SELECT f.sheet,f.location,found.terms
            FROM rnd.experiment_document_fragment f
            CROSS JOIN LATERAL (SELECT count(*) AS terms FROM unnest(ARRAY[:terms]) p
                WHERE f.search_text ILIKE p) found
            WHERE f.version_id=:version AND f.ordinal>0 AND found.terms>0
                AND NOT EXISTS (SELECT 1 FROM rnd.experiment_document_queue q WHERE q.version_id=f.version_id)
            ORDER BY found.terms DESC,f.ordinal LIMIT 16
            """, parameters, row -> {
                var match = matches.addObject();
                if (row.getString("sheet").isEmpty()) match.put("text_block", row.getInt("location"));
                else match.put("sheet", row.getString("sheet")).put("row", row.getInt("location"));
            });
        return matches;
    }

    @Transactional
    public boolean refreshNext() {
        var versions = jdbc.query("""
            SELECT v.id,v.organization_id,v.edit_model_jsonb::text AS model,
                CASE WHEN jsonb_typeof(v.edit_model_jsonb->'documentSnapshot') IS DISTINCT FROM 'object'
                    AND v.template_snapshot_jsonb->'body' IS NOT NULL
                    THEN v.template_snapshot_jsonb::text ELSE NULL END AS template
            FROM rnd.experiment_document_queue q JOIN rnd.experiment_version v ON v.id=q.version_id
            WHERE q.available_at<=now() ORDER BY q.available_at,q.version_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
            """,
            (row, n) -> new Version(row.getObject("id", UUID.class), row.getObject("organization_id", UUID.class),
                row.getString("model"), row.getString("template")));
        if (versions.isEmpty()) return false;
        var version = versions.getFirst();
        List<Fragment> fragments;
        String fileName;
        try {
            var model = json.readTree(version.model());
            var snapshot = model.path("documentSnapshot");
            if (!snapshot.isObject() && version.template() != null) snapshot = json.readTree(version.template());
            fragments = fragments(com.jsd.aird.shared.business.BusinessViews.document(snapshot));
            fileName = model.path("sourceFileName").asText("");
        } catch (java.io.IOException | RuntimeException failure) {
            jdbc.update("UPDATE rnd.experiment_document_queue SET available_at=now()+interval '5 minutes' WHERE version_id=?", version.id());
            LoggerFactory.getLogger(ExperimentDocumentSearch.class).warn("Cannot project experiment document {}", version.id(), failure);
            return true;
        }
        jdbc.update("DELETE FROM rnd.experiment_document_fragment WHERE version_id=?", version.id());
        var rows = new ArrayList<Object[]>();
        rows.add(new Object[]{version.id(), version.organization(), 0, "", 0, fileName, ""});
        for (var fragment : fragments)
            rows.add(new Object[]{version.id(), version.organization(), rows.size(), fragment.sheet(), fragment.location(), "", fragment.text()});
        jdbc.batchUpdate("""
            INSERT INTO rnd.experiment_document_fragment(version_id,organization_id,ordinal,sheet,location,file_name,search_text)
            VALUES (?,?,?,?,?,?,?)
            """, rows);
        jdbc.update("DELETE FROM rnd.experiment_document_queue WHERE version_id=?", version.id());
        return true;
    }

    private List<Fragment> fragments(JsonNode document) {
        record Row(String sheet, int number) {}
        var rows = new LinkedHashMap<Row, StringJoiner>();
        for (var cell : document.path("cells")) {
            var value = cell.path("value");
            if (!value.isValueNode() || value.isNull() || value.asText().isBlank()) continue;
            var address = cell.path("cell").asText();
            int row = new org.apache.poi.ss.util.CellReference(address).getRow() + 1;
            rows.computeIfAbsent(new Row(cell.path("sheet").asText(), row), key -> new StringJoiner("\n"))
                .add(value.asText());
        }
        var fragments = new ArrayList<Fragment>();
        rows.forEach((row, text) -> fragments.add(new Fragment(row.sheet(), row.number(), text.toString())));
        var text = document.path("text").asText("");
        if (!text.isBlank()) {
            int[] points = text.codePoints().toArray();
            for (int offset = 0; offset < points.length; offset += 1000) {
                var block = new String(points, offset, Math.min(1000, points.length - offset));
                if (!block.isBlank()) fragments.add(new Fragment("", offset / 1000 + 1, block));
            }
        }
        return fragments;
    }
}
