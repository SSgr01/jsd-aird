import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.json.JsonCanonicalizer;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;

import java.nio.file.Files;
import java.nio.file.Path;

class CompileUnifiedLabTemplates {
    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var catalog = new UnifiedLabTemplateCatalog(json);
        var parser = new XlsxStructureParser(json);
        var canonical = new JsonCanonicalizer(json);
        var output = json.createArrayNode();
        boolean specialized = "--specialized".equals(args[0]) || "--specialized-materials".equals(args[0]);
        boolean materialColumns = "--specialized-materials".equals(args[0]) || "--small-molecule-materials".equals(args[0]);
        boolean molecule = "--small-molecule".equals(args[0]) || "--small-molecule-materials".equals(args[0]);
        var codes = molecule ? java.util.List.of(com.jsd.aird.shared.lab.UnifiedLabTemplateCodes.SMALL_MOLECULE)
                : specialized ? com.jsd.aird.shared.lab.UnifiedLabTemplateCodes.INITIAL_CODES.stream().sorted().toList()
                : java.util.List.of(UnifiedLabTemplateCatalog.SYNTHESIS, UnifiedLabTemplateCatalog.TEST);
        for (var code : codes) {
            var path = materialColumns ? Path.of(args[1], com.jsd.aird.shared.lab.UnifiedLabTemplateCodes.name(code)+".xlsx")
                    : specialized || molecule ? Path.of(args[1],code+".xlsx") : Path.of(args[codes.indexOf(code)]);
            try (var stream = Files.newInputStream(path)) {
                var pack = catalog.compile(code, parser.parseInstance(stream));
                var payload = pack.payload();
                if (payload.path("versionNo").asInt() != 2) {
                    throw new IllegalArgumentException("Expected the revised blank templates");
                }
                payload.put("snapshotHash", pack.snapshotHash())
                        .put("schemaHash", canonical.hash(payload.path("schema")))
                        .put("mappingHash", canonical.hash(payload.path("mapping")))
                        .put("dataHash", canonical.hash(json.createObjectNode()))
                        .put("pluginHash", canonical.hash(json.createObjectNode()))
                        .put("workspaceHash", pack.packageHash());
                output.addObject().put("code", code).put("hash", pack.packageHash()).set("payload", payload);
            }
        }
        json.writeValue(Path.of(args[2]).toFile(), output);
    }
}
