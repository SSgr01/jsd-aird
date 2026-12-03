package com.jsd.aird.ops.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.infrastructure.LocalFileObjectStorage;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.io.ByteArrayInputStream;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_DATASOURCE_URL", matches = "jdbc:postgresql://(localhost|127\\.0\\.0\\.1)(:\\d+)?/.*")
class ExperimentUploadSessionPostgresTest {
    @TempDir Path disk;

    @Test void resumesAnOwnedSessionAndKeepsOnlyVerifiedParts() throws Exception {
        try (var db = new IsolatedPostgres(Map.of(
                "ops.experiment_upload_session", "sessions", "ops.experiment_upload_part", "parts"))) {
            db.table("sessions", """
                    id uuid PRIMARY KEY, organization_id uuid, actor_id uuid, file_name text, content_type text,
                    size_bytes bigint, fingerprint char(64), part_hashes jsonb, expires_at timestamptz,
                    staged_sha256 char(64), staged_name text, staged_type text,
                    UNIQUE (organization_id,actor_id,fingerprint,file_name,size_bytes)
                    """);
            db.table("parts", "session_id uuid, part_no int, sha256 char(64), PRIMARY KEY (session_id,part_no)");
            var storage = new LocalFileObjectStorage(disk.toString()) {
                @Override public void put(String key, java.io.InputStream source, long size, String mime) {
                    if (key.contains("/staged/")) {
                        assertThat(org.springframework.transaction.support.TransactionSynchronizationManager
                                .isActualTransactionActive()).isFalse();
                    }
                    super.put(key, source, size, mime);
                }
            };
            var repository = mock(FileObjectRepository.class);
            var files = new FileObjectService(storage, repository, "test");
            var transactions = new DataSourceTransactionManager(db.source);
            var implementation = new ExperimentUploadSessionService(db.jdbc, storage, files, new ObjectMapper(), transactions);
            var proxy = new ProxyFactory(implementation);
            proxy.addAdvice(new TransactionInterceptor(transactions,
                    new AnnotationTransactionAttributeSource()));
            var uploads = (ExperimentUploadSessionService) proxy.getProxy();
            var org = UUID.randomUUID();
            var owner = new Actor(org, UUID.randomUUID(), "upload-owner");
            ActorContext.set(owner);
            try {
                byte[] part = new byte[ExperimentUploadSessionService.PART_BYTES];
                var hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(part));
                var hashes = Collections.nCopies(26, hash);
                long size = 200L * 1024 * 1024 + 1;
                var session = uploads.start("sample.xlsx", size, hashes);
                uploads.upload(session.id(), 1, new ByteArrayInputStream(part));
                uploads.upload(session.id(), 1, new ByteArrayInputStream(part));
                var resumed = uploads.start("sample.xlsx", size, hashes);
                assertThat(resumed.id()).isEqualTo(session.id());
                assertThat(resumed.received()).containsExactly(1);
                assertThatThrownBy(() -> uploads.upload(session.id(), 2, new ByteArrayInputStream(new byte[]{1})))
                        .isInstanceOf(ApiException.class);
                assertThatThrownBy(() -> uploads.finish(session.id()))
                        .isInstanceOf(ApiException.class).hasMessageContaining("仍有分片");
                ActorContext.set(new Actor(org, UUID.randomUUID(), "different-owner"));
                assertThatThrownBy(() -> uploads.get(session.id())).isInstanceOf(ApiException.class);
                assertThatThrownBy(() -> uploads.upload(session.id(), 2, new ByteArrayInputStream(part)))
                        .isInstanceOf(ApiException.class);
                ActorContext.set(new Actor(UUID.randomUUID(), owner.userId(), "different-organization"));
                assertThatThrownBy(() -> uploads.finish(session.id())).isInstanceOf(ApiException.class);

                ActorContext.set(owner);
                // An opaque payload isolates the upload boundary from the workbook parser.
                long workbookSize = ExperimentUploadSessionService.MAX_BYTES;
                var fullHash = MessageDigest.getInstance("SHA-256");
                var fullHashes = Collections.nCopies(64, hash);
                var full = uploads.start("large.xlsx", workbookSize, fullHashes);
                for (int index = 1; index <= fullHashes.size(); index++) {
                    uploads.upload(full.id(), index, new ByteArrayInputStream(part));
                    fullHash.update(part);
                }
                var staged = uploads.finish(full.id());
                assertThat(staged.fileId()).isEqualTo(full.id());
                assertThat(staged.size()).isEqualTo(workbookSize);
                assertThat(staged.sha256()).isEqualTo(HexFormat.of().formatHex(fullHash.digest()));
                assertThat(uploads.finish(full.id())).isEqualTo(staged);
                assertThat(uploads.start("large.xlsx", workbookSize, fullHashes).completed()).isEqualTo(staged);
                verify(repository).insert(argThat(
                        file -> file.sha256().equals(staged.sha256()) && file.size() == workbookSize));
                verifyNoMoreInteractions(repository);
                assertThatThrownBy(() -> uploads.start("large.xlsx", workbookSize + 1, fullHashes))
                        .isInstanceOf(ApiException.class).hasMessageContaining("512 MiB");
            } finally {
                ActorContext.clear();
            }
        }
    }
}
