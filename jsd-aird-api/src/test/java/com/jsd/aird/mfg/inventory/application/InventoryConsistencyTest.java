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
