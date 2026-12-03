package com.jsd.aird.rnd.adapter.in.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/experiments/{id}/workbook-rows")
public class ExperimentWorkbookRowsController {
    private final JdbcTemplate jdbc;
    private final AuthorizationService permissions;
    private final ObjectMapper mapper;

    public ExperimentWorkbookRowsController(JdbcTemplate jdbc, AuthorizationService permissions, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.permissions = permissions;
        this.mapper = mapper;
    }

    @GetMapping
    public ApiResponse<JsonNode> read(@PathVariable UUID id, @RequestParam(required = false) String sheet,
            @RequestParam(defaultValue = "0") int row, @RequestParam(defaultValue = "0") int column) {
        var actor = ActorContext.required();
        permissions.require(new PermissionCheck(actor.organizationId(), actor.userId(), "eln.view.view",
                "EXPERIMENT", id, "READ"));
        if (row < 0 || row >= 1_048_576 || column < 0 || column >= 16_384 || (sheet != null && sheet.length() > 200))
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "工作簿读取范围无效");
        var result = jdbc.queryForList("""
                WITH book AS (
                    SELECT v.edit_model_jsonb->'documentSnapshot' AS document
                    FROM rnd.experiment e JOIN rnd.experiment_version v ON v.id=e.current_version_id
                    WHERE e.organization_id=? AND e.id=? AND e.deleted=false
                ), sheet_rows AS (
                    SELECT document->'sheets'->CAST(? AS text)->'cellData' AS cells FROM book
                )
                SELECT jsonb_build_object(
                    'sheets', COALESCE((
                        SELECT jsonb_agg(jsonb_build_object('id', s.id,
                            'name', document->'sheets'->s.id->>'name',
                            'rowCount', document->'sheets'->s.id->'rowCount',
                            'columnCount', document->'sheets'->s.id->'columnCount') ORDER BY s.position)
                        FROM jsonb_array_elements_text(COALESCE(document->'sheetOrder','[]')) WITH ORDINALITY s(id,position)
                    ), '[]'),
                    'rows', COALESCE((
                        SELECT jsonb_object_agg(r.number, (
                            SELECT COALESCE(jsonb_object_agg(c.number, (s.cells->r.number::text->c.number::text) - 'p'), '{}')
                            FROM generate_series(?, ?) c(number)
                            WHERE s.cells->r.number::text->c.number::text IS NOT NULL
                        )) FROM sheet_rows s CROSS JOIN generate_series(?, ?) r(number)
                        WHERE s.cells->r.number::text IS NOT NULL
                    ), '{}'))::text FROM book
                """,
                String.class, actor.organizationId(), id, sheet, column, column + 19, row, row + 49);
        if (result.isEmpty()) throw new ApiException(ApiErrorCode.NOT_FOUND, "实验不存在");
        try {
            return ResponseFactory.success(mapper.readTree(result.getFirst()), RequestIdHolder.currentOrUnknown());
        } catch (java.io.IOException error) {
            throw new IllegalStateException("无法读取实验工作表", error);
        }
    }
}
