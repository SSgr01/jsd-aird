package com.jsd.aird.kb.application;

import com.jsd.aird.shared.observability.QueryPhases;

import java.io.IOException;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.time.Duration;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.Callable;
import java.util.concurrent.Executor;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.core.api.ProjectResourceFacade;
import com.jsd.aird.core.api.ProjectResourceFacade.ResourceType;
import com.jsd.aird.kb.api.KnowledgeEmbeddingFacade;
import com.jsd.aird.kb.api.KnowledgeSearchFacade;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.kb.application.port.KnowledgeGovernanceRepository;
import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.domain.DocumentParsingFailure;
import com.jsd.aird.kb.api.FileSafetyScanner;
import com.jsd.aird.kb.api.MediaExtractionProvider;
import com.jsd.aird.kb.domain.MediaExtractionException;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.kb.domain.LexicalAnalyzer;
import com.jsd.aird.kb.api.ImageDocumentParser;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.api.AllowedActions;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.shared.resource.OperationBudget;
import com.jsd.aird.shared.resource.ResourceFailures;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;
import org.springframework.dao.DataIntegrityViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class KnowledgeService implements KnowledgeSearchFacade {

    private static final Logger log = LoggerFactory.getLogger(KnowledgeService.class);

    private org.springframework.transaction.support.TransactionTemplate publicationTransaction;
    @org.springframework.beans.factory.annotation.Value("${app.kb.publication-sql-millis:60000}")
    private int publicationSqlMillis = 60000;
    @org.springframework.beans.factory.annotation.Value("${app.kb.publication-transaction-millis:300000}")
    private int publicationTransactionMillis = 300000;

    @Autowired
    void publicationTransaction(org.springframework.transaction.PlatformTransactionManager manager) {
        this.publicationTransaction = new org.springframework.transaction.support.TransactionTemplate(manager);
    }

    private org.springframework.context.ApplicationEventPublisher bibliographyEvents;
    @Autowired
    void bibliographyEvents(org.springframework.context.ApplicationEventPublisher publisher) { this.bibliographyEvents=publisher; }

    private final KnowledgeRepository repository;
    private final KnowledgeGovernanceRepository governance;
    private final FileStorageFacade storage;
    private final OpsAsyncFacade async;
    private final AuditLogFacade audit;
    private final ObjectMapper objectMapper;
    private final StructuredDocumentCodec documents;
    private final List<DocumentParser> parsers;
    private final FileSafetyScanner scanner;
    private final ObjectProvider<KnowledgeEmbeddingFacade> embeddings;
    private final List<MediaExtractionProvider> mediaProviders;
    private final String embeddingModel;
    @org.springframework.beans.factory.annotation.Value("${app.ai.embedding.auto-build-model:${app.ai.embedding.model:}}")
    private String autoBuildModel;
    @org.springframework.beans.factory.annotation.Value("${app.ai.embedding.auto-build-dimension:${app.ai.embedding.dimension:1024}}")
    private int autoBuildDimension;
    public IndexModel autoIndexModel(){return new IndexModel(autoBuildModel==null?embeddingModel:autoBuildModel,autoBuildDimension>0?autoBuildDimension:embeddingDimension);}
    public void requireEmbeddingTarget(com.fasterxml.jackson.databind.JsonNode payload) {
        if(!embeddingModel.equals(payload.path("expectedEmbeddingModel").asText())||embeddingDimension!=payload.path("expectedEmbeddingDimension").asInt())
            throw new IllegalStateException("Embedding job target does not match this Worker");
    }
    private final int embeddingDimension;
    @org.springframework.beans.factory.annotation.Value("${app.ai.embedding.build-batch-size:16}")
    private int embeddingBuildBatchSize = 16;
    private final Duration presignExpiry;
    private final BlockAwareChunker blockAwareChunker;
    private final LexicalAnalyzer lexicalAnalyzer;
    private final SystemParsingPolicy systemParsingPolicy;
    private final ProjectResourceFacade projectResources;
    private com.jsd.aird.iam.api.KnowledgeVisibilityPolicy visibilityPolicy;
    @org.springframework.beans.factory.annotation.Autowired
    public void setVisibilityPolicy(com.jsd.aird.iam.api.KnowledgeVisibilityPolicy policy) { this.visibilityPolicy = policy; }

    JsonNode normalizeSourceInfo(JsonNode source) {
        return visibilityPolicy == null ? source : visibilityPolicy.normalizeSourceInfo(ActorContext.required(), source);
    }

    private void requireReadable(UUID documentId) {
        var actor = ActorContext.required();
        if (authorization != null) authorization.require(new PermissionCheck(actor.organizationId(), actor.userId(),
                "knowledge.view", "KNOWLEDGE", documentId, "READ"));
        requireVisible(documentId);
    }

    private void requireVisible(UUID documentId) {
        if (visibilityPolicy != null) visibilityPolicy.requireVisible(ActorContext.required(), documentId);
    }

    private AuthorizationService authorization;

    @Autowired
    public void setAuthorization(AuthorizationService authorization) { this.authorization = authorization; }
    private final Executor retrievalExecutor;
    @org.springframework.beans.factory.annotation.Value("${app.ai.retrieval.recall-timeout-ms:60000}")
    private long recallTimeoutMs = 60000;
    @org.springframework.beans.factory.annotation.Value("${app.ai.retrieval.channel-timeout-ms:35000}")
    private long channelTimeoutMs = 35000;
    @org.springframework.beans.factory.annotation.Value("${app.ai.retrieval.sql-timeout-ms:25000}")
    private int retrievalSqlTimeoutMs = 25000;
    @org.springframework.beans.factory.annotation.Value("${app.ai.retrieval.transaction-timeout-ms:30000}")
    private int retrievalTransactionTimeoutMs = 30000;

    @Autowired
    public KnowledgeService(
            KnowledgeRepository repository,
            KnowledgeGovernanceRepository governance,
            FileStorageFacade storage,
            OpsAsyncFacade async,
            AuditLogFacade audit,
            ObjectMapper objectMapper,
            StructuredDocumentCodec documents,
            List<DocumentParser> parsers,
            FileSafetyScanner scanner,
            ObjectProvider<KnowledgeEmbeddingFacade> embeddings,
            List<MediaExtractionProvider> mediaProviders,
            @org.springframework.beans.factory.annotation.Value("${app.ai.embedding.model:}") String embeddingModel,
            @org.springframework.beans.factory.annotation.Value("${app.ai.embedding.dimension:1024}") int embeddingDimension,
            @org.springframework.beans.factory.annotation.Value("${app.storage.presign-expiry:15m}") Duration presignExpiry,
            BlockAwareChunker blockAwareChunker,
            LexicalAnalyzer lexicalAnalyzer,
            SystemParsingPolicy systemParsingPolicy,
            @Qualifier("ragRetrievalExecutor") Executor retrievalExecutor,
            ProjectResourceFacade projectResources
    ) {
        this.repository = repository;
        this.governance = governance;
        this.storage = storage;
        this.async = async;
        this.audit = audit;
        this.objectMapper = objectMapper;
        this.documents = documents;
        this.parsers = List.copyOf(parsers);
        this.scanner = scanner;
        this.embeddings = embeddings;
        this.mediaProviders = List.copyOf(mediaProviders);
        this.embeddingModel = embeddingModel;
        this.embeddingDimension = embeddingDimension;
        this.presignExpiry = presignExpiry;
        this.blockAwareChunker = blockAwareChunker;
        this.lexicalAnalyzer = lexicalAnalyzer;
        this.systemParsingPolicy = systemParsingPolicy;
        this.retrievalExecutor = retrievalExecutor;
        this.projectResources = projectResources;
    }

    public KnowledgeService(
            KnowledgeRepository repository,
            KnowledgeGovernanceRepository governance,
            FileStorageFacade storage,
            OpsAsyncFacade async,
            AuditLogFacade audit,
            ObjectMapper objectMapper,
            StructuredDocumentCodec documents,
            List<DocumentParser> parsers,
            FileSafetyScanner scanner,
            ObjectProvider<KnowledgeEmbeddingFacade> embeddings,
            List<MediaExtractionProvider> mediaProviders,
            String embeddingModel,
            int embeddingDimension,
            Duration presignExpiry,
            BlockAwareChunker blockAwareChunker,
            LexicalAnalyzer lexicalAnalyzer
    ) {
        this(repository, governance, storage, async, audit, objectMapper, documents, parsers, scanner, embeddings,
                mediaProviders, embeddingModel, embeddingDimension, presignExpiry, blockAwareChunker,
                lexicalAnalyzer, new SystemParsingPolicy("AUTO", false), Runnable::run, null);
    }

    KnowledgeService(
            KnowledgeRepository repository, KnowledgeGovernanceRepository governance, FileStorageFacade storage,
            OpsAsyncFacade async, AuditLogFacade audit, ObjectMapper objectMapper, StructuredDocumentCodec documents,
            List<DocumentParser> parsers, FileSafetyScanner scanner,
            ObjectProvider<KnowledgeEmbeddingFacade> embeddings, List<MediaExtractionProvider> mediaProviders,
            String embeddingModel, int embeddingDimension, Duration presignExpiry,
            BlockAwareChunker blockAwareChunker, LexicalAnalyzer lexicalAnalyzer, Executor retrievalExecutor) {
        this(repository, governance, storage, async, audit, objectMapper, documents, parsers, scanner, embeddings,
                mediaProviders, embeddingModel, embeddingDimension, presignExpiry, blockAwareChunker,
                lexicalAnalyzer, new SystemParsingPolicy("AUTO", false), retrievalExecutor, null);
    }

    private RuntimeException creationConflict(DataIntegrityViolationException error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (!(cause instanceof java.sql.SQLException sql) || !"23505".equals(sql.getSQLState())) continue;
            String message = java.util.Objects.toString(sql.getMessage(), "");
            if (message.contains("document_organization_id_title_current_version_no_key"))
                return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "知识库数据库结构需要升级，请执行 V119 迁移后重试");
            if (message.contains("uq_kb_document_version_org_sha256")
                    || message.contains("document_version_document_id_sha256_key"))
                return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "相同文件已被其他上传请求创建，请重新预检");
            if (message.contains("document_version_document_id_version_no_key"))
                return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "文档版本已变化，请刷新后重试");
        }
        return error;
    }

    @Transactional
    public DocumentView create(CreateCommand command) {
        var actor = ActorContext.required();
        var file = storage.open(actor.organizationId(), command.fileId());
        try {
            var duplicate = governance.exactMatches(actor.organizationId(), file.sha256());
            if (!duplicate.isEmpty()) {
                throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,
                        "相同文件已存在：" + duplicate.getFirst().title() + " V" + duplicate.getFirst().versionNo());
            }
            var title = StringUtils.hasText(command.title()) ? command.title().trim() : file.originalName();
            var scope = normalizeScope(command.libraryScope());
            var categoryId = command.categoryId();
            if (categoryId == null) {
                categoryId = repository.findDefaultCategory(actor.organizationId(), scope)
                        .map(KnowledgeRepository.CategoryRow::id).orElse(null);
            } else {
                var category = repository.findCategory(actor.organizationId(), categoryId)
                        .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识库分类不存在"));
                if (!scope.equals(category.scope())) throw new ApiException(ApiErrorCode.BAD_REQUEST, "分类与资料范围不匹配");
            }
            var documentId = UUID.randomUUID();
            var versionId = UUID.randomUUID();
            var parsePolicy = systemParsingPolicy.forFile(file.originalName(), file.contentType());
            try {
            repository.insertDocument(new KnowledgeRepository.NewDocument(
                    documentId, actor.organizationId(), title, actor.userId(), scope, categoryId
            ));
            } catch (DataIntegrityViolationException exception) {
                throw creationConflict(exception);
            }
            try {
                repository.insertVersion(new KnowledgeRepository.NewVersion(
                        versionId, documentId, 1, command.fileId(), file.originalName(), file.contentType(), file.size(), file.sha256()
                        , parsePolicy.ocrMode().name(), parsePolicy.allowAgentFallback()
                ));
            } catch (DataIntegrityViolationException exception) {
                throw creationConflict(exception);
            }
            var payload = objectMapper.createObjectNode()
                    .put("organizationId", actor.organizationId().toString())
                    .put("documentId", documentId.toString())
                    .put("versionId", versionId.toString())
                    .put("actorId", actor.userId().toString())
                    .put("fileId", command.fileId().toString());
            async.enqueue(actor.organizationId(), "KB_INGEST_DOCUMENT", payload,
                    "kb-ingest:" + versionId, 40);
            async.appendOutbox("FILE_OBJECT", command.fileId(), "FILE_ACTIVATION_REQUESTED", payload);
            audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_CREATED", "KB_DOCUMENT", documentId,
                    objectMapper.createObjectNode().put("fileId", command.fileId().toString()));
            return metadataResult(documentId);
        } finally {
            closeQuietly(file);
        }
    }

    public PageResponse<DocumentView> list(String keyword, String status, String scope, UUID categoryId,
                                           String lifecycleStatus, String reviewStatus, UUID projectId,
                                           int page, int size) {
        return list(keyword, status, scope, categoryId, lifecycleStatus, reviewStatus, projectId, null, page, size);
    }

    public PageResponse<DocumentView> list(String keyword, String status, String scope, UUID categoryId,
                                           String lifecycleStatus, String reviewStatus, UUID projectId,
                                           Boolean translated, int page, int size) {
        var actor = ActorContext.required();
        var safePage = Math.max(1, page);
        var safeSize = Math.min(100, Math.max(1, size));
        var dataScope = viewDataScope(actor);
        var allowed = projectId == null || projectResources == null ? null
                : projectResources.resourceIdsForProject(actor, ResourceType.KNOWLEDGE_DOCUMENT, projectId);
        var items = repository.listDocuments(actor.organizationId(), keyword, status, scope, categoryId,
                        lifecycleStatus, reviewStatus, translated, allowed, safePage, safeSize, dataScope)
                .stream().map(this::view).toList();
        var total = repository.countDocuments(actor.organizationId(), keyword, status, scope, categoryId,
                lifecycleStatus, reviewStatus, translated, allowed, dataScope);
        items = withProjects(actor, items);
        return new PageResponse<>(items, safePage, safeSize, total, (total + safeSize - 1) / safeSize);
    }

    public PageResponse<DocumentView> list(String keyword, String status, String scope, UUID categoryId,
                                           String lifecycleStatus, String reviewStatus, int page, int size) {
        return list(keyword, status, scope, categoryId, lifecycleStatus, reviewStatus, null, page, size);
    }

    public PageResponse<DocumentView> list(String keyword, String status, String scope, UUID categoryId,
                                           int page, int size) {
        return list(keyword, status, scope, categoryId, null, null, page, size);
    }

    public List<KnowledgeRepository.CategoryRow> categories(String scope) {
        var actor = ActorContext.required();
        return repository.listCategories(actor.organizationId(), scope, viewDataScope(actor));
    }

    private RecordDataScope viewDataScope(com.jsd.aird.shared.security.Actor actor) {
        if (authorization == null) return RecordDataScope.all();
        var resolved = authorization.resolveScope(new PermissionCheck(actor.organizationId(), actor.userId(),
                "knowledge.view", "KNOWLEDGE", null, "READ"));
        if (!resolved.allowed()) throw new ApiException(ApiErrorCode.PERMISSION_DENIED, "当前用户没有知识库查看权限");
        return new RecordDataScope(resolved.scopeType(), actor.userId(), resolved.targetIds());
    }

    @Transactional
    public KnowledgeRepository.CategoryRow createCategory(String scope, String name, String description) {
        var actor = ActorContext.required();
        var normalizedScope = normalizeScope(scope);
        var normalizedName = normalizeName(name);
        ensureCategoryNameAvailable(actor.organizationId(), normalizedScope, normalizedName, null);
        return repository.createCategory(actor.organizationId(), actor.userId(), normalizedScope, normalizedName, normalizeDescription(description));
    }

    @Transactional
    public KnowledgeRepository.CategoryRow renameCategory(UUID categoryId, String name, String description,String revision) {
        var actor = ActorContext.required();
        repository.lockCategory(actor.organizationId(),categoryId);
        com.jsd.aird.shared.json.RevisionToken.require(revision,requireCategory(actor.organizationId(),categoryId).getRevision());
        var category = requireCategory(actor.organizationId(), categoryId);
        var normalizedName = normalizeName(name);
        ensureCategoryNameAvailable(actor.organizationId(), category.scope(), normalizedName, categoryId);
        return repository.renameCategory(actor.organizationId(), categoryId, normalizedName, normalizeDescription(description));
    }

    @Transactional
    public void deleteCategory(UUID categoryId, UUID replacementCategoryId,String revision) {
        var actor = ActorContext.required();
        repository.lockCategory(actor.organizationId(),categoryId);
        com.jsd.aird.shared.json.RevisionToken.require(revision,requireCategory(actor.organizationId(),categoryId).getRevision());
        var category = requireCategory(actor.organizationId(), categoryId);
        if ("未分类".equals(category.name())) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "默认的未分类不可删除");
        }
        if (categoryId.equals(replacementCategoryId)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "替代分类不能是待删除分类本身");
        }
        var targetCategoryId = replacementCategoryId;
        if (targetCategoryId == null) {
            targetCategoryId = repository.findDefaultCategory(actor.organizationId(), category.scope())
                    .map(KnowledgeRepository.CategoryRow::id)
                    .orElse(null);
        }
        if (targetCategoryId != null) {
            var replacement = requireCategory(actor.organizationId(), targetCategoryId);
            if (!category.scope().equals(replacement.scope())) {
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "替代分类必须属于相同资料范围");
            }
        }
        repository.deleteCategory(actor.organizationId(), categoryId, targetCategoryId);
    }

    @Transactional
    public void assignCategory(UUID documentId, UUID categoryId, String revision) {
        var actor = ActorContext.required();
        requireRevision(documentId, revision);
        var document = repository.findDocument(actor.organizationId(), documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var category = requireCategory(actor.organizationId(), categoryId);
        if (!document.libraryScope().equals(category.scope())) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "分类与资料范围不匹配");
        }
        repository.assignCategory(actor.organizationId(), documentId, categoryId);
    }

    @Transactional
    public DocumentView renameDocument(UUID documentId, String title, String revision) {
        var actor = ActorContext.required();
        requireRevision(documentId, revision);
        requireDocument(actor.organizationId(), documentId);
        repository.renameDocument(actor.organizationId(), documentId, normalizeDocumentTitle(title));
        audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_RENAMED", "KB_DOCUMENT", documentId,
                objectMapper.createObjectNode().put("title", normalizeDocumentTitle(title)));
        return get(documentId);
    }

    @Transactional
    public DocumentView updateDocument(UUID documentId, UpdateDocumentCommand command) {
        var actor = ActorContext.required();
        requireRevision(documentId, command.revision());
        var document = requireDocument(actor.organizationId(), documentId);
        var category = requireCategory(actor.organizationId(), command.categoryId());
        if (!category.scope().equals(command.libraryScope())) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "分类与资料范围不匹配");
        }
        requireVisible(documentId);
        var source = normalizeSourceInfo(command.sourceInfo());
        var tags = new java.util.LinkedHashMap<String, String>();
        for (var tag : command.tags() == null ? List.<String>of() : command.tags()) {
            if (StringUtils.hasText(tag)) tags.putIfAbsent(tag.strip().toLowerCase(Locale.ROOT), tag.strip());
        }
        if (tags.size() > 50 || tags.values().stream().anyMatch(tag -> tag.length() > 100)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "最多设置50个标签，每个标签不超过100字");
        }
        governance.updateDraftMetadata(actor.organizationId(), documentId, normalizeDocumentTitle(command.title()),
                command.libraryScope(), command.categoryId());
        governance.updateSourceInfo(actor.organizationId(), documentId, document.currentVersionId(), source);
        governance.replaceTags(actor.organizationId(), actor.userId(), documentId, List.copyOf(tags.values()));
        if (command.projectRelations() != null) {
            projectResources.replaceLinks(actor, ResourceType.KNOWLEDGE_DOCUMENT, documentId, command.projectRelations());
        }
        var detail = (com.fasterxml.jackson.databind.node.ObjectNode) objectMapper.valueToTree(command);
        detail.set("sourceInfo", source);
        audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_UPDATED", "KB_DOCUMENT", documentId, detail);
        return metadataResult(documentId);
    }

    public record UpdateDocumentCommand(String revision, String title, String libraryScope, UUID categoryId, List<String> tags,
                                        JsonNode sourceInfo, List<ProjectResourceFacade.ProjectRelationTarget> projectRelations) { }

    @Transactional
    public void deleteDocument(UUID documentId, String revision) {
        var actor = ActorContext.required();
        requireRevision(documentId, revision);
        requireDocument(actor.organizationId(), documentId);
        if (governance.hasPublication(actor.organizationId(), documentId)) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "已发布文档不可物理删除，请使用停用");
        }
        if (projectResources != null && projectResources.hasLinks(actor, ResourceType.KNOWLEDGE_DOCUMENT, documentId)) {
            throw new ApiException(ApiErrorCode.REFERENCE_IN_USE, "已关联项目的知识资料不可物理删除，请先解除项目关联");
        }
        repository.deleteDocument(actor.organizationId(), documentId);
        audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_DELETED", "KB_DOCUMENT", documentId,
                objectMapper.createObjectNode());
    }

    public DocumentView get(UUID documentId) {
        requireReadable(documentId);
        return metadataResult(documentId);
    }

    // A successful metadata write may deliberately remove the writer from its audience.
    DocumentView metadataResult(UUID documentId) {
        var actor = ActorContext.required();
        return repository.findDocument(actor.organizationId(), documentId)
                .map(this::view)
                .map(item -> withProjects(actor, List.of(item)).getFirst())
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
    }

    private com.jsd.aird.kb.application.port.MineruTaskStore mineruTaskStore;
    @org.springframework.beans.factory.annotation.Autowired
    public void setMineruTaskStore(com.jsd.aird.kb.application.port.MineruTaskStore store) { this.mineruTaskStore = store; }

    public ProcessingView processing(UUID documentId) {
        requireReadable(documentId);
        var actor = ActorContext.required();
        var document = repository.findDocument(actor.organizationId(), documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var review = governance.reviewStatus(actor.organizationId(), documentId, document.currentVersionId()).orElse(null);
        var run = review == null ? null : review.parseRun();
        var job = async.findLatestJob(actor.organizationId(), "kb-reindex:" + document.currentVersionId())
                .or(() -> async.findJob(actor.organizationId(), "kb-ingest:" + document.currentVersionId()))
                .orElse(null);
        var remote = mineruTaskStore == null ? null : mineruTaskStore.latest(actor.organizationId(), document.currentVersionId()).orElse(null);
        return new ProcessingView(document.id(), document.currentVersionId(), document.status(), safeUserError(document.parseError()),
                run == null ? null : run.id(), run == null ? null : run.status(),
                run == null ? null : safeUserError(run.errorMessage()), run == null ? null : run.createdAt(),
                job == null ? null : job.id(), job == null ? null : job.status(), job == null ? 0 : job.progress(),
                job == null ? null : job.currentStage(), job == null ? 0 : job.attemptCount(),
                job == null ? 0 : job.maxAttempts(), job == null ? null : job.nextAttemptAt(),
                job != null && job.terminal(), job == null ? null : safeUserError(job.lastError()),
                remote == null ? null : remote.batchId(), remote == null ? null : remote.state());
    }

    public List<VersionView> versions(UUID documentId) {
        requireReadable(documentId);
        var actor = ActorContext.required();
        if (repository.findDocument(actor.organizationId(), documentId).isEmpty()) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在");
        }
        return repository.listVersions(actor.organizationId(), documentId).stream().map(this::versionView).toList();
    }

    @Transactional
    public DocumentView createVersion(UUID documentId, CreateVersionCommand command) {
        requireVisible(documentId);
        var actor = ActorContext.required();
        var document = repository.findDocument(actor.organizationId(), documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var file = storage.open(actor.organizationId(), command.fileId());
        try {
            var duplicate = governance.exactMatches(actor.organizationId(), file.sha256());
            if (!duplicate.isEmpty() && duplicate.stream().noneMatch(match -> documentId.equals(match.documentId()))) {
                throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,
                        "相同文件已存在：" + duplicate.getFirst().title() + " V" + duplicate.getFirst().versionNo());
            }
            var versionId = UUID.randomUUID();
            var versionNo = document.currentVersionNo() + 1;
            var parsePolicy = systemParsingPolicy.forFile(file.originalName(), file.contentType());
            try {
                repository.insertVersion(new KnowledgeRepository.NewVersion(
                        versionId, documentId, versionNo, command.fileId(), file.originalName(), file.contentType(),
                        file.size(), file.sha256(), parsePolicy.ocrMode().name(), parsePolicy.allowAgentFallback()
                ));
            } catch (DataIntegrityViolationException exception) {
                throw creationConflict(exception);
            }
            repository.updateCurrentVersion(actor.organizationId(), documentId, versionNo);
            var payload = objectMapper.createObjectNode()
                    .put("organizationId", actor.organizationId().toString())
                    .put("documentId", documentId.toString())
                    .put("versionId", versionId.toString())
                    .put("actorId", actor.userId().toString())
                    .put("fileId", command.fileId().toString());
            async.enqueue(actor.organizationId(), "KB_INGEST_DOCUMENT", payload,
                    "kb-ingest:" + versionId, 40);
            async.appendOutbox("FILE_OBJECT", command.fileId(), "FILE_ACTIVATION_REQUESTED", payload);
            audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_VERSION_CREATED", "KB_DOCUMENT", documentId,
                    objectMapper.createObjectNode().put("versionNo", versionNo).put("fileId", command.fileId().toString()));
            return metadataResult(documentId);
        } finally {
            closeQuietly(file);
        }
    }

    @Transactional
    public DocumentView updateAiGrant(UUID documentId, GrantCommand command) {
        var actor = ActorContext.required();
        requireRevision(documentId,command.revision());
        requireDocument(actor.organizationId(), documentId);
        var action = command.action() == null ? "" : command.action().trim().toUpperCase(Locale.ROOT);
        switch (action) {
            case "APPROVE", "REJECT", "REVOKE" -> { }
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "AI 授权动作只能是 APPROVE、REJECT 或 REVOKE");
        }
        // Approval and rejection apply to the current published version. Revocation is
        // intentionally allowed for disabled documents so an existing grant can be
        // explicitly cleared without first restoring the document.
        var publication = "REVOKE".equals(action)
                ? null
                : governance.currentPublication(actor.organizationId(), documentId)
                    .orElseThrow(() -> new ApiException(ApiErrorCode.AI_DOCUMENT_NOT_APPROVED, "文件尚未审核发布"));
        if (!governance.updateAiUsage(actor.organizationId(), actor.userId(), documentId, action, command.reason())) {
            throw new ApiException(ApiErrorCode.AI_DOCUMENT_NOT_APPROVED, "当前文档不可授权 AI 使用");
        }
        if ("APPROVE".equals(action)) {
            enqueueVectorBuild(actor.organizationId(), documentId, publication.id(), publication.reviewRevisionId());
        } else {
            repository.cancelPendingVectorJobs(actor.organizationId(), documentId);
            repository.clearDocumentEmbeddings(actor.organizationId(), documentId);
        }
        audit.append(actor.organizationId(), actor.userId(), "KB_AI_GRANT_" + action, "KB_DOCUMENT", documentId,
                objectMapper.createObjectNode().put("reason", command.reason() == null ? "" : command.reason()));
        return get(documentId);
    }

    @Transactional
    public DocumentView reindex(UUID documentId, UUID versionId) {
        var actor = ActorContext.required();
        var document = repository.findDocument(actor.organizationId(), documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var version = repository.findVersion(actor.organizationId(), versionId)
                .filter(item -> documentId.equals(item.documentId()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在"));
        var payload = objectMapper.createObjectNode()
                .put("organizationId", actor.organizationId().toString())
                .put("documentId", document.id().toString())
                .put("versionId", version.id().toString())
                .put("actorId", actor.userId().toString())
                .put("fileId", version.fileObjectId().toString());
        async.enqueue(actor.organizationId(), "KB_INGEST_DOCUMENT", payload,
                "kb-reindex:" + version.id() + ":" + System.currentTimeMillis(), 40);
        return get(documentId);
    }

    public FileStorageFacade.StoredFile openContent(UUID documentId) {
        requireReadable(documentId);
        var actor = ActorContext.required();
        var document = repository.findDocument(actor.organizationId(), documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var versionId = governance.currentPublication(actor.organizationId(), documentId)
                .map(KnowledgeGovernanceRepository.PublicationRow::versionId)
                .orElse(document.currentVersionId());
        var version = repository.findVersion(actor.organizationId(), versionId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在"));
        audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_DOWNLOAD", "KB_DOCUMENT", documentId,
                objectMapper.createObjectNode().put("versionId", version.id().toString()));
        return storage.open(actor.organizationId(), version.fileObjectId());
    }

    public FileStorageFacade.StoredFile openVersionContent(UUID documentId, UUID versionId) {
        return storage.open(ActorContext.required().organizationId(), authorizedVersionFile(documentId, versionId));
    }

    public java.util.Optional<FileStorageFacade.StoredFile> openVersionIfChanged(UUID documentId, UUID versionId,
            FileStorageFacade.Selection unchanged) {
        return storage.openIfChanged(ActorContext.required().organizationId(),
                authorizedVersionFile(documentId, versionId), unchanged);
    }

    private UUID authorizedVersionFile(UUID documentId, UUID versionId) {
        requireReadable(documentId);
        var actor = ActorContext.required();
        repository.findDocument(actor.organizationId(), documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var version = repository.findVersion(actor.organizationId(), versionId)
                .filter(item -> documentId.equals(item.documentId()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在"));
        audit.append(actor.organizationId(), actor.userId(), "KB_DOCUMENT_DOWNLOAD", "KB_DOCUMENT", documentId,
                objectMapper.createObjectNode().put("versionId", version.id().toString()));
        return version.fileObjectId();
    }

    public byte[] exportDocuments(List<UUID> documentIds) {
        var actor = ActorContext.required();
        if (documentIds == null || documentIds.isEmpty() || documentIds.size() > 200) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "一次最多导出 200 个知识文件");
        }
        try (var output = new ByteArrayOutputStream(); var zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
            var usedNames = new java.util.HashSet<String>();
            for (var documentId : documentIds.stream().distinct().toList()) {
                requireReadable(documentId);
                var document = repository.findDocument(actor.organizationId(), documentId)
                        .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在：" + documentId));
                var version = repository.findVersion(actor.organizationId(), document.currentVersionId())
                        .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在：" + document.currentVersionId()));
                var entryName = com.jsd.aird.shared.office.ArchiveFileNames.unique(version.originalName(), usedNames);
                try (var stored = storage.open(actor.organizationId(), version.fileObjectId())) {
                    zip.putNextEntry(new ZipEntry(entryName));
                    stored.stream().transferTo(zip);
                    zip.closeEntry();
                }
            }
            zip.finish();
            return output.toByteArray();
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("知识文件导出失败", exception);
        }
    }

    public List<KnowledgeSearchFacade.SearchHit> search(UUID organizationId, String query, boolean aiOnly, int limit) {
        return search(new KnowledgeSearchFacade.SearchRequest(organizationId, query, aiOnly, limit,
                List.of(), List.of())).hits();
    }

    @Override
    public KnowledgeSearchFacade.SearchResult search(KnowledgeSearchFacade.SearchRequest request) {
        var raw = recall(request);
        var channels = raw.channels().stream().map(c -> new com.jsd.aird.shared.retrieval.RankFusion.Channel<>(c.name(), c.weight(), c.hits())).toList();
        var hits = com.jsd.aird.shared.retrieval.RankFusion.fuse(channels, h -> h.chunkId().toString(), 60).stream()
            .limit(Math.min(60, Math.max(1, request.limit())))
            .map(r -> r.value().withScores(r.value().retrievalScore(), r.score(), r.score())).toList();
        return new KnowledgeSearchFacade.SearchResult(hits, raw.trace(), raw.factCandidates());
    }

    @Override
    public KnowledgeSearchFacade.RecallResult recall(KnowledgeSearchFacade.SearchRequest request) {
        long recallMillis = Math.max(100, recallTimeoutMs);
        int transactionMillis = (int) Math.min(recallMillis, Math.max(1, retrievalTransactionTimeoutMs));
        int sqlMillis = Math.min(transactionMillis, Math.max(1, retrievalSqlTimeoutMs));
        try (var budget = OperationBudget.readDatabaseWork(recallMillis, sqlMillis, transactionMillis)) {
            return recallWithinBudget(request);
        }
    }

    private KnowledgeSearchFacade.RecallResult recallWithinBudget(KnowledgeSearchFacade.SearchRequest request) {
        if (!StringUtils.hasText(request.query()) || request.allowedDocumentIds()!=null&&request.allowedDocumentIds().isEmpty()) return new KnowledgeSearchFacade.RecallResult(List.of(),
            new KnowledgeSearchFacade.RetrievalTrace("RAW_CHANNELS",0,0,0,List.of("EMPTY_QUERY_OR_AUTHORIZED_SCOPE")),List.of());
        var organizationId = request.organizationId();
        var variants = searchVariants(request);
        var vectorQueries = vectorQueries(request);
        var phrases = searchPhrases(request);
        var bm25Future = channelTask("BM25", request.options().bm25(), () ->
            bm25Channel(organizationId,variants,request.aiOnly(),request.categoryIds(),request.allowedDocumentIds()));
        var vectorFuture = channelTask("VECTOR", request.options().vector(), () ->
            vectorChannel(organizationId,vectorQueries,request.aiOnly(),request.categoryIds(),request.allowedDocumentIds()));
        var discoveryQueries = metadataQueries(request);
        var metadataFuture = channelTask("DOCUMENT_METADATA", request.options().metadata(),
            () -> discoveryChannel(request, discoveryQueries, false));
        var tagFuture = channelTask("DOCUMENT_TAG", request.options().metadata(),
            () -> discoveryChannel(request, discoveryQueries, true));
        ChannelResult bm25, vector, metadata, tags;
        try {
            bm25 = awaitChannel(bm25Future, "BM25");
            vector = awaitChannel(vectorFuture, "VECTOR");
            metadata = awaitChannel(metadataFuture, "DOCUMENT_METADATA");
            tags = awaitChannel(tagFuture, "DOCUMENT_TAG");
        } finally {
            List.of(bm25Future, vectorFuture, metadataFuture, tagFuture).forEach(pending -> pending.task().cancel(true));
        }
        var fallbacks = new ArrayList<String>(); fallbacks.addAll(bm25.fallbacks()); fallbacks.addAll(vector.fallbacks());
        var traces = new ArrayList<KnowledgeSearchFacade.QueryTrace>(); traces.addAll(bm25.traces()); traces.addAll(vector.traces());
        var timings = new LinkedHashMap<String,Long>(); timings.putAll(bm25.timings()); timings.putAll(vector.timings());
        var ids = new LinkedHashSet<UUID>(); bm25.ranks().forEach(r->ids.add(r.chunkId())); vector.ranks().forEach(r->ids.add(r.chunkId()));
        var rows = new LinkedHashMap<UUID, KnowledgeRepository.SearchRow>();
        try { OperationBudget.check(); repository.loadSearchRows(organizationId,List.copyOf(ids)).forEach(row->rows.put(row.chunkId(),row)); }
        catch(RuntimeException error) { fallbacks.add("CHUNK_HYDRATION_ERROR"); }
        var channels = new ArrayList<KnowledgeSearchFacade.RecallChannel>();
        var facts = new LinkedHashMap<String, Set<UUID>>();
        rawChannels(organizationId,"BM25",variants,bm25.ranks(),rows,channels,facts);
        rawChannels(organizationId,"VECTOR",vectorQueries,vector.ranks(),rows,channels,facts);
        int phraseCount = 0;
        if(request.options().bm25() && bm25.ranks().isEmpty() && bm25.fallbacks().stream().noneMatch(f->f.contains("TIMEOUT")||f.contains("REJECTED")) && hasBudget()) {
            fallbacks.add("BM25_EMPTY");
            var fallback = phrases.isEmpty() ? List.of(request.originalQuery()) : phrases;
            long started = System.nanoTime();
            try {
                var values = request.allowedDocumentIds()!=null
                    ? fallback.stream().takeWhile(q->hasBudget()).flatMap(q->{OperationBudget.check();return repository.fullTextSearch(organizationId,q,request.aiOnly(),request.categoryIds(),request.allowedDocumentIds(),48).stream();}).distinct().limit(48).toList()
                    : phrases.isEmpty() ? repository.fullTextSearch(organizationId,fallback.getFirst(),request.aiOnly(),request.categoryIds(),48)
                    : repository.phraseSearch(organizationId,fallback,request.aiOnly(),request.categoryIds(),48);
                phaseChannel(organizationId,"PHRASE",String.join(" | ",fallback),1.2,values,channels);
                phraseCount = values.size(); values.forEach(row->ids.add(row.chunkId()));
                traces.add(queryTrace(String.join(" | ",fallback),"PHRASE_TRGM","SUCCEEDED",values,started,""));
            } catch(RuntimeException error) {
                fallbacks.add("PHRASE_ERROR"); traces.add(queryTrace(String.join(" | ",fallback),"PHRASE_TRGM","FAILED",List.of(),started,safeTraceError(error)));
            }
            timings.put("phraseDbMs",elapsedMs(started));
        }
        for (var result : List.of(metadata, tags)) {
            fallbacks.addAll(result.fallbacks());
            traces.addAll(result.traces());
            timings.putAll(result.timings());
        }
        var discoveryQuery = String.join(" | ", discoveryQueries);
        if (!metadata.rows().isEmpty()) phaseChannel(organizationId,"METADATA",discoveryQuery,3,metadata.rows(),channels);
        if (!tags.rows().isEmpty()) phaseChannel(organizationId,"TAG",discoveryQuery,3,tags.rows(),channels);
        metadata.rows().forEach(row -> ids.add(row.chunkId()));
        tags.rows().forEach(row -> ids.add(row.chunkId()));
        if (!hasBudget()) fallbacks.add("RETRIEVAL_DEADLINE_EXCEEDED");
        var factCandidates = request.requiredFacts().stream().map(f->new KnowledgeSearchFacade.FactCandidateSet(f.label(),f.retrievalQuery(),List.copyOf(facts.getOrDefault(f.retrievalQuery(),Set.of())))).toList();
        return new KnowledgeSearchFacade.RecallResult(channels,new KnowledgeSearchFacade.RetrievalTrace("RAW_BM25_VECTOR_PHRASE_METADATA",
            (int)bm25.ranks().stream().map(KnowledgeRepository.RankedChunk::chunkId).distinct().count(),
            (int)vector.ranks().stream().map(KnowledgeRepository.RankedChunk::chunkId).distinct().count(),ids.size(),phraseCount,
            fallbacks.stream().distinct().toList(),traces,variants.size(),timings),factCandidates);
    }

    @Override
    public KnowledgeSearchFacade.RecallResult recallTitle(KnowledgeSearchFacade.SearchRequest request) {
        long started = System.nanoTime();
        var rows = repository.searchPublishedTitles(request.organizationId(), discoveryQueries(request.query()),
            request.allowedDocumentIds(), request.options().metadataLimit());
        var channels = new ArrayList<KnowledgeSearchFacade.RecallChannel>();
        if (!rows.isEmpty()) phaseChannel(request.organizationId(), "TITLE", request.query(), 1, rows, channels);
        return new KnowledgeSearchFacade.RecallResult(channels,
            new KnowledgeSearchFacade.RetrievalTrace("TITLE_MATCH", 0, 0, rows.size(), 0, List.of(),
                List.of(queryTrace(request.query(), "TITLE", "SUCCEEDED", rows, started, "")),
                1, Map.of("titleSeedMs", elapsedMs(started))), List.of());
    }

    private boolean hasBudget() { return !Thread.currentThread().isInterrupted() && OperationBudget.remainingMillis() > 0; }

    private List<String> metadataQueries(KnowledgeSearchFacade.SearchRequest request) {
        var queries = new LinkedHashSet<String>();
        queries.addAll(discoveryQueries(request.originalQuery()));
        queries.addAll(discoveryQueries(request.query()));
        request.queryVariants().forEach(v -> addQuery(queries, v));
        request.requiredFacts().forEach(v -> addQuery(queries, v.retrievalQuery()));
        request.retrievalTerms().forEach(t -> {
            addQuery(queries, t.text());
            t.aliases().forEach(v -> addQuery(queries, v));
        });
        return List.copyOf(queries);
    }

    private ChannelResult discoveryChannel(KnowledgeSearchFacade.SearchRequest request, List<String> queries, boolean tags) {
        var channel = tags ? "DOCUMENT_TAG" : "DOCUMENT_METADATA";
        var timing = tags ? "tagSearchMs" : "metadataSearchMs";
        var query = String.join(" | ", queries);
        long started = System.nanoTime();
        try {
            OperationBudget.check();
            var rows = tags
                ? repository.searchPublishedTags(request.organizationId(), queries, request.aiOnly(),
                    request.categoryIds(), request.allowedDocumentIds(), request.options().metadataLimit())
                : repository.searchPublishedMetadata(request.organizationId(), queries, request.aiOnly(),
                    request.categoryIds(), request.allowedDocumentIds(), request.options().metadataLimit());
            return new ChannelResult(List.of(), List.of(queryTrace(query, channel, "SUCCEEDED", rows, started, "")),
                List.of(), Map.of(timing, elapsedMs(started)), rows);
        } catch (RuntimeException error) {
            var code = ResourceFailures.code(error) == ApiErrorCode.OPERATION_TIMEOUT ? "TIMEOUT" : "ERROR";
            return new ChannelResult(List.of(), List.of(queryTrace(query, channel, "FAILED", List.of(), started, safeTraceError(error))),
                List.of(channel + "_" + code), Map.of(timing, elapsedMs(started)));
        }
    }

    private record PendingChannel(FutureTask<ChannelResult> task, long deadline) { }

    private PendingChannel channelTask(String name, boolean enabled, Callable<ChannelResult> work) {
        try (var budget = OperationBudget.open(OperationBudget.Kind.READ, Math.max(50, channelTimeoutMs))) {
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(OperationBudget.remainingMillis());
            var actor = ActorContext.current();
            Callable<ChannelResult> channel = enabled ? work : () -> new ChannelResult(List.of(),
                    List.of(new KnowledgeSearchFacade.QueryTrace("", name, "SKIPPED_CONFIG", 0, 0, "", List.of())), List.of(), Map.of());
            var task = new FutureTask<>(OperationBudget.propagate(() -> {
                var previousActor = ActorContext.current();
                if (actor == null) ActorContext.clear(); else ActorContext.set(actor);
                try { return channel.call(); }
                finally { if (previousActor == null) ActorContext.clear(); else ActorContext.set(previousActor); }
            }));
            try { if (enabled) retrievalExecutor.execute(task); else task.run(); }
            catch (java.util.concurrent.RejectedExecutionException error) {
                task = new FutureTask<>(() -> failedChannel(name, "REJECTED")); task.run();
            }
            return new PendingChannel(task, deadline);
        }
    }

    private ChannelResult awaitChannel(PendingChannel pending, String name) {
        try { return pending.task().get(Math.max(0, pending.deadline()-System.nanoTime()), TimeUnit.NANOSECONDS); }
        catch (java.util.concurrent.TimeoutException error) { pending.task().cancel(true); return failedChannel(name, "TIMEOUT"); }
        catch (InterruptedException error) { pending.task().cancel(true); Thread.currentThread().interrupt(); return failedChannel(name, "TIMEOUT"); }
        catch (java.util.concurrent.ExecutionException error) {
            // The worker's deadline alarm may finish the Future before get() times out.
            return failedChannel(name, com.jsd.aird.shared.resource.ResourceFailures.code(error)==ApiErrorCode.OPERATION_TIMEOUT
                ? "TIMEOUT" : "ERROR");
        }
    }

    private ChannelResult failedChannel(String name, String reason) {
        return new ChannelResult(List.of(), List.of(new KnowledgeSearchFacade.QueryTrace("",name,reason,0,0,"",List.of())),
            List.of(name + "_" + reason), Map.of());
    }

    private void rawChannels(UUID org, String channel, List<String> queries, List<KnowledgeRepository.RankedChunk> ranked,
            Map<UUID,KnowledgeRepository.SearchRow> rows, List<KnowledgeSearchFacade.RecallChannel> target, Map<String,Set<UUID>> facts) {
        var groups=ranked.stream().collect(java.util.stream.Collectors.groupingBy(KnowledgeRepository.RankedChunk::queryOrdinal));
        for(var entry:groups.entrySet()) {
            var query=entry.getKey()<queries.size()?queries.get(entry.getKey()):"";
            var hits=entry.getValue().stream().sorted(Comparator.comparingInt(KnowledgeRepository.RankedChunk::rank))
                .filter(r->rows.containsKey(r.chunkId())).map(r->toSearchHit(org,rows.get(r.chunkId()),r.score(),0)).toList();
            target.add(new KnowledgeSearchFacade.RecallChannel(channel,query,1,hits));
            hits.forEach(h->facts.computeIfAbsent(query,k->new LinkedHashSet<>()).add(h.chunkId()));
        }
    }

    private void phaseChannel(UUID org,String name,String query,double weight,List<KnowledgeRepository.SearchRow> rows,
            List<KnowledgeSearchFacade.RecallChannel> target) {
        target.add(new KnowledgeSearchFacade.RecallChannel(name,query,weight,rows.stream().map(r->toSearchHit(org,r,r.score(),0)).toList()));
    }

    private ChannelResult bm25Channel(UUID organizationId, List<String> variants, boolean aiOnly,
                                      List<UUID> categoryIds,Set<UUID> allowed) {
        var analyzeStarted = System.nanoTime();
        var queries = new ArrayList<KnowledgeRepository.AnalyzedQuery>();
        try {
            for (var ordinal = 0; ordinal < variants.size(); ordinal++) {
                OperationBudget.check();
                var terms = lexicalAnalyzer.analyzeCompatibleQuery(variants.get(ordinal)).stream()
                        .flatMap(family -> family.alternatives().stream().map(term ->
                                new KnowledgeRepository.AnalyzedTerm(family.ordinal(), term.analyzerVersion(), term.term())))
                        .distinct().toList();
                if (!terms.isEmpty()) queries.add(new KnowledgeRepository.AnalyzedQuery(ordinal, variants.get(ordinal), terms));
            }
        } catch (RuntimeException exception) {
            var analyzeMs = elapsedMs(analyzeStarted);
            log.warn("Lexical query analysis failed; continuing with vector retrieval", exception);
            return new ChannelResult(List.of(), rankTraces("BM25", variants, List.of(), analyzeMs, "FAILED"),
                    List.of("BM25_ANALYSIS_ERROR"), Map.of("lexicalAnalyzeMs", analyzeMs, "bm25DbMs", 0L));
        }
        var analyzeMs = elapsedMs(analyzeStarted);
        var dbStarted = System.nanoTime();
        var phases = QueryPhases.open();
        try (phases) {
            OperationBudget.check();
            var ranks = allowed==null ? repository.batchBm25Rank(organizationId, queries, aiOnly, categoryIds, 48)
                : repository.batchBm25Rank(organizationId,queries,aiOnly,categoryIds,allowed,48);
            var timings = phases.timings("bm25", System.nanoTime() - dbStarted);
            timings.put("lexicalAnalyzeMs", analyzeMs);
            return new ChannelResult(ranks, rankTraces("BM25", variants, ranks, timings.get("bm25DbMs"), "SUCCEEDED"),
                    List.of(), timings);
        } catch (RuntimeException exception) {
            var timings = phases.timings("bm25", System.nanoTime() - dbStarted);
            timings.put("lexicalAnalyzeMs", analyzeMs);
            log.warn("Batch BM25 search failed; continuing with other channels", exception);
            return new ChannelResult(List.of(), rankTraces("BM25", variants, List.of(), timings.get("bm25DbMs"), "FAILED"),
                    List.of(com.jsd.aird.shared.resource.ResourceFailures.code(exception)==ApiErrorCode.OPERATION_TIMEOUT?"BM25_TIMEOUT":"BM25_ERROR"), timings);
        }
    }

    private ChannelResult vectorChannel(UUID organizationId, List<String> queryTexts, boolean aiOnly,
                                        List<UUID> categoryIds,Set<UUID> allowed) {
        var embeddingStarted = System.nanoTime();
        List<java.util.Optional<String>> vectors;
        try {
            var embedding = embeddings.getIfAvailable();
            OperationBudget.check();
            vectors = embedding == null ? List.of() : embedding.embedQueryVectors(queryTexts,
                    KnowledgeEmbeddingFacade.QueryTask.KNOWLEDGE);
            if (vectors == null) vectors = List.of();
        } catch (RuntimeException exception) {
            var embeddingMs = elapsedMs(embeddingStarted);
            log.warn("Query embedding failed; continuing with lexical retrieval", exception);
            return new ChannelResult(List.of(), List.of(new KnowledgeSearchFacade.QueryTrace(
                    String.join(" | ", queryTexts), "EMBEDDING_BATCH", "FAILED", 0, embeddingMs,
                    safeTraceError(exception), List.of())), List.of("EMBEDDING_ERROR"),
                    Map.of("embeddingMs", embeddingMs, "vectorDbMs", 0L));
        }
        var embeddingMs = elapsedMs(embeddingStarted);
        var traces = new ArrayList<KnowledgeSearchFacade.QueryTrace>();
        traces.add(new KnowledgeSearchFacade.QueryTrace(String.join(" | ", queryTexts), "EMBEDDING_BATCH",
                vectors.isEmpty() ? "UNAVAILABLE" : "SUCCEEDED", vectors.size(), embeddingMs, "", List.of()));
        var vectorQueries = new ArrayList<KnowledgeRepository.VectorQuery>();
        for (var ordinal = 0; ordinal < Math.min(queryTexts.size(), vectors.size()); ordinal++) {
            var vector = vectors.get(ordinal);
            if (vector.isPresent()) vectorQueries.add(new KnowledgeRepository.VectorQuery(ordinal,
                    queryTexts.get(ordinal), vector.get(), embeddingModel));
        }
        var fallbacks = new ArrayList<String>();
        if (vectors.isEmpty() || vectors.stream().allMatch(java.util.Optional::isEmpty)) {
            fallbacks.add("EMBEDDING_UNAVAILABLE");
        } else if (vectors.stream().anyMatch(java.util.Optional::isEmpty)) {
            fallbacks.add("EMBEDDING_PARTIAL");
        }
        var dbStarted = System.nanoTime();
        try {
            OperationBudget.check();
            var ranks = allowed==null ? repository.batchVectorRank(organizationId, vectorQueries, aiOnly, categoryIds, 48, embeddingDimension)
                : repository.batchVectorRank(organizationId,vectorQueries,aiOnly,categoryIds,allowed,48,embeddingDimension);
            var dbMs = elapsedMs(dbStarted);
            traces.addAll(rankTraces("VECTOR", queryTexts, ranks, dbMs, "SUCCEEDED"));
            return new ChannelResult(ranks, List.copyOf(traces), List.copyOf(fallbacks),
                    Map.of("embeddingMs", embeddingMs, "vectorDbMs", dbMs));
        } catch (RuntimeException exception) {
            var dbMs = elapsedMs(dbStarted);
            fallbacks.add(com.jsd.aird.shared.resource.ResourceFailures.code(exception)==ApiErrorCode.OPERATION_TIMEOUT?"VECTOR_TIMEOUT":"VECTOR_ERROR");
            traces.addAll(rankTraces("VECTOR", queryTexts, List.of(), dbMs, "FAILED"));
            log.warn("Batch vector search failed; continuing with lexical retrieval", exception);
            return new ChannelResult(List.of(), List.copyOf(traces), List.copyOf(fallbacks),
                    Map.of("embeddingMs", embeddingMs, "vectorDbMs", dbMs));
        }
    }

    private List<String> searchVariants(KnowledgeSearchFacade.SearchRequest request) {
        var values = new java.util.LinkedHashSet<String>();
        addQuery(values, request.originalQuery());
        addQuery(values, request.query());
        request.queryVariants().forEach(value -> addQuery(values, value));
        request.requiredFacts().forEach(value -> addQuery(values, value.retrievalQuery()));
        var dynamicTerms = searchPhrases(request);
        if (!dynamicTerms.isEmpty()) addQuery(values, String.join(" ", dynamicTerms));
        return values.stream().limit(16).toList();
    }

    private List<String> searchPhrases(KnowledgeSearchFacade.SearchRequest request) {
        var values = new java.util.LinkedHashSet<String>();
        for (var term : request.retrievalTerms()) {
            addQuery(values, term.text());
            term.aliases().forEach(value -> addQuery(values, value));
        }
        return values.stream().limit(48).toList();
    }

    private List<String> vectorQueries(KnowledgeSearchFacade.SearchRequest request) {
        var values = new java.util.LinkedHashSet<String>();
        addQuery(values, request.originalQuery());
        addQuery(values, request.query());
        request.requiredFacts().forEach(value -> addQuery(values, value.retrievalQuery()));
        return values.stream().limit(5).toList();
    }

    private void addQuery(java.util.LinkedHashSet<String> values, String value) {
        if (StringUtils.hasText(value)) values.add(value.strip());
    }

    static List<String> discoveryQueries(String query) {
        if (!StringUtils.hasText(query)) return List.of();
        var result = new LinkedHashSet<String>();
        // A quoted document title is a discovery term, not the whole question.
        // Keep the original wording as well; no generated aliases or extra model call.
        var matcher = java.util.regex.Pattern.compile("《([^《》]{2,300})》").matcher(query);
        while (matcher.find() && result.size() < 8) result.add(matcher.group(1).strip());
        result.add(query.strip());
        return List.copyOf(result);
    }

    private List<KnowledgeSearchFacade.QueryTrace> rankTraces(String channel, List<String> queries,
                                                               List<KnowledgeRepository.RankedChunk> ranks,
                                                               long elapsedMs, String status) {
        var grouped = new LinkedHashMap<Integer, List<KnowledgeRepository.RankedChunk>>();
        if (ranks != null) {
            ranks.forEach(rank -> grouped.computeIfAbsent(rank.queryOrdinal(), ignored -> new ArrayList<>()).add(rank));
        }
        var result = new ArrayList<KnowledgeSearchFacade.QueryTrace>();
        for (var ordinal = 0; ordinal < queries.size(); ordinal++) {
            var rows = grouped.getOrDefault(ordinal, List.of()).stream()
                    .sorted(java.util.Comparator.comparingInt(KnowledgeRepository.RankedChunk::rank)).toList();
            result.add(new KnowledgeSearchFacade.QueryTrace(queries.get(ordinal), channel, "SUCCEEDED".equals(status)&&rows.isEmpty()?"EMPTY":status, rows.size(),
                    elapsedMs, "", rows.stream().limit(10).map(KnowledgeRepository.RankedChunk::chunkId).toList()));
        }
        return List.copyOf(result);
    }

    private KnowledgeSearchFacade.QueryTrace queryTrace(String query, String channel, String status,
                                                        List<KnowledgeRepository.SearchRow> rows,
                                                        long started, String error) {
        var safeRows = rows == null ? List.<KnowledgeRepository.SearchRow>of() : rows;
        var safeError = error == null ? "" : error;
        if (safeError.length() > 300) safeError = safeError.substring(0, 300);
        return new KnowledgeSearchFacade.QueryTrace(query, channel, "SUCCEEDED".equals(status)&&safeRows.isEmpty()?"EMPTY":status, safeRows.size(), elapsedMs(started), safeError,
                safeRows.stream().limit(10).map(KnowledgeRepository.SearchRow::chunkId).toList());
    }

    private String safeTraceError(Exception exception) {
        var value = exception.getMessage() == null ? exception.getClass().getSimpleName() : exception.getMessage();
        return value.substring(0, Math.min(300, value.length()));
    }

    private long elapsedMs(long started) {
        return Math.max(0, (System.nanoTime() - started) / 1_000_000);
    }

    public void markIndexStale(UUID organizationId, UUID documentId, UUID versionId, UUID reviewRevisionId) {
        for (var step : List.of("CHUNK", "BM25_INDEX", "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension)) {
            repository.startProcessingStep(organizationId, documentId, versionId, reviewRevisionId, step,
                    "knowledge-index", lexicalAnalyzer.version(), null);
            repository.finishProcessingStep(organizationId, versionId, reviewRevisionId, step,
                    "VECTOR_INDEX".equals(step) && !repository.isAiApproved(organizationId, documentId)
                            ? "NOT_REQUIRED" : "STALE", null, null);
        }
    }

    public KnowledgeGovernanceRepository.PublicationRow buildAndPublish(UUID organizationId, UUID actorId,
                                                                         UUID documentId, UUID versionId,
                                                                         UUID reviewRevisionId, int expectedLockVersion) {
        return buildAndPublish(organizationId, actorId, documentId, versionId, reviewRevisionId,
                expectedLockVersion, false);
    }

    public KnowledgeGovernanceRepository.PublicationRow buildAndPublish(UUID organizationId, UUID actorId,
                                                                         UUID documentId, UUID versionId,
                                                                         UUID reviewRevisionId, int expectedLockVersion,
                                                                         boolean authorizeAi) {
        var review = governance.review(organizationId, documentId, versionId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "待发布内容不存在"));
        if (review.reviewRevision() == null || !reviewRevisionId.equals(review.reviewRevision().id())
                || !"BUILDING".equals(review.reviewRevision().status())) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "待发布内容已被新的修订替代");
        }
        var prepared = prepareIndex(organizationId, documentId, versionId, reviewRevisionId, review.title(),
                review.reviewRevision().confirmedDocument(), review.reviewRevision().excludedReviewNodeIds(),
                review.sourceNodes());

        // Embedding calls must finish before opening a database transaction. A slow
        // remote provider otherwise leaves the connection idle until PostgreSQL kills it.
        if (publicationTransaction != null) {
            try (var budget = OperationBudget.heavyDatabaseWrite(publicationSqlMillis, publicationTransactionMillis)) {
                return publicationTransaction.execute(ignored -> publishPrepared(organizationId, actorId,
                        documentId, versionId, reviewRevisionId, expectedLockVersion, authorizeAi, prepared));
            }
        }
        return publishPrepared(organizationId, actorId, documentId, versionId,
                reviewRevisionId, expectedLockVersion, authorizeAi, prepared);
    }

    private KnowledgeGovernanceRepository.PublicationRow publishPrepared(UUID organizationId, UUID actorId,
            UUID documentId, UUID versionId, UUID reviewRevisionId, int expectedLockVersion,
            boolean authorizeAi, PreparedIndex prepared) {

        repository.startProcessingStep(organizationId, documentId, versionId, reviewRevisionId,
                "CHUNK", "block-aware-chunker", lexicalAnalyzer.version(), prepared.textHash());
        long writeStarted = System.nanoTime();
        boolean writeSucceeded = false;
        try {
            repository.replaceChunks(documentId, versionId, reviewRevisionId, prepared.writes());
            writeSucceeded = true;
        } finally {
            log.info("Knowledge index write documentId={} versionId={} chunks={} elapsedMs={} outcome={}",
                    documentId, versionId, prepared.writes().size(),
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - writeStarted),
                    writeSucceeded ? "SUCCEEDED" : "FAILED");
        }
        repository.finishProcessingStep(organizationId, versionId, reviewRevisionId, "CHUNK", "SUCCEEDED", prepared.textHash(), null);
        repository.startProcessingStep(organizationId, documentId, versionId, reviewRevisionId,
                "BM25_INDEX", "postgresql-bm25", lexicalAnalyzer.version(), prepared.textHash());
        repository.finishProcessingStep(organizationId, versionId, reviewRevisionId, "BM25_INDEX", "SUCCEEDED", prepared.textHash(), null);
        if (prepared.aiApproved()) {
            repository.startProcessingStep(organizationId, documentId, versionId, reviewRevisionId,
                    "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "pgvector", embeddingModel, prepared.textHash());
            repository.finishProcessingStep(organizationId, versionId, reviewRevisionId, "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "SUCCEEDED", prepared.textHash(), null);
        } else {
            repository.finishProcessingStep(organizationId, versionId, reviewRevisionId, "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "NOT_REQUIRED", null, null);
        }

        var publication = governance.publish(organizationId, actorId, documentId, versionId,
                reviewRevisionId, expectedLockVersion);
        if (publication == null) throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "发布内容已发生变化，请刷新后重试");
        if (authorizeAi) {
            if (!governance.updateAiUsage(organizationId, actorId, documentId, "APPROVE", "知识文档发布后默认授权")) {
                throw new ApiException(ApiErrorCode.AI_DOCUMENT_NOT_APPROVED, "当前文档不可授权 AI 使用");
            }
            audit.append(organizationId, actorId, "KB_AI_GRANT_APPROVE", "KB_DOCUMENT", documentId,
                    objectMapper.createObjectNode().put("reason", "知识文档发布后默认授权"));
            if (!prepared.aiApproved()) {
                enqueueVectorBuild(organizationId, documentId, publication.id(), publication.reviewRevisionId());
            }
        }
        appendIngestAudit(organizationId, actorId, "KB_DOCUMENT_PUBLISHED", documentId,
                objectMapper.createObjectNode().put("publicationId", publication.id().toString())
                        .put("reviewRevisionId", reviewRevisionId.toString()));
        return publication;
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public void rebuildPublishedIndex(UUID organizationId, UUID documentId) {
        rebuildPublishedIndex(organizationId, documentId, null, null, null);
    }

    public record IndexModel(String model, int dimension) { }

    public IndexModel indexModel() { return new IndexModel(embeddingModel, embeddingDimension); }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public void rebuildPublishedIndex(UUID organizationId, UUID documentId, UUID expectedPublicationId,
                                      String expectedModel, Integer expectedDimension) {
        rebuildPublishedIndex(organizationId, documentId, expectedPublicationId, expectedModel, expectedDimension, false);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public void rebuildPublishedIndex(UUID organizationId, UUID documentId, UUID expectedPublicationId,
                                      String expectedModel, Integer expectedDimension, boolean vectorsOnly) {
        if ((expectedModel != null && !java.util.Objects.equals(expectedModel, embeddingModel))
                || (expectedDimension != null && expectedDimension != embeddingDimension)) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "重建任务与 Worker 的向量模型或维度不一致，请核对配置");
        }
        var document = repository.findDocument(organizationId, documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        var publication = governance.currentPublication(organizationId, documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "当前发布不存在"));
        if (expectedPublicationId != null && !expectedPublicationId.equals(publication.id())) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "发布版本已变化，请重新清点后重建");
        }
        if (vectorsOnly) {
            buildVectors(organizationId, documentId, publication.id(), publication.reviewRevisionId());
            return;
        }
        // Keep the existing atomic full-index replacement. The vector-only path above
        // deliberately has no enclosing transaction: each guarded vector write commits
        // independently, so remote inference cannot expire or roll back the whole file.
        Runnable fullRebuild = () -> {
            var snapshot = governance.publishedContent(organizationId, documentId, publication.id())
                    .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "当前发布快照不存在"));
            var prepared = prepareIndex(organizationId, documentId, publication.versionId(),
                    publication.reviewRevisionId(), document.title(), snapshot.confirmedDocument(),
                    snapshot.excludedReviewNodeIds(), snapshot.sourceNodes());
            replacePreparedIndex(organizationId, documentId, publication, prepared);
        };
        if (publicationTransaction == null) fullRebuild.run();
        else publicationTransaction.executeWithoutResult(status -> fullRebuild.run());
    }

    @Transactional
    public int rebuildAllPublishedIndexes(UUID organizationId) {
        var preparedPublications = new ArrayList<PreparedPublication>();
        for (var document : repository.listDocuments(organizationId, null, null,
                null, null, "ACTIVE", null, 1, 1000)) {
            var publication = governance.currentPublication(organizationId, document.id()).orElse(null);
            if (publication == null) continue;
            var snapshot = governance.publishedContent(organizationId, document.id(), publication.id())
                    .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND,
                            "当前发布快照不存在：" + document.title()));
            var prepared = prepareIndex(organizationId, document.id(), publication.versionId(),
                    publication.reviewRevisionId(), document.title(), snapshot.confirmedDocument(),
                    snapshot.excludedReviewNodeIds(), snapshot.sourceNodes());
            preparedPublications.add(new PreparedPublication(document.id(), publication, prepared));
        }
        if (preparedPublications.isEmpty()) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "没有可重建的当前发布索引");
        }
        for (var item : preparedPublications) {
            replacePreparedIndex(organizationId, item.documentId(), item.publication(), item.prepared());
        }
        return preparedPublications.size();
    }

    private void replacePreparedIndex(UUID organizationId, UUID documentId,
                                      KnowledgeGovernanceRepository.PublicationRow publication,
                                      PreparedIndex prepared) {
        repository.startProcessingStep(organizationId, documentId, publication.versionId(),
                publication.reviewRevisionId(), "CHUNK", "block-aware-chunker", lexicalAnalyzer.version(),
                prepared.textHash());
        repository.replaceChunks(documentId, publication.versionId(), publication.reviewRevisionId(), prepared.writes());
        repository.finishProcessingStep(organizationId, publication.versionId(), publication.reviewRevisionId(),
                "CHUNK", "SUCCEEDED", prepared.textHash(), null);
        repository.startProcessingStep(organizationId, documentId, publication.versionId(),
                publication.reviewRevisionId(), "BM25_INDEX", "postgresql-bm25", lexicalAnalyzer.version(),
                prepared.textHash());
        repository.finishProcessingStep(organizationId, publication.versionId(), publication.reviewRevisionId(),
                "BM25_INDEX", "SUCCEEDED", prepared.textHash(), null);
        repository.startProcessingStep(organizationId, documentId, publication.versionId(),
                publication.reviewRevisionId(), "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "pgvector", embeddingModel, prepared.textHash());
        repository.finishProcessingStep(organizationId, publication.versionId(), publication.reviewRevisionId(),
                "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, prepared.aiApproved() ? "SUCCEEDED" : "NOT_REQUIRED", prepared.textHash(), null);
        if(prepared.aiApproved()&&(!autoIndexModel().model().equals(embeddingModel)||autoIndexModel().dimension()!=embeddingDimension))
            enqueueVectorBuild(organizationId,documentId,publication.id(),publication.reviewRevisionId());
    }

    private PreparedIndex prepareIndex(UUID organizationId, UUID documentId, UUID versionId, UUID reviewRevisionId,
                                       String title, JsonNode confirmedDocument, List<UUID> excludedReviewNodeIds,
                                       List<KnowledgeGovernanceRepository.SourceNodeView> sourceNodes) {
        var projection = documents.project(confirmedDocument, excludedReviewNodeIds);
        List<BlockAwareChunker.ChunkDraft> chunks;
        try {
            chunks = blockAwareChunker.chunk(title, projection.nodes(), sourceNodes,
                    governance.largeTableRows(organizationId, reviewRevisionId));
        } catch (BlockAwareChunker.ChunkLimitException error) {
            log.warn("Knowledge chunk limit documentId={} versionId={} {}", documentId, versionId, error.getMessage());
            throw error;
        }
        if (chunks.stream().noneMatch(chunk -> "CHILD".equals(chunk.role()))) {
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "确认文本没有可检索内容");
        }
        var textHash = sha256(chunks.stream().map(BlockAwareChunker.ChunkDraft::content)
                .collect(java.util.stream.Collectors.joining("\n", "\n", "")));
        var aiApproved = repository.isAiApproved(organizationId, documentId);
        var embedding = aiApproved ? embeddings.getIfAvailable() : null;
        if (aiApproved && embedding == null) throw new IllegalStateException("向量服务暂不可用");
        var childTexts = chunks.stream().filter(chunk -> "CHILD".equals(chunk.role()))
                .map(BlockAwareChunker.ChunkDraft::content).toList();
        var childVectors = new ArrayList<String>();
        if (aiApproved) {
            for (int start = 0; start < childTexts.size();) {
                int end = embeddingBatchEnd(childTexts, start);
                childVectors.addAll(requireEmbeddingBatch(embedding, childTexts.subList(start, end)));
                start = end;
            }
        }
        int vectorIndex = 0;
        var writes = new ArrayList<KnowledgeRepository.ChunkWrite>();
        for (var index = 0; index < chunks.size(); index++) {
            var block = chunks.get(index);
            var child = "CHILD".equals(block.role());
            var analysis = child ? lexicalAnalyzer.analyzeDocument(block.content())
                    : new LexicalAnalyzer.Analysis(Map.of(), 0);
            var terms = analysis.frequencies().entrySet().stream()
                    .map(item -> new KnowledgeRepository.TermFrequency(item.getKey(), item.getValue())).toList();
            String vector = null;
            if (aiApproved && child) vector = childVectors.get(vectorIndex++);
            var anchor = block.primaryAnchor();
            writes.add(new KnowledgeRepository.ChunkWrite(block.chunkKey(), block.parentKey(), block.role(), index,
                    block.firstPage(), block.headingPath().isEmpty() ? null : String.join(" > ", block.headingPath()),
                    block.content(), vector, analysis.documentLength(), block.modelTokenLength(),
                    lexicalAnalyzer.version(), vector == null ? null : embeddingModel, terms, block.headingPath(),
                    block.reviewNodeIds(), block.sourceNodeKeys(), json(anchor), json(block.anchors()),
                    json(block.relations()), anchorText(anchor, "sheetName"), anchorText(anchor, "range"),
                    anchorText(anchor, "paragraphId"), anchorDoubles(anchor, "polygon"), anchorLong(anchor, "startMs"),
                    anchorLong(anchor, "endMs")));
        }
        return new PreparedIndex(List.copyOf(writes), textHash, aiApproved);
    }

    private record PreparedIndex(List<KnowledgeRepository.ChunkWrite> writes, String textHash, boolean aiApproved) { }

    private record PreparedPublication(UUID documentId,
                                       KnowledgeGovernanceRepository.PublicationRow publication,
                                       PreparedIndex prepared) { }

    private record ChannelResult(List<KnowledgeRepository.RankedChunk> ranks,
                                 List<KnowledgeSearchFacade.QueryTrace> traces,
                                 List<String> fallbacks,
                                 Map<String, Long> timings,
                                 List<KnowledgeRepository.SearchRow> rows) {
        private ChannelResult(List<KnowledgeRepository.RankedChunk> ranks, List<KnowledgeSearchFacade.QueryTrace> traces,
                              List<String> fallbacks, Map<String, Long> timings) {
            this(ranks, traces, fallbacks, timings, List.of());
        }

        private ChannelResult {
            ranks = ranks == null ? List.of() : List.copyOf(ranks);
            traces = traces == null ? List.of() : List.copyOf(traces);
            fallbacks = fallbacks == null ? List.of() : List.copyOf(fallbacks);
            timings = timings == null ? Map.of() : Map.copyOf(timings);
            rows = rows == null ? List.of() : List.copyOf(rows);
        }
    }

    public void buildVectors(UUID organizationId, UUID documentId, UUID publicationId, UUID reviewRevisionId) {
        if (!repository.isAiApproved(organizationId, documentId)) {
            repository.clearDocumentEmbeddings(organizationId, documentId);
            return;
        }
        var publication = governance.currentPublicationById(organizationId, publicationId)
                .filter(value -> reviewRevisionId.equals(value.reviewRevisionId()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "发布版本已经切换"));
        var provider = embeddings.getIfAvailable();
        if (provider == null) throw new IllegalStateException("向量服务暂不可用");
        repository.startProcessingStep(organizationId, documentId, publication.versionId(), reviewRevisionId,
                "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "pgvector", embeddingModel, null);
        var chunks = repository.chunksForEmbedding(organizationId, documentId, reviewRevisionId,embeddingModel,embeddingDimension);
        var texts = chunks.stream().map(KnowledgeRepository.ChunkEmbeddingRow::content).toList();
        for (int start = 0; start < chunks.size();) {
            if (!repository.isAiApproved(organizationId, documentId)) {
                repository.clearDocumentEmbeddings(organizationId, documentId);
                return;
            }
            int end = embeddingBatchEnd(texts, start);
            // Validate every result before persisting the batch; never misalign chunks and vectors.
            var vectors = requireEmbeddingBatch(provider, texts.subList(start, end));
            for (int index = start; index < end; index++) {
                repository.updateChunkEmbedding(organizationId, chunks.get(index).id(), vectors.get(index - start), embeddingModel);
            }
            start = end;
        }
        repository.finishProcessingStep(organizationId, publication.versionId(), reviewRevisionId,
                "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "SUCCEEDED", null, null);
    }

    private int embeddingBatchEnd(List<String> texts, int start) {
        int limit = Math.max(1, Math.min(64, embeddingBuildBatchSize));
        int end = start, characters = 0;
        while (end < texts.size() && end - start < limit) {
            int length = texts.get(end).length();
            if (end > start && characters + length > 32000) break;
            characters += length;
            end++;
        }
        return end;
    }

    private List<String> requireEmbeddingBatch(KnowledgeEmbeddingFacade provider, List<String> texts) {
        var vectors = provider.embedVectors(texts);
        if (vectors == null || vectors.size() != texts.size()
                || vectors.stream().anyMatch(value -> value == null || value.isEmpty() || value.get().isBlank()))
            throw new IllegalStateException("批量向量服务未返回完整结果，请检查模型、维度或减小构建批次");
        return vectors.stream().map(java.util.Optional::orElseThrow).toList();
    }

    public void failIndex(UUID organizationId, UUID documentId, UUID versionId, UUID reviewRevisionId, Exception exception) {
        var error = indexFailureReason(exception);
        governance.failRevision(organizationId, reviewRevisionId, error);
        for (var step : List.of("CHUNK", "BM25_INDEX", "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension)) {
            repository.finishProcessingStep(organizationId, versionId, reviewRevisionId, step, "FAILED", null, error);
        }
    }

    private String indexFailureReason(Exception exception) {
        if (ResourceFailures.isProgramLimitExceeded(exception)) {
            return "发布索引超出 PostgreSQL 程序限制（SQLSTATE 54000），请检查 Worker 日志中的分块大小后重试。";
        }
        var original = exception instanceof org.springframework.transaction.TransactionSystemException transaction
                ? transaction.getOriginalException() : exception;
        for (Throwable cause = original; cause != null; cause = cause.getCause()) {
            if (cause instanceof java.sql.SQLException sql && sql.getSQLState() != null) {
                return switch (sql.getSQLState()) {
                    case "57014" -> "发布索引写入被 PostgreSQL 取消（SQLSTATE 57014），请检查语句超时和 Worker 取消记录。";
                    case "55P03" -> "发布索引未能取得数据库锁（SQLSTATE 55P03）。";
                    default -> "发布索引写入数据库失败（SQLSTATE " + sql.getSQLState() + "），详细原因见 Worker 日志。";
                };
            }
        }
        return safeError(exception);
    }

    public void failVector(UUID organizationId, UUID documentId, UUID publicationId, UUID reviewRevisionId,
                           Exception exception) {
        governance.currentPublicationById(organizationId, publicationId)
                .filter(publication -> reviewRevisionId.equals(publication.reviewRevisionId()))
                .ifPresent(publication -> repository.finishProcessingStep(organizationId, publication.versionId(),
                        reviewRevisionId, "VECTOR_INDEX:"+embeddingModel+":"+embeddingDimension, "FAILED", null, safeError(exception)));
    }

    private void enqueueVectorBuild(UUID organizationId, UUID documentId, UUID publicationId, UUID reviewRevisionId) {
        var target=autoIndexModel();
        var payload = objectMapper.createObjectNode().put("expectedEmbeddingModel",target.model()).put("expectedEmbeddingDimension",target.dimension()).put("organizationId", organizationId.toString())
                .put("documentId", documentId.toString()).put("publicationId", publicationId.toString())
                .put("reviewRevisionId", reviewRevisionId.toString());
        async.enqueue(organizationId, "KB_BUILD_KNOWLEDGE_VECTOR", payload,
                "kb-vector:" + publicationId + ":"+com.jsd.aird.shared.evidence.EvidenceProtocol.sha(target.model()+":"+target.dimension()).substring(0,32)+":" + System.currentTimeMillis(), 55);
    }

    public void ingest(UUID organizationId, UUID actorId, UUID documentId, UUID versionId, UUID fileId) {
        repository.updateProcessing(documentId, versionId);
        var version = repository.findVersion(organizationId, versionId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在"));
        String attemptedProvider = null;
        UUID activeParseRunId = null;
        try {
            repository.startProcessingStep(organizationId, documentId, versionId, null,
                    "SCAN", "safety-scanner", null, version.sha256());
            var scan = scan(organizationId, fileId, version);
            if (scan.status() != FileSafetyScanner.ScanResult.Status.SAFE) {
                activeParseRunId = governance.createParseRun(organizationId, actorId, documentId, versionId, "FAILED", null,
                        "safety-scanner", null, scan.reason(),
                        objectMapper.createObjectNode().put("scanStatus", scan.status().name()), List.of(), List.of()).id();
                repository.finishProcessingStep(organizationId, versionId, null, "SCAN",
                        scan.status() == FileSafetyScanner.ScanResult.Status.UNAVAILABLE ? "PENDING_PROVIDER" : "FAILED",
                        null, scan.reason());
                repository.attachProcessingSteps(organizationId, versionId, activeParseRunId);
                repository.updateScanStatus(documentId, scan.status().name());
                repository.markFailed(documentId, versionId,
                        scan.status() == FileSafetyScanner.ScanResult.Status.REJECTED ? "REJECTED" : "FAILED",
                        scan.reason());
                return;
            }
            repository.updateScanStatus(documentId, "SAFE");
            repository.finishProcessingStep(organizationId, versionId, null, "SCAN", "SUCCEEDED", version.sha256(), null);
            var imageSource = ImageDocumentParser.isImageSource(version.originalName(), version.contentType());
            var mediaProvider = imageSource ? null : mediaProviders.stream()
                    .filter(candidate -> candidate.supports(version.originalName(), version.contentType()))
                    .sorted((left, right) -> Boolean.compare(right.isConfigured(), left.isConfigured()))
                    .findFirst().orElse(null);
            var parser = parsers.stream().filter(candidate -> candidate.supports(version.originalName(), version.contentType()))
                    .findFirst().orElse(null);
            if (mediaProvider != null && parser != null) {
                try (var stored = storage.open(organizationId, fileId)) {
                    if (!mediaProvider.requiresExternalExtraction(stored.stream(), version.originalName())) {
                        mediaProvider = null;
                    }
                }
            }
            if (parser == null && mediaProvider == null) {
                activeParseRunId = governance.createParseRun(organizationId, actorId, documentId, versionId, "FAILED", null,
                        "unsupported-format", null, "当前文件格式暂不支持",
                        objectMapper.createObjectNode().put("supported", false), List.of(), List.of()).id();
                repository.attachProcessingSteps(organizationId, versionId, activeParseRunId);
                repository.markFailed(documentId, versionId, "REJECTED", "当前文件格式暂不支持");
                return;
            }
            DocumentParser.ParsedDocument parsed;
            repository.startProcessingStep(organizationId, documentId, versionId, null, "PARSE",
                    mediaProvider == null ? parser.getClass().getSimpleName() : mediaProvider.getClass().getSimpleName(), null, version.sha256());
            attemptedProvider = mediaProvider == null ? parser.getClass().getSimpleName() : mediaProvider.getClass().getSimpleName();
            if (mediaProvider != null) {
                if (!mediaProvider.isConfigured()) {
                    activeParseRunId = governance.createParseRun(organizationId, actorId, documentId, versionId, "FAILED",
                            null, mediaProvider.getClass().getSimpleName(), null, "解析服务暂不可用",
                            objectMapper.createObjectNode().put("configured", false), List.of(), List.of()).id();
                    repository.finishProcessingStep(organizationId, versionId, null, "PARSE", "PENDING_PROVIDER", null,
                            "解析服务暂不可用");
                    repository.attachProcessingSteps(organizationId, versionId, activeParseRunId);
                    repository.markFailed(documentId, versionId, "PENDING_PROVIDER", "解析服务暂不可用");
                    appendIngestAudit(organizationId, actorId, "KB_PARSE_PROVIDER_UNAVAILABLE", documentId,
                            objectMapper.createObjectNode().put("versionId", versionId.toString()));
                    return;
                }
                try (var stored = storage.open(organizationId, fileId)) {
                    var publicUrl = storage.presignedUrl(organizationId, fileId, presignExpiry).orElse(null);
                    parsed = mediaProvider.extract(stored.stream(), version.originalName(),
                            new MediaExtractionProvider.ExtractionContext(fileId, version.contentType(), version.size(), publicUrl));
                }
            } else {
                if (!parser.isConfigured()) {
                    activeParseRunId = governance.createParseRun(organizationId, actorId, documentId, versionId, "FAILED",
                            null, parser.getClass().getSimpleName(), null, parser.unavailableReason(),
                            objectMapper.createObjectNode().put("configured", false), List.of(), List.of()).id();
                    repository.finishProcessingStep(organizationId, versionId, null, "PARSE", "PENDING_PROVIDER", null,
                            parser.unavailableReason());
                    repository.attachProcessingSteps(organizationId, versionId, activeParseRunId);
                    repository.markFailed(documentId, versionId, "PENDING_PROVIDER", parser.unavailableReason());
                    appendIngestAudit(organizationId, actorId, "KB_PARSE_PROVIDER_UNAVAILABLE", documentId,
                            objectMapper.createObjectNode().put("versionId", versionId.toString()));
                    return;
                }
                try (var stored = storage.open(organizationId, fileId)) {
                    parsed = parser.parse(stored.stream(), version.originalName(),
                            new DocumentParser.ParseContext(organizationId, actorId, fileId,
                                    version.contentType(), version.size(), OcrMode.fromNullable(version.ocrMode()),
                                    version.allowAgentFallback(), documentId, versionId));
                }
            }
            var textHash = sha256(parsed.blocks().stream().map(block -> block.content() == null ? "" : block.content())
                    .reduce("", (left, right) -> left + "\n" + right));
            var effectiveOcrValue = parsed.metadata().get("effectiveOcr");
            var effectiveOcr = effectiveOcrValue instanceof Boolean value ? value : null;
            var parserMode = parsed.metadata().get("mode") == null ?
                    (mediaProvider == null ? "LOCAL" : "PRECISE") : String.valueOf(parsed.metadata().get("mode"));
            repository.updateVersionParseOutcome(organizationId, versionId, effectiveOcr, parserMode,
                    objectMapper.writeValueAsString(parsed.metadata()));
            repository.finishProcessingStep(organizationId, versionId, null, "PARSE", "SUCCEEDED", textHash, null);
            activeParseRunId = governance.createParseRun(organizationId, actorId, documentId, versionId, "SUCCEEDED",
                    parsed.parserVersion(), mediaProvider == null ? parser.getClass().getSimpleName()
                            : mediaProvider.getClass().getSimpleName(), parsed.providerTaskId(), null,
                    parseMetadata(parsed, textHash), parsed.blocks(), parsed.sourceTables()).id();
            repository.attachProcessingSteps(organizationId, versionId, activeParseRunId);
            repository.markReady(documentId, versionId, parsed.parserVersion(), textHash);
            appendIngestAudit(organizationId, actorId, "KB_PARSE_COMPLETED", documentId,
                    objectMapper.createObjectNode().put("versionId", versionId.toString())
                            .put("parserVersion", parsed.parserVersion()).put("blockCount", parsed.blocks().size()));
        } catch (Exception exception) {
            var mediaFailure = exception instanceof MediaExtractionException failure ? failure : null;
            var parsingFailure = exception instanceof DocumentParsingFailure failure ? failure : null;
            try {
                if (activeParseRunId != null) {
                    governance.updateParseRunStatus(organizationId, activeParseRunId, "FAILED", safeError(exception));
                } else {
                    var diagnostic = objectMapper.createObjectNode()
                            .put("requestedOcrMode", version.ocrMode())
                            .put("allowAgentFallback", version.allowAgentFallback())
                            .put("retryable", parsingFailure != null && parsingFailure.retryable())
                            .put("fallbackEligible", parsingFailure != null && parsingFailure.fallbackEligible());
                    if (parsingFailure != null && parsingFailure.httpStatus() != null) {
                        diagnostic.put("httpStatus", parsingFailure.httpStatus());
                    }
                    if (parsingFailure != null && parsingFailure.apiCode() != null) {
                        diagnostic.put("apiCode", parsingFailure.apiCode());
                    }
                    activeParseRunId = governance.createParseRun(organizationId, actorId, documentId, versionId, "FAILED",
                            mediaFailure == null ? null : mediaFailure.model(), attemptedProvider,
                            parsingFailure == null ? mediaFailure == null ? null : mediaFailure.providerTaskId()
                                    : parsingFailure.taskId(), safeError(exception), diagnostic, List.of(), List.of()).id();
                    repository.attachProcessingSteps(organizationId, versionId, activeParseRunId);
                }
                if (activeParseRunId != null) {
                    repository.finishProcessingStep(organizationId, versionId, activeParseRunId, "PARSE", "FAILED",
                            null, safeError(exception));
                }
            } catch (RuntimeException ignored) {
                // The original parser/provider error remains authoritative if failure recording itself is unavailable.
            }
            repository.markFailed(documentId, versionId, "FAILED", safeError(exception));
            appendIngestAudit(organizationId, actorId, "KB_PARSE_FAILED", documentId,
                    objectMapper.createObjectNode().put("versionId", versionId.toString()).put("error", safeError(exception)));
            throw exception instanceof RuntimeException runtime ? runtime : new IllegalStateException(exception);
        }
        if (bibliographyEvents != null) {
            try { bibliographyEvents.publishEvent(new BibliographyService.Parsed(organizationId,actorId,documentId,versionId,activeParseRunId)); }
            catch (RuntimeException failure) { log.error("Bibliography scheduling failed for version {} ({})",versionId,failure.getClass().getSimpleName()); }
        }
    }

    public void ingest(UUID organizationId, UUID documentId, UUID versionId, UUID fileId) {
        ingest(organizationId, null, documentId, versionId, fileId);
    }

    private void appendIngestAudit(UUID organizationId, UUID actorId, String action, UUID documentId, JsonNode detail) {
        if (actorId != null) audit.append(organizationId, actorId, action, "KB_DOCUMENT", documentId, detail);
    }

    private FileSafetyScanner.ScanResult scan(UUID organizationId, UUID fileId, KnowledgeRepository.VersionRow version) {
        try (var file = storage.open(organizationId, fileId)) {
            return scanner.scan(file.stream(), version.originalName(), version.contentType(), version.size());
        } catch (Exception exception) {
            return new FileSafetyScanner.ScanResult(FileSafetyScanner.ScanResult.Status.UNAVAILABLE, "安全扫描服务不可用");
        }
    }

    private JsonNode parseMetadata(DocumentParser.ParsedDocument parsed, String textHash) {
        var result = objectMapper.createObjectNode().put("textSha256", textHash);
        parsed.metadata().forEach((key, value) -> result.set(key, objectMapper.valueToTree(value)));
        return result;
    }

    private String json(Object value) {
        if (value == null) return null;
        try { return objectMapper.writeValueAsString(value); }
        catch (Exception exception) { throw new IllegalStateException("Chunk 来源信息序列化失败", exception); }
    }

    private String anchorText(JsonNode anchor, String field) {
        return anchor != null && anchor.hasNonNull(field) ? anchor.path(field).asText(null) : null;
    }

    private Long anchorLong(JsonNode anchor, String field) {
        return anchor != null && anchor.path(field).isNumber() ? anchor.path(field).asLong() : null;
    }

    private List<Double> anchorDoubles(JsonNode anchor, String field) {
        if (anchor == null || !anchor.path(field).isArray()) return List.of();
        var result = new ArrayList<Double>();
        anchor.path(field).forEach(value -> {
            if (value.isNumber()) result.add(value.asDouble());
            else if (value.isArray()) value.forEach(number -> result.add(number.asDouble()));
        });
        return List.copyOf(result);
    }

    public void requireRevision(UUID documentId,String revision) {
        var actor=ActorContext.required();
        repository.lockDocument(actor.organizationId(),documentId);
        com.jsd.aird.shared.json.RevisionToken.require(revision,get(documentId).getRevision());
    }

    private DocumentView view(KnowledgeRepository.DocumentRow row) {
        return new DocumentView(row.id(), row.title(), row.status(), row.scanStatus(), row.aiStatus(),
                row.currentVersionNo(), row.currentVersionId(), row.originalName(), row.contentType(), row.size(),
                row.sha256(), safeUserError(row.parseError()), row.createdAt(), row.updatedAt(), row.libraryScope(), row.categoryId(), row.categoryName(),
                row.lifecycleStatus(), row.reviewStatus(), row.reviewRevisionStatus(), row.reviewRevision(),
                row.currentPublicationId(), row.currentPublicationNo(),
                List.of(), governance.tags(row.organizationId(), row.id()), governance.sourceInfo(row.organizationId(), row.id()));
    }

    private List<DocumentView> withProjects(com.jsd.aird.shared.security.Actor actor, List<DocumentView> items) {
        if (projectResources == null || items.isEmpty()) return items;
        var links = projectResources.links(actor, ResourceType.KNOWLEDGE_DOCUMENT,
                items.stream().map(DocumentView::id).toList());
        return items.stream().map(item -> new DocumentView(item.id(), item.title(), item.status(), item.scanStatus(),
                item.aiStatus(), item.currentVersionNo(), item.currentVersionId(), item.originalName(), item.contentType(),
                item.size(), item.sha256(), item.parseError(), item.createdAt(), item.updatedAt(), item.libraryScope(),
                item.categoryId(), item.categoryName(), item.lifecycleStatus(), item.reviewStatus(),
                item.reviewRevisionStatus(), item.reviewRevision(),
                item.currentPublicationId(), item.currentPublicationNo(), links.getOrDefault(item.id(), List.of()), item.tags(), item.sourceInfo())).toList();
    }

    private KnowledgeRepository.CategoryRow requireCategory(UUID organizationId, UUID categoryId) {
        return repository.findCategory(organizationId, categoryId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识库分类不存在"));
    }

    private void ensureCategoryNameAvailable(UUID organizationId, String scope, String name,
                                            UUID excludingCategoryId) {
        repository.lockCategoryName(organizationId, scope, name);
        if (repository.categoryNameExists(organizationId, scope, name, excludingCategoryId)) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "当前资料范围下已存在同名分类");
        }
    }

    private KnowledgeRepository.DocumentRow requireDocument(UUID organizationId, UUID documentId) {
        if (ActorContext.current() != null) requireVisible(documentId);
        return repository.findDocument(organizationId, documentId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
    }

    private String normalizeDocumentTitle(String value) {
        if (!StringUtils.hasText(value)) throw new ApiException(ApiErrorCode.BAD_REQUEST, "文件名称不能为空");
        var normalized = value.trim();
        if (normalized.length() > 260) throw new ApiException(ApiErrorCode.BAD_REQUEST, "文件名称不能超过 260 个字符");
        return normalized;
    }

    private String normalizeScope(String value) {
        var normalized = StringUtils.hasText(value) ? value.trim().toUpperCase(Locale.ROOT) : "INTERNAL";
        if (!Set.of("INTERNAL", "EXTERNAL").contains(normalized)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "资料范围只能是 INTERNAL 或 EXTERNAL");
        }
        return normalized;
    }

    private String normalizeName(String value) {
        if (!StringUtils.hasText(value)) throw new ApiException(ApiErrorCode.BAD_REQUEST, "分类名称不能为空");
        var normalized = value.trim();
        if (normalized.length() > 120) throw new ApiException(ApiErrorCode.BAD_REQUEST, "分类名称不能超过 120 个字符");
        return normalized;
    }

    private String normalizeDescription(String value) {
        if (!StringUtils.hasText(value)) return null;
        var normalized = value.trim();
        if (normalized.length() > 240) throw new ApiException(ApiErrorCode.BAD_REQUEST, "分类简介不能超过 240 个字符");
        return normalized;
    }

    private VersionView versionView(KnowledgeRepository.VersionRow row) {
        return new VersionView(row.id(), row.documentId(), row.versionNo(), row.fileObjectId(), row.originalName(),
                row.contentType(), row.size(), row.sha256(), row.status(), safeUserError(row.errorMessage()),
                row.reviewStatus(), row.reviewRevision(), row.effectiveOcr(), row.parserMode(),
                readJsonObject(row.parserMetadataJson()));
    }

    private JsonNode readJsonObject(String value) {
        if (!StringUtils.hasText(value)) return objectMapper.createObjectNode();
        try { return objectMapper.readTree(value); }
        catch (Exception ignored) { return objectMapper.createObjectNode(); }
    }

    private String safeUserError(String value) {
        if (!StringUtils.hasText(value)) return null;
        var normalized = value.trim();
        if (normalized.contains("Exception") || normalized.contains("java.") || normalized.contains(" at ")) {
            return "文件解析失败，请重新解析或联系管理员";
        }
        return normalized.length() <= 500 ? normalized : normalized.substring(0, 500);
    }

    private KnowledgeSearchFacade.SearchHit toSearchHit(UUID organizationId, KnowledgeRepository.SearchRow row,
                                                         double retrieval, double rrf) {
        var provenance = row.provenance();
        var primary = provenance == null ? null : readJsonNullable(provenance.primaryAnchorJson());
        Integer pageNo = row.pageNo();
        if (primary != null && primary.path("page").isNumber()) {
            pageNo = primary.path("page").asInt();
        }
        return new KnowledgeSearchFacade.SearchHit(row.chunkId(), row.documentId(), row.versionId(), row.title(),
                row.originalName(), pageNo, row.section(), row.content(), rrf, retrieval, rrf, rrf,
                "KNOWLEDGE_CHUNK", null, null,
                provenance == null ? null : provenance.primaryAnchorJson(), row.chunkNo(),
                primary,
                provenance == null ? List.of() : readJsonArray(provenance.anchorsJson()),
                provenance == null ? List.of() : provenance.reviewNodeIds(),
                provenance == null ? List.of() : provenance.sourceNodeKeys());
    }

    private JsonNode readJsonNullable(String value) {
        if (!StringUtils.hasText(value)) return null;
        try { return objectMapper.readTree(value); } catch (Exception ignored) { return null; }
    }

    private List<JsonNode> readJsonArray(String value) {
        var parsed = readJsonNullable(value);
        if (parsed == null || !parsed.isArray()) return List.of();
        var result = new ArrayList<JsonNode>();
        parsed.forEach(result::add);
        return List.copyOf(result);
    }

    private String safeError(Exception exception) {
        var value = exception.getMessage() == null ? exception.getClass().getSimpleName() : exception.getMessage();
        return value.length() <= 1000 ? value : value.substring(0, 1000);
    }

    private String sha256(String value) {
        try {
            var digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            var result = new StringBuilder();
            for (var item : digest) result.append(String.format("%02x", item));
            return result.toString();
        } catch (Exception exception) {
            throw new IllegalStateException("摘要计算失败", exception);
        }
    }

    private void closeQuietly(FileStorageFacade.StoredFile file) {
        try { file.close(); } catch (Exception ignored) { }
    }

    public record CreateCommand(UUID fileId, String title, String libraryScope, UUID categoryId) { }
    public record GrantCommand(String revision,String action, String reason) { }
    public record CreateVersionCommand(UUID fileId) { }
    public record DocumentView(UUID id, String title, String status, String scanStatus,
                               String aiStatus, int currentVersionNo, UUID currentVersionId, String originalName,
                               String contentType, long size, String sha256, String parseError,
                               java.time.Instant createdAt, java.time.Instant updatedAt, String libraryScope,
                               UUID categoryId, String categoryName, String lifecycleStatus, String reviewStatus,
                               String reviewRevisionStatus, int reviewRevision,
                               UUID currentPublicationId, Integer currentPublicationNo,
                               List<ProjectResourceFacade.RelatedProjectView> relatedProjects,
                               List<String> tags, JsonNode sourceInfo) {
        public String getRevision(){
            return com.jsd.aird.shared.json.RevisionToken.of(id,title,status,scanStatus,aiStatus,currentVersionNo,
                currentVersionId,sha256,updatedAt,libraryScope,categoryId,lifecycleStatus,reviewStatus,
                reviewRevisionStatus,reviewRevision,currentPublicationId,tags,sourceInfo,
                relatedProjects==null?List.of():relatedProjects.stream().sorted(java.util.Comparator.comparing(Object::toString)).toList());
        }
        public List<String> getAllowedActions() {
            return AllowedActions.knowledge(lifecycleStatus, reviewStatus, currentPublicationId != null,
                    relatedProjects != null && !relatedProjects.isEmpty());
        }
    }
    public record ProcessingView(UUID documentId, UUID versionId, String documentStatus, String documentError,
                                 UUID parseRunId, String parseRunStatus, String parseRunError,
                                 java.time.Instant lastAttemptAt, UUID jobId, String jobStatus, int progress,
                                 String currentStage, int attemptCount, int maxAttempts,
                                 java.time.Instant nextAttemptAt, boolean terminal, String lastError,
                                 String providerTaskId, String providerState) { }
    public record VersionView(UUID id, UUID documentId, int versionNo, UUID fileObjectId, String originalName,
                               String contentType, long size, String sha256, String status,
                               String errorMessage, String reviewStatus, int reviewRevision,
                               Boolean effectiveOcr, String parserMode,
                               JsonNode parserMetadata) { }
}
