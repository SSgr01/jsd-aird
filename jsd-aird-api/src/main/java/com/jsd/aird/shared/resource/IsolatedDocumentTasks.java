package com.jsd.aird.shared.resource;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.jsd.aird.shared.resource.*;
import com.jsd.aird.shared.error.*;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

/** File protocol only; the child has no Spring context, credentials or database access. */
@Component
public class IsolatedDocumentTasks {
    private final ObjectMapper json;private final TemporarySpace space;private final IsolatedProcessRunner runner;
    private int heapMiB=512, directMiB=64, metaspaceMiB=128, processors=1;
    private final java.util.concurrent.Semaphore largeWorkbook = new java.util.concurrent.Semaphore(1);
    private long processTimeoutMillis=90000;
    private long experimentWorkbookTimeoutMillis = 600_000;
    @org.springframework.beans.factory.annotation.Autowired
    void configureExperimentWorkbookTimeout(
            @org.springframework.beans.factory.annotation.Value("${app.worker.experiment-workbook-timeout:10m}")
            java.time.Duration timeout) {
        if (timeout.isNegative() || timeout.isZero() || timeout.compareTo(java.time.Duration.ofHours(2)) > 0)
            throw new IllegalArgumentException("Invalid experiment workbook process timeout");
        experimentWorkbookTimeoutMillis = Math.max(1, timeout.toMillis());
    }
    private io.micrometer.core.instrument.Counter xlsTimeouts;
    @org.springframework.beans.factory.annotation.Autowired
    void metrics(io.micrometer.core.instrument.MeterRegistry registry) {
        xlsTimeouts = registry.counter("aird.experiment.workbook.conversion.timeouts");
    }
    @org.springframework.beans.factory.annotation.Autowired
    void configureProcess(
            @org.springframework.beans.factory.annotation.Value("${app.worker.document-process-heap-mib:512}") int heap,
            @org.springframework.beans.factory.annotation.Value("${app.worker.document-process-direct-mib:64}") int direct,
            @org.springframework.beans.factory.annotation.Value("${app.worker.document-process-metaspace-mib:128}") int metaspace,
            @org.springframework.beans.factory.annotation.Value("${app.worker.document-process-cpus:1}") int cpus,
            @org.springframework.beans.factory.annotation.Value("${app.worker.document-process-timeout:90s}") java.time.Duration timeout) {
        if (heap<128 || heap>16384 || direct<16 || direct>4096 || metaspace<64 || metaspace>2048
                || cpus<1 || cpus>32 || timeout.isNegative() || timeout.isZero() || timeout.compareTo(java.time.Duration.ofHours(2))>0)
            throw new IllegalArgumentException("Invalid document process resource limits");
        heapMiB=heap; directMiB=direct; metaspaceMiB=metaspace; processors=cpus;
        processTimeoutMillis=Math.max(1,timeout.toMillis());
    }
    public IsolatedDocumentTasks(ObjectMapper json,TemporarySpace space,IsolatedProcessRunner runner){this.json=json;this.space=space;this.runner=runner;}
    public <T>T execute(String mode,InputStream input,JsonNode argument,Class<T> resultType){
        return executeVerified(mode,input,argument,resultType,null);
    }
    public <T>T executeVerified(String mode,InputStream input,JsonNode argument,Class<T> resultType,String expectedSha){
        return executeArtifact(mode, input, argument, expectedSha, (output, directory) -> {
            long limit=resultType==byte[].class?512L*1024*1024:64L*1024*1024;
            if(Files.size(output)>limit)throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE);
            long estimate=Math.multiplyExact(Files.size(output),resultType==byte[].class?2:4);
            if(estimate>WorkingMemory.limit())throw new ApiException(ApiErrorCode.SERVER_BUSY);
            if(OperationBudget.active())OperationBudget.hold(WorkingMemory.reserve(estimate));
            if(resultType==byte[].class)return resultType.cast(Files.readAllBytes(output));
            return json.readValue(output.toFile(),resultType);
        });
    }

    @FunctionalInterface
    public interface ArtifactReader<T> {
        T read(Path output, Path directory) throws IOException;
    }

    public <T> T executeArtifact(String mode, InputStream input, JsonNode argument, String expectedSha,
                                 ArtifactReader<T> reader) {
        return executeArtifact(mode, input, argument, expectedSha, null, reader);
    }

    public interface Checkpoints {
        Runnable prepare(Path directory, String verifiedSha) throws IOException;
    }

    public <T> T executeArtifact(String mode, InputStream input, JsonNode argument, String expectedSha,
                                 Checkpoints checkpoints, ArtifactReader<T> reader) {
        Path directory=null;
        var reservation=space.reserve(3L*512*1024*1024);
        try{
            directory=space.createDirectory();var source=directory.resolve("input.docx");var arg=directory.resolve("argument.json");var output=directory.resolve("output");
            var digest=java.security.MessageDigest.getInstance("SHA-256");
            try(input;var stream=Files.newOutputStream(source)){BoundedStreams.copy(input,stream,512L*1024*1024,digest);}
            var verifiedSha = java.util.HexFormat.of().formatHex(digest.digest());
            if(expectedSha!=null && !verifiedSha.equals(expectedSha))throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"源文件摘要已变化");
            json.writeValue(arg.toFile(),argument==null?json.nullNode():argument);
            String classpath=System.getProperty("surefire.test.class.path",System.getProperty("java.class.path"));
            classpath=Arrays.stream(classpath.split(java.util.regex.Pattern.quote(File.pathSeparator))).map(entry->Path.of(entry).toAbsolutePath().normalize().toString()).collect(java.util.stream.Collectors.joining(File.pathSeparator));
            boolean experimentWorkbook = Set.of("normalize-xls", "experiment-xlsx", "recover-experiment-images").contains(mode);
            boolean large = experimentWorkbook && Files.size(source) > 64L * 1024 * 1024;
            long timeout = experimentWorkbook ? experimentWorkbookTimeoutMillis : processTimeoutMillis;
            var command=new ArrayList<String>(List.of(Path.of(System.getProperty("java.home"),"bin",System.getProperty("os.name").startsWith("Windows")?"java.exe":"java").toString(),"-Xmx"+heapMiB+"m","-XX:MaxDirectMemorySize="+directMiB+"m","-XX:MaxMetaspaceSize="+metaspaceMiB+"m","-XX:ActiveProcessorCount="+processors,"-Djava.io.tmpdir="+directory,"-cp",classpath));
            // PropertiesLauncher resolves BOOT-INF classes/dependencies in a packaged executable JAR.
            // A development classpath also ends in a dependency JAR, but uses the normal main class.
            if(!classpath.contains(File.pathSeparator) && classpath.endsWith(".jar") && !System.getProperties().containsKey("surefire.test.class.path")){
                command.add(1,"-Dloader.main="+"com.jsd.aird.bootstrap.document.OfficeProcessMain");command.add("org.springframework.boot.loader.launch.PropertiesLauncher");
            }else command.add("com.jsd.aird.bootstrap.document.OfficeProcessMain");
            command.addAll(List.of(mode,source.toString(),arg.toString(),output.toString()));
            if (large && !largeWorkbook.tryAcquire()) throw new ApiException(ApiErrorCode.SERVER_BUSY, "等待大工作簿处理资源");
            try {
                if (checkpoints == null) runner.run(command, directory, timeout);
                else runner.run(command, directory, timeout, checkpoints.prepare(directory, verifiedSha));
            } catch (ApiException error) {
                if (error.errorCode() == ApiErrorCode.OPERATION_TIMEOUT && "normalize-xls".equals(mode)) {
                    if (xlsTimeouts != null) xlsTimeouts.increment();
                    throw new ApiException(ApiErrorCode.OPERATION_TIMEOUT, "XLS 转换超时");
                }
                if (error.errorCode() == ApiErrorCode.OPERATION_TIMEOUT && "experiment-xlsx".equals(mode)) {
                    throw new ApiException(ApiErrorCode.OPERATION_TIMEOUT, "实验工作簿解析超时");
                }
                throw error;
            } finally {
                if (large) largeWorkbook.release();
            }
            if (Set.of("normalize", "normalize-xls", "experiment-xlsx", "experiment-tabular").contains(mode)) {
                var failure = directory.resolve("normalization-failure.json");
                if (Files.isRegularFile(failure) && Files.size(failure) <= 4096) {
                    var error = json.readValue(failure.toFile(), NormalizationFailure.class);
                    throw new ApiException(error.code(), error.message());
                }
            }
            return reader.read(output, directory);
        }catch(IOException|java.security.NoSuchAlgorithmException error){throw new ApiException(ApiErrorCode.BAD_REQUEST,"文档处理产物不可用");}
        finally{if(directory==null || !runner.owns(directory)){
            if(directory!=null)space.deleteAndRelease(directory,reservation);else reservation.close();
        }}
    }

    public record NormalizationFailure(ApiErrorCode code, String message) { }
}
