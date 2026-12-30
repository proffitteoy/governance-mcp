# governance-mcp

**为编程 AI 提供可追溯的方法、仓库上下文和任务报告。**

An MCP server for coding agents: curated skills, revision-pinned GitHub context, and structured review, fix, and verification workflows.

governance-mcp 通过 [Model Context Protocol（MCP）](https://modelcontextprotocol.io/) 把代码理解、审查、修复和验证方法交给你正在使用的 AI 客户端。服务分发固定版本的技能和资料，读取 GitHub 上下文，规划任务需要的方法及产物，并在续接时检查版本和报告是否完整。客户端使用自己已获授权的工具执行任务、保存 checkpoint 和证据；服务不内置模型或目标任务数据库。

[快速接入](#快速接入) · [文档](docs/README.md) · [贡献指南](CONTRIBUTING.md) · [MIT 许可](LICENSE)

## 可以用来做什么

- **为任务选择方法。** 按场景和阶段检索技能，比较适用条件，再读取完整原文、配套资料和调用要求。
- **围绕固定版本工作。** 读取仓库规范、源码、PR 差异、讨论、历史和 CI 元数据，发现版本变化时要求重新检查。
- **让任务留下明确产物。** 为解释、审查、修复、重构和验证规划最低步骤，检查具名产物和证据引用，用 checkpoint 续接；支持最多 8 个独立目标。
- **接入项目已有验收。** 用 `governance.json` 关联功能、性质及检查，分别记录源码、实验、数据库、HTTP、浏览器和 CI 覆盖。

当前提供 **43 个操作技能和 24 条原则**。其中 [网页性能回归检查](docs/skills/web-performance-regression/SKILL.md) 由本项目维护。其余内容选自 pstack、cursor-team-kit、thermos 和 cli-for-agent，656 份上游文件保留原始字节和许可证。详见[技能指南](docs/skill-usage.md)和[第三方来源](THIRD_PARTY_NOTICES.md)。

服务不替客户端推送代码、合并 PR 或部署项目。`caller_reported` 表示报告结构和版本匹配，`independentlyVerified=false`；不能据此声称行为或数学结论已独立验证。

## 快速接入

将下面的地址添加到支持 Streamable HTTP 的 MCP 客户端：

```text
https://governance-mcp.vercel.app/api/mcp
```

读取技能、资源和公开仓库无需登录、GitHub 账号或服务密钥。[服务首页](https://governance-mcp.vercel.app/)提供地址复制和权限说明。各客户端的配置格式不同；例如本地 Codex：

```toml
[mcp_servers.governance]
url = "https://governance-mcp.vercel.app/api/mcp"
```

连接后，可以让 AI 开始选择方法：

> 使用 governance 查找适合这次代码审查的方法。比较适用条件后读取原文，按方法检查代码，并分别报告已验证的问题和未执行的检查。

MCP `2025-06-18` 和 `2025-11-25` 客户端用 `initialize` 接入，`2026-07-28` 客户端用 `server/discover` 发现能力。REST 入口为 `/api/workflow`。本文描述当前源码，托管实例的工具和配置以实际发现及诊断结果为准。

### 私仓与执行权限

| 使用场景 | 配置与边界 |
| --- | --- |
| 技能、资源及公开仓库 | 只配置 MCP URL；GitHub 匿名额度可能按出口 IP 共享 |
| 私有仓库 | 优先用客户端 GitHub 工具或固定 checkout 提供 `externalContext`；也可通过秘密请求头 `X-Governance-Github-Token` 提供自己的只读凭据 |
| Lean 配置诊断 | `action=status` 可公开查询，不启动 Sandbox；配置存在不等于环境已实际验证 |
| Lean 执行 | 客户端 GitHub 凭据须通过身份核验，账号还须列入部署方允许名单；维护密钥独立可用 |

`externalContext` 让凭据留在客户端，提交的资料仍会交给服务处理。Token 保存在客户端秘密变量中，不写入工具参数、URL、聊天内容或 checkpoint。GitHub Token 使用专用请求头；`Authorization: Bearer` 仅用于维护密钥或受限 Actions 身份。旧 OAuth 登录和 `gov1.` 令牌已移除。配置示例、权限检查和迁移方式见[客户端执行约定](docs/skill-client.md#私仓凭据与连接检查)。

## 一次任务如何进行

1. 用 `governance_list_skills` 浏览或搜索。传 `responseMode=compact` 可精简目录，仍可比较 `selection.useWhen`、`notWhen` 和 `related`。
2. 把选中条目的 `id` 传给 `governance_get_skill` 的 `name`，读取完整原文。按 `usage.readBefore` 获取前置资料，分页按 `nextOffset` 继续。
3. 用 `governance_workflow` 预览目标，核对仓库规则和改动影响。AI 列出必做项，询问一次还要加查哪些。**未回答时不加选，继续完成必做项。** 同一轮续接保留已确认的检查。
4. 保存 checkpoint，按 `plan.steps` 和 `selection.ids` 执行。用原 checkpoint 提交 `report.steps`、`report.checkResults` 及证据。项目有必跑验收时，还要提交 `report.execution`。

检查清单共 **8 组 65 项**。16 项基础检查每次必做，18 项按改动影响触发，其余 31 项可选。任务、项目和用户明确要求的检查一并锁定。推荐项默认不勾选。可以回复“仅必做”“采纳推荐”“D 组、E9”或“全部检查”，也可以明确取消本轮。

支持多选的客户端可使用原生表单。对话模式下，AI 可提供本次的 `next.pickerPath` 勾选页链接，用户复制选择回对话即可。勾选只决定检查范围，修改、发布或付费操作仍须有相应授权。详见[选择检查范围](docs/governance-workflow.md#选择检查范围)和[客户端接入](docs/skill-client.md#询问检查范围)。

下面是工具调用示例，`owner/repo` 和 PR 编号须替换为实际目标：

```json
{
  "name": "governance_workflow",
  "arguments": {
    "target": "https://github.com/owner/repo/pull/123",
    "task": "review",
    "action": "start"
  }
}
```

读取方法不等于完成执行。读取上下文需携带 checkpoint 的 `expectedRevision`，PR 还需 `expectedBaseRevision`；目标、资源或合约变化会使旧覆盖失效。报告分别呈现方法完成、项目验收、来源和阻断项，必跑检查未完成时不能把方法报告当作任务完成。

`status/record` 默认返回 compact 回执，详情用 `responseMode=full`；长任务可用 `responseMode=recovery` 导出恢复包。共享执行器支持保存、恢复和 `--collect` 本地采集，`section=stack` 可分析堆叠 PR。字段及边界见[治理流程](docs/governance-workflow.md)和[项目验收](docs/project-verification.md)。

明确要求对混乱仓库做一次全面清理时，使用 `task=repository_cleanup`。`figure-it-out` 组织整轮调查、问题队列、实际清理与最终验收，覆盖代码架构、历史冗余、工程配置、正确性可靠性、测试验证和文档示例；六方面分别要求审查产物。首次使用 MCP 或只读全仓扫描本身不触发修改，见[全面仓库治理](docs/skill-usage.md#全面仓库治理)。

跨模块职责、依赖或状态所有权迁移使用 `task=architecture_refactor`；只读架构分析和局部重构按各自范围选择方法。必跑远程 Lean 的任务开始时声明 `requiredChecks:["remote_lean"]`。详见[架构治理主线](docs/skill-usage.md#架构治理与重构)和[技能调用指南](docs/skill-usage.md)。

要盘点项目中的 `AGENTS.md`、`CLAUDE.md`、规则和技能，可以先启动只读任务。处理检查范围后，当 `next.tool=governance_get_skill` 时原样传入 `next.arguments`，保留只读范围。

```json
{"name":"governance_workflow","arguments":{"repository":"owner/repo","task":"no_prose_audit","action":"start","capabilities":[]}}
```

获准精简时用 `no_prose` 将规则落实为检查。剩余文字需要三组盲测时转入 `no_prose_eval`。一般技能或提示词的配对评测用 `eval`。详见[指令审计与评测](docs/governance-workflow.md#指令审计与评测)。

## 工具入口

| 工具 | 用途 |
| --- | --- |
| `governance_list_skills` | 浏览、检索方法及适用条件 |
| `governance_get_skill` | 读取完整原文、来源和调用合约 |
| `governance_read_resource` | 读取固定配套资料和自有文档，支持相对引用、分页和图片 |
| `governance_read_context` | 读取 GitHub 规范、源码、PR、历史和 CI 元数据 |
| `governance_check_access` | 检查连接身份及目标的实际读取权限 |
| `governance_workflow` | 询问检查范围，创建或续接计划，核对检查证据、方法报告与项目验收 |
| `governance_verify_lean` | 查询配置，或在 Vercel Sandbox 中运行受限 Lean 检查及图表生成 |

服务同时提供标准 MCP resources。历史业务工具保留兼容，新集成使用上表中的通用入口。

### Lean 远程检查

调用方无需安装 Lean。执行权限与两套快照由部署方配置；实际计算消耗部署方的 Vercel Sandbox 额度。

| 动作 | 工具链 | 范围 |
| --- | --- | --- |
| `status` | 不启动计算 | 返回安全的身份、权限和 check/chart 配置诊断 |
| `check`（默认） | Lean 4.36.0 | 最多 12KiB 基础库源码、1–8 个完整声明名；返回编译诊断及逐声明公理 |
| `chart` | Lean 4.34.1 | 最多 12KiB 基础库源码、一个完整 ASCII 定理名；返回依赖图、可用时的证明树、报告及 facts，附 SHA-256 |

远程入口无 Mathlib，不运行 Lake 或任意仓库命令。结果区分 `checked`、`rejected` 和 `incomplete`，范围限于对应编译、公理检查或目标图表审计，不构成独立证明认证。完整项目依赖及自定义 view 使用客户端自己的隔离环境，见[图表调用指南](docs/skill-usage.md#pstackstatechart)。

配置、资源限制和真实执行验收见[部署与运维](docs/deployment.md#lean-执行环境)。[可行性调研](docs/formal-verification-feasibility.md)保留注明日期的历史实验，不能用于判断当前生产配置。

## 本地开发与自托管

需要 **Node.js 24+、npm 和 Python 3.11+**；图表 CLI 回归需要 Linux/WSL。从仓库根目录执行：

```sh
git clone https://github.com/proffitteoy/governance-mcp.git
cd governance-mcp
npm ci --ignore-scripts
npm test
npm run test:statechart
npm run build
```

公开层构建和离线测试无需凭据，普通构建不创建 Lean 快照。构建核对上游资源，生成两个 Node 24 Functions、静态首页与勾选页 `static/checks.html`。输出目录必须不存在，重复构建可用 `npm run build -- /absolute/fresh-output` 指定新目录。Windows Python 配置、打包检查和真实服务验收见[开发指南](docs/development.md)。

当前通过源码和 HTTP 服务交付；`package.json` 的 `private: true` 用于避免误发 npm。自托管使用 Vercel Build Output API，公开层无需认证变量；执行权限、快照、限流、fork 身份配置和上线验收见[部署文档](docs/deployment.md)。

## 文档、贡献与许可

[文档索引](docs/README.md)按接入、方法、协议、项目验收、开发和部署组织。自有文档通过 MCP 分发并参与 `libraryVersion`；旧资源 URI 和 `verify-project.mjs` 资源名继续可读，物理执行器位于 `scripts/verify-project.mjs`。本地 `.verification/` 工件不随仓库或服务分发。

问题与建议请提交 [Issue](https://github.com/proffitteoy/governance-mcp/issues)，代码贡献见[贡献指南](CONTRIBUTING.md)，凭据、授权或隔离问题按[安全说明](SECURITY.md)处理。

项目自有代码和文档采用 [MIT License](LICENSE)。选取的上游内容保留各自版权声明及 MIT 许可证；分发时同时保留[第三方声明](THIRD_PARTY_NOTICES.md)和对应目录的许可证。
