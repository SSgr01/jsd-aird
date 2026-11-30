package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.rnd.application.port.ExperimentImportRepository;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.TemplateFormat;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class ExperimentImportDuplicateTest {
    private final UUID organizationId = UUID.randomUUID();
    private final UUID userId = UUID.randomUUID();
    private final UUID fileId = UUID.randomUUID();
    private final ExperimentImportRepository imports = mock(ExperimentImportRepository.class);
    private final ExperimentImportService service = new ExperimentImportService(
            imports, null, null, List.of(), List.of(), null, new ObjectMapper().findAndRegisterModules(),
            mock(OpsAsyncFacade.class), null, null);

    @BeforeEach
    void setActor() {
        ActorContext.set(new Actor(organizationId, userId, "tester"));
        when(imports.lockSource(organizationId, fileId)).thenReturn("stored-sha256");
    }

    @AfterEach
    void clearActor() {
        ActorContext.clear();
    }

    @Test
    void duplicateWithAnotherFileIdRequiresConfirmationAndCanThenBeImported() {
        when(imports.hasUploadContent(organizationId, "stored-sha256")).thenReturn(true);

        assertThatThrownBy(() -> service.importFile(command("stored-sha256", false)))
                .isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.DUPLICATE_EXPERIMENT_SOURCE));
        verify(imports).lockSource(organizationId, fileId);
        verify(imports).findContentImport(organizationId, fileId);
        verify(imports).lockUploadContent(organizationId, "stored-sha256");
        verify(imports).hasUploadContent(organizationId, "stored-sha256");
        verifyNoMoreInteractions(imports);

        var created = service.importFile(command("stored-sha256", true));
        verify(imports).create(created.jobId(), organizationId, fileId, "renamed.xlsx", "stored-sha256", "XLSX",
                null, null, null, null, "ALL", userId);
    }

    @Test
    void rejectsAClientHashThatDiffersFromTheStoredFile() {
        assertThatThrownBy(() -> service.importFile(command("different-sha256", true)))
                .isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.VALIDATION_ERROR));
        verify(imports).lockSource(organizationId, fileId);
        verify(imports).findContentImport(organizationId, fileId);
        verifyNoMoreInteractions(imports);
    }

    private ExperimentImportService.Command command(String sha256, boolean duplicateOverride) {
        return new ExperimentImportService.Command(fileId, "renamed.xlsx", sha256, TemplateFormat.XLSX,
                null, null, null, null, null, LocalDate.of(2026, 11, 28), "ALL", duplicateOverride,
                "CONTENT_ONLY", "实验", "tester");
    }
}
