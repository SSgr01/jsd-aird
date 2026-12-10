package com.jsd.aird.mfg.inventory.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.mfg.inventory.application.port.InventoryRepository;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.*;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.quality.application.port.QualityDataStore;
import com.jsd.aird.shared.error.*;
import com.jsd.aird.shared.security.*;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class InventoryConsistencyTest {
    private final UUID org=UUID.randomUUID(),user=UUID.randomUUID(),product=UUID.randomUUID(),id=UUID.randomUUID();
    private final InventoryRepository repository=mock(InventoryRepository.class);
    private final AuditLogFacade audit=mock(AuditLogFacade.class);
    private final InventoryService service=new InventoryService(repository,audit,new ObjectMapper().findAndRegisterModules(),mock(QualityDataStore.class));
    @BeforeEach void setup(){ActorContext.set(new Actor(org,user,"test"));}
    @AfterEach void cleanup(){ActorContext.clear();}
    private Balance balance(BigDecimal quantity,BigDecimal threshold){return new Balance(product,"P","Product",null,Scope.RND,quantity,null,threshold,AlertStatus.NORMAL,0,Instant.EPOCH);}

    @Test void creatingAnExistingProductReusesItsId(){
        var existing=new ProductOption(product,"RD-001","Material A","原材料","ACTIVE");
        when(repository.productOptionsExact(org,Scope.RND,"material a")).thenReturn(List.of(existing));
        var result=service.createProduct(new InventoryService.ProductInput(" material a ",Scope.RND,"原材料"));
        assertThat(result.id()).isEqualTo(product);
        verify(repository,never()).createProduct(any(),any(),any(),any(),any());
    }

    @Test void backgroundStockMovementsDoNotInvalidatePolicyButChangedPolicyRejectsStaleEdit(){
        var original=balance(BigDecimal.TEN,BigDecimal.ONE);
        assertThat(balance(BigDecimal.ZERO,BigDecimal.ONE).getPolicyRevision()).isEqualTo(original.getPolicyRevision());
        when(repository.productExists(org,product,Scope.RND)).thenReturn(true);
        when(repository.balance(org,product,Scope.RND)).thenReturn(Optional.of(balance(BigDecimal.TEN,BigDecimal.TEN)));
        assertThatThrownBy(()->service.updatePolicy(product,Scope.RND,new InventoryService.PolicyInput(original.getPolicyRevision(),null,BigDecimal.ZERO)))
                .isInstanceOf(ApiException.class).satisfies(e->assertThat(((ApiException)e).errorCode()).isEqualTo(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT));
        verify(repository).lockBalance(org,product,Scope.RND,user);
        verify(repository,never()).upsertPolicy(any(),any(),any(),any(),any(),any());
        verifyNoInteractions(audit);
    }

    @Test void staleShipmentCannotOverwriteCurrentDetailsAndRevisionSerializesWithoutRecursion(){
        var current=new Shipment(id,"NEW",LocalDate.now(),product,"Product",Scope.RND,BigDecimal.ONE,null,null,"sender",null,"1",BigDecimal.ONE,BigDecimal.ONE,"recipient","123","address",null,null,"new note","PENDING",UUID.randomUUID(),"operator",Instant.EPOCH);
        when(repository.lockShipment(org,id)).thenReturn(Optional.of(current));
        var json=new ObjectMapper().findAndRegisterModules().valueToTree(current);
        assertThat(json.get("revision").asText()).isEqualTo(current.getRevision());
        assertThatThrownBy(()->service.updateShipment(id,new InventoryService.ShipmentUpdateInput("a".repeat(64),"OLD",LocalDate.now(),null,"old sender","old note",null,"recipient","123","address",null,null,null,null)))
                .isInstanceOf(ApiException.class).satisfies(e->assertThat(((ApiException)e).errorCode()).isEqualTo(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT));
        verify(repository).lockShipment(org,id);
        verify(repository,never()).updateShipment(any(),any(),any());
        verifyNoInteractions(audit);
    }

    @Test void pendingShipmentQuantityCanChangeWithoutChangingCustomer(){
        var customer=UUID.randomUUID();
        var current=new Shipment(id,"CH-1",LocalDate.now(),product,"Product",Scope.PRODUCTION,
                BigDecimal.TEN,customer,"Customer","sender","LOT-1","2.5",new BigDecimal("4"),
                BigDecimal.TEN,"recipient","123","address",null,null,null,"PENDING",null,"operator",Instant.EPOCH);
        when(repository.lockShipment(org,id)).thenReturn(Optional.of(current));
        when(repository.shipmentHeader(org,"CH-1")).thenReturn(Optional.of(new ShipmentHeader(
                UUID.randomUUID(),"CH-1",current.businessDate(),null,1,0,BigDecimal.TEN)));
        when(repository.updateShipment(eq(org),eq(id),any())).thenReturn(1);
        when(repository.findShipment(org,id)).thenReturn(Optional.of(current));

        service.updateShipment(id,new InventoryService.ShipmentUpdateInput(current.getRevision(),"CH-1",
                current.businessDate(),customer,"sender",null,"LOT-1","recipient","123","address",
                null,null,null,null,"A-01","3",new BigDecimal("5")));

        var updated=ArgumentCaptor.forClass(Shipment.class);
        verify(repository).updateShipment(eq(org),eq(id),updated.capture());
        assertThat(updated.getValue().quantityKg()).isEqualByComparingTo("15");
        assertThat(updated.getValue().totalQuantityKg()).isEqualByComparingTo("15");
        assertThat(updated.getValue().specification()).isEqualTo("3");
        assertThat(updated.getValue().packageQuantity()).isEqualByComparingTo("5");
        assertThat(updated.getValue().customerId()).isEqualTo(customer);
    }

    @Test void pendingShipmentCustomerCannotChange(){
        var customer=UUID.randomUUID();
        var current=new Shipment(id,"CH-1",LocalDate.now(),product,"Product",Scope.PRODUCTION,
                BigDecimal.TEN,customer,"Customer","sender","LOT-1","2.5",new BigDecimal("4"),
                BigDecimal.TEN,"recipient","123","address",null,null,null,"PENDING",null,"operator",Instant.EPOCH);
        when(repository.lockShipment(org,id)).thenReturn(Optional.of(current));

        assertThatThrownBy(()->service.updateShipment(id,new InventoryService.ShipmentUpdateInput(
                current.getRevision(),"CH-1",current.businessDate(),UUID.randomUUID(),"sender",null,
                "LOT-1","recipient","123","address",null,null,null,null,"A-01","3",new BigDecimal("5"))))
                .isInstanceOf(ApiException.class)
                .satisfies(error->assertThat(((ApiException)error).errorCode()).isEqualTo(ApiErrorCode.VALIDATION_ERROR));
        verify(repository,never()).updateShipment(any(),any(),any());
    }

    @Test void shipmentCanBeCreatedWithoutRecipientDetails(){
        var customer=UUID.randomUUID();
        var date=LocalDate.now();
        when(repository.shipmentHeader(org,"CH-1")).thenReturn(Optional.of(new ShipmentHeader(
                UUID.randomUUID(),"CH-1",date,null,0,0,BigDecimal.ZERO)));
        when(repository.productExists(org,product,Scope.PRODUCTION)).thenReturn(true);
        when(repository.activeCustomerName(customer)).thenReturn(Optional.of("Customer"));
        when(repository.findShipment(eq(org),any())).thenReturn(Optional.of(new Shipment(
                id,"CH-1",date,product,"Product",Scope.PRODUCTION,BigDecimal.TEN,customer,"Customer",
                "sender","LOT-1","2.5",new BigDecimal("4"),BigDecimal.TEN,
                null,null,null,null,null,null,"PENDING",null,"operator",Instant.EPOCH)));

        service.createShipment(new InventoryService.ShipmentInput("CH-1",date,product,Scope.PRODUCTION,
                new BigDecimal("4"),customer,"sender",null,null,"LOT-1","2.5",
                null,null,null,null,null,"PENDING","A-01"),null);

        var inserted=ArgumentCaptor.forClass(Shipment.class);
        verify(repository).insertShipment(eq(org),inserted.capture(),eq(user));
        assertThat(inserted.getValue().recipientName()).isNull();
        assertThat(inserted.getValue().recipientPhone()).isNull();
        assertThat(inserted.getValue().shippingAddress()).isNull();
        verify(repository,never()).upsertRecipientPreference(any(),any(),any(),any());
    }

    @Test void shipmentCanBeUpdatedWithoutRecipientDetails(){
        var customer=UUID.randomUUID();
        var current=new Shipment(id,"CH-1",LocalDate.now(),product,"Product",Scope.PRODUCTION,
                BigDecimal.TEN,customer,"Customer","sender","LOT-1","2.5",new BigDecimal("4"),
                BigDecimal.TEN,"recipient","123","address",null,null,null,"PENDING",null,"operator",Instant.EPOCH);
        when(repository.lockShipment(org,id)).thenReturn(Optional.of(current));
        when(repository.shipmentHeader(org,"CH-1")).thenReturn(Optional.of(new ShipmentHeader(
                UUID.randomUUID(),"CH-1",current.businessDate(),null,1,0,BigDecimal.TEN)));
        when(repository.updateShipment(eq(org),eq(id),any())).thenReturn(1);
        when(repository.findShipment(org,id)).thenReturn(Optional.of(current));

        service.updateShipment(id,new InventoryService.ShipmentUpdateInput(current.getRevision(),"CH-1",
                current.businessDate(),customer,"sender",null,"LOT-1",null,null,null,
                null,null,null,null,"A-01","2.5",new BigDecimal("4")));

        var updated=ArgumentCaptor.forClass(Shipment.class);
        verify(repository).updateShipment(eq(org),eq(id),updated.capture());
        assertThat(updated.getValue().recipientName()).isNull();
        assertThat(updated.getValue().recipientPhone()).isNull();
        assertThat(updated.getValue().shippingAddress()).isNull();
        verify(repository,never()).upsertRecipientPreference(any(),any(),any(),any());
    }

    @Test void completedShipmentDetailCannotBeDeleted(){
        var completed=new Shipment(id,"CH-1",LocalDate.now(),product,"Product",Scope.PRODUCTION,
                BigDecimal.ONE,null,null,"sender",null,"1",BigDecimal.ONE,BigDecimal.ONE,
                "recipient","123","address",null,null,null,"COMPLETED",UUID.randomUUID(),"operator",Instant.EPOCH);
        when(repository.lockShipment(org,id)).thenReturn(Optional.of(completed));

        assertThatThrownBy(()->service.deleteShipmentDetails("CH-1",List.of(id)))
                .isInstanceOf(ApiException.class)
                .satisfies(error->assertThat(((ApiException)error).errorCode()).isEqualTo(ApiErrorCode.VALIDATION_ERROR));
        verify(repository,never()).deletePendingShipment(any(),any());
        verifyNoInteractions(audit);
    }

    @Test void shipmentHeaderWithCompletedDetailCannotBeDeleted(){
        when(repository.shipmentHeader(org,"CH-1")).thenReturn(Optional.of(new ShipmentHeader(
                id,"CH-1",LocalDate.now(),null,2,1,BigDecimal.TWO)));

        assertThatThrownBy(()->service.deleteShipmentHeader("CH-1"))
                .isInstanceOf(ApiException.class)
                .satisfies(error->assertThat(((ApiException)error).errorCode()).isEqualTo(ApiErrorCode.VALIDATION_ERROR));
        verify(repository,never()).deletePendingShipmentDetailsByHeader(any(),any());
        verify(repository,never()).deleteShipmentHeader(any(),any());
        verifyNoInteractions(audit);
    }

    @Test void outboundUsesOnlyTheSelectedBatchAndLocation(){
        when(repository.productExists(org,product,Scope.RND)).thenReturn(true);
        when(repository.lockBalance(org,product,Scope.RND,user)).thenReturn(BigDecimal.TEN);
        when(repository.availableLots(org,product,Scope.RND,"LOT-1","A-01"))
                .thenReturn(List.of(new LotAllocation("LOT-1","A-01",BigDecimal.TEN)));
        when(repository.lockLot(org,product,Scope.RND,"LOT-1","A-01","KG")).thenReturn(BigDecimal.TEN);
        when(repository.findTransaction(eq(org),any(UUID.class))).thenAnswer(invocation->Optional.of(new Transaction(
                invocation.getArgument(1),product,"P","Product","成品",Scope.RND,Direction.OUTBOUND,
                "SHIPMENT",new BigDecimal("3"),BigDecimal.TEN,new BigDecimal("7"),LocalDate.now(),
                "D-1","MANUAL",null,null,null,user,null,Instant.now(),false,"LOT-1","A-01",
                new BigDecimal("3"),"KG")));
        service.move(new Movement(product,Scope.RND,Direction.OUTBOUND,"SHIPMENT",new BigDecimal("3"),
                LocalDate.now(),"D-1","MANUAL",null,null,null,"LOT-1","A-01",new BigDecimal("3"),"KG"),"key-1");
        verify(repository).updateLot(org,product,Scope.RND,"LOT-1","A-01",new BigDecimal("7"));
        verify(repository).insertAllocation(any(UUID.class),eq(org),eq(product),eq(Scope.RND),
                eq(new LotAllocation("LOT-1","A-01",new BigDecimal("3"))));
        verify(repository,never()).availableLots(org,product,Scope.RND,"","");
    }

    @Test void editingManualLocationMovesTheAllocatedStock(){
        for(var direction:List.of(Direction.INBOUND,Direction.OUTBOUND)){
            reset(repository);
            var quantity=new BigDecimal("3");
            var original=new Transaction(id,product,"P","Product","成品",Scope.RND,direction,
                    "ADJUST",quantity,BigDecimal.ZERO,quantity,LocalDate.now(),"D-1",
                    "MANUAL",null,null,"note",user,"operator",Instant.now(),false,"LOT-1","A-01",quantity,"KG");
            when(repository.findTransaction(org,id)).thenReturn(Optional.of(original));
            when(repository.allocations(id)).thenReturn(List.of(new LotAllocation("LOT-1","A-01",quantity)));
            when(repository.lockLot(org,product,Scope.RND,"LOT-1","A-01","KG")).thenReturn(new BigDecimal("10"));
            when(repository.lockLot(org,product,Scope.RND,"LOT-1","B-02","KG")).thenReturn(new BigDecimal("4"));
            when(repository.lockBalance(org,product,Scope.RND,user)).thenReturn(new BigDecimal("20"));

            service.updateTransaction(id,new InventoryService.TransactionUpdateInput(original.getRevision(),
                    original.businessDate(),original.documentNo(),original.reason(),original.note(),original.actorName(),"B-02"));

            var delta=direction==Direction.INBOUND?quantity:quantity.negate();
            verify(repository).updateLot(org,product,Scope.RND,"LOT-1","A-01",new BigDecimal("10").subtract(delta));
            verify(repository).updateLot(org,product,Scope.RND,"LOT-1","B-02",new BigDecimal("4").add(delta));
            verify(repository).replaceManualTransaction(eq(org),eq(original),eq(direction),eq(quantity),eq(quantity),eq("KG"),eq("LOT-1"),eq("B-02"),any(),any(),any(),any(),any());
        }
    }

    @Test void editingManualDirectionAndQuantityRecalculatesBalances(){
        var original=new Transaction(id,product,"P","Product","成品",Scope.RND,Direction.INBOUND,
                "ADJUST",new BigDecimal("3"),BigDecimal.ZERO,new BigDecimal("3"),LocalDate.now(),"D-1",
                "MANUAL",null,null,null,user,"operator",Instant.now(),false,"LOT-1","A-01",new BigDecimal("3"),"KG");
        when(repository.findTransaction(org,id)).thenReturn(Optional.of(original));
        when(repository.allocations(id)).thenReturn(List.of(new LotAllocation("LOT-1","A-01",new BigDecimal("3"))));
        when(repository.lockBalance(org,product,Scope.RND,user)).thenReturn(new BigDecimal("10"));
        when(repository.lockLot(org,product,Scope.RND,"LOT-1","A-01","KG")).thenReturn(new BigDecimal("5"));
        when(repository.lockLot(org,product,Scope.RND,"LOT-2","B-02","G")).thenReturn(new BigDecimal("8"));

        service.updateTransaction(id,new InventoryService.TransactionUpdateInput(original.getRevision(),
                original.businessDate(),original.documentNo(),"ADJUST",null,"operator","B-02",
                Direction.OUTBOUND,"LOT-2",new BigDecimal("2000"),"G"));

        verify(repository).updateLot(org,product,Scope.RND,"LOT-1","A-01",new BigDecimal("2"));
        verify(repository).updateLot(eq(org),eq(product),eq(Scope.RND),eq("LOT-2"),eq("B-02"),
                argThat(value->value.compareTo(new BigDecimal("6"))==0));
        verify(repository).updateBalance(eq(org),eq(product),eq(Scope.RND),
                argThat(value->value.compareTo(new BigDecimal("5"))==0));
        verify(repository).replaceManualTransaction(eq(org),eq(original),eq(Direction.OUTBOUND),
                eq(new BigDecimal("2.000")),eq(new BigDecimal("2000")),eq("G"),eq("LOT-2"),eq("B-02"),
                any(),any(),any(),any(),any());
    }

    @Test void outboundWithoutBatchAndLocationIsRejected(){
        when(repository.productExists(org,product,Scope.RND)).thenReturn(true);
        var movement=new Movement(product,Scope.RND,Direction.OUTBOUND,"SHIPMENT",BigDecimal.ONE,
                LocalDate.now(),"D-2","MANUAL",null,null,null);
        assertThatThrownBy(()->service.move(movement,"key-2"))
                .isInstanceOf(ApiException.class)
                .satisfies(error->assertThat(((ApiException)error).errorCode()).isEqualTo(ApiErrorCode.VALIDATION_ERROR));
        verify(repository,never()).insertTransaction(any(),any(),any());
    }

    @Test void manualOutboundCanCreateNegativeBalanceForSelectedLot(){
        when(repository.productExists(org,product,Scope.RND)).thenReturn(true);
        when(repository.lockBalance(org,product,Scope.RND,user)).thenReturn(BigDecimal.ONE);
        when(repository.lockLot(org,product,Scope.RND,"LOT-2","A-02","KG")).thenReturn(BigDecimal.ZERO);
        when(repository.findTransaction(eq(org),any(UUID.class))).thenAnswer(invocation->Optional.of(new Transaction(
                invocation.getArgument(1),product,"P","Product","成品",Scope.RND,Direction.OUTBOUND,
                "STOCKTAKE",new BigDecimal("3"),BigDecimal.ONE,new BigDecimal("-2"),LocalDate.now(),
                "D-NEG","MANUAL",null,null,null,user,null,Instant.now(),false,"LOT-2","A-02",
                new BigDecimal("3"),"KG")));
        service.move(new Movement(product,Scope.RND,Direction.OUTBOUND,"STOCKTAKE",new BigDecimal("3"),
                LocalDate.now(),"D-NEG","MANUAL",null,null,null,"LOT-2","A-02",new BigDecimal("3"),"KG"),"key-negative");
        verify(repository).updateLot(org,product,Scope.RND,"LOT-2","A-02",new BigDecimal("-3"));
        verify(repository).updateBalance(org,product,Scope.RND,new BigDecimal("-2"));
        verify(repository,never()).availableLots(any(),any(),any(),any(),any());
    }

    @Test void manualMovementWithoutLocationUsesInternalPlaceholder(){
        when(repository.productExists(org,product,Scope.RND)).thenReturn(true);
        when(repository.lockBalance(org,product,Scope.RND,user)).thenReturn(BigDecimal.ZERO);
        when(repository.lockLot(org,product,Scope.RND,"LOT-3","UNASSIGNED","KG")).thenReturn(BigDecimal.ZERO);
        when(repository.findTransaction(eq(org),any(UUID.class))).thenAnswer(invocation->Optional.of(new Transaction(
                invocation.getArgument(1),product,"P","Product","成品",Scope.RND,Direction.INBOUND,
                "STOCKTAKE",BigDecimal.ONE,BigDecimal.ZERO,BigDecimal.ONE,LocalDate.now(),
                "D-NO-LOCATION","MANUAL",null,null,null,user,null,Instant.now(),false,"LOT-3","UNASSIGNED",
                BigDecimal.ONE,"KG")));
        service.move(new Movement(product,Scope.RND,Direction.INBOUND,"STOCKTAKE",BigDecimal.ONE,
                LocalDate.now(),"D-NO-LOCATION","MANUAL",null,null,null,"LOT-3","",BigDecimal.ONE,"KG"),"key-no-location");
        verify(repository).updateLot(org,product,Scope.RND,"LOT-3","UNASSIGNED",BigDecimal.ONE);
        verify(repository).insertAllocation(any(UUID.class),eq(org),eq(product),eq(Scope.RND),
                eq(new LotAllocation("LOT-3","UNASSIGNED",BigDecimal.ONE)));
    }

    @Test void sourceUnitMustMatchAccountingQuantity(){
        when(repository.productExists(org,product,Scope.RND)).thenReturn(true);
        var movement=new Movement(product,Scope.RND,Direction.INBOUND,"OPENING_BALANCE",BigDecimal.ONE,
                LocalDate.now(),"D-3","MANUAL",null,null,null,"LOT-1","A-01",new BigDecimal("500"),"G");
        assertThatThrownBy(()->service.move(movement,"key-3"))
                .isInstanceOf(ApiException.class)
                .satisfies(error->assertThat(((ApiException)error).errorCode()).isEqualTo(ApiErrorCode.VALIDATION_ERROR));
        verify(repository,never()).insertTransaction(any(),any(),any());
    }
}
