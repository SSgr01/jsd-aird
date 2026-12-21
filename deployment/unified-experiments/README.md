# 统一实验模板部署

## 已有两套模板的 Linux 环境升级

已切换为五张独立合成模板的组织，使用新版配方物料列（数量、批号、纯度、含水率）升级包。该包同时修订五张合成模板和测试模板，已发布的历史实验继续引用原模板版本。

在 Java 21 环境生成发布包：

```powershell
.\deployment\unified-experiments\build-upgrade-v2.ps1 -ActiveSynthesis
```

在目标组织查询六张模板当前发布版本，将结果作为 JSON 对象传给 `expected_versions`。脚本默认试运行并回滚；核对六条结果后加 `-v apply=true` 执行发布。

```sql
SELECT jsonb_object_agg(template_code, current_published_version_id)
FROM tpl.template
WHERE organization_id = '组织UUID'::uuid
  AND template_code IN ('EXP_TEST_UNIFIED', 'EXP_ACRYLIC_WATER', 'EXP_ACRYLIC_OIL',
                        'EXP_PU_WATER', 'EXP_PU_OIL', 'EXP_SILANE_HYDROLYSIS');
```

```sh
psql -X -v organization_id=ORG_UUID -v actor_id=ACTOR_UUID \
  -v expected_versions='{"EXP_TEST_UNIFIED":"UUID","EXP_ACRYLIC_WATER":"UUID","EXP_ACRYLIC_OIL":"UUID","EXP_PU_WATER":"UUID","EXP_PU_OIL":"UUID","EXP_SILANE_HYDROLYSIS":"UUID"}' \
  -f upgrade-active-templates.sql
```

发布脚本和后端必须使用同一代码版本。下面的原有升级流程适用于仍使用通用合成模板的组织。

部署支持新版工作簿的应用版本并完成该版本要求的 Flyway 迁移。带上本地生成的 `.runtime/unified-lab/upgrade-v2.sql`。这个文件包含两份标准工作簿编译后的快照、映射和 V9 导入契约。正式机使用 `psql` 和现有 PostgreSQL 连接配置。

先核对目标组织的当前版本和发布人。下面的查询列出两套模板的当前发布版本。发布人使用该组织的应用用户 UUID。

```bash
psql -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT o.code AS organization_code, t.organization_id, t.template_code,
       v.version_no, t.current_published_version_id
FROM tpl.template t
JOIN iam.organization o ON o.id = t.organization_id
LEFT JOIN tpl.template_version v ON v.id = t.current_published_version_id
WHERE t.template_code IN ('EXP_SYNTHESIS_UNIFIED', 'EXP_TEST_UNIFIED')
ORDER BY o.code, t.template_code;
SQL
```

用查到的 UUID 替换下面四个值。试跑整笔事务后回滚。确认两行结果后，在发布窗口运行第二条命令提交。

```bash
export PGCLIENTENCODING=UTF8
upgrade_args=(
  -v organization_id='组织UUID'
  -v actor_id='该组织发布人UUID'
  -v synthesis_version_id='合成实验当前版本UUID'
  -v test_version_id='测试实验当前版本UUID'
)
psql -X "${upgrade_args[@]}" -f upgrade-v2.sql
psql -X "${upgrade_args[@]}" -v apply=true -f upgrade-v2.sql
```

`PUBLISHED` 表示本次发布，`ALREADY_CURRENT` 表示该模板包已是当前版本。试跑中的新版本 UUID 为临时值。若当前版本在核对后发生变化，或模板已有修订草稿，事务会终止。每次指定一个组织，两套模板在同一事务发布。新版使用该模板下一可用版本号，历史实验继续引用原版本。

发布后，在模板中心核对两个「当前发布版」，各打开一次「新建实验」和「按模板导入」，并抽查一份历史实验。

在 Windows 开发机的仓库根目录生成并验证发布包，验证器启动独立的临时 PostgreSQL：

```powershell
.\deployment\unified-experiments\build-upgrade-v2.ps1
python deployment/unified-experiments/verify_sql.py --upgrade .runtime/unified-lab/upgrade-v2.sql
```

## 首次初始化

先部署本次后端和前端代码，执行到 V95 数据库迁移，再用 UTF-8 执行同目录 `install.sql`。脚本包含 V94 的幂等建表与安装函数；V95 的 `data.import_workbook_draft` 由增量迁移创建，用于两个导入核对入口的完整工作簿草稿。

```powershell
psql -X -v ON_ERROR_STOP=1 -f deployment/unified-experiments/install.sql
```

连接信息通过 PostgreSQL 标准环境变量或部署环境提供。脚本为已有组织安装两套已发布的 V9 模板；不导入示例实验、不调用 AI、不需要上传 Excel、不依赖本机路径或对象存储。

初始化包保持 V1，包含修正后的合成表标题定位、中文显示路径和配方字段定义。V1 是模板版本号，V9 是导入契约版本号。原有实验记录及其保存快照不随模板安装改写。

| 固定编码 | 模板 |
| --- | --- |
| EXP_TEST_UNIFIED | 测试实验 |
| EXP_SYNTHESIS_UNIFIED | 合成实验 |

同一包可重复安装；相同编码首版内容不同会中止事务，必须使用公共模板修订发布流程。已有实验固定引用原版本。新建实验和选模板导入只提供这两套实验模板；其他业务模板、历史实验和历史模板版本继续保留。

新组织建立用户后调用：

```sql
SELECT tpl.install_unified_lab_templates('组织UUID'::uuid, '该组织管理员UUID'::uuid);
```

从实验另存为模板时，统一模板创建的是原模板的修订草稿，清除填写值并带入已确认的新增项目，按现有审核流程发布。

字段、实例、接口和验收细节见 [实施与验证记录](IMPLEMENTATION.md)。

模板编辑、实验填写、数据中心及实验导入核对、生产单共用结构迁移；实验中的三个专用扩展入口已由原生行列操作及既有“新增字段”取代。验证方式及覆盖范围见 [实施与验证记录](IMPLEMENTATION.md#验证命令与范围)。本地运行日志、页面截图和生成的验收草稿不作为部署依赖。

填写和导出手写空白表显示全量。结果预览及默认导出移除未测、不适用、空物料行和空列。系统中保留完整工作簿及原始输入。导出的隐藏定位页仅包含可见字段定义和坐标，不携带被移除的结果。

重新编译初始化 SQL（不修改四份原 Excel）：编译前停止使用构建目录的 API 和 worker，完成后重新启动并检查健康状态。

```powershell
cd jsd-aird-api
mvn "-Dtest=UnifiedLabSeedGeneratorTest" "-Dlab.seed.output=../deployment/unified-experiments/install.sql" test
```

SQL 安装验证使用独立临时 PostgreSQL 集群，不连接业务库：

```powershell
python deployment/unified-experiments/verify_sql.py --postgres-bin "D:/PostgreSQL/18/bin"
```

测试实验标准模板的硬度载荷为 1kg、750g、500g，对应字段编码 `hardness.1000g`、`hardness.750g`、`hardness.500g`。已安装的旧模板应通过修订发布更新；历史实验快照不改写。
