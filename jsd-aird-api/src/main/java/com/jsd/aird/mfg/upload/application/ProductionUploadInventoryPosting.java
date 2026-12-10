package com.jsd.aird.mfg.upload.application;

import com.jsd.aird.mfg.inventory.application.InventoryService;
import com.jsd.aird.mfg.inventory.application.port.InventoryRepository;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Direction;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Movement;
import com.jsd.aird.mfg.inventory.application.InventoryService.ProductInput;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope;
import com.jsd.aird.mfg.upload.application.port.ProductionUploadRepository;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.review.WorkspaceReviewLifecycle;
import com.jsd.aird.shared.security.ActorContext;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class ProductionUploadInventoryPosting implements WorkspaceReviewLifecycle {
    private static final String BUSINESS_TYPE = "PRODUCTION_UPLOAD";
    private final ProductionUploadRepository uploads;
    private final InventoryRepository inventoryRepository;
    private final InventoryService inventory;
    private final JdbcTemplate jdbc;

    public ProductionUploadInventoryPosting(ProductionUploadRepository uploads,
                                            InventoryRepository inventoryRepository,
                                            InventoryService inventory, JdbcTemplate jdbc) {
        this.uploads = uploads;
        this.inventoryRepository = inventoryRepository;
        this.inventory = inventory;
        this.jdbc = jdbc;
    }

    @Override public String resourceType() { return "PRODUCTION_UPLOAD"; }

    @Override
    public void onSubmit(UUID resourceId) {
        var actor = ActorContext.required();
        if (!activeTransactions(actor.organizationId(), resourceId).isEmpty())
            throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "该生产单已有未冲回的库存扣减");
        var upload = uploads.find(actor.organizationId(), resourceId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "生产单不存在"));
        var materials = ProductionMaterialReader.read(upload.workbookSnapshot());
        if (materials.isEmpty())
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "生产单未读取到原料及投料量，无法提交审核");
        for (var material : materials) {
            var name = material.name().trim();
            jdbc.query("SELECT pg_advisory_xact_lock(hashtext(?))", (rs, row) -> true,
                    actor.organizationId() + ":PRODUCTION:" + name.toLowerCase(java.util.Locale.ROOT));
            var matches = inventoryRepository.productOptionsExact(actor.organizationId(), Scope.PRODUCTION, name);
            if (matches.size() > 1)
                throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "生产库存中有多个同名原料：" + name);
            var product = matches.isEmpty()
                    ? inventory.createProduct(new ProductInput(name, Scope.PRODUCTION, "原材料"))
                    : matches.getFirst();
            var documentNo = "PS-" + UUID.randomUUID();
            var posted = inventory.move(new Movement(product.id(), Scope.PRODUCTION, Direction.OUTBOUND,
                    "生产单投料", material.quantityKg(), LocalDate.now(), documentNo,
                    BUSINESS_TYPE, resourceId, "生产单=" + upload.originalName() + "；原料=" + name,
                    null, material.batch().isBlank() ? "LEGACY" : material.batch(),
                    "UNASSIGNED", material.quantityKg(), "KG"),
                    "production-upload:" + resourceId + ":" + material.key() + ":" + documentNo, true);
            jdbc.update("INSERT INTO mfg.production_return_slip_line(upload_id,line_key,planned_transaction_id) "
                    + "VALUES (?,?,?) ON CONFLICT (upload_id,line_key) DO UPDATE "
                    + "SET planned_transaction_id=excluded.planned_transaction_id",
                    resourceId, material.key(), posted.id());
        }
    }

    @Override
    public void onReject(UUID resourceId) {
        var actor = ActorContext.required();
        for (var id : activeTransactions(actor.organizationId(), resourceId)) {
            var transaction = inventory.transaction(id);
            inventory.reverse(id, "生产单审核驳回，冲回投料库存",
                    "production-upload:reject:" + id, transaction.getRevision());
        }
        jdbc.update("DELETE FROM mfg.production_return_slip_line WHERE upload_id=?", resourceId);
    }

    private List<UUID> activeTransactions(UUID organizationId, UUID uploadId) {
        return jdbc.query("SELECT t.id FROM mfg.inventory_transaction t WHERE t.organization_id=? "
                        + "AND t.business_type=? AND t.business_id=? AND t.direction='OUTBOUND' "
                        + "AND NOT EXISTS (SELECT 1 FROM mfg.inventory_transaction r WHERE r.reversal_of=t.id) "
                        + "ORDER BY t.created_at,t.id",
                (rs, row) -> rs.getObject(1, UUID.class), organizationId, BUSINESS_TYPE, uploadId);
    }
}
