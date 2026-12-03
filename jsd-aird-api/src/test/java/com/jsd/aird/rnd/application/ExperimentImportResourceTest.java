package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.*;
import com.jsd.aird.rnd.application.port.ExperimentImportRepository;
import com.jsd.aird.rnd.domain.ExperimentModels.*;
import com.jsd.aird.shared.security.*;
import com.jsd.aird.tpl.api.OfficeStructureParser;
import com.jsd.aird.tpl.api.TemplateFormat;
import java.io.ByteArrayInputStream;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.test.util.ReflectionTestUtils;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class ExperimentImportResourceTest {
    private final UUID org=UUID.randomUUID(),user=UUID.randomUUID(),job=UUID.randomUUID(),file=UUID.randomUUID();
    private final AtomicBoolean committing=new AtomicBoolean();
    private final ExperimentImportRepository imports=mock(ExperimentImportRepository.class);
    private final ExperimentService experiments=mock(ExperimentService.class);
    private final OpsAsyncFacade asyncJobs=mock(OpsAsyncFacade.class);
    private final TemplateOfficeNormalizationFacade normalizer=mock(TemplateOfficeNormalizationFacade.class, CALLS_REAL_METHODS);
    private final OfficeStructureParser parser=mock(OfficeStructureParser.class);
    private ExperimentImportService service;
    private final Actor actor=new Actor(org,user,"capacity-test");
    @BeforeEach void setup(){
        var json=new ObjectMapper();var files=mock(FileStorageFacade.class);
        when(parser.format()).thenReturn(TemplateFormat.DOCX);
        when(parser.parse(any())).thenAnswer(call->{assertThat(committing.get()).isFalse();return new OfficeStructureParser.ParseResult(json.createObjectNode(),json.createObjectNode().put("id","isolated"),List.of());});
        when(files.open(org,file)).thenReturn(new FileStorageFacade.StoredFile(file,"fixture.docx","application/octet-stream",1,"hash",new ByteArrayInputStream(new byte[]{1})));
        when(imports.isParsing(org,job)).thenReturn(true);
        when(imports.find(org,job)).thenReturn(Optional.empty());
        var summary=mock(Summary.class);when(summary.id()).thenReturn(UUID.randomUUID());
        when(experiments.create(any())).thenAnswer(call->{assertThat(committing.get()).isTrue();return summary;});
        var detail=mock(Detail.class);when(detail.currentVersionId()).thenReturn(UUID.randomUUID());when(experiments.detail(summary.id())).thenReturn(detail);
        doAnswer(call->{assertThat(committing.get()).as("progress must not compete with the commit lease lock").isFalse();return null;})
                .when(asyncJobs).updateProgress(any(),any(),anyInt(),any());
        service=new ExperimentImportService(imports,experiments,files,List.of(parser),List.of(),mock(com.jsd.aird.kb.api.DocumentParser.class),json,asyncJobs,normalizer,mock(com.jsd.aird.tpl.api.TemplateOfficeFacade.class));
        var manager=mock(PlatformTransactionManager.class);
        when(manager.getTransaction(any())).thenAnswer(call->{committing.set(true);return new SimpleTransactionStatus();});
        doAnswer(call->{committing.set(false);return null;}).when(manager).commit(any());
        doAnswer(call->{committing.set(false);return null;}).when(manager).rollback(any());
        service.configureTransactions(manager);ActorContext.set(actor);
        com.jsd.aird.iam.api.AuthorizationService authorization=check->{assertThat(committing.get()).isTrue();assertThat(com.jsd.aird.iam.application.IamPermissionCatalog.definitions().stream().anyMatch(permission->permission.code().equals(check.permissionCode()))).isTrue();return new com.jsd.aird.iam.api.PermissionDecision(true,check.permissionCode(),"ALLOW","ALL","TEST");};
        ReflectionTestUtils.setField(service,"authorization",authorization);
    }
    @AfterEach void clear(){ActorContext.clear();}
    private ExperimentImportService.Command command(){return new ExperimentImportService.Command(file,"fixture.docx","hash",TemplateFormat.DOCX,null,null,null,null,null,LocalDate.now(),"ALL");}
    @Test void preparationDoesNotOwnTheCommitTransaction(){
        assertThat(service.processQueued(job,command(),actor,"import-key")).isNotNull();assertThat(committing.get()).isFalse();
        verify(asyncJobs).updateProgress(org,"import-key",95,"PERSISTING_RESULT");
        verify(imports).complete(eq(job),any(),any());
    }
    @Test void cancellationImmediatelyBeforeCommitDoesNotCreateAnExperiment(){
        when(imports.isParsing(org,job)).thenReturn(true,true,false);
        assertThat(service.processQueued(job,command(),actor)).isNull();verify(experiments,never()).create(any());verify(imports,never()).complete(any(),any(),any());
    }

    @Test void contentOnlyCreatesDraftFromDocConversionThatDidNotPassFidelityChecks() {
        var command = new ExperimentImportService.Command(file, "fixture.doc", "hash", TemplateFormat.DOCX,
                null, null, null, null, null, LocalDate.now(), "ALL", false,
                "CONTENT_ONLY", "旧版 Word 实验", "测试人");
        when(normalizer.normalizeOfficeFileForPreview(eq("fixture.doc"), anyString(), any()))
                .thenReturn(new TemplateOfficeNormalizationFacade.NormalizedOfficeFile("fixture.doc", "fixture.docx",
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "DOC", "DOCX",
                        new byte[]{2}, "DEGRADED", "转换后正文覆盖不足"));

        assertThat(service.processQueued(job, command, actor)).isNotNull();
        verify(normalizer, never()).normalizeOfficeFile(anyString(), anyString(), any());
        verify(imports).complete(eq(job), any(), any());
    }

    @Test void contentOnlyCreatesDraftFromXlsConversionThatDidNotPassFidelityChecks() {
        when(parser.format()).thenReturn(TemplateFormat.XLSX);
        when(parser.parseExperimentWorkbook(any(), eq(org), eq(file))).thenCallRealMethod();
        var command = new ExperimentImportService.Command(file, "fixture.xls", "hash", TemplateFormat.XLS,
                null, null, null, null, null, LocalDate.now(), "ALL", false,
                "CONTENT_ONLY", "旧版 Excel 实验", "测试人");
        when(normalizer.normalizeOfficeFile(eq("fixture.xls"), eq("application/vnd.ms-excel"), any()))
                .thenReturn(new TemplateOfficeNormalizationFacade.NormalizedOfficeFile("fixture.xls", "fixture.xlsx",
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "XLS", "XLSX",
                        new byte[]{2}, "DEGRADED", "转换后单元格样式丢失"));

        assertThat(service.processQueued(job, command, actor)).isNotNull();
        verify(parser).parse(any());
        verify(imports).complete(eq(job), any(), any());
    }
}
