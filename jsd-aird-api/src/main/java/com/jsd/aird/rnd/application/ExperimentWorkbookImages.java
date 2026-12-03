package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.office.WorkbookImageStore;
import com.jsd.aird.shared.resource.IsolatedDocumentTasks;
import com.jsd.aird.shared.security.ActorContext;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class ExperimentWorkbookImages {
    private final ExperimentService experiments;
    private final AuthorizationService permissions;
    private final FileStorageFacade files;
    private final TemplateOfficeNormalizationFacade normalization;
    private final IsolatedDocumentTasks documents;
    private final WorkbookImageStore images;
    private final ObjectMapper mapper;

    public ExperimentWorkbookImages(ExperimentService experiments, AuthorizationService permissions,
            FileStorageFacade files, TemplateOfficeNormalizationFacade normalization, IsolatedDocumentTasks documents,
            WorkbookImageStore images, ObjectMapper mapper) {
        this.experiments = experiments;
        this.permissions = permissions;
        this.files = files;
        this.normalization = normalization;
        this.documents = documents;
        this.images = images;
        this.mapper = mapper;
    }

    public ImageStatus status(UUID experimentId) {
        var detail = experiments.detail(experimentId);
        var actor = ActorContext.required();
        var source = detail.sourceFileId();
        var issues = new ArrayList<ImageIssue>();
        if (source != null) {
            for (var node : detail.editModel().path("documentSnapshot").path("custom").path("missingWorkbookImages")) {
                var name = node.path("imageName").asText();
                if (name.isEmpty() || !images.exists(actor.organizationId(), source, name)) {
                    issues.add(new ImageIssue(node.path("sheet").asText(), name));
                }
            }
        }
        return new ImageStatus(issues.stream().map(ImageIssue::sheet).toList(),
                issues.stream().anyMatch(issue -> !issue.name().isEmpty()) && mayRetry(experimentId));
    }

    public ImageStatus retry(UUID experimentId) throws Exception {
        var detail = experiments.detail(experimentId);
        var actor = ActorContext.required();
        permissions.require(new PermissionCheck(actor.organizationId(), actor.userId(), "eln.upload.create",
                "EXPERIMENT", experimentId, "WRITE"));
        var source = detail.sourceFileId();
        if (source == null) return status(experimentId);
        var wanted = new java.util.LinkedHashSet<String>();
        for (var node : detail.editModel().path("documentSnapshot").path("custom").path("missingWorkbookImages")) {
            var name = node.path("imageName").asText();
            if (name.matches("[a-f0-9]{64}\\.(png|jpg|jpeg|gif|bmp)")
                    && !images.exists(actor.organizationId(), source, name)) wanted.add(name);
        }
        if (wanted.isEmpty()) return status(experimentId);
        var argument = mapper.valueToTree(wanted);
        try (var stored = files.open(actor.organizationId(), source)) {
            java.util.function.BiFunction<InputStream, String, Void> recover = (stream, sha) ->
                documents.executeArtifact("recover-experiment-images", stream, argument, sha, (output, directory) -> {
                    for (var name : wanted) {
                        var path = directory.resolve("media").resolve(name);
                        if (Files.isRegularFile(path)) {
                            try {
                                images.save(actor.organizationId(), source, name, path);
                            } catch (ApiException error) {
                                if (error.errorCode() != ApiErrorCode.SNAPSHOT_PERSIST_FAILED) throw error;
                            }
                        }
                    }
                    return null;
                });
            if (stored.originalName().toLowerCase(Locale.ROOT).endsWith(".xls")) {
                var digest = java.security.MessageDigest.getInstance("SHA-256");
                com.jsd.aird.shared.resource.BoundedStreams.copy(stored.stream(), java.io.OutputStream.nullOutputStream(),
                        512L * 1024 * 1024, digest);
                if (!stored.sha256().equals(java.util.HexFormat.of().formatHex(digest.digest())))
                    throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "原件指纹已变化，无法恢复图片");
                try (var original = files.open(actor.organizationId(), source)) {
                    normalization.readNormalizedXls(actor.organizationId(), stored.originalName(), original.stream(),
                            stored.sha256(), stream -> recover.apply(stream, null));
                }
            } else {
                recover.apply(stored.stream(), stored.sha256());
            }
        }
        return status(experimentId);
    }

    private boolean mayRetry(UUID id) {
        var actor = ActorContext.required();
        return permissions.check(new PermissionCheck(actor.organizationId(), actor.userId(), "eln.upload.create",
                "EXPERIMENT", id, "WRITE")).allowed();
    }

    private record ImageIssue(String sheet, String name) {}
    public record ImageStatus(List<String> missingSheets, boolean retryable) {}
}
