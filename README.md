# governance-mcp

面向调用方 AI 的代码治理 MCP 服务：读取 GitHub 固定版本上下文，提供技能原文及调用合约，规划最低任务流程，检查带版本和具名产物的报告。调用方使用自己的工具执行任务、保存 checkpoint；服务不内置模型或目标任务数据库。

**确定目标 → 读取仓库规范和源码 → 选择方法 → 执行与验证 → 保存报告及 checkpoint。**

## 接入

将下面的地址添加到支持 Streamable HTTP 的 MCP 客户端：

```text
https://governance-mcp.vercel.app/api/mcp
```

公开技能、资源和公开仓库读取无需登录、GitHub 账号或服务密钥。[服务首页](https://governance-mcp.vercel.app/)提供地址复制及权限说明。协议版本为 `2025-06-18`；REST 入口为 `/api/workflow`。

| 使用场景 | 配置与边界 |
|---|---|
| 技能、方法、资源及公开仓库 | 仅配置 MCP URL；GitHub 匿名额度可能按出口 IP 共享 |
| 私有仓库 | 优先用客户端已有 GitHub 工具或 checkout 提供 `externalContext`；也可通过秘密请求头 `X-Governance-Github-Token` 提供自己的只读凭据 |
| 远程 Lean 执行 | 客户端凭据须通过 GitHub 身份核验，账号还须列入部署方执行允许名单；维护密钥独立可用 |
| Lean 配置诊断 | `action=status` 可公开查询，不启动 Sandbox；配置存在不等于环境已实际验证 |

Token 保存在 MCP 客户端的秘密变量中，不能作为工具参数或聊天内容发送。GitHub Token 使用专用请求头；`Authorization: Bearer` 仅用于维护密钥或受限 Actions 身份。旧网页登录和 `gov1.` 服务令牌已移除。示例、权限检查和迁移步骤见[客户端执行约定](docs/skill-client.md#私仓凭据与连接检查)。

## 工具与任务

| 工具 | 用途 |
|---|---|
| `governance_workflow` | 创建、续接和记录任务；返回最低方法计划、能力缺项、验收要求及 checkpoint，支持外部上下文和最多 8 个目标 |
| `governance_list_skills` | 按阶段、插件、类别浏览，或用中英文短查询定位候选 |
| `governance_get_skill` | 读取完整原文、来源及独立的 usage 调用合约 |
| `governance_read_resource` | 读取配套资料及自有文档，支持相对引用、分页和图片 |
| `governance_read_context` | 读取固定版本文件、规范、PR patch、讨论、历史及 CI 元数据 |
| `governance_check_access` | 检查连接身份；给定目标时实际验证仓库元数据和根目录 Contents 权限 |
| `governance_verify_lean` | 查询配置，或在 Vercel Sandbox 中执行受限 Lean 检查和证明图表生成 |

方法不确定时先查询目录，根据 `selection.useWhen`、`notWhen` 和 `related` 选择，再读取原文及前置资料。搜索分数不代表自动选用或授权。

```json
{"name":"governance_list_skills","arguments":{"kind":"skill","phase":"review","query":"代码质量审查"}}
```

```json
{"name":"governance_workflow","arguments":{"target":"https://github.com/owner/repo/pull/123","task":"fix","action":"start","capabilities":["command_execution","subagents"]}}
```

按返回的 `plan.steps`、`readBefore` 和 `next` 工作。`capabilities` 只声明宿主实际能力，不授予权限。读取上下文携带 checkpoint 的 `expectedRevision`；PR 还需 `expectedBaseRevision`。报告逐步骤提交具名 outputs 和证据引用；目标、资源或合约变化会使旧覆盖失效。

`status/record` 默认返回 compact 回执，详情用 `responseMode=full`；无变化的 status 不重复返回 checkpoint。`receipt` 并列显示方法、验证范围、证据来源和阻断项。报告可用共享 evidence 对象减少重复填写；选错方法时用 `action=replan` 留下转换记录，并保留必需检查。完整字段见[治理流程](docs/governance-workflow.md#精简回执和共享证据)。

公共适配说明默认只返回引用；技能原文首次仍完整提供。长任务可用 `responseMode=recovery` 导出可落盘恢复包，共享执行器支持保存和恢复。`governance_read_context` 的 `section=stack` 分析堆叠PR依赖、提交覆盖及合并后需要核对/改base的事项，见[恢复与堆叠分析](docs/governance-workflow.md#可直接保存的恢复包)。

共享执行器支持 `--collect` 采集工作树、锁文件和测试发现摘要，并提示证据过期；components 可声明依赖、权威远端、镜像、gitlink 和父仓合并前提，见[项目验收](docs/project-verification.md#本地采集与失效提示)。本地采集及当前能力观察始终为调用方声明。

跨模块职责、依赖或状态所有权迁移使用 `task=architecture_refactor`，最低顺序为 `how → architect → figure-it-out → verify-this`。主方法负责分批迁移，并要求行为契约、目标架构、迁移计划、调用方迁移和结构验收证据；只读架构分析和局部重构按各自范围选择方法，见[架构治理主线](docs/skill-usage.md#架构治理与重构)。

必须实际执行远程 Lean 的任务在开始时声明 `requiredChecks:["remote_lean"]`。仅完成方法时可能返回 `completion.status=methods_only`；必跑检查缺失时返回 `verification_required`。`caller_reported` 表示报告结构及版本匹配，`independentlyVerified=false`，不能据此声称行为或数学结论已独立验证。完整协议见[治理流程](docs/governance-workflow.md)和[项目验收](docs/project-verification.md)。

## Lean 远程检查

调用方无需安装 Lean；执行权限和两套快照均由部署方配置。

| 动作 | 工具链 | 输入与产物 |
|---|---|---|
| `status` | 不启动计算 | 返回安全的身份、权限和 check/chart 配置诊断 |
| `check`（默认） | Lean 4.36.0 | 最多 12KiB 基础库源码、1–8 个完整声明名；返回编译诊断和逐声明公理 |
| `chart` | Lean 4.34.1 | 最多 12KiB 基础库源码、一个完整 ASCII 定理名；返回依赖图、可用时的证明树、报告和 facts，附 SHA-256 |

远程入口无 Mathlib，不运行 Lake 或任意仓库命令。`checked`、`rejected`、`incomplete` 分别表示动作完成并满足规则、被规则拒绝、检查未完成；图表仅审计目标定理。完整项目依赖和自定义 view 使用调用方自己的隔离环境，见[技能调用指南](docs/skill-usage.md#pstackstatechart)。

```json
{"name":"governance_verify_lean","arguments":{"action":"status"}}
```

快照准备、资源限制、配置及部署验收见[部署与运维](docs/deployment.md#lean-执行环境)。[可行性调研](docs/formal-verification-feasibility.md)保留历史预览和实验记录，不能用于判断当前生产配置。

## 构建和验证

需要 Node.js 24+、npm 和 Python 3.11+；图表 CLI 回归需要 Linux/WSL。CI 使用 Node 24.11.1。从仓库根目录执行：

```sh
npm ci --ignore-scripts
npm test
npm run test:statechart
npm run build
```

构建校验固定上游资源并生成 `.vercel/output`，含两个 Node 24 Functions 和一个静态页。输出目录必须是新目录；重复构建可用 `npm run build -- /absolute/fresh-output` 指定新位置。Windows 的 Python 选择、打包测试及真实服务验收见[开发与贡献](docs/development.md)。公开层构建和离线测试无需凭据；普通构建不创建 Lean 快照。

## 仓库与资料

| 路径 | 内容 |
|---|---|
| `api/`、`src/` | Vercel 协议入口和服务实现；旧业务适配按需加载 |
| `tests/`、`scripts/` | 服务测试、构建及共享项目验收执行器 |
| `public/` | 静态接入页 |
| `docs/` | 接入、协议、开发、部署说明及注明日期的历史调研 |
| `pilot/` | 服务验收客户端、Sandbox 监督器及历史固定目标夹具 |
| `pstack/`、`plugins/` | 固定上游资源，保留原始字节和各自 MIT 许可证 |
| `skill-library.json`、`skill-contracts.json` | 来源身份清单和逐技能调用合约 |

当前选取 4 个来源的 **65 项技能（41 个操作技能、24 条原则）及 655 份上游文件**。pstack 固定于 cursor/plugins `913efebac5e15f9dfb53407b24473275efa72d26`（0.15.49）；其余三个插件固定于 poteto/plugins `74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12`。已移除的专用运行时及其旧引用不构成支持承诺。

从[文档索引](docs/README.md)选择需要的指南。[技能调用指南](docs/skill-usage.md)记录使用边界和删除理由；[来源调研](docs/poteto-research.md)保留导入决策。自有文档也通过 MCP 分发并参与 `libraryVersion`；旧资源 URI 和 `verify-project.mjs` 资源名继续可读，物理脚本位于 `scripts/verify-project.mjs`。本机 `.verification/` 缓存和测试回执不随仓库或服务分发。
