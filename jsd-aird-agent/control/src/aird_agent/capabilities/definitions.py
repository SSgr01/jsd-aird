"""Trusted platform capability catalog. Tool discovery does not grant permission."""


from aird_agent.capabilities.files.definitions import FILE_TOOLS
from aird_agent.capabilities.schema import EVIDENCE_ID, INTEGER, QUOTE_ID, QUOTE_REF, STRING, schema, tool

TOOLS = [
    tool("tool_search", "按关键词发现可用工具；返回工具说明并启用相关能力。", {"query": STRING}, ["query"]),
    tool(
        "knowledge_search",
        "默认按当前权限搜索知识库候选，支持256字符内的完整标题和自然语言，match_mode默认auto。首次检索时省略documents。已定位文献后才用检索返回的两个UUID限定固定版本，any/all/phrase用于定向匹配；限制仅本次生效，不能扩大本轮限制。不解析OR/AND语法。next_offset翻结果，next_cursor翻库窗口；空候选不代表全文没有内容。",
        {
            "query": {"type": "string", "maxLength": 256},
            "match_mode": {"type": "string", "enum": ["auto", "phrase", "all", "any"]},
            "offset": INTEGER,
            "cursor": {"type": "string", "maxLength": 16},
            "documents": {"type": "array", "description": "可选。只在已有检索结果时填写真实的文档和发布版本 UUID。",
                          "maxItems": 100, "items": {
                "type": "object", "additionalProperties": False,
                "properties": {"document_id": STRING, "publication_id": STRING},
                "required": ["document_id", "publication_id"],
            }},
        },
        ["query"],
    ),
    tool(
        "document_outline",
        "读取知识库固定发布版本的页码及候选章节目录，返回节点范围；先定位结果/方法再document_read。不计全文覆盖。",
        {"document_id": STRING, "publication_id": STRING, "offset": INTEGER},
        ["document_id", "publication_id"],
    ),
    tool(
        "document_read",
        "读取固定版本的原文节点和相邻上下文，每次最多20个节点；按目录定位相关方法、结果及条件，next_offset续读。已返回的节点只回句柄，refresh=true重新显示。独立范围可在同一步并列调用。用户要求通读时分页覆盖。",
        {
            "document_id": STRING,
            "publication_id": STRING,
            "offset": INTEGER,
            "limit": {"type": "integer", "minimum": 1, "maximum": 20},
            "refresh": {"type": "boolean"},
        },
        ["document_id", "publication_id"],
    ),
    tool(
        "evidence_image_read",
        "用 evidence_id 读取证据原图或 PDF 页面。支持视觉时图像随结果返回，结合图注、页码核对。仅有文字时说明限制。view=page 用于页面概览；细节不清时用 view=detail 读取高清页。视觉推断不能充当已验证的 SMILES。",
        {"evidence_id": EVIDENCE_ID, "view": {"type": "string", "enum": ["auto", "page", "detail"]}},
        ["evidence_id"],
    ),
    tool(
        "table_read",
        "分页读取发布版本的原始表格。",
        {"document_id": STRING, "publication_id": STRING, "table_id": STRING, "offset": INTEGER},
        ["document_id", "publication_id", "table_id"],
    ),
    tool(
        "evidence_context",
        "读取同一固定版本的上下文。relation默认neighbors；parent读取真实父块，cursor按Unicode码点续读。均不计全文覆盖，用evidence_read获取精确原文。",
        {
            "evidence_id": EVIDENCE_ID,
            "relation": {"type": "string", "enum": ["neighbors", "parent"]},
            "before": {"type": "integer", "minimum": 0, "maximum": 2},
            "after": {"type": "integer", "minimum": 0, "maximum": 2},
            "cursor": INTEGER,
        },
        ["evidence_id"],
    ),
    tool(
        "evidence_read",
        "回读固定原文跨度及quote_id；用返回的evidence_id+quote_id保存卡和证据矩阵，无须抄写数字公式。table_context附同一原表的真实表头，按列位置核对对象、指标和单位，不混用同一行左右样品。按next_quote_offset翻页。仍缺表头、其他行或试验条件时用evidence_context，重复读取同一跨度不会补出上下文；new_quote_count=0时复用已有引文，不连续重读。句柄不代表事实已核对。",
        {"evidence_id": EVIDENCE_ID, "quote_offset": INTEGER, "refresh": {"type": "boolean"}},
        ["evidence_id"],
    ),
    tool(
        "evidence_score",
        "RCS：对最多12条已召回证据进行问题相关评分和摘要；不会再次向量化。",
        {
            "question": STRING,
            "evidence_ids": {"type": "array", "items": STRING, "minItems": 1, "maxItems": 12},
        },
        ["question", "evidence_ids"],
    ),
    tool("note_save", "保存研究进度、已读范围、决定和未解决问题。", {"text": STRING}, ["text"]),
    tool(
        "evidence_save",
        "保存单篇固定版本实例卡。优先每字段提供evidence_id、name、quote_id，平台补齐真实原文和来源；亦兼容准确excerpt。不自行抄写公式或标记人工核对。",
        {
            "instance": STRING,
            "target": STRING,
            "fields": {
                "type": "array",
                "minItems": 1,
                "maxItems": 100,
                "items": schema(
                    {
                        "evidence_id": EVIDENCE_ID,
                        "quote_id": QUOTE_ID,
                        "name": {"type": "string", "minLength": 1, "maxLength": 100},
                        "original": {"type": "string", "minLength": 1, "maxLength": 6000},
                        "excerpt": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 6000,
                            "description": "从evidence_read返回的text复制连续原文；不翻译、不改写公式或符号。空白差异由平台匹配到真实原文。",
                        },
                        "value": {
                            "type": ["string", "null"],
                            "maxLength": 6000,
                            "description": "标准化数值，数量级放在此值中。",
                        },
                        "unit": {
                            "type": ["string", "null"],
                            "maxLength": 100,
                            "description": "物理单位，不重复value已有的数量级，例如m²/s而非10⁻⁹m²/s。",
                        },
                        "qualifiers": {"type": "object", "additionalProperties": {"type": "string"}},
                    },
                    ["evidence_id", "name"],
                ),
            },
        },
        ["instance", "target", "fields"],
    ),
    tool(
        "matrix_record",
        "按单个研究子问题保存/更新证据矩阵。同一question_id会替换该问题全部claims，增补时保留仍适用的已有claim及quotes。先evidence_read获取quote_id，claims关联原文句柄。claim是待核对解释，不是原文事实；组织时连同对象、统计口径和测试条件核对，不把候选措辞代替原文。没有证据时写gap_note仅表示本次缺口，不代表全文未报告。question_id的目标与文献范围固定。",
        {
            "question_id": {"type": "string", "pattern": "^[a-zA-Z0-9_-]{1,64}$"},
            "question": {"type": "string", "minLength": 1, "maxLength": 1000},
            "documents": {
                "type": "array",
                "minItems": 1,
                "maxItems": 10,
                "uniqueItems": True,
                "items": schema(
                    {"document_id": STRING, "publication_id": STRING}, ["document_id", "publication_id"]
                ),
            },
            "claims": {
                "type": "array",
                "maxItems": 16,
                "items": schema(
                    {
                        "claim": {"type": "string", "minLength": 1, "maxLength": 1000},
                        "quotes": {"type": "array", "minItems": 1, "maxItems": 8, "items": QUOTE_REF},
                        "qualifiers": {"type": "object", "additionalProperties": {"type": "string"}},
                    },
                    ["claim", "quotes"],
                ),
            },
            "gap_note": {"type": "string", "maxLength": 1000},
        },
        ["question_id", "question", "documents", "claims"],
    ),
    tool(
        "matrix_read", "读取本次持久化的子问题证据矩阵；question_id可只读一个问题。", {"question_id": STRING}
    ),
    tool(
        "report_check",
        "保存前独立原文事实核查：先matrix_record采用原文；每个事实段落及列表项就地写[E:evidence_id]，上一段引用不自动覆盖下一段。quote_id只用于矩阵。检查全部事实和子问题覆盖，不用RCS分数充当正确性。单份最多80个核查单元、每单元3000字符；超限时减少非必要断言，拆段不能减少单元数。未通过时按具体原句补引用或删改，不重查已有原文、重建矩阵或反复提交同稿。",
        {"title": STRING, "text": STRING},
        ["title", "text"],
    ),
    tool(
        "report_save",
        "保存与report_check通过的title/text完全相同的报告，并冻结矩阵与AI核查记录。修改报告或矩阵后须重新核查，仍不代表人工已核对。",
        {"title": STRING, "text": STRING},
        ["title", "text"],
    ),
    tool(
        "bibliography_lookup",
        "通过OpenAlex核对题名、DOI或论文ID，无匹配时补查Crossref。verify_doi=true 时按确切DOI向Crossref核验题名、作者、年份、版本关系和可取得的撤稿或更正通知。仅返回书目。query只含获准外发的检索词。",
        {"query": STRING, "verify_doi": {"type": "boolean"}},
        ["query"],
    ),
    tool(
        "literature_search",
        "按所选数据库发现公开论文，默认OpenAlex。Crossref支持关键词和年份；语义或开放获取筛选用OpenAlex。query只含获准外发的检索词，返回元数据，按同一数据库和检索条件的next_cursor分页。",
        {
            "query": {"type": "string", "minLength": 1, "maxLength": 2000},
            "database": {"type": "string", "enum": ["openalex", "crossref"]},
            "mode": {"type": "string", "enum": ["keyword", "semantic"]},
            "from_year": {"type": "integer", "minimum": 1600, "maximum": 2200},
            "to_year": {"type": "integer", "minimum": 1600, "maximum": 2200},
            "open_access": {"type": "boolean"},
            "type": {"type": "string", "enum": ["article", "review", "preprint", "book-chapter", "dissertation", "report"]},
            "limit": {"type": "integer", "minimum": 1, "maximum": 20},
            "cursor": {"type": "string", "maxLength": 2048},
        },
        ["query"],
    ),
    tool(
        "literature_review",
        "管理当前综述台账。start登记研究问题和纳排标准，后续实际检索自动记账。read查看统计和候选组，screen登记筛选决定，export生成可用present交付的完整JSON。题录候选属于元数据，纳入结论需有已读原文的evidence_id。",
        {
            "action": {"enum": ["start", "screen", "read", "export"]},
            "question": {"type": "string", "minLength": 1, "maxLength": 1000},
            "include": {"type": "string", "minLength": 1, "maxLength": 2000},
            "exclude": {"type": "string", "minLength": 1, "maxLength": 2000},
            "decisions": {"type": "array", "minItems": 1, "maxItems": 20, "items": schema({
                "record_id": {"type": "string", "pattern": "^lr[0-9a-f]{24}$"},
                "decision": {"enum": ["eligible", "excluded", "full_text_unavailable", "included"]},
                "reason": {"type": "string", "minLength": 1, "maxLength": 1000},
                "evidence_ids": {"type": "array", "maxItems": 5, "uniqueItems": True, "items": EVIDENCE_ID},
            }, ["record_id", "decision", "reason"])},
            "offset": {"type": "integer", "minimum": 0, "maximum": 800},
        },
        ["action"],
    ),
    tool(
        "literature_expand",
        "按OpenAlex论文ID追踪references（它引用的论文）或citations（引用它的论文），按next_cursor分页。引用次数和引用关系不是科学结论证据。",
        {
            "work_id": {"type": "string", "pattern": "^W[1-9][0-9]{0,20}$"},
            "direction": {"type": "string", "enum": ["references", "citations"]},
            "limit": {"type": "integer", "minimum": 1, "maximum": 20},
            "cursor": {"type": "string", "maxLength": 2048},
        },
        ["work_id"],
    ),
    tool(
        "literature_acquire",
        "获取指定OpenAlex论文的许可明确开放全文并解析到当前会话；不会发布知识库。获取和解析在后台进行。等待期间继续核对其他已就绪资料，必要时批量检查状态。READY后通过私有文献工具读取原文。",
        {"work_id": {"type": "string", "pattern": "^W[1-9][0-9]{0,20}$"}},
        ["work_id"],
    ),
    tool(
        "literature_acquire_status",
        "检查已提交论文的获取和解析结果。多个待查项用work_ids集中检查。READY后自动加入本次获准资料，可通过private_document_outline/search/read读取。UNKNOWN时保留结果未知。",
        {
            "work_id": {"type": "string", "pattern": "^W[1-9][0-9]{0,20}$"},
            "work_ids": {
                "type": "array", "minItems": 1, "maxItems": 4, "uniqueItems": True,
                "items": {"type": "string", "pattern": "^W[1-9][0-9]{0,20}$"},
            },
        },
        [],
    ),
]


TOOLS.extend(FILE_TOOLS)

INITIAL_TOOLS = [
    "tool_search",
    "knowledge_search",
    "document_read",
]
