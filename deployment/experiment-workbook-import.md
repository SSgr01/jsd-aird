# 实验 Excel 分片导入上线

1. 在测试环境由 Flyway 执行 `V134__experiment_upload_sessions.sql`。先替换 Worker，再替换 API。确认所有 Worker 已加载 `EXPERIMENT_IMPORT_CONVERT_XLS` 和 `DATA_EXPERIMENT_CONVERT_XLS` 两个任务类型后发布网页。
2. API 网关允许单个分片的 multipart 请求体至少 9 MiB。普通上传保留现有 200 MiB 支持。分片合并的代理响应超时须覆盖 512 MiB 对象存储写入。网页通过 HTTPS 提供，浏览器使用 Web Crypto 校验每片 SHA-256。
3. 在同一账号和组织内中断上传后重新选原件。检查仅续传缺失分片，重复完成返回同一 `fileId`，下载原件的 SHA-256 与本地一致。检查第二个账号无法查看会话或提交分片。
4. 用无模板和统一模板分别导入旧 XLS 及含图 XLSX。记录转换与图片状态，核对表名、公式、图片锚点、原件下载及导出。统一模板走完数据确认。对缺图实验分别验证手工发布和批量发布。停启 Worker，验证复用已经保存的工作副本和行批次。在表格失败时确认发布入口不可用。

## 运行监控

- `aird.capacity.jobs.pending` 和 `aird.capacity.jobs.oldest.seconds` 用于观察任务积压。按 `ops.async_job.job_type` 检查转换、解析各阶段的状态和失败原因。
- `aird.capacity.temporary.reserved` 用于观察临时空间预留。同步监控 API 和 Worker 所在磁盘的实际剩余空间。
- `aird.experiment.workbook.conversion.timeouts` 和 `aird.experiment.workbook.images.missing` 记录转换超时以及导入发现的缺图次数。
- 未合并上传和解析检查点保存 24 小时。滚回旧网页可以停止发起新的分片上传，保留兼容的 Worker 和迁移表，让已排队的任务继续运行。
