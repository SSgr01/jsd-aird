package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.rnd.api.ExperimentDraftFacade;
import com.jsd.aird.rnd.application.port.ExperimentRepository;
import com.jsd.aird.rnd.domain.ExperimentModels;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.json.JsonCanonicalizer;
import com.jsd.aird.shared.security.*;
import com.jsd.aird.tpl.api.TemplateDataImportFacade;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class AgentExperimentServiceTest {
    @Test void keepsSubstratesConditionsAndSampleResultsTogetherForAi() {
        var model = json.createObjectNode();
        var samples = model.putArray("sampleGroups");
        samples.addObject().put("sampleKey", "A").put("sourceIdentity", "样品A");
        samples.addObject().put("sampleKey", "B").put("sourceIdentity", "样品B");
        var items = model.putArray("testResults");
        for (int row = 0; row < 3; row++) {
            String substrate = row == 0 ? "PET" : "PC";
            String condition = row == 2 ? "20°" : "60°";
            for (int sample = 0; sample < 2; sample++) {
                var item = items.addObject().put("fieldCode", "optical.gloss").put("sampleKey", sample == 0 ? "A" : "B")
                        .put("testItem", "光泽").put("substrate", substrate).put("testCondition", condition)
                        .put("unit", "GU").put("value", 91 - row * 10 + sample).put("valueStatus", "RECORDED");
                item.putArray("sourceRefs").addObject().put("sheetId", "sheet-1")
                        .put("cellRange", (sample == 0 ? "E" : "O") + (84 + row));
            }
        }
        var projection = new AgentExperimentProjection(json);
        var version = version(model);
        var page = projection.page(experiment, version, json.createObjectNode().put("section", "testResults"));
        assertThat(page.path("records")).hasSize(3);
        assertThat(page.path("records").findValuesAsText("substrate")).containsExactly("PET", "PC", "PC");
        assertThat(page.path("records").findValuesAsText("testCondition")).containsExactly("60°", "60°", "20°");
        assertThat(page.at("/records/0/values/0/value").asInt()).isEqualTo(91);
        assertThat(page.at("/records/0/values/1/value").asInt()).isEqualTo(92);
        assertThat(page.at("/records/1/values/0/value").asInt()).isEqualTo(81);
        assertThat(page.at("/records/2/values/1/value").asInt()).isEqualTo(72);
        assertThat(page.at("/records/2/values/1/source_refs/0/cellRange").asText()).isEqualTo("O86");
        assertThat(projection.text(page)).contains("\"substrate\":\"PET\"", "\"substrate\":\"PC\"", "60°", "20°", "sheet-1:E84", "sheet-1:O86");
        assertThat(projection.modelText(page)).contains("素材", "PET", "PC", "60°", "20°", "91", "92", "81", "72", "样品A", "样品B");
        var overview = projection.page(experiment, version, json.createObjectNode().put("section", "overview"));
        assertThat(overview.path("available_metrics").findValuesAsText("substrate")).containsExactly("PET", "PC", "PC");
        assertThat(projection.modelText(overview)).contains("素材：PET", "素材：PC", "60°", "20°");
    }

    @Test void exposesSampleSpecificMaterialDetailsToAi() {
        var model = json.createObjectNode();
        var samples = model.putArray("sampleGroups");
        samples.addObject().put("sampleKey", "A").put("sourceIdentity", "样品A");
        samples.addObject().put("sampleKey", "B").put("sourceIdentity", "样品B");
        var items = model.putArray("formulaItems");
        items.addObject().put("sampleKey", "A").put("materialCode", "M1").put("materialName", "树脂").put("actualQty", 10)
                .put("materialBatchNo", "LOT-A").put("materialPurity", "98.10%").put("materialWaterContent", "0.12%");
        items.addObject().put("sampleKey", "B").put("materialCode", "M1").put("materialName", "树脂").put("actualQty", 20)
                .put("materialBatchNo", "LOT-B").put("materialPurity", "99.20%").put("materialWaterContent", "0.03%");
        var projection = new AgentExperimentProjection(json);
        var page = projection.page(experiment, version(model), json.createObjectNode().put("section", "formulaItems"));
        assertThat(page.at("/records/0/values/0/materialBatchNo").asText()).isEqualTo("LOT-A");
        assertThat(page.at("/records/0/values/1/materialPurity").asText()).isEqualTo("99.20%");
        assertThat(page.at("/records/0/values/1/materialWaterContent").asText()).isEqualTo("0.03%");
        assertThat(projection.modelText(page)).contains("物料批号", "物料纯度", "物料含水率", "LOT-A", "LOT-B", "98.10%", "0.03%");
    }

    @Test void authorizesHistoricalExperimentVersionWithoutBuildingItsOverview() {
        var org = ActorContext.required().organizationId();
        var detail = mock(ExperimentRepository.Registration.class);
        when(detail.currentVersionId()).thenReturn(version);
        when(repository.registration(org, experiment)).thenReturn(Optional.of(detail));
        when(repository.versionExists(org, experiment, version)).thenReturn(true);

        service.authorizeHistoricalVersion(experiment, version);
        service.authorizeHistoricalVersion(experiment, null);
        verify(repository, times(2)).versionExists(org, experiment, version);
        verify(detail, never()).summary();

        assertThatThrownBy(() -> service.authorizeHistoricalVersion(experiment, UUID.randomUUID()))
            .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.VERSION_CONFLICT));
        clearInvocations(repository);
        doThrow(new ApiException(ApiErrorCode.DATA_SCOPE_DENIED)).when(authorization).require(any());
        assertThatThrownBy(() -> service.authorizeHistoricalVersion(experiment, version))
            .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.DATA_SCOPE_DENIED));
        verifyNoInteractions(repository);
    }

    @Test void sourceChecksLoadAuthorizedExperimentOnceAndStillObserveEditsAndRevocation() {
        var org = ActorContext.required().organizationId();
        var model = json.createObjectNode().put("plan", "60℃保持2小时");
        var detail = mock(ExperimentRepository.Registration.class);
        var summary = mock(ExperimentModels.Summary.class);
        when(detail.summary()).thenReturn(summary); when(summary.title()).thenReturn("固化条件记录");
        when(summary.experimentNo()).thenReturn("MG215-2611-F8-A");
        when(detail.currentVersionId()).thenReturn(version);
        when(repository.registration(org,experiment)).thenReturn(Optional.of(detail));
        when(repository.agentVersion(org,experiment,version)).thenReturn(Optional.of(version(model)));
        var result=service.read("get_experiment_record",json.createObjectNode()
            .put("experiment_id",experiment.toString()).put("version_id",version.toString()).put("section","record"));
        verify(repository,times(1)).registration(org,experiment);
        var source=result.path("candidates").path(0).path("source");
        clearInvocations(repository,authorization);
        service.validateSource(source,null);
        verify(repository,times(1)).registration(org,experiment);
        verify(repository,times(1)).agentVersion(org,experiment,version);
        verify(authorization,times(1)).require(any());
        when(repository.agentVersion(org,experiment,version)).thenReturn(Optional.of(version(model.deepCopy().put("plan","80℃保持1小时"))));
        assertThatThrownBy(()->service.validateSource(source,null)).isInstanceOf(ApiException.class)
            .hasMessageContaining("已改变");
        clearInvocations(repository,authorization);
        doThrow(new ApiException(com.jsd.aird.shared.error.ApiErrorCode.DATA_SCOPE_DENIED))
            .when(authorization).require(any());
        assertThatThrownBy(()->service.validateSource(source,null)).isInstanceOf(ApiException.class);
        verifyNoInteractions(repository);
    }
    @Test void emptySelectorsReadCompleteManualRecordsWithoutLosingNamesAndMethods() throws Exception {
        var model = (ObjectNode)json.readTree("""
            {"title":"MG-215","formulaItems":[{"name":"基础树脂","actualQty":95,"unit":"g"}],
             "processSteps":[{"name":"固化","description":"60℃保持2小时"}],
             "testResults":[{"name":"黏度","value":920,"unit":"mPa·s"}]}
            """);
        var projection = new AgentExperimentProjection(json);
        var query = json.createObjectNode().put("section", "record").put("sample_key", "  ");
        query.putArray("field_codes");
        var whole = projection.page(experiment, version(model), query);
        assertThat(whole.path("complete").asBoolean()).isTrue();
        assertThat(projection.modelText(whole)).contains("基础树脂", "固化", "60℃保持2小时", "黏度", "920");
        query.putNull("field_codes").putNull("sample_key");
        assertThat(projection.page(experiment, version(model), query)).isEqualTo(whole);
        query.putArray("field_codes").add("viscosity");
        assertThatThrownBy(() -> projection.page(experiment, version(model), query)).isInstanceOf(ApiException.class);
        query.put("field_codes", "invalid");
        assertThatThrownBy(() -> projection.page(experiment, version(model), query.put("section", "overview")))
            .isInstanceOf(ApiException.class);
    }
    final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    final ExperimentDraftFacade drafts = mock(ExperimentDraftFacade.class);
    final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    final TemplateDataImportFacade templates = mock(TemplateDataImportFacade.class);
    final ExperimentRepository repository = mock(ExperimentRepository.class);
    final AuthorizationService authorization = mock(AuthorizationService.class);
    final AgentExperimentService service = new AgentExperimentService(repository, drafts,
        authorization, jdbc, json, new JsonCanonicalizer(json), templates, mock(ExperimentDocumentSearch.class));
    final UUID experiment = UUID.randomUUID(), version = UUID.randomUUID();

    @BeforeEach void actor() { ActorContext.set(new Actor(UUID.randomUUID(), UUID.randomUUID(), "test")); }
    @AfterEach void clear() { ActorContext.clear(); }

    ExperimentModels.Version version(ObjectNode model) {
        return new ExperimentModels.Version(version, 1, "DRAFT", null, null, json.createObjectNode(), model,
            "", null, null, Instant.EPOCH, UUID.randomUUID());
    }
    ObjectNode draft() {
        var args = json.createObjectNode().put("operation_key", "a".repeat(64)).put("title", "验收")
            .put("category_id", UUID.randomUUID().toString()).put("planned_date", "2026-11-06")
            .put("template_version_id", UUID.randomUUID().toString());
        args.putObject("edit_model").put("plan", "用户给定方案；未知条件留空");
        return args;
    }

    @Test void savedWorkbookIncludesUnboundNotesEverySheetAndExactVersionPageReadback() throws Exception {
        var model = json.createObjectNode().put("plan", "结构化方案");
        model.set("documentSnapshot", json.readTree("""
            {"sheetOrder":["notes","main"],"sheets":{
              "main":{"name":"实验记录","cellData":{"10":{"0":{"v":"000123"}},"2":{"0":{"v":0},"1":{"v":null},"2":{"v":1,"f":"=A3+1"}},"3":{"0":{"v":46342,"s":{"n":{"pattern":"yyyy-mm-dd"}}}}}},
              "notes":{"name":"补充说明","cellData":{"0":{"0":{"v":"仅保存在工作簿中的照射距离12mm"}}}},
              "system":{"name":"_JSD_INTERNAL","cellData":{"0":{"0":{"v":"内部信息"}}}}
            }}
            """));
        var projection = new AgentExperimentProjection(json);
        var overview = projection.page(experiment, version(model), json.createObjectNode());
        assertThat(overview.path("section_counts").path("content").asInt()).isEqualTo(6);
        var outlineQuery = json.createObjectNode().put("section", "outline").put("limit", 1);
        var outline = projection.page(experiment, version(model), outlineQuery);
        assertThat(outline.path("worksheets").get(0).asText()).isEqualTo("补充说明");
        assertThat(outline.path("total").asInt()).isEqualTo(2);
        assertThat(outline.path("next_offset").asInt()).isEqualTo(1);
        assertThat(projection.modelText(outline)).doesNotContain("照射距离", "000123", "_JSD_INTERNAL");
        assertThat(projection.page(experiment, version(model), outlineQuery.put("offset", 1))
            .path("worksheets").get(0).asText()).isEqualTo("实验记录");
        var cells = new ArrayList<com.fasterxml.jackson.databind.JsonNode>();
        for (int offset = 0; offset < 6; offset += 2) {
            var page = projection.page(experiment, version(model), json.createObjectNode().put("section", "content").put("offset", offset).put("limit", 2));
            page.path("records").forEach(cells::add);
            assertThat(page.path("returned").asInt()).isEqualTo(2);
            assertThat(page.path("total").asInt()).isEqualTo(6);
            assertThat(page.path("complete").asBoolean()).isFalse();
            assertThat(page.has("next_offset")).isEqualTo(offset < 4);
        }
        assertThat(cells).hasSize(6).doesNotHaveDuplicates();
        assertThat(cells.stream().map(cell -> cell.path("cell").asText()).toList()).containsExactly("A1", "A3", "B3", "C3", "A4", "A11");
        assertThat(cells.get(0).path("sheet").asText()).isEqualTo("补充说明");
        assertThat(cells.get(1).path("value").asInt()).isZero();
        assertThat(cells.get(2).path("value").isNull()).isTrue();
        assertThat(cells.get(3).path("formula").asText()).isEqualTo("=A3+1");
        assertThat(cells.get(4).path("number_format").asText()).isEqualTo("yyyy-mm-dd");
        assertThat(cells.get(5).path("value").asText()).isEqualTo("000123");
        assertThat(projection.modelText(projection.page(experiment, version(model), json.createObjectNode().put("section", "record"))))
            .contains("仅保存在工作簿中的照射距离12mm", "000123", "=A3+1").doesNotContain("内部信息");

        var detail = mock(ExperimentRepository.Registration.class);
        var summary = mock(ExperimentModels.Summary.class);
        when(detail.summary()).thenReturn(summary); when(summary.title()).thenReturn("实验记录");
        when(summary.experimentNo()).thenReturn("MG215-2611-F8-A");
        when(summary.experimentDate()).thenReturn(java.time.LocalDate.of(2026, 11, 18));
        when(detail.currentVersionId()).thenReturn(version);
        when(repository.registration(ActorContext.required().organizationId(), experiment)).thenReturn(Optional.of(detail));
        when(repository.agentVersion(ActorContext.required().organizationId(), experiment, version)).thenReturn(Optional.of(version(model)));
        var args = json.createObjectNode().put("experiment_id", experiment.toString()).put("version_id", version.toString())
            .put("section", "content").put("offset", 2).put("limit", 2);
        var result = service.read("get_experiment_record", args);
        assertThat(result.path("candidates").path(0).path("model_text").asText()).contains("MG215-2611-F8-A", "2026-11-18");
        var source = result.path("candidates").path(0).path("source");
        service.validateSource(source, null);
        assertThat(result.path("reading").path("returned").asInt()).isEqualTo(2);
        assertThat(source.path("anchor").path("page").path("offset").asInt()).isEqualTo(2);
        var changedRange = source.deepCopy();
        ((ObjectNode)changedRange.path("anchor").path("page")).put("offset", 0);
        assertThatThrownBy(() -> service.validateSource(changedRange, null)).isInstanceOf(ApiException.class);
        ((ObjectNode)model.path("documentSnapshot").path("sheets").path("notes").path("cellData").path("0").path("0"))
            .put("v", "本次保存后修改");
        assertThatThrownBy(() -> service.validateSource(source, null)).isInstanceOf(ApiException.class);
    }

    @Test void sheetDefaultAndLegacyAnchorRoundTrip() {
        var model = json.createObjectNode();
        var sheet = model.putObject("documentSnapshot").putObject("sheets").putObject("main").put("name", "Sheet1");
        var cells = sheet.putObject("cellData");
        for (int row = 0; row < 12; row++) cells.putObject(Integer.toString(row)).putObject("0").put("v", "value-" + row);
        var detail = mock(ExperimentRepository.Registration.class);
        when(detail.summary()).thenReturn(mock(ExperimentModels.Summary.class));
        when(detail.currentVersionId()).thenReturn(version);
        when(repository.registration(ActorContext.required().organizationId(), experiment)).thenReturn(Optional.of(detail));
        when(repository.agentVersion(ActorContext.required().organizationId(), experiment, version)).thenReturn(Optional.of(version(model)));
        var query = json.createObjectNode().put("experiment_id", experiment.toString()).put("section", "content").put("sheet", "Sheet1");
        var result = service.read("get_experiment_record", query);
        assertThat(result.path("reading").path("returned").asInt()).isEqualTo(12);
        var source = result.path("candidates").path(0).path("source");
        assertThat(source.at("/anchor/page/limit").asInt()).isEqualTo(AgentExperimentProjection.RANGE_LIMIT);
        service.validateSource(source, "value-11");

        var legacy = (ObjectNode)service.read("get_experiment_record", query.put("limit", 8)).at("/candidates/0/source");
        assertThatThrownBy(() -> service.validateSource(legacy, "value-11")).isInstanceOf(ApiException.class);
        legacy.set("content_sha256", source.get("content_sha256"));
        service.validateSource(legacy, "value-11");
        assertThatThrownBy(() -> service.validateSource(legacy, "absent")).isInstanceOf(ApiException.class);
        legacy.put("content_sha256", "f".repeat(64));
        assertThatThrownBy(() -> service.validateSource(legacy, null)).isInstanceOf(ApiException.class);
    }

    @Test void readsOnlyRequestedWorkbookCellsAndPreservesDisplayUnits() throws Exception {
        var model = json.createObjectNode();
        model.set("documentSnapshot", json.readTree("""
            {"sheets":{"experiment":{"name":"原表","cellData":{
              "7":{"2":{"v":"样品"},"6":{"v":"SJ-244检"},"7":{"v":"其他组"}},
              "9":{"6":{"v":0.743,"s":{"n":{"pattern":"0.0%"}}}}
            }},"other":{"name":"别表","cellData":{"7":{"6":{"v":"其他表"}}}}}}
            """));
        var projection = new AgentExperimentProjection(json);
        var request = json.createObjectNode().put("section", "content").put("sheet", "原表").put("cell_range", "C8:G10");
        var found = projection.page(experiment, version(model), request);
        assertThat(found.path("total").asInt()).isEqualTo(3);
        assertThat(found.path("complete").asBoolean()).isTrue();
        assertThat(projection.modelText(found)).contains("原表!C8:G10", "G8", "SJ-244检", "G10", "0.743", "0.0%")
            .doesNotContain("其他组", "其他表");
        request.put("cell_range", "A1:J100").put("limit", 2);
        var first = projection.page(experiment, version(model), request);
        assertThat(first.path("total").asInt()).isEqualTo(4);
        assertThat(first.path("returned").asInt()).isEqualTo(2);
        assertThat(first.path("next_offset").asInt()).isEqualTo(2);
        var second = projection.page(experiment, version(model), request.put("offset", 2));
        assertThat(projection.modelText(second)).contains("其他组", "0.743").doesNotContain("其他表", "SJ-244检");
        request.remove(List.of("offset", "limit", "cell_range"));
        var sheet = projection.page(experiment, version(model), request);
        assertThat(sheet.path("complete").asBoolean()).isTrue();
        assertThat(sheet.path("total").asInt()).isEqualTo(4);
        assertThat(projection.modelText(sheet)).doesNotContain("其他表");
    }

    @Test void focusedWorkbookReadKeepsSameColumnValuesAndSkipsOtherSheets() throws Exception {
        var model = json.createObjectNode();
        model.set("documentSnapshot", json.readTree("""
            {"sheetOrder":["other","target"],"sheets":{
              "other":{"name":"无关表","cellData":{"23":{"2":{"v":"DSP-612A"}}}},
              "target":{"name":"综合","cellData":{
                "7":{"2":{"v":"样品"},"6":{"v":"SJ-244检"},"7":{"v":"其他组"}},
                "9":{"2":{"v":"固含"},"6":{"v":0.743,"s":{"n":{"pattern":"0.0%"}}},"7":{"v":0.632}},
                "14":{"2":{"v":"涂料方案"},"6":{"v":"G-6653"}},
                "23":{"2":{"v":"DSP-612A/1%"},"6":{"v":2}},
                "24":{"2":{"v":"SS059/碳酸丙烯酯=1/1"},"6":{"v":1.23}}
              }}
            }}
            """));
        var projection = new AgentExperimentProjection(json);
        var request = json.createObjectNode().put("section", "content");
        request.putArray("focus_terms").add("SJ-244检").add("74.3%").add("DSP-612A").add("SS059");
        var result = projection.page(experiment, version(model), request);
        assertThat(result.path("content_scope").asText()).isEqualTo("MATCHED_CELLS");
        assertThat(projection.modelText(result)).contains("综合!G8", "综合!G10", "综合!G15", "G-6653",
            "综合!G24", "综合!G25", "1.23").doesNotContain("无关表", "其他组", "综合!H10");
        request.putArray("focus_terms").add("固含");
        assertThat(projection.modelText(projection.page(experiment, version(model), request)))
            .contains("综合!G10", "综合!H10", "0.743", "0.632").doesNotContain("无关表", "综合!G25");
    }

    @Test void manualWordBodyPagesUnicodeWithoutARequiredTemplateAndMissingBodyIsExplicit() {
        var model = json.createObjectNode();
        String body = "自由录入实验🙂".repeat(350);
        model.putObject("documentSnapshot").putObject("body").put("dataStream", body);
        var projection = new AgentExperimentProjection(json);
        var actual = new StringBuilder(); int offset = 0;
        do {
            var page = projection.page(experiment, version(model), json.createObjectNode().put("section", "content").put("offset", offset).put("limit", 1));
            page.path("records").forEach(part -> actual.append(part.path("text").asText()));
            offset = page.path("next_offset").asInt(-1);
        } while (offset >= 0);
        assertThat(actual.toString()).isEqualTo(body);
        assertThatThrownBy(() -> projection.page(experiment, version(model), json.createObjectNode().put("section", "content").put("sample_key", "one")))
            .isInstanceOf(ApiException.class).hasMessageContaining("不接受");
        var missing = projection.page(experiment, version(json.createObjectNode().put("plan", "仅有方案")), json.createObjectNode().put("section", "content"));
        assertThat(missing.path("complete").asBoolean()).isFalse();
        assertThat(missing.path("content_notice").asText()).contains("没有已保存的文档正文");
        var legacy = new ExperimentModels.Version(version, 1, "DRAFT", null, null,
            json.createObjectNode().set("body", json.createObjectNode().put("dataStream", "旧版Word正文")), json.createObjectNode(), "", null, null, Instant.EPOCH, UUID.randomUUID());
        assertThat(projection.modelText(projection.page(experiment, legacy, json.createObjectNode().put("section", "content")))).contains("旧版Word正文");
    }

    @Test void originalDownloadRequiresExperimentDownloadPermissionInAdditionToRead() {
        var detail = mock(ExperimentRepository.Registration.class);
        var summary = mock(ExperimentModels.Summary.class);
        when(detail.summary()).thenReturn(summary); when(summary.title()).thenReturn("实验记录");
        when(detail.currentVersionId()).thenReturn(version);
        when(repository.registration(ActorContext.required().organizationId(), experiment)).thenReturn(Optional.of(detail));
        when(repository.agentVersion(ActorContext.required().organizationId(), experiment, version)).thenReturn(Optional.of(version(json.createObjectNode())));
        doThrow(new ApiException(com.jsd.aird.shared.error.ApiErrorCode.PERMISSION_DENIED))
            .when(authorization).require(argThat(check -> "eln.view.download".equals(check.permissionCode())));
        var request = json.createObjectNode().put("experiment_id", experiment.toString());
        assertThat(service.read("get_experiment_record", request).path("candidates").size()).isEqualTo(1);
        assertThatThrownBy(() -> service.read("get_experiment_record", request.put("include_file", true))).isInstanceOf(ApiException.class);
    }

    @Test void sampleHeadersUseRecordedNumbersAndPreserveCompositeIdentity() {
        var model = json.createObjectNode();
        var samples = model.putArray("sampleGroups");
        samples.addObject().put("sampleKey", "one").put("sourceIdentity", "");
        samples.addObject().put("sampleKey", "two").put("sourceIdentity", "原有编号");
        samples.addObject().put("sampleKey", "three");
        var steps = model.putArray("processSteps");
        steps.addObject().put("sampleKey", "one").put("fieldCode", "sample.number").put("value", "RD-E-2611-08-1");
        steps.addObject().put("sampleKey", "two").put("fieldCode", "sample.number").put("value", "备用编号");
        var projection = new AgentExperimentProjection(json);
        var record = projection.page(experiment, version(model), json.createObjectNode().put("section", "record"));
        var columns = record.path("overview").path("sample_columns");
        assertThat(columns.get(0).path("label").asText()).isEqualTo("RD-E-2611-08-1");
        assertThat(columns.get(1).path("label").asText()).isEqualTo("原有编号");
        assertThat(columns.get(2).path("label").asText()).isEqualTo("样品 3");
        assertThat(columns.get(0).path("identity").path("sample_key").asText()).isEqualTo("one");
        assertThat(projection.modelText(record)).contains("RD-E-2611-08-1", "原有编号", "样品 3");
    }

    @Test void completeRecordReusesAllVersionedPagesWithoutLosingZeroMissingOrNewFields() {
        var model = json.createObjectNode().put("purpose", "比较固化能量与附着表现");
        model.putArray("sampleGroups").addObject().put("sampleKey", "sample-A").put("sourceIdentity", "样品A");
        var results = model.putArray("testResults");
        for (int i=0;i<73;i++) results.addObject().put("fieldCode", "LOCAL_metric_"+i).put("testItem", "扩展指标"+i)
            .put("sampleKey", "sample-A").put("value", i).put("unit", "MPa").put("valueStatus", "RECORDED");
        results.addObject().put("fieldCode", "LOCAL_missing").put("testItem", "湿热后附着")
            .put("sampleKey", "sample-A").put("valueStatus", "NOT_MEASURED");
        var projection = new AgentExperimentProjection(json);
        var record = projection.page(experiment, version(model), json.createObjectNode().put("section", "record"));
        assertThat(record.path("complete").asBoolean()).isTrue();
        assertThat(record.path("section_counts").path("testResults").asInt()).isEqualTo(74);
        int rows=0; for (var page:record.path("sections").path("testResults"))rows+=page.path("records").size();
        assertThat(rows).isEqualTo(74);
        assertThat(projection.modelText(record)).contains("扩展指标0", "扩展指标72", "湿热后附着", "MPa", "0");
        assertThatThrownBy(()->projection.page(experiment,version(model),json.createObjectNode()
            .put("section","record").put("sample_key","sample-A"))).isInstanceOf(ApiException.class);
    }

    @Test void readsCurrentDraftByItsExactOwnedVersionWithoutUsingPublishedHistory() {
        var detail = mock(ExperimentRepository.Registration.class);
        var summary = mock(ExperimentModels.Summary.class);
        when(detail.summary()).thenReturn(summary);
        when(summary.title()).thenReturn("Synthetic draft");
        var project = UUID.randomUUID();
        when(summary.projectId()).thenReturn(project);
        when(summary.projectName()).thenReturn("UV 胶固化窗口优化");
        when(detail.currentVersionId()).thenReturn(version);
        when(repository.registration(ActorContext.required().organizationId(), experiment)).thenReturn(Optional.of(detail));
        when(repository.agentVersion(ActorContext.required().organizationId(), experiment, version))
            .thenReturn(Optional.of(version(json.createObjectNode().put("plan", "No measured results"))));
        var args = json.createObjectNode().put("experiment_id", experiment.toString()).put("version_id", version.toString());
        var result = service.read("get_experiment_record", args);
        assertThat(result.path("candidates").path(0).path("source").path("version_id").asText()).isEqualTo(version.toString());
        assertThat(result.path("candidates").path(0).path("source").path("project_id").asText()).isEqualTo(project.toString());
        assertThat(result.path("candidates").path(0).path("model_text").asText())
            .contains("UV 胶固化窗口优化", "当前记录关系，不代表历史版本归属");
        verify(repository, never()).versions(any(), any());
        assertThatThrownBy(() -> service.read("get_experiment_record", args.put("version_id", UUID.randomUUID().toString())))
            .isInstanceOf(ApiException.class).hasMessageContaining("版本不属于");
    }

    @Test void multiSampleOverviewAndPaginationCountRowsSeparatelyFromCells() {
        var model = json.createObjectNode();
        var samples = model.putArray("sampleGroups");
        samples.addObject().put("sampleKey", "A");
        samples.addObject().put("sampleKey", "B");
        for (String section : List.of("formulaItems", "processSteps", "testResults")) {
            var cells = model.putArray(section);
            for (int field = 0; field < 3; field++) for (String sample : List.of("A", "B"))
                cells.addObject().put("fieldCode", "field-" + field).put("sampleKey", sample).put("value", field);
        }
        var projection = new AgentExperimentProjection(json);
        var record = projection.page(experiment, version(model), json.createObjectNode().put("section", "record"));
        for (String section : List.of("formulaItems", "processSteps", "testResults")) {
            assertThat(record.path("section_counts").path(section).asInt()).isEqualTo(3);
            assertThat(record.path("section_cell_counts").path(section).asInt()).isEqualTo(6);
            var first = projection.page(experiment, version(model), json.createObjectNode().put("section", section).put("limit", 2));
            var last = projection.page(experiment, version(model), json.createObjectNode().put("section", section).put("offset", 2));
            assertThat(first.path("total").asInt()).isEqualTo(3);
            assertThat(first.path("next_offset").asInt()).isEqualTo(2);
            assertThat(first.path("records").size() + last.path("records").size()).isEqualTo(3);
            assertThat(last.has("next_offset")).isFalse();
        }
        assertThat(projection.modelText(record)).contains("结果：3 行；样品数据单元格 6 个（含未记录项）");
    }

    @Test void observationsKeepSampleMethodConditionAndUnitInTheSameRow() {
        var model = json.createObjectNode();
        var samples = model.putArray("sampleGroups");
        samples.addObject().put("sampleKey", "A").put("sourceIdentity", "薄膜批次");
        samples.addObject().put("sampleKey", "B").put("sourceIdentity", "厚膜批次");
        var cells = model.putArray("testResults");
        for (String sample : List.of("A", "B")) {
            for (String energy : List.of("600 mJ/cm²", "800 mJ/cm²"))
                cells.addObject().put("fieldCode", "adhesion").put("testItem", "附着表现").put("sampleKey", sample)
                    .put("testMethod", "划格法").put("testCondition", energy).put("unit", "级").put("value", 0).put("valueStatus", "VALID");
            cells.addObject().put("fieldCode", "adhesion").put("testItem", "附着表现").put("sampleKey", sample)
                .put("testMethod", "拉开法").put("testCondition", "800 mJ/cm²").put("unit", "MPa").putNull("value").put("valueStatus", "NOT_MEASURED");
        }
        var projection = new AgentExperimentProjection(json);
        var overview = projection.page(experiment, version(model), json.createObjectNode());
        var page = projection.page(experiment, version(model), json.createObjectNode().put("section", "testResults"));
        assertThat(overview.path("section_counts").path("testResults").asInt()).isEqualTo(3);
        assertThat(page.path("total").asInt()).isEqualTo(3);
        assertThat(overview.path("available_metrics")).hasSize(2);
        assertThat(overview.path("unmeasured_metric_count").asInt()).isEqualTo(1);
        assertThat(overview.path("unmeasured_metrics").get(0).path("testMethod").asText()).isEqualTo("拉开法");
        String text = projection.modelText(page);
        for (String sample : List.of("薄膜批次", "厚膜批次")) {
            for (String energy : List.of("600 mJ/cm²", "800 mJ/cm²"))
                assertThat(text.lines().filter(line -> line.startsWith("|" + sample + "|") && line.contains(energy) && line.contains("划格法")).toList())
                    .singleElement().asString().contains("划格法", "|级|", "|0|已记录|");
            assertThat(text.lines().filter(line -> line.startsWith("|" + sample + "|") && line.contains("拉开法")).toList())
                .singleElement().asString().contains("800 mJ/cm²", "MPa", "未记录");
        }
    }

    @Test void projectsBusinessDataWithoutEditorCachesAndPagesWithCompositeSampleIdentity() {
        var model = json.createObjectNode().put("dataNature", "SYNTHETIC");
        model.putObject("documentSnapshot").put("large", "x".repeat(1000000));
        model.putObject("blankDocument").put("large", "x".repeat(1000000));
        model.putObject("dynamicValues").putObject("fields").put("basic.temperature", 23);
        var rows = model.putArray("testResults");
        for (int i=0;i<3;i++) rows.addObject().put("sampleKey", "same-key").put("fieldCode", "viscosity"+i)
            .put("value", 356.9+i).put("unit", "cP").put("testMethod", "method A");
        var projection = new AgentExperimentProjection(json);
        var overview = projection.page(experiment, version(model), json.createObjectNode());
        assertThat(overview.toString()).hasSizeLessThan(2000).doesNotContain("documentSnapshot", "blankDocument");
        assertThat(overview.path("basic_info").get(0).path("rawValue").asInt()).isEqualTo(23);
        var summary = projection.page(experiment, version(model), json.createObjectNode().put("section", "summary"));
        assertThat(summary.toString()).hasSizeLessThan(500).doesNotContain("available_metrics", "basic_info", "documentSnapshot", "sample_columns");
        assertThat(summary.path("experiment_id").asText()).isEqualTo(experiment.toString());
        assertThat(summary.path("version_id").asText()).isEqualTo(version.toString());
        var page = projection.page(experiment, version(model), json.createObjectNode().put("section", "testResults").put("limit", 2));
        assertThat(page.path("next_offset").asInt()).isEqualTo(2);
        assertThat(projection.modelText(page)).contains("下一页偏移量：2");
        assertThat(page.path("version_id").asText()).isEqualTo(version.toString());
        assertThat(page.path("records").get(0).path("values").get(0).path("value").asDouble()).isEqualTo(356.9);
        assertThat(page.path("records").get(0).path("testMethod").asText()).isEqualTo("method A");
        var other = projection.page(UUID.randomUUID(), version(model), json.createObjectNode().put("section", "testResults"));
        assertThat(other.path("experiment_id")).isNotEqualTo(page.path("experiment_id"));
    }

    @Test void invalidOptionalUuidFailsBeforeDraftWritesAndCanBeReconciledWithoutReplay() {
        var args = draft().put("project_id", "");
        assertThatThrownBy(()->service.createDraft(args)).isInstanceOf(ApiException.class).hasMessageContaining("project_id");
        var receipt = service.receipt(args.path("operation_key").asText(), args);
        assertThat(receipt.path("status").asText()).isEqualTo("FAILED");
        assertThat(receipt.path("result").path("error").asText()).isEqualTo("EXPERIMENT_DRAFT_VALIDATION_FAILED");
        verifyNoInteractions(drafts);
    }

    @Test void zeroSampleDraftStillShowsItsFullBackgroundFormulaAndHistoricalAnchor() {
        var model = json.createObjectNode().put("dataNature", "SYNTHETIC");
        var fields = model.putObject("templateInstance").putObject("definition").putObject("fields");
        fields.putObject("basic.background").put("label", "实验背景").put("scope", "EXPERIMENT");
        fields.putObject("basic.temperature").put("label", "环境温度").put("scope", "EXPERIMENT");
        String background = "引用历史实验与固定版本：" + experiment + " / " + version
            + "；样品 WB-C-0005-1；配方 WB-ACR-001 166.8 g、WB-ACR-002 139.0 g、WB-ADD-001 9.0 g，合计 314.8 g。\n"
            + "上述为历史配方，本次仅拟复测，尚无实测数据。";
        model.putObject("dynamicValues").putObject("fields").put("basic.background", background).putNull("basic.temperature");
        var projection = new AgentExperimentProjection(json);
        var overview = projection.page(experiment, version(model), json.createObjectNode());
        String readable = projection.modelText(overview);
        assertThat(overview.path("section_counts").path("samples").asInt()).isZero();
        assertThat(readable).contains("实验背景", "166.8 g", "139.0 g", "9.0 g", "314.8 g", version.toString(),
            "本次仅拟复测", "不包含上面的背景", "未记录").doesNotContain("sample_count", "valueStatus", "NOT_MEASURED");
        var summary = projection.page(experiment, version(model), json.createObjectNode().put("section", "summary"));
        assertThat(projection.modelText(summary)).contains("正文尚未读取", "样品数不包括背景");
        // The display projection must not replace the original evidence.
        assertThat(projection.text(overview)).contains("basic.background", "166.8 g", "NOT_MEASURED");
    }

    @Test void newTemplateFieldsKeepLabelsConditionsUnitsAndZeroVersusUnmeasured() {
        var model = json.createObjectNode();
        var fields = model.putObject("templateInstance").putObject("definition").putObject("fields");
        var samples = model.putArray("sampleGroups");
        samples.addObject().put("sampleKey", "A").put("sourceIdentity", "样品A");
        samples.addObject().put("sampleKey", "B").put("sourceIdentity", "样品B");
        samples.addObject().put("sampleKey", "C").put("sourceIdentity", "缺失单元格样品");
        fields.putObject("future.shear").put("label", "新增剪切强度").put("scope", "SAMPLE");
        var rows = model.putArray("testResults");
        rows.addObject().put("fieldCode", "future.shear").put("sampleKey", "A").put("value", 0)
            .put("rawValue", 0).put("unit", "MPa").put("valueStatus", "VALID").put("testCondition", "23 °C / 50% RH");
        rows.addObject().put("fieldCode", "future.shear").put("sampleKey", "B").putNull("value")
            .put("unit", "MPa").put("valueStatus", "NOT_MEASURED").put("testCondition", "23 °C / 50% RH");
        var result = new AgentExperimentProjection(json).page(experiment, version(model),
            json.createObjectNode().put("section", "testResults"));
        var row = result.path("records").get(0);
        var text = new AgentExperimentProjection(json).text(result);
        assertThat(new AgentExperimentProjection(json).modelText(result)).contains("新增剪切强度", "样品A", "未记录", "本页未返回")
            .doesNotContain("NOT_MEASURED", "valueStatus", "source_refs");
        assertThat(text).contains("新增剪切强度", "23 °C / 50% RH", "MPa", "\"value\":0",
            "NOT_MEASURED", "MISSING", "样品A = A", "样品B = B", experiment.toString(), version.toString());
        assertThat(row.path("label").asText()).isEqualTo("新增剪切强度");
        assertThat(row.path("unit").asText()).isEqualTo("MPa");
        assertThat(row.path("testCondition").asText()).isEqualTo("23 °C / 50% RH");
        assertThat(row.path("values").get(0).path("value").isNumber()).isTrue();
        assertThat(row.path("values").get(0).path("value").asInt()).isZero();
        assertThat(row.path("values").get(1).path("value").isNull()).isTrue();
        assertThat(row.path("values").get(1).path("valueStatus").asText()).isEqualTo("NOT_MEASURED");
    }

    @Test void missingReceiptOfAValidWriteRemainsUnknown() {
        assertThat(service.receipt("a".repeat(64), draft()).path("status").asText()).isEqualTo("UNKNOWN");
        verifyNoInteractions(drafts);
    }

    @Test void compatiblePublishedTemplatesDoNotRequireOneOfTheTwoCurrentCodes() throws Exception {
        var args = draft();
        var id = UUID.fromString(args.path("template_version_id").asText());
        var templateId = UUID.randomUUID();
        var parser = new com.jsd.aird.tpl.infrastructure.XlsxStructureParser(json);
        var compiled = new com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog(json).compile(
            com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog.TEST,
            parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx")));
        var contract = json.createObjectNode().put("templateUsage", "EXPERIMENT_DATA");
        when(templates.getPublished(any(), eq(id))).thenReturn(new TemplateDataImportFacade.DataTemplateDefinition(
            templateId, id, "FUTURE_COMPATIBLE_TEMPLATE", "新实验模板", "TEST", 1, "xlsx",
            json.createObjectNode(), json.createObjectNode(), List.of(), 9, 1, "contract", contract));
        when(templates.getExperimentTemplateVersion(any(), eq(id))).thenReturn(new TemplateDataImportFacade.PublishedExperimentTemplate(
            templateId, id, "FUTURE_COMPATIBLE_TEMPLATE", "新实验模板", 1, "snapshot",
            compiled.payload().path("snapshot"), json.createObjectNode(), contract));
        when(drafts.createResearchDraft(any())).thenReturn(new ExperimentDraftFacade.ImportedDraft(
            experiment, version, "TEST-NEW", "验收"));
        assertThat(service.createDraft(args).path("id").asText()).isEqualTo(experiment.toString());
        var command = org.mockito.ArgumentCaptor.forClass(ExperimentDraftFacade.ResearchDraftCommand.class);
        verify(drafts).createResearchDraft(command.capture());
        assertThat(command.getValue().editModel().path("plan").asText()).contains("用户给定方案");
        assertThat(command.getValue().editModel().path("documentSnapshot").isObject()).isTrue();
        var working = command.getValue().editModel().path("documentSnapshot");
        var normalized = com.jsd.aird.shared.lab.LabWorkbook.extract(json, working, json.createObjectNode(), "draft-test");
        assertThat(normalized.path("templateInstance").path("issues")).isEmpty();
        assertThat(normalized.path("dynamicValues").path("fields").path("basic.background").asText())
            .contains("用户给定方案");
        assertThat(normalized.path("sampleGroups")).isEmpty();
    }

    @Test void bothStandardTemplatesExposeBoundedPagesWithoutLosingCellsOrResultStates() throws Exception {
        for (var kind : List.of("test", "synthesis")) {
            var parser = new com.jsd.aird.tpl.infrastructure.XlsxStructureParser(json);
            var catalog = new com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog(json);
            var code = kind.equals("test") ? com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog.TEST
                : com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog.SYNTHESIS;
            var template = catalog.compile(code, parser.parseInstance(getClass().getResourceAsStream("/templates/unified/" + kind + ".xlsx")));
            var workbook = com.jsd.aird.shared.lab.LabWorkbook.prepare(json,
                parser.parse(getClass().getResourceAsStream("/unified-lab/" + kind + "-example.xlsx")).initialEditorSnapshot(),
                template.payload().path("snapshot"), "projection-test");
            var model = com.jsd.aird.shared.lab.LabWorkbook.extract(json, workbook, json.createObjectNode(), "projection-test");
            var projection = new AgentExperimentProjection(json);
            var overview = projection.page(experiment, version(model), json.createObjectNode());
            assertThat(overview.toString())
                .hasSizeLessThan(15000).doesNotContain("documentSnapshot", "templateInstance", "instanceFields");
            for (var section : List.of("formulaItems", "processSteps", "testResults")) {
                int offset = 0, cells = 0, rows = 0;
                do {
                    var page = projection.page(experiment, version(model), json.createObjectNode().put("section", section).put("offset", offset));
                    assertThat(projection.text(page)).hasSizeLessThan(10000);
                    assertThat(page.toString()).hasSizeLessThan(80000);
                    assertThat(page.path("total").asInt()).isEqualTo(overview.path("section_counts").path(section).asInt());
                    rows += page.path("records").size();
                    for (var row : page.path("records")) for (var value : row.path("values")) {
                        cells++;
                        assertThat(value.path("source_refs")).isNotEmpty();
                        assertThat(value.has("valueStatus")).isTrue();
                    }
                    int next = page.path("next_offset").asInt(-1);
                    assertThat(next == -1 || next > offset).isTrue();
                    offset = next;
                } while (offset >= 0);
                assertThat(cells).as(kind + ":" + section).isEqualTo(model.path(section).size());
                assertThat(rows).isEqualTo(overview.path("section_counts").path(section).asInt());
                assertThat(cells).isEqualTo(overview.path("section_cell_counts").path(section).asInt());
            }
        }
    }

    @Test void researchDraftWithTemplateOpensThroughTheExistingTemplateReviewFlow() throws Exception {
        var actor = ActorContext.required();
        var category = UUID.randomUUID();
        var templateVersion = UUID.randomUUID();
        var repository = mock(ExperimentRepository.class);
        when(repository.categories(actor.organizationId(), false)).thenReturn(List.of(
            new ExperimentModels.Category(category, "TEST", "测试实验", null, true, 1)));
        var parser = new com.jsd.aird.tpl.infrastructure.XlsxStructureParser(json);
        var template = new com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog(json).compile(
            com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog.TEST,
            parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx")));
        var snapshot = template.payload().path("snapshot");
        var model = json.createObjectNode().put("plan", "三个平行样；方法及结果待填写");
        model.set("documentSnapshot", com.jsd.aird.tpl.api.TemplateWorkbookValues.blankCopy(snapshot, List.of()));
        when(repository.create(any())).thenAnswer(invocation -> {
            var created = invocation.<ExperimentRepository.Create>getArgument(0);
            var summary = new ExperimentModels.Summary(created.id(), "EXP-TEST", created.title(),
                category, "测试实验", created.sourceType(), created.status(), null, null, null, null,
                null, null, created.ownerName(), created.experimentDate(), 1, 1, Instant.now());
            when(repository.detail(actor.organizationId(), created.id())).thenReturn(Optional.of(
                new ExperimentModels.Detail(summary, created.versionId(), null, created.templateVersionId(),
                    created.templateHash(), created.templateSnapshot(), created.editModel(), List.of(), List.of())));
            return summary;
        });
        var facade = new ExperimentDraftApplicationFacade(repository, new ExperimentEditModelNormalizer(json),
            json, mock(AuthorizationService.class));
        var created = facade.createResearchDraft(new ExperimentDraftFacade.ResearchDraftCommand(
            "验收草稿", category, null, null, null, actor.username(), java.time.LocalDate.of(2026, 11, 6),
            templateVersion, "snapshot-hash", snapshot, model));
        var definition = new TemplateDataImportFacade.DataTemplateDefinition(null, templateVersion, "ANY_CODE",
            "实验数据模板", null, 1, "XLSX", json.createObjectNode(), json.createObjectNode(), List.of());
        when(templates.getVersion(actor.organizationId(), templateVersion)).thenReturn(definition);
        when(templates.getBindings(actor.organizationId(), templateVersion)).thenReturn(List.of());
        var reader = new ExperimentService(repository, json, mock(com.jsd.aird.ops.application.port.FileStorageFacade.class),
            new ExperimentEditModelNormalizer(json), null, templates, new JsonCanonicalizer(json));
        var detail = reader.detail(created.experimentId());
        assertThat(detail.summary().sourceType()).isEqualTo("TEMPLATE");
        assertThat(detail.editModel().path("plan").asText()).contains("三个平行样");
        assertThat(reader.templateDataReview(created.experimentId()).templateVersionId()).isEqualTo(templateVersion);
        assertThatThrownBy(() -> reader.transition(created.experimentId(), 1,
            com.jsd.aird.rnd.domain.ExperimentStatus.PENDING_REVIEW, null)).hasMessageContaining("请先确认");
    }
}
