# jsd-aird

杰事达研发数字化与 AI 平台基础工程。

本仓库采用“单仓库、前后端分离、后端模块化单体”：

- `jsd-aird-web`：React 管理端基础外壳。
- `jsd-aird-api`：Java/Spring Boot 模块化单体。
- `jsd-aird-ai`：T07-PRE 独立 Python 配方模型计算服务，已完成A.2～A.5算法门禁、适用域、实验优化与分类目标Pipeline。
- `vendor/deepseek-harness`：固定 `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159`（0.2.2-rc.1）的原生模型循环和网页工作台，管理会话、Inbox、计划、文件、附件、预览、压缩及恢复。
- `jsd-aird-agent/deepseek` 与 `enterprise-plugin`：企业登录网关和独立扩展，在同域 `/agent/` 提供原版工作台，逐次校验身份、权限、版本和预算；原生文件与命令接入现有隔离沙箱及成果服务。
- `jsd-aird-agent/control`：Python 业务服务，保留 Registry、证据、专业核查、成果登记、操作账本与回执投影；不维护第二套模型循环、队列、计划或检查点。Java 仍负责业务权限、检索、实验草稿与成果存储。参见[架构与启动说明](jsd-aird-agent/README.md)和[接入及验收记录](jsd-aird-agent/docs/deepseek-migration.md)。
- `compose.yaml`：提供 PostgreSQL 18/pgvector、MinIO、Worker 与 AI 计算服务的容器编排。

T07-A 仅新增算法、适用域、不可变制品和跨语言契约，不接入 T03–T06 尚未合并的客户接口和数据库结构。

## 环境要求

- Java 21
- Python 3.12（仅在本机运行 `jsd-aird-ai` 时需要）
- 普通前端 Node.js 22.23.2 或更高版本；dsh 使用独立 Node 24.11.1、pnpm 11.28.5
- npm 10+
- Windows：本机 PostgreSQL 16、17 或 18，以及匹配版本的 pgvector 扩展（推荐 PostgreSQL 18）
- Linux/CI：Docker Engine 与 Docker Compose v2（可选，不是 Windows 本地开发前置条件）

项目包含 only-script 模式的 Maven Wrapper，不要求预先安装全局 Maven。首次执行时会从 Maven Central 下载并缓存 Maven 3.9.11。

## 快速开始

复制环境变量示例：

```powershell
Copy-Item .env.example .env
```

初始化 Windows 本机数据库。脚本会要求输入 PostgreSQL 管理员账号与密码；管理员密码只用于当前进程，不会写入文件：

```powershell
.\scripts\db-init.ps1
```

检查本机 PostgreSQL、pgvector 与业务账号是否就绪：

```powershell
.\scripts\db-up.ps1
```

启动本地 API 与异步 Worker：

```powershell
.\scripts\dev-stack.ps1
```

该命令会保持两个服务运行，按 Ctrl+C 同时停止；API 与 Worker 日志保存在 .runtime/dev-stack/。仅需 API 时仍可单独运行 dev-api.ps1。

在另一个 PowerShell 窗口启动前端：

```powershell
.\scripts\dev-web.ps1
```

访问地址：

- 前端：http://localhost:5173
- 后端健康检查：http://localhost:8080/actuator/health
- Swagger UI：http://localhost:8080/swagger-ui.html
- AI 服务探活：http://localhost:8090/internal/v2/health/live 和 `/internal/v2/health/ready`

## 按账号批量导入历史实验

运行 [历史实验导入脚本](scripts/local/import_experiment_history.py) 需要 Python 3.10+、API 和异步 Worker。准备一个 JSON 配置，每个账号填写各自的资料目录。相对目录以配置文件所在目录为基准。

```json
{
  "accounts": [
    {
      "username": "zhangsan",
      "directory": "资料/张三",
      "passwordEnv": "JSD_ZHANGSAN_PASSWORD",
      "dates": { "2022/实验01.xlsx": "2022-06-18" }
    },
    {
      "username": "lisi",
      "directory": "资料/李四"
    }
  ]
}
```

`passwordEnv` 指向当前进程环境中的密码变量，省略时在终端隐藏输入密码。脚本递归扫描 Excel、CSV、Word、PDF 和图片，按文件生成实验。负责人取账号显示名。可用 `dates` 指定原始实验日期，键为人员目录内用 `/` 分隔的相对路径。其余文件采用文件修改时间对应的北京时间日期。

```powershell
python .\scripts\local\import_experiment_history.py D:\历史实验\accounts.json --url http://127.0.0.1:8080 --dry-run
python .\scripts\local\import_experiment_history.py D:\历史实验\accounts.json --url http://127.0.0.1:8080
```

正式运行时，每个账号通过平台接口无模板导入，解析成功后自动提交审核、审批并发布。账号需要具备实验上传、查看、提交、审批和发布权限，单会话部署下脚本登录会替换该账号当前的网页会话。

中断后沿用同一配置和配置文件旁的 `*.experiment-history.sqlite3` 续跑，或用 `--state` 指定该文件的路径。已发布记录会跳过。`--retry-failed` 可重试失败或已取消的解析任务。同一组织内内容相同的原件默认跳过，并计入汇总中的重复数量。确认这些原件需要分别建档时可加 `--allow-duplicate-sources`。脚本逐文件输出结果，仍有文件未完成时返回退出码 1。

### 网页上传后批量审核发布

1. 在平台登录自己的账号，进入实验上传页，选择「无模板导入」并批量上传。等记录显示「导入完成」。
2. 在这个平台页面按 `F12` 打开控制台，将 [网页批量发布脚本](scripts/local/publish_uploaded_experiments.js) 的内容作为一段命令运行。输入本批上传时间覆盖的分钟数，默认最近 60 分钟。
3. 查看控制台列出的文件，再确认发布。脚本复用页面当前会话，按平台流程提交、审批、发布。账号需要具备上传记录查看、实验查看、提交、审批和发布权限。

脚本只处理当前账号创建且在所选时间内导入完成的无模板实验。它跳过已发布、已退回和已进入修订的实验。部分失败时，修正问题后可再运行，已提交或已审批的实验从当前状态继续。

## 校验

```powershell
.\scripts\verify.ps1
```

Linux/macOS 可使用同名 `.sh` 脚本。

## Windows 本机 PostgreSQL

Windows 上 PostgreSQL 服务由操作系统管理，本工程不会启动、停止、删除或重建该服务。开发机可使用 PostgreSQL 16、17 或 18；CI/Compose 固定使用 PostgreSQL 18。无论使用哪个主版本，都必须安装与其匹配的 pgvector 扩展。

首次初始化后，后端默认连接如下数据源：

```text
jdbc:postgresql://localhost:5432/jsd_aird
用户名：jsd_aird
密码：jsd_aird_dev
```

仅限本机开发时使用默认账号。若需要修改连接信息，请修改根目录 `.env` 中的 `JSD_AIRD_DATASOURCE_*` 变量，再运行 `dev-api.ps1`。如果 PostgreSQL 的 `bin` 目录未加入 PATH，可在 `.env` 设置 `JSD_AIRD_PSQL_PATH` 指向 `psql.exe`；Java 21 未加入 PATH 时，可设置 `JSD_AIRD_JAVA_HOME` 指向 JDK 根目录。

登录会话的无操作超时时间由根目录 `.env` 的 `JSD_AIRD_SESSION_IDLE_TIMEOUT` 控制，默认 `30m`；修改后重启后端即可，前端会从后端读取相同的时长。普通 API 请求和后台轮询不会延长会话。

Windows 开发不需要运行 `db-down.ps1`；该命令只输出说明并且不会删除数据。Docker Compose 是 Linux/CI 的可选工具，固定使用 PostgreSQL 18 基线。

## IntelliJ IDEA

1. 打开仓库根目录，并将 `jsd-aird-api/pom.xml` 添加为 Maven 项目。
2. 在 `Project Structure` 中将 Project SDK 设置为 Java 21。
3. 在 `JsdAirdApplication` 运行配置中设置 Active profiles 为 `local`。
4. 如未通过脚本启动，请在运行配置的 Environment variables 中填入 `.env` 对应的 `JSD_AIRD_DATASOURCE_*` 变量。
5. 先运行 `db-init.ps1` 与 `db-up.ps1`，再启动 `JsdAirdApplication`；后端健康检查地址为 `http://localhost:8080/actuator/health`。

## 初始化验证状态

生成日期：2026-07-30。

- 前端TypeScript检查、ESLint、2个Vitest测试和Vite生产构建已通过。
- `npm audit`没有高危或严重漏洞；React Router上游仍报告2个与重定向/SSR有关的中危公告。当前脚手架不接受外部跳转且不使用SSR，升级到无公告的兼容版本后应及时更新。
- 初始化工程时缺少 Java 21 和 Docker，因此后端 Maven 测试、Spring Modulith/ArchUnit 运行校验、Flyway 集成测试和 Compose 数据库验证尚未执行；后续应在 PostgreSQL 16、17、18 本机环境及 PostgreSQL 18 Compose 环境分别验证。
- 后端POM/XML、Java包路径、显式模块声明、Flyway Schema集合及前端JSON/YAML已完成静态校验。

## 模块约定

Spring Modulith 使用显式注解检测。业务模块只有在根包的 `package-info.java` 上声明 `@ApplicationModule` 后才会被识别。

模块内部层次不是由 Spring Modulith 强制，使用 ArchUnit 校验。详细规则见：

- `docs/architecture/module-boundaries.md`
- `docs/architecture/layering-rules.md`
- `docs/architecture/module-template.md`

## 当前边界

- T07-A Python 服务不能访问 PostgreSQL，也不对浏览器暴露客户接口。
- T07 只冻结 `formula-model.v1` 传输契约；正式持久化、异步任务和 T06 降级集成属于 T07-B。
- Python 返回的候选必须在 T07-B 由 Java 规则引擎终审，不能自动发布配方或修改正式实验。
