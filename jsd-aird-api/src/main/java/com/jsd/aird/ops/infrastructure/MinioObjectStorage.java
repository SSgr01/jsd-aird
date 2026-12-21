package com.jsd.aird.ops.infrastructure;

import java.io.InputStream;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.TimeUnit;

import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.GetPresignedObjectUrlArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.StatObjectArgs;
import io.minio.errors.ErrorResponseException;
import io.minio.http.Method;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "app.storage.provider", havingValue = "minio", matchIfMissing = true)
public class MinioObjectStorage implements ObjectStorage {

    private static final Logger log = LoggerFactory.getLogger(MinioObjectStorage.class);

    private final MinioClient client;
    private final MinioClient publicClient;
    private final String bucket;

    public MinioObjectStorage(
            @Value("${app.storage.endpoint}") String endpoint,
            @Value("${app.storage.public-endpoint:}") String publicEndpoint,
            @Value("${app.storage.access-key}") String accessKey,
            @Value("${app.storage.secret-key}") String secretKey,
            @Value("${app.storage.bucket}") String bucket
    ) {
        this.client = MinioClient.builder()
                .endpoint(endpoint)
                .credentials(accessKey, secretKey)
                .build();
        this.publicClient = publicEndpoint == null || publicEndpoint.isBlank() ? null : MinioClient.builder()
                .endpoint(publicEndpoint.strip().replaceAll("/+$", ""))
                .credentials(accessKey, secretKey)
                .build();
        this.bucket = bucket;
        this.client.setTimeout(TimeUnit.SECONDS.toMillis(3),TimeUnit.SECONDS.toMillis(120),TimeUnit.SECONDS.toMillis(30));
        if(this.publicClient!=null)this.publicClient.setTimeout(TimeUnit.SECONDS.toMillis(3),TimeUnit.SECONDS.toMillis(120),TimeUnit.SECONDS.toMillis(30));
    }

    private void ensureBucket() {
        try {
            if (!client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build())) {
                client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
            }
        } catch (Exception exception) {
            throw new IllegalStateException("MinIO bucket is not available: " + bucket, exception);
        }
    }

    @Override
    public void put(String objectKey, InputStream source, long size, String contentType) {
        try {
            ensureBucket();
            client.putObject(PutObjectArgs.builder()
                    .bucket(bucket)
                    .object(objectKey)
                    .contentType(contentType)
                    .stream(source, size, -1)
                    .build());
        } catch (Exception exception) {
            // Preserve the provider reason for diagnosis without logging the
            // SDK request/response, which can contain signed credentials.
            // Walk wrappers such as ensureBucket's IllegalStateException. Log
            // types and provider codes only: exception messages/stack traces
            // can include signed URLs or credentials.
            var reason = new StringBuilder();
            Throwable cause = exception;
            for (int depth = 0; cause != null && depth < 12; depth++) {
                if (depth > 0) reason.append(" -> ");
                reason.append(cause.getClass().getSimpleName());
                if (cause instanceof ErrorResponseException error) {
                    reason.append("[code=").append(error.errorResponse().code()).append("]");
                }
                if (cause.getCause() == cause) break;
                cause = cause.getCause();
            }
            log.error("Object storage write failed: bucket={}, objectKey={}, size={}, reason={}",
                    bucket, objectKey, size, reason);
            throw new ApiException(ApiErrorCode.SNAPSHOT_PERSIST_FAILED, "对象存储写入失败");
        }
    }

    @Override
    public StoredObject get(String objectKey) {
        return getRange(objectKey, 0, -1);
    }

    @Override
    public StoredObject getRange(String objectKey, long offset, long length) {
        try {
            var args = GetObjectArgs.builder().bucket(bucket).object(objectKey);
            if (length > 0) args.offset(offset).length(length);
            var response = client.getObject(args.build());
            try {
                var contentLength = response.headers().get("Content-Length");
                long size;
                if (contentLength != null) {
                    size = Long.parseLong(contentLength);
                } else {
                    long objectSize = client.statObject(StatObjectArgs.builder().bucket(bucket).object(objectKey).build()).size();
                    size = length > 0 ? Math.min(length, Math.max(0, objectSize - offset)) : objectSize;
                }
                if (size < 0) throw new IllegalStateException("Invalid object size");
                return new StoredObject(response, size, "application/octet-stream");
            } catch (Exception exception) {
                try { response.close(); } catch (Exception closeFailure) { exception.addSuppressed(closeFailure); }
                throw exception;
            }
        } catch (Exception exception) {
            throw new ApiException(ApiErrorCode.FILE_NOT_READY, "对象存储读取失败");
        }
    }

    @Override
    public Optional<String> presignedGetUrl(String objectKey, Duration expiry) {
        if (publicClient == null || objectKey == null || objectKey.isBlank()) return Optional.empty();
        try {
            var seconds = Math.max(60, Math.min(7 * 24 * 60 * 60, expiry == null ? 900 : expiry.toSeconds()));
            return Optional.of(publicClient.getPresignedObjectUrl(GetPresignedObjectUrlArgs.builder()
                    .method(Method.GET)
                    .bucket(bucket)
                    .object(objectKey)
                    .expiry((int) seconds, TimeUnit.SECONDS)
                    .build()));
        } catch (Exception exception) {
            throw new IllegalStateException("MinIO 公网预签名 URL 生成失败", exception);
        }
    }

    @Override
    public Optional<String> presignedPutUrl(String objectKey, Duration expiry) {
        if (publicClient == null || objectKey == null || objectKey.isBlank()) return Optional.empty();
        try {
            ensureBucket();
            var seconds = Math.max(60, Math.min(7 * 24 * 60 * 60, expiry == null ? 900 : expiry.toSeconds()));
            return Optional.of(publicClient.getPresignedObjectUrl(GetPresignedObjectUrlArgs.builder()
                    .method(Method.PUT)
                    .bucket(bucket)
                    .object(objectKey)
                    .expiry((int) seconds, TimeUnit.SECONDS)
                    .build()));
        } catch (Exception exception) {
            throw new IllegalStateException("MinIO 公网预签名上传 URL 生成失败", exception);
        }
    }

    @Override
    public void delete(String objectKey) {
        try {
            client.removeObject(RemoveObjectArgs.builder()
                    .bucket(bucket)
                    .object(objectKey)
                    .build());
        } catch (Exception exception) {
            throw new ApiException(ApiErrorCode.INTERNAL_ERROR, "对象存储清理失败");
        }
    }
}
