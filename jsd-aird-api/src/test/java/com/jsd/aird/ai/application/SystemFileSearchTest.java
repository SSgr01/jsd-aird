package com.jsd.aird.ai.application;

import com.jsd.aird.ai.application.port.FileCatalogRepository;
import com.jsd.aird.ai.application.port.FileCatalogRepository.Match;
import com.jsd.aird.core.api.ProjectResourceFacade;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionDecision;
import com.jsd.aird.rnd.api.QuotationReadAccess;
import com.jsd.aird.shared.security.Actor;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class SystemFileSearchTest {
    @Test void mergesSharedFilesOnlyAcrossReadableBusinessSources() {
        var actor = mock(Actor.class);
        when(actor.organizationId()).thenReturn(UUID.randomUUID());
        when(actor.userId()).thenReturn(UUID.randomUUID());
        var file = UUID.randomUUID();
        var experiment = UUID.randomUUID();
        var chart = UUID.randomUUID();
        var hidden = UUID.randomUUID();
        var repository = mock(FileCatalogRepository.class);
        when(repository.search(any())).thenReturn(List.of(
                match(file,"SPECTRUM","SPECTRUM",hidden,"Restricted chart","private snippet"),
                match(file,"EXPERIMENT","EXPERIMENT",experiment,"Visible experiment","public snippet"),
                match(file,"SPECTRUM","SPECTRUM",chart,"Visible chart",null)));
        var access = mock(AuthorizationService.class);
        when(access.check(any())).thenAnswer(call -> {
            com.jsd.aird.iam.api.PermissionCheck check = call.getArgument(0);
            return new PermissionDecision(experiment.equals(check.resourceId()),check.permissionCode(),"ALLOW","ALL","TEST");
        });
        var business = mock(DomainBusinessAccess.class);
        when(business.allowed(actor,"SPECTRUM",chart,"READ",null)).thenReturn(true);
        when(business.allowed(actor,"SPECTRUM",hidden,"READ",null)).thenReturn(false);
        var search = new SystemFileSearch(repository, access, business, mock(ProjectResourceFacade.class), mock(QuotationReadAccess.class));

        var result = search.search(actor,"report",30,List.of(),null,null,List.of(),List.of());

        assertThat(result.files()).singleElement().satisfies(match -> {
            assertThat(match.fileObjectId()).isEqualTo(file);
            assertThat(match.sources()).extracting(FileSearchService.SourceLocation::path)
                    .containsExactly("/experiments/"+experiment,"/spectrum/view?chartId="+chart);
            assertThat(match.hits()).extracting(FileSearchService.Hit::snippet).containsExactly("public snippet");
        });
        verify(repository).search(argThat(scope -> scope.modules().containsAll(List.of("KNOWLEDGE","DATA_CENTER","QUOTATION"))));
    }

    private Match match(UUID file, String module, String kind, UUID id, String title, String snippet) {
        return new Match(file,module,kind,id,id,title,"report.pdf","application/pdf",12,"",null,
                Instant.now(),UUID.randomUUID(),snippet,null,null,null);
    }
}
