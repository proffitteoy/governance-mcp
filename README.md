# governance-mcp

部署在 Vercel 的代码长期治理 MCP 服务。用户携带服务密钥，提供 GitHub PR 或仓库；调用方 AI 通过 MCP 读取上下文、获取完整 Skill，按方法分析和处理代码，并在后续访问中继续治理。

**用户密钥 + 目标 PR/仓库 → 上下文 → 完整 Skill → 调用方 AI 治理 → 检查结果与 checkpoint → 后续复查。**

普通目标无需注册规则、固定 checker 或接入 GitHub Actions。#231 是保留的回归案例，服务可接受其他可访问的 GitHub PR 和仓库。

## 接入

- MCP：`https://governance-mcp.vercel.app/api/mcp`，Streamable HTTP JSON，协议 `2025-06-18`。
- 请求头：`Authorization: Bearer <service-key>`。MCP 客户端先 `initialize`，再通过 `tools/list` 发现工具。
- 目标支持 PR URL、仓库 URL 或 `owner/repository`；也可传 `repository` 和可选 `pullRequest`。仓库目标可选 `ref`，PR 版本从 GitHub 实际读取。
- 公共目标可直接读取。私仓需部署方配置 `GOVERNANCE_GITHUB_TOKEN`，或客户端通过 `X-Governance-Github-Token` 随请求提供已有的读取凭据。服务密钥本身不授予 GitHub 私仓权限。

## 主要功能

| MCP 工具 | 功能 |
|---|---|
| `governance_workflow` | 开始、查看或续接治理；返回实际目标版本、仓库文档入口、可用 Skill 和下一步；生成并比较 checkpoint |
| `governance_get_skill` | 返回完整 Skill Markdown、内容摘要和可选目标信息，供调用方 AI 按 Skill 执行 |
| `governance_read_context` | 读取仓库说明、文件、目录、PR diff、Conversation/Review/行内评论和 CI 元数据，支持分页与 PR head/base |

Skill 同时通过标准 MCP `resources/list`、`resources/read` 提供：

- `principle-test-behavior-not-implementation`：从可观察行为编写和审查测试。
- `correct`：寻找有证据的重复错误，优先用架构、类型、检查和回归测试固化修正。
- `maintain-verification-skill`：长期检查源码、行为、验证方法和文档是否发生漂移。

## 一次调用链

```json
{"name":"governance_workflow","arguments":{"target":"https://github.com/gduf-community/ai-data-competitions-ui/pull/231","action":"start"}}
```

根据返回的 `next` 获取完整 Skill，并读取目标说明和代码：

```json
{"name":"governance_get_skill","arguments":{"name":"correct","target":"https://github.com/gduf-community/ai-data-competitions-ui/pull/231"}}
```

```json
{"name":"governance_read_context","arguments":{"target":"https://github.com/gduf-community/ai-data-competitions-ui/pull/231","section":"files","page":1,"limit":10}}
```

```json
{"name":"governance_read_context","arguments":{"target":"owner/repository","path":"AGENTS.md"}}
```

调用方 AI 遵守目标仓库 AGENT.md、AGENTS.md、README、docs 和用户授权，使用自己的工具分析、修改及验证。`start` 准备这次治理及 Skill 调用，不会替用户启动模型、执行仓库代码或强制派发 CI。

## 长期续接

`governance_workflow` 的 `action` 支持 `inspect`、`start`、`resume`、`status`、`record`。调用方保存返回的 `checkpoint`；下次把它与目标一起传回。服务比较目标提交和 Skill 内容版本，变化时返回 `context_changed`，保留旧记录并将旧覆盖标为 `unverified`。

`record` 可接受 `report: {summary, findings}`，返回标为 `caller_reported` 的更新 checkpoint。客户端将它保存在会话、工作区或目标仓库。服务无任务数据库，不把调用方报告标为独立验证，也不静默为任意目标创建后台计划。请求体上限 32 KiB，报告最多 20 条简短发现。

REST `POST /api/workflow` 可使用相同的治理参数。健康入口 `GET /api/workflow?health=1` 返回实际部署提交和环境。

## 部署和验证

运行 `npm ci --ignore-scripts` 和 `python3 build-preview.py`，生成两个 Node 24 Functions。部署配置 `GOVERNANCE_KEY_SHA256`；可选 `GOVERNANCE_ALLOWED_ORIGIN` 和用于仓库读取的 `GOVERNANCE_GITHUB_TOKEN`。不在仓库、日志或聊天中保存明文密钥。

服务 CI 检查源码、打包产物和带密钥的通用调用。main 发布后，生产验收等待相同提交 Ready，再通过生产 REST/MCP 提交 PR 与仓库目标、加载完整 Skill、读取真实代码并续接 checkpoint。CI 验收使用绑定本仓库、main 和部署提交的短期 OIDC 身份；日常客户端继续使用服务密钥。

```sh
npm test
python3 build-preview.py /tmp/fresh-governance-output
PREVIEW_OUTPUT=/tmp/fresh-governance-output npm test
```

Windows 可用 `PYTHON` 指向已有 Python 可执行文件。pstack 方法沿用 MIT 许可证，保留 `pstack/LICENSE`。

原 `registration_workflow`、`application_draft_clear_workflow` 和历史证据脚本保留兼容；`policy.json` 中的 #231 数据仅用于可选历史回归。旧配对执行工作流改为手动触发，不是普通治理请求的准入条件或主流程。详细约定见 [治理流程](docs/governance-workflow.md)。
