package com.jsd.aird.mfg.upload.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.mfg.inventory.application.InventoryService;
import com.jsd.aird.mfg.inventory.application.port.InventoryRepository;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Direction;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Movement;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.ProductOption;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Transaction;
import com.jsd.aird.mfg.upload.application.port.ProductionUploadRepository;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

class ProductionUploadInventoryPostingTest {
    @AfterEach void clearActor() { ActorContext.clear(); }

    @SuppressWarnings("unchecked")
    @Test void missingMaterialCreatesNegativeProductionStockMovement() throws Exception {
        var organization = UUID.randomUUID();
        var uploadId = UUID.randomUUID();
        var productId = UUID.randomUUID();
        ActorContext.set(new Actor(organization, UUID.randomUUID(), "test"));
        var uploads = mock(ProductionUploadRepository.class);
        var inventoryRepository = mock(InventoryRepository.class);
        var inventory = mock(InventoryService.class);
        var jdbc = mock(JdbcTemplate.class);
        var upload = mock(ProductionUploadRepository.UploadView.class);
        var snapshot = new ObjectMapper().readTree("""
                {"sheets":{"s1":{"cellData":{
                  "5":{"1":{"v":"原料编号"},"2":{"v":"配方比例"},"3":{"v":"实际投料量"}},
                  "6":{"2":{"v":"KG"},"3":{"v":"KG"}},
                  "7":{"1":{"v":"UA-275"},"2":{"v":8.660}}
                }}}}
                """);
        when(upload.workbookSnapshot()).thenReturn(snapshot);
        when(upload.originalName()).thenReturn("生产单.xlsx");
        when(uploads.find(organization, uploadId)).thenReturn(Optional.of(upload));
        when(jdbc.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());
        when(inventoryRepository.productOptionsExact(organization, Scope.PRODUCTION, "UA-275"))
                .thenReturn(List.of());
        when(inventory.createProduct(new InventoryService.ProductInput("UA-275", Scope.PRODUCTION, "原材料")))
                .thenReturn(new ProductOption(productId, "PD-001", "UA-275", "原材料", "ACTIVE"));
        var posted = mock(Transaction.class);
        when(posted.id()).thenReturn(UUID.randomUUID());
        when(inventory.move(any(), anyString(), eq(true))).thenReturn(posted);

        new ProductionUploadInventoryPosting(uploads, inventoryRepository, inventory, jdbc).onSubmit(uploadId);

        verify(inventory).move(org.mockito.ArgumentMatchers.argThat((Movement movement) -> {
            assertThat(movement.productId()).isEqualTo(productId);
            assertThat(movement.scope()).isEqualTo(Scope.PRODUCTION);
            assertThat(movement.direction()).isEqualTo(Direction.OUTBOUND);
            assertThat(movement.quantityKg()).isEqualByComparingTo(new BigDecimal("8.660"));
            assertThat(movement.businessId()).isEqualTo(uploadId);
            return true;
        }), anyString(), eq(true));
    }

    @SuppressWarnings("unchecked")
    @Test void existingMaterialUsesItsInventoryProduct() throws Exception {
        var organization = UUID.randomUUID();
        var uploadId = UUID.randomUUID();
        var productId = UUID.randomUUID();
        ActorContext.set(new Actor(organization, UUID.randomUUID(), "test"));
        var uploads = mock(ProductionUploadRepository.class);
        var inventoryRepository = mock(InventoryRepository.class);
        var inventory = mock(InventoryService.class);
        var jdbc = mock(JdbcTemplate.class);
        var upload = mock(ProductionUploadRepository.UploadView.class);
        when(upload.workbookSnapshot()).thenReturn(new ObjectMapper().readTree("""
                {"productionBusiness":{"materialRows":[
                  {"material":"UA-275","batch":"LOT-1","actual":2.5,"theoretical":3.0}
                ]}}
                """));
        when(upload.originalName()).thenReturn("生产单.xlsx");
        when(uploads.find(organization, uploadId)).thenReturn(Optional.of(upload));
        when(jdbc.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());
        when(inventoryRepository.productOptionsExact(organization, Scope.PRODUCTION, "UA-275"))
                .thenReturn(List.of(new ProductOption(productId, "PD-001", "UA-275", "原材料", "ACTIVE")));
        var posted = mock(Transaction.class);
        when(posted.id()).thenReturn(UUID.randomUUID());
        when(inventory.move(any(), anyString(), eq(true))).thenReturn(posted);

        new ProductionUploadInventoryPosting(uploads, inventoryRepository, inventory, jdbc).onSubmit(uploadId);

        verify(inventory, never()).createProduct(any());
        verify(inventory).move(org.mockito.ArgumentMatchers.argThat((Movement movement) ->
                movement.productId().equals(productId)
                        && movement.quantityKg().compareTo(new BigDecimal("3.0")) == 0
                        && "LOT-1".equals(movement.batchNo())), anyString(), eq(true));
    }
}
