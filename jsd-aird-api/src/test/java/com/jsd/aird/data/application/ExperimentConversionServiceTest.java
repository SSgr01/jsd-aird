package com.jsd.aird.data.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.TemplateDataImportFacade;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ExperimentConversionServiceTest {
    private final ObjectMapper json=new ObjectMapper();
    @Test void importEndpointsAcceptEmptyCategoryAndStillRequireSourceAndTemplate() {
        try(var factory=jakarta.validation.Validation.buildDefaultValidatorFactory()) {
            var validator=factory.getValidator();
            var id=java.util.UUID.randomUUID();
            assertTrue(validator.validate(new com.jsd.aird.data.adapter.in.web.ExperimentConversionController.Create(id,id,id,null,false)).isEmpty());
            assertTrue(validator.validate(new com.jsd.aird.data.adapter.in.web.DataController.ExperimentSyncRequest(null,java.util.List.of())).isEmpty());
            var invalid=validator.validate(new com.jsd.aird.data.adapter.in.web.ExperimentConversionController.Create(id,null,null,null,false));
            assertEquals(java.util.Set.of("sourceFileId","templateVersionId"),invalid.stream().map(v->v.getPropertyPath().toString()).collect(java.util.stream.Collectors.toSet()));
        }
    }

    @Test
    void aReuploadedConversionOriginalRequiresConfirmationBeforeItIsSaved() {
        var org = UUID.randomUUID();
        var user = UUID.randomUUID();
        var batchId = UUID.randomUUID();
        var fileId = UUID.randomUUID();
        var templateId = UUID.randomUUID();
        var jdbc = mock(JdbcTemplate.class);
        var files = mock(FileObjectRepository.class);
        var templates = mock(TemplateDataImportFacade.class);
        var service = new ExperimentConversionService(jdbc, json, mock(AuthorizationService.class),
                files, null, templates, null, null, mock(org.springframework.transaction.PlatformTransactionManager.class));
        when(templates.getPublished(org, templateId)).thenReturn(new TemplateDataImportFacade.DataTemplateDefinition(
                UUID.randomUUID(), templateId, "EXP_TEST_UNIFIED", "实验模板", null, 1,
                "XLSX", null, null, List.of(), 9, 0, null, null));
        when(jdbc.queryForObject(contains("FROM ops.file_object"), eq(Boolean.class), eq(org), eq(fileId), eq(user)))
                .thenReturn(true);
        when(files.find(org, fileId)).thenReturn(Optional.of(new FileObjectRepository.FileObject(
                fileId, org, "staged/renamed.xlsx", "renamed.xlsx", "application/octet-stream", 100, "hash", "STAGED")));
        when(jdbc.queryForObject(contains("source_sha256 = ?"), eq(Boolean.class), eq(org), eq(user), eq("hash")))
                .thenReturn(true);
        when(jdbc.queryForObject(contains("SELECT count(*)"), eq(Integer.class), eq(org), eq(user), eq(batchId)))
                .thenReturn(0);
        when(jdbc.query(contains("SELECT * FROM data.experiment_conversion"), ArgumentMatchers.<RowMapper<ObjectNode>>any(),
                eq(org), eq(user), any(UUID.class))).thenReturn(List.of(json.createObjectNode()));

        ActorContext.set(new Actor(org, user, "tester"));
        try {
            var error = assertThrows(ApiException.class, () -> service.create(batchId, fileId, templateId, null, false));
            assertEquals(ApiErrorCode.DUPLICATE_EXPERIMENT_SOURCE, error.errorCode());
            verify(files, never()).activate(fileId);

            service.create(batchId, fileId, templateId, null, true);
            verify(files).activate(fileId);
            verify(jdbc).update(contains("duplicate_override"), any(UUID.class), eq(org), eq(user), eq(batchId),
                    eq(fileId), eq("renamed.xlsx"), eq("hash"), eq(templateId), isNull(), eq("test"), eq(true));
        } finally {
            ActorContext.clear();
        }
    }

    @Test void validMachineResultAndConflictDraftBothRemainEligibleOnlyForHumanReview() {
        var task=json.createObjectNode().put("sourceSha256","source").put("kind","test");
        var plan=json.createObjectNode().put("source_sha256","source").put("kind","test");
        var report=json.createObjectNode().put("source_sha256","source").put("output_sha256","result").put("status","validated");
        assertDoesNotThrow(()->ExperimentConversionService.validateResult(task,plan,report,"result"));
        report.put("status","review_required");
        assertDoesNotThrow(()->ExperimentConversionService.validateResult(task,plan,report,"result"));
        for(var status:new String[]{"pending","failed","confirmed","published",""}){
            report.put("status",status);
            assertThrows(ApiException.class,()->ExperimentConversionService.validateResult(task,plan,report,"result"));
        }
    }
    @Test void refuseCrossFileCrossKindAndChangedOutput() {
        var task=json.createObjectNode().put("sourceSha256","source").put("kind","test");
        var plan=json.createObjectNode().put("source_sha256","source").put("kind","test");
        var report=json.createObjectNode().put("source_sha256","source").put("output_sha256","result").put("status","validated");
        assertThrows(ApiException.class,()->ExperimentConversionService.validateResult(task,plan,report,"tampered"));
        plan.put("source_sha256","another");
        assertThrows(ApiException.class,()->ExperimentConversionService.validateResult(task,plan,report,"result"));
        plan.put("source_sha256","source").put("kind","synthesis");
        assertThrows(ApiException.class,()->ExperimentConversionService.validateResult(task,plan,report,"result"));
        plan.put("kind","test");report.put("source_sha256","another");
        assertThrows(ApiException.class,()->ExperimentConversionService.validateResult(task,plan,report,"result"));
    }
}
