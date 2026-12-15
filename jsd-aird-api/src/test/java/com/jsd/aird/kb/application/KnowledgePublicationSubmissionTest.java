package com.jsd.aird.kb.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.sql.Connection;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import javax.sql.DataSource;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.core.api.ProjectResourceFacade;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.kb.application.port.KnowledgeGovernanceRepository;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.review.WorkspaceReviewService;
import com.jsd.aird.shared.security.ActorContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

class KnowledgePublicationSubmissionTest {
    private final UUID organizationId = ActorContext.developmentDefault().organizationId();
    private final UUID documentId = UUID.randomUUID();
    private final UUID versionId = UUID.randomUUID();
    private final UUID revisionId = UUID.randomUUID();
    private final UUID fileId = UUID.randomUUID();
    private final int lockVersion = 4;
    private final KnowledgeGovernanceRepository governance = mock(KnowledgeGovernanceRepository.class);
    private final KnowledgeRepository repository = mock(KnowledgeRepository.class);
    private final KnowledgeService knowledge = mock(KnowledgeService.class);
    private final FileStorageFacade storage = mock(FileStorageFacade.class);
    private final OpsAsyncFacade async = mock(OpsAsyncFacade.class);
    private final AuditLogFacade audit = mock(AuditLogFacade.class);
    private final WorkspaceReviewService reviews = mock(WorkspaceReviewService.class);
    private final AuthorizationService authorization = mock(AuthorizationService.class);
    private final StructuredDocumentCodec documents = mock(StructuredDocumentCodec.class);
    private final DataSource source = mock(DataSource.class);
    private final Connection connection = mock(Connection.class);
    private final List<Boolean> approvalTransactions = new ArrayList<>();
    private final List<Boolean> permissionTransactions = new ArrayList<>();
    private DataSourceTransactionManager transactions;
    private KnowledgeGovernanceService service;

    @BeforeEach
    void setUp() throws Exception {
        ActorContext.set(ActorContext.developmentDefault());
        when(connection.getAutoCommit()).thenReturn(true);
        when(source.getConnection()).thenReturn(connection);
        transactions = new DataSourceTransactionManager(source);
        var mapper = new ObjectMapper();
        var confirmedDocument = mapper.createObjectNode().put("type", "doc");
        var parseRun = mock(KnowledgeGovernanceRepository.ParseRunRow.class);
        when(parseRun.status()).thenReturn("SUCCEEDED");
        var revision = new KnowledgeGovernanceRepository.ReviewRevisionView(
                revisionId, UUID.randomUUID(), 1, lockVersion, null, confirmedDocument,
                List.of(), "DRAFT", null, Instant.now());
        var review = new KnowledgeGovernanceRepository.ReviewView(
                documentId, "Formula document", "EXTERNAL", UUID.randomUUID(), "Chemistry", "ACTIVE",
                versionId, 1, fileId, "source.pdf", "application/pdf", 1,
                "READY", "DRAFT", mapper.createObjectNode(), parseRun, List.of(), revision, List.of(), List.of());
        when(governance.review(organizationId, documentId, versionId)).thenAnswer(call -> {
            assertOutsideTransaction();
            return Optional.of(review);
        });
        when(documents.project(confirmedDocument, List.of())).thenAnswer(call -> {
            assertOutsideTransaction();
            return new StructuredDocumentCodec.Projection("H₂O", List.of());
        });
        when(governance.largeTableRows(organizationId, revisionId)).thenAnswer(call -> {
            assertOutsideTransaction();
            return List.of();
        });
        var version = mock(KnowledgeRepository.VersionRow.class);
        when(version.fileObjectId()).thenReturn(fileId);
        when(repository.findVersion(organizationId, versionId)).thenReturn(Optional.of(version));
        when(storage.open(organizationId, fileId)).thenAnswer(call -> {
            assertOutsideTransaction();
            return new FileStorageFacade.StoredFile(fileId, "source.pdf", "application/pdf", 1,
                    "hash", new ByteArrayInputStream(new byte[]{1}));
        });
        when(governance.reservePublication(organizationId, documentId, versionId, revisionId,
                lockVersion, null, "H₂O")).thenAnswer(call -> {
            assertInsideTransaction();
            return true;
        });
        doAnswer(call -> {
            assertInsideTransaction();
            return null;
        }).when(knowledge).markIndexStale(organizationId, documentId, versionId, revisionId);
        when(knowledge.autoIndexModel()).thenReturn(new KnowledgeService.IndexModel("test-model", 2560));
        when(async.enqueue(eq(organizationId), eq("KB_BUILD_KNOWLEDGE_INDEX"), any(), anyString(), eq(50)))
                .thenAnswer(call -> {
                    assertInsideTransaction();
                    return UUID.randomUUID();
                });
        doAnswer(call -> {
            assertInsideTransaction();
            return null;
        }).when(audit).append(eq(organizationId), any(), eq("KB_PUBLICATION_INDEX_QUEUED"),
                eq("KB_DOCUMENT"), eq(documentId), any());
        doAnswer(call -> {
            approvalTransactions.add(TransactionSynchronizationManager.isActualTransactionActive());
            return null;
        }).when(reviews).requireApproved("KNOWLEDGE_VERSION", versionId);
        doAnswer(call -> {
            permissionTransactions.add(TransactionSynchronizationManager.isActualTransactionActive());
            return null;
        }).when(authorization).require(any());
        var target = new KnowledgeGovernanceService(governance, repository, knowledge, storage, async,
                audit, mapper, documents, mock(SystemParsingPolicy.class), transactions,
                mock(ProjectResourceFacade.class), authorization, reviews);
        var factory = new ProxyFactory(target);
        factory.setProxyTargetClass(true);
        factory.addAdvice(new TransactionInterceptor(transactions, new AnnotationTransactionAttributeSource()));
        service = (KnowledgeGovernanceService) factory.getProxy();
    }

    @AfterEach
    void clearActor() {
        ActorContext.clear();
    }

    @Test
    void preparesEvidenceAndSourceOutsideTheAtomicSubmissionTransaction() throws Exception {
        var result = publish();

        assertThat(result.status()).isEqualTo("BUILDING");
        assertThat(approvalTransactions).containsExactly(false, true);
        assertThat(permissionTransactions).containsExactly(false, true);
        verify(connection).commit();
        verify(connection, never()).rollback();
        assertOutsideTransaction();
    }

    @Test
    void rollsBackTheSubmissionWhenEnqueueFails() throws Exception {
        doThrow(new IllegalStateException("queue failed")).when(async)
                .enqueue(eq(organizationId), eq("KB_BUILD_KNOWLEDGE_INDEX"), any(), anyString(), eq(50));

        assertThatThrownBy(this::publish).isInstanceOf(IllegalStateException.class).hasMessage("queue failed");

        verify(connection).rollback();
        verify(connection, never()).commit();
        verifyNoInteractions(audit);
        assertOutsideTransaction();
    }

    @Test
    void rejectsAReviewChangedDuringPreparationWithoutEnqueueing() throws Exception {
        doReturn(false).when(governance).reservePublication(organizationId, documentId, versionId, revisionId,
                lockVersion, null, "H₂O");

        assertThatThrownBy(this::publish).isInstanceOf(ApiException.class).hasMessageContaining("内容已被其他用户修改");

        verifyNoInteractions(async, audit);
        verify(knowledge, never()).markIndexStale(any(), any(), any(), any());
        verify(connection).rollback();
        assertOutsideTransaction();
    }

    @Test
    void rechecksApprovalBeforeReservingThePublication() throws Exception {
        var revoked = new ApiException(ApiErrorCode.OPERATION_FORBIDDEN, "approval changed");
        doAnswer(call -> {
            if (TransactionSynchronizationManager.isActualTransactionActive()) throw revoked;
            return null;
        }).when(reviews).requireApproved("KNOWLEDGE_VERSION", versionId);

        assertThatThrownBy(this::publish).isSameAs(revoked);

        verify(governance, never()).reservePublication(organizationId, documentId, versionId, revisionId,
                lockVersion, null, "H₂O");
        verifyNoInteractions(async, audit);
        verify(connection).rollback();
        assertOutsideTransaction();
    }

    @Test
    void rechecksAiPermissionBeforeReservingThePublication() throws Exception {
        var revoked = new ApiException(ApiErrorCode.OPERATION_FORBIDDEN, "permission changed");
        doAnswer(call -> {
            if (TransactionSynchronizationManager.isActualTransactionActive()) throw revoked;
            return null;
        }).when(authorization).require(any());

        assertThatThrownBy(this::publish).isSameAs(revoked);

        verify(governance, never()).reservePublication(organizationId, documentId, versionId, revisionId,
                lockVersion, null, "H₂O");
        verifyNoInteractions(async, audit);
        verify(connection).rollback();
        assertOutsideTransaction();
    }

    @Test
    void suspendsAnEnclosingTransactionDuringEvidencePreparation() throws Exception {
        var submissionConnection = mock(Connection.class);
        when(submissionConnection.getAutoCommit()).thenReturn(true);
        when(source.getConnection()).thenReturn(connection, submissionConnection);

        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            assertThat(publish().status()).isEqualTo("BUILDING");
            assertInsideTransaction();
        });

        verify(connection).commit();
        verify(submissionConnection).commit();
        assertOutsideTransaction();
    }

    private KnowledgeGovernanceService.IndexBuildView publish() {
        return service.publish(documentId, versionId, revisionId, lockVersion, null, true);
    }

    private void assertOutsideTransaction() {
        assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
        assertThat(TransactionSynchronizationManager.hasResource(source)).isFalse();
    }

    private void assertInsideTransaction() {
        assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
        assertThat(TransactionSynchronizationManager.hasResource(source)).isTrue();
    }
}
