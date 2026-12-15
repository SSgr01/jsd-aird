# 正式环境知识库与工作台评测

在能访问正式站点的内网执行。数据库盘点在 PostgreSQL 主机上运行，应用评测可在站点主机上运行。脚本按正式机交接记录使用 `jsd_ai`、`/usr/pgsql-15/bin/psql` 和站点端口 `82`，如已调整则使用现场配置。SQL 使用有查询权限的账号和只读事务，应用用实际业务权限的测试账号。先做单请求验收，再决定是否测更高负载。

## 1. 先看这批记录是什么

将评测包传到正式内网，解压后在包含 `inventory.sql` 的目录用 Xshell 执行以下命令。结果目录只允许当前终端用户访问。

```bash
umask 077
out=$(mktemp -d ./prod-kb-results.XXXXXX)
kb_psql() {
  runuser -u postgres -- /usr/pgsql-15/bin/psql -X -q -P pager=off -d jsd_ai "$@"
}
curl -fsS http://127.0.0.1:82/build-info.json > "$out/build-info.json"
kb_psql < inventory.sql > "$out/inventory.txt" 2> "$out/inventory.err"
tail -60 "$out/inventory.txt"
cat "$out/inventory.err"
```

`inventory.txt` 包含各组织和分类的文档量、书目类型、文件类型、状态和 AI 授权，当前上传与当前发布文件的总字节和 P50/P95/最大值，以及数据库表和索引的物理大小。书目类型缺失显示 `UNKNOWN`，页数来自解析器字段。用页数和体积找候选，再打开原件确认是否为书籍。按文档累计的文件字节可能重复计算共用对象，也不包含历史版本和解析附件。

在同一终端填入测试账号所属组织的 UUID，再逐条运行。若使用数据库只读副本，把 `kb_psql` 改成对应连接；索引使用和耗时仍须在实际查询节点核对。

```bash
read -r -p '组织 UUID: ' org
test -n "$org" && kb_psql -v org="$org" < sample-coverage.sql > "$out/coverage.txt" 2> "$out/coverage.err"
test -n "$org" && kb_psql --csv -v org="$org" -v catalog=true < inventory.sql > "$out/catalog.csv" 2> "$out/catalog.err"
test -n "$org" && kb_psql --csv -v org="$org" -v samples=true < inventory.sql > "$out/samples.csv" 2> "$out/samples.err"
```

`coverage.txt` 在当前有效、已发布、经 AI 授权的文档中抽取最多 32 份，检查原件状态后读取每份最前面的最多 8 个子切片。按模型和维度计算 `sampled_vectors / sampled_children`，口径限于抽中的切片。不同模型的覆盖会重叠。正式库的全量覆盖查询曾触发 60 秒超时。需要全量 BM25 及向量覆盖时，在具备足够资源的副本上运行 `kb_psql -v org="$org" -v deep=true < inventory.sql`，并保留采集时间。

`catalog.csv` 是逐文档目录。每条选当前发布版本，未发布时取当前上传版本。`samples.csv` 按分类和书目类型抽样，优先纳入文件最大和解析页数最多的记录，最多 48 份，每份最多 500 字。目录及摘录仅在内网使用。抽样里出现封面或目录时，从原书中段及后段另选可定位的段落作为用例。

## 2. 核对索引和查询耗时

源码中的 V7/V8/V43 定义了全文 GIN、BM25 词项 B-tree、子块 trigram GIN，V118 定义了书目的 trigram GIN 和 1024/2560 维 HNSW。查看 `inventory.txt` 的 `indisvalid`、`indisready`、定义和累计 `idx_scan`。累计计数受历史流量和统计重置影响。

```bash
read -r -p '检索词或短语: ' query
read -r -p 'BM25 单个词项: ' term
test -n "$query" && test -n "$term" && kb_psql -v org="$org" -v query="$query" -v term="$term" < plans.sql > "$out/plans.txt" 2> "$out/plans.err"
```

选少见精确词、常见术语和书中术语各跑一次，分别留档。要测执行耗时，在低峰把同一命令增加 `-v analyze=true`，输出改到 `plans-analyze.txt`。每个 SQL 最长 12 秒。查看 `Execution Time`、实际行数、共享缓存命中和磁盘读取，以及 `Index Scan`、`Bitmap Index Scan`、`Seq Scan` 或排序。

全文 SQL 对应仓库中的 AI 授权全文降级查询。BM25 只测单词项命中路径，向量用库内一条向量作探针，书目测搜索列。探针能说明当前参数的计划和 DB 耗时。批量 BM25、查询向量生成、融合、重排及真实工作台耗时用下节测量。单次测试无法评估常态 P95。

真实工作台请求遇到召回超时时，可在测试前启动 `kb_psql < observe-retrieval.sql`，在第二个窗口用同一账号从新会话提交测试题，直到回复出现后用 Ctrl+C 停止采样。观察器每秒读取活动会话，按 SQL 特征区分批量排名、索引写入和词频统计，输出进程号、查询类别、运行时长和等待事件。通过 `leader_pid` 识别并行查询的子进程。并发请求可能同时出现在窗口内，部分 SQL 文本可能被数据库截断。以任务本身的调用记录核对实际失败通道，结合等待事件和执行计划定位瓶颈。

## 3. 应用跑批和准确度

准备 `cases.json`，按 `cases.example.json` 填真实题名、发布版本、原文和现有优化任务名。Python 3.10+ 只用标准库，两个 Python 文件放在同一目录。首次先每类一个用例确认权限和接口，再扩展精确题名、同义改写、书中前/中/后段、无命中、权限差异和跨文献对照。每组的账号、版本、用例和测试时间一并留档。

```bash
read -r -p '业务测试账号: ' eval_user
python3 production_knowledge_benchmark.py search --cases cases.json --out "$out/search" --username "$eval_user" --timeout 45 --repeat 3
python3 production_knowledge_benchmark.py kb_workbench --cases cases.json --out "$out/kb-workbench" --username "$eval_user"
python3 production_knowledge_benchmark.py literature --cases cases.json --out "$out/literature" --username "$eval_user"
python3 production_knowledge_benchmark.py optimization --cases cases.json --out "$out/optimization" --username "$eval_user"
```

默认访问 `http://127.0.0.1:82`。站点不在本机时加 `--base-url`。密码在终端静默输入。每组写 `summary.json` 和逐用例记录。应用脚本默认串行，记录成功、失败与空结果。任务入口通过账号授权调用正式的 Agent API，运行记录包含会话和 Run ID。任务可能产生会话记录及模型用量。若出现失败、未知结果或待审批，批次停止，用原 Run ID 查询状态后再决定是否重跑。

| 组别 | 测量结果 | 人工验收 |
| --- | --- | --- |
| `search` | 知识库搜索 API 耗时 P50/P95/最大值，Top 5 文档命中，Top 10 去重文档召回和倒数排名，Top 20 片段证据召回 | 冻结相关文档 ID 和原文证据。核对无命中组的误检。这个 API 的授权口径和工作台 AI 授权口径有差异 |
| `kb_workbench` | Agent 排队、首段文本、全程耗时及状态 | 核对命中文档版本、书内页码和原文是否支撑答复。用普通账号和授权范围受限账号各挑一题 |
| `literature` | 固定出版版本的原文研究任务耗时及状态 | 核对引用、条件、数值、单位以及不同研究的可比性 |
| `optimization` | 读取已有实验优化任务并解释结果的耗时及状态 | 核对身份、数据版本、因素、目标方向、单位、候选与实测。和实验优化页面及原始数据逐项比 |

使用 `grades.example.csv` 标记 `PASS`、`FAIL` 或 `NA`。按组统计通过项 / 可核对项，另报失败、超时、待审批与缺失引用的用例数量。相关文档尽量预先标注齐全，召回率只覆盖标注集。检索评分只统计第一轮成功用例，用文档、版本和连续原文核对片段。报告写明每项计时的样本量，少量用例时重点看逐用例耗时。

**实算验证。** 如需测 Worker 真正计算，在经授权的测试项目和专用数据集上另跑一例。复制优化案例，给新案例加 `"starts_compute": true`，明确要求执行一批已知 X/Y、方向、边界及候选数的优化，再用 `--allow-compute` 和新结果目录运行。记录后台计算 ID，从实验优化页核对最终状态、提交、开始、完成和候选结果。会话结束后若计算仍在运行，继续按同一 ID 查看。将实算时间和 Agent 答复时间各自报告。优化准确度用已知约束校验候选，再用冻结的历史留出数据或后续真实实验评价效果。

**页面体验。** 在 `/agent/` 用同一测试账号和新会话重跑每类至少一例。分别从点击发送记到第一段可见正文和最终完成，确认引用能点击并定位原文。页面时间包含浏览器渲染和站点网络路径。脚本记录的服务端时间以服务端事件为准，缺少对应事件时显示空值。若 Control 已开启阶段计时，可按 Run ID 或会话 ID 在现有日志中查找 `HARNESS_STAGE`，核对 `knowledge_retrieval_ms`、`db_query_ms` 等已出现的字段。并行工具累计时长可能大于一轮的墙钟耗时。

已经完成的文献任务可用 `audit-literature-run.sql` 回读，无需重新调用模型。默认查最近一天中匹配此次文献测试题的一轮，也可用 `-v run_id=UUID` 精确定位。它按模型回执拆分输入、输出和缓存 Token，并统计各工具状态。缺失的用量字段保留为空，计费需要按所用供应商的用量规则核对。

```bash
runuser -u postgres -- /usr/pgsql-15/bin/psql -X -q -P pager=off -d jsd_aird_agents < audit-literature-run.sql
```

首轮分析可只提供脱敏后的 `inventory.txt`、`coverage.txt`、`plans*.txt`、各组 `summary.json` 和评分统计。检查分类名、查询词、组织标识及执行计划中的字面值后再外发。原始目录、摘录、逐用例 JSON 和账号凭据留在内网。
