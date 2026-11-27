# governance-mcp

代码治理的 MCP 服务：读取 GitHub 固定版本上下文，提供经过逐项审计的技能及调用合约，按任务规定最低调研和验证产物，比较由调用方保存的 checkpoint。调用方 AI 使用自身已获授权的工具执行，服务不内置模型或运行目标代码。

**目标和任务 → 仓库规范与实际调用链 → 必需方法及资料 → 调用方执行与验证 → 带版本和具名产物的报告。**

## 架构

- `api/mcp.mjs` 与 `api/workflow.mjs` 共用 `http.mjs`，提供 MCP/REST、鉴权与工具分发。
- `coordinator.mjs` 处理 GitHub 上下文、项目验证发现、任务计划和 checkpoint。
- `skills.mjs` 分发固定资源；`skill-contracts.json` 统一保存逐技能调用要求、任务最低顺序、playbook 能力和产物。
- `deployment.mjs` 保存部署身份；`actions-auth.mjs` 只依赖它。旧业务目标位于 `policy.json`，由按需加载的 `legacy.mjs` 和 `workflow.mjs` 兼容，不参与通用模块初始化。
- `build-preview.py` 校验并生成两个 Node 24 Function。服务无目标任务数据库，checkpoint 由调用方保存。

## 精选技能与原始来源

当前提供 **65 项：41 个操作技能、24 条原则，来自 4 个插件，含 567 份选取的上游资源**。每个保留技能都有实际输入、必读资料、调用步骤、能力要求、具名产物和限制。

- pstack 固定于 cursor/plugins 的 `b1fbf4b60ac6813b4583ccc356850dafcf492665`，版本 0.15.48。
- cursor-team-kit、thermos、cli-for-agent 固定于 poteto/plugins 的 `74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12`。
- [skill-library.json](skill-library.json) 记录选取文件的 Git blob、SHA-256、大小和模式；保留原始字节、配套程序与 MIT 许可证。
- [逐技能审计与调用指南](docs/skill-usage.md) 列出全部保留项的用法、最低产物及 32 项删除理由。
- [客户端执行约定](docs/skill-client.md) 独立于原文，解释当前宿主的工具和权限映射。

移除了 Cursor SDK/Canvas/hooks/automations 专用入口、教学、视频、个人会话工具及重复技能，独占目录和资源同时从仓库与部署包删除。普通 HTML 版 `cursor-team-kit/pr-review-canvas` 保留。原文可能仍提到已删除方法；这不表示服务支持该调用。使用已删除的完整 id 会返回原因。

## 接入

MCP：`https://governance-mcp.vercel.app/api/mcp`。协议 `2025-06-18`，Streamable HTTP JSON。工具和资源请求携带 `Authorization: Bearer <service-key>`，先 initialize，再 tools/list。

| 工具 | 用途 |
|---|---|
| governance_workflow | 返回有序方法计划、最低产物、实际版本、能力缺项和 checkpoint；校验调用方报告 |
| governance_list_skills | 按 query、plugin、kind 搜索和分页，返回完整 id、能力和最低产物名称 |
| governance_get_skill | 返回完整原文、来源摘要和独立 usage 调用合约 |
| governance_read_resource | 读取原版配套资料，支持相对引用、目录和文本分页、图片 |
| governance_read_context | 读取规范、源码、PR patch、讨论、历史及各类 CI 元数据 |

公共仓库可匿名读取。私仓使用部署方 `GOVERNANCE_GITHUB_TOKEN`，或请求头 `X-Governance-Github-Token` 提供的已有读取凭据。服务密钥不扩大 GitHub 权限。生产验收的 Actions OIDC 身份只读，不能 record 或触发执行。

标准 resources/list 支持 cursor 分页，resources/read 返回完整文本或 blob；URI 模板为 `governance://library/{+path}`。保留技能的旧唯一名称 URI 继续可读。

## 一次任务

```json
{"name":"governance_workflow","arguments":{"target":"https://github.com/owner/repo/pull/123","task":"fix","action":"start","capabilities":["command_execution","subagents"]}}
```

返回 `plan.steps`，要求依次读取 `how → poteto-mode + bug-fix playbook → verify-this`。这是读取/启动顺序；主 playbook 拥有执行阶段，辅助方法共享 baseline/treatment 工件。`routing.primarySkill` 是主要方法，`next` 指向首个尚未报告完成的必需方法。

- explain/investigate 至少 how；rationale 至少 why；review 至少 how 和 interrogate。
- fix/refactor 至少源码调研、对应 playbook 和 verify-this；feature 还要求 architect。
- performance 加 benchmark-checklist，必须实际测量、定位限制因素并同条件复测。
- verify/maintain 和形式验证根据实际项目材料选择创建或维护，并执行真实项目检查。
- 历史动机、跨函数边界、UI/TUI 等条件要求在 `plan.conditional` 返回，命中后通过 `additionalSkills` 加入计划。只读任务拒绝加入会修改代码的技能。

每个 `governance_get_skill` 的 `usage` 给出 inputs、readBefore、procedure、requirements、outputs 和 caveats。必须完整阅读原文及配套资料。目录 offset 按条目，文本 offset 按字符；用 nextOffset 继续读取。读取方法不证明完成执行。

## 版本与报告

checkpoint 绑定目标提交、任务、计划内全部技能原文摘要、整个资源包和调用合约版本。capabilities 是当前能力自报，缺项返回 capability_required；省略声明续接时保留历史缺项，历史可用声明仍为 unreported。

读取上下文时传入 checkpoint 的 `expectedRevision`；PR 还传 `expectedBaseRevision`。PR patch 读取后复查 head/base，变化返回 409；第二页起必须携带两项预期版本，直接使用返回的 next。该检查检测可观察的版本漂移；需要原子固定 diff 时由调用方检出固定提交后运行 git diff。

record 必须携带原 checkpoint 和 report。报告中的 `steps` 逐项记录 skill、原文 sha256、completed/blocked，以及命名 outputs 的摘要和证据引用。缺步骤、缺产物或版本不符返回 **report_incomplete**；版本变化返回 context_changed，旧报告放入 previousCheckpoint，覆盖标为 unverified。报告声明完整时返回 caller_reported、next 为 null。

服务只能检查报告结构与版本，不能证明客户端真的调用了方法、运行了命令或证据存在。声明完整、CI 成功、没有发现，都不等于行为验证通过。报告示例、每任务产物和每技能调用方式见[调用指南](docs/skill-usage.md)。

0.5.0 的目录精简和报告要求是接口行为变化：旧 checkpoint 会要求复查；仅提交 summary 的客户端应读取 plan 并提交步骤产物。

## 构建和验证

配置 `GOVERNANCE_KEY_SHA256`；可选 `GOVERNANCE_ALLOWED_ORIGIN` 和 GitHub 读取凭据。不记录或提交明文密钥。

```sh
npm ci --ignore-scripts
npm test
python3 build-preview.py /tmp/fresh-governance-output
PREVIEW_OUTPUT=/tmp/fresh-governance-output npm test
PREVIEW_OUTPUT=/tmp/fresh-governance-output node pilot/verify-service.mjs --service
```

Windows 可通过 PYTHON 指向已有解释器。测试覆盖原文身份、调用合约及引用、任务最低顺序、能力组合、报告产物、版本漂移、PR 跨页一致性、旧接口及带鉴权的 REST/MCP。验收客户端还可读取真实 GitHub 目标；本地打包验收不代替生产验收，也不等于已运行全部技能的模型评估。

旧 registration_workflow、application_draft_clear_workflow 及 #231 回执查询继续兼容；历史执行器只由手动 Actions 运行，服务的 GitHub 客户端拒绝写请求。更多边界见[治理流程](docs/governance-workflow.md)。[来源研究](docs/poteto-research.md) 保留为历史记录，以当前调用合约与代码为准。
