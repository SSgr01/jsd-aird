package com.jsd.aird.kb.application;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskCounts;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskFilter;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskRow;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskState;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.stereotype.Service;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class KnowledgeUploadTaskService {

    private static final Set<String> CLIENT_STATUSES = Set.of(
            "STAGING", "CHECKING", "SUBMITTING", "QUEUED", "DUPLICATE", "FAILED");

    private final KnowledgeUploadTaskRepository tasks;
    private final KnowledgeRepository knowledge;
    private final KnowledgeGovernanceService governance;

    public KnowledgeUploadTaskService(KnowledgeUploadTaskRepository tasks, KnowledgeRepository knowledge,
                                      KnowledgeGovernanceService governance) {
        this.tasks = tasks;
        this.knowledge = knowledge;
        this.governance = governance;
    }

    @Transactional
    public UploadTaskView create(CreateCommand command) {
        var actor = ActorContext.required();
        var fileName = command.fileName() == null ? "" : command.fileName().trim();
        if (!StringUtils.hasText(fileName) || fileName.length() > 500 || command.size() < 0) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "文件名或文件大小无效");
        }
        return view(tasks.create(UUID.randomUUID(), actor.organizationId(), actor.userId(), fileName, command.size(),
                command.uploadContext() == null ? JsonNodeFactory.instance.objectNode() : command.uploadContext()));
    }

    @Transactional(readOnly = true)
    public List<UploadTaskView> list(int requestedLimit) {
        var actor = ActorContext.required();
        var limit = Math.min(100, Math.max(1, requestedLimit));
        return tasks.list(actor.organizationId(), limit).stream().map(this::view).toList();
    }

    @Transactional(readOnly = true)
    public UploadTaskHistory page(UploadTaskFilter filter, int requestedPage, int requestedSize) {
        var actor = ActorContext.required();
        var page = Math.max(1, requestedPage);
        var size = Math.min(100, Math.max(1, requestedSize));
        var result = tasks.page(actor.organizationId(), filter, page, size);
        var total = result.counts().total(filter);
        return new UploadTaskHistory(new PageResponse<>(result.items().stream().map(this::view).toList(),
                page, size, total, Math.ceilDiv(total, size)), result.counts());
    }

    @Transactional(readOnly = true)
    public UploadTaskView find(UUID id) {
        var actor = ActorContext.required();
        return tasks.find(actor.organizationId(), id).map(this::view)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在"));
    }

    @Transactional(readOnly = true)
    public List<UploadTaskState> states(List<UUID> ids) {
        return tasks.states(ActorContext.required().organizationId(), checkedIds(ids));
    }

    @Transactional
    public void heartbeat(List<UUID> ids) {
        var actor = ActorContext.required();
        tasks.heartbeat(actor.organizationId(), actor.userId(), checkedIds(ids));
    }

    @Scheduled(fixedDelay = 60_000, initialDelay = 60_000)
    @Transactional
    public void expireInterrupted() {
        tasks.expireInterrupted(500);
    }

    @Transactional
    public void submit(UUID id, KnowledgeGovernanceService.CreateCommand command) {
        var actor = ActorContext.required();
        var task = tasks.lockForSubmission(actor.organizationId(), actor.userId(), id, command.fileId())
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在"));
        if (task.documentVersionId() != null) return;
        if (!Set.of("CHECKING", "SUBMITTING", "FAILED").contains(task.status())) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "当前上传记录不可提交");
        }
        var document = governance.create(command);
        tasks.update(actor.organizationId(), actor.userId(), id, "QUEUED", 100, null, null,
                        document.id(), document.currentVersionId(), "已提交解析，离开页面不会取消任务")
                .orElseThrow(() -> new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "上传记录状态已变化"));
    }

    private static List<UUID> checkedIds(List<UUID> ids) {
        if (ids == null || ids.isEmpty() || ids.size() > 100 || ids.stream().anyMatch(java.util.Objects::isNull)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "每次请选择 1 到 100 条上传记录");
        }
        return ids.stream().distinct().toList();
    }

    @Transactional
    public UploadTaskView update(UUID id, UpdateCommand command) {
        var actor = ActorContext.required();
        if (command.status() == null || !CLIENT_STATUSES.contains(command.status())
                || command.progress() < 0 || command.progress() > 100) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "上传任务状态或进度无效");
        }
        if (command.message() != null && command.message().length() > 2000) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "上传任务提示过长");
        }
        if (command.uploadContext() != null && command.uploadContext().toString().length() > 16000) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "上传配置过长");
        }
        if ("QUEUED".equals(command.status())
                && (command.documentId() == null || command.documentVersionId() == null)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "解析任务必须关联知识文档版本");
        }
        if (command.documentVersionId() != null && command.documentId() == null) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "知识文件版本必须关联知识文档");
        }
        if (command.documentId() != null) {
            var document = knowledge.findDocument(actor.organizationId(), command.documentId())
                    .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
            if (command.documentVersionId() != null && knowledge.listVersions(actor.organizationId(), document.id()).stream()
                    .noneMatch(version -> version.id().equals(command.documentVersionId()))) {
                throw new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在");
            }
        }
        var row = tasks.update(actor.organizationId(), actor.userId(), id, command.status(), command.progress(),
                        command.sourceFileId(), command.uploadContext(), command.documentId(),
                        command.documentVersionId(), command.message())
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在"));
        return view(row);
    }

    @Transactional
    public void delete(UUID id) {
        var actor = ActorContext.required();
        if (!tasks.delete(actor.organizationId(), actor.userId(), id)) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在");
        }
    }

    private UploadTaskView view(UploadTaskRow row) {
        return new UploadTaskView(row.id(), row.actorId(), row.fileName(), row.size(), row.status(), row.progress(),
                row.sourceFileId(), row.uploadContext(), row.documentId(), row.documentVersionId(),
                row.message(), row.createdAt(), row.updatedAt());
    }

    public record CreateCommand(String fileName, long size, JsonNode uploadContext) { }
    public record UploadTaskHistory(PageResponse<UploadTaskView> page, UploadTaskCounts counts) { }
    public record UpdateCommand(String status, int progress, UUID sourceFileId, JsonNode uploadContext,
                                UUID documentId, UUID documentVersionId, String message) { }
    public record UploadTaskView(UUID id, UUID actorId, String fileName, long size, String status, int progress,
                                 UUID sourceFileId, JsonNode uploadContext, UUID documentId,
                                 UUID documentVersionId, String message,
                                 java.time.Instant createdAt, java.time.Instant updatedAt) { }
}
