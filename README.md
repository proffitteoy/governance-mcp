# governance-mcp

代码治理的 MCP 服务：读取 GitHub 固定版本上下文，提供经过逐项审计的技能及调用合约，按任务规定最低调研和验证产物，比较由调用方保存的 checkpoint。调用方 AI 使用自身已获授权的工具执行；可选 Lean 检查在 Vercel Sandbox 中隔离运行，服务不内置模型。

**目标和任务 → 仓库规范与实际调用链 → 必需方法及资料 → 调用方执行与验证 → 带版本和具名产物的报告。**

## 架构

- `api/mcp.mjs` 与 `api/workflow.mjs` 共用 `http.mjs`，提供 MCP/REST、鉴权与工具分发；`api/oauth.mjs` 与 `oauth.mjs` 提供 GitHub 登录及 MCP OAuth 发现、注册和授权码交换。
- `coordinator.mjs` 处理 GitHub 上下文、项目验证发现、任务计划和 checkpoint。
- `skills.mjs` 分发固定资源；`skill-contracts.json` 统一保存逐技能调用要求、任务最低顺序、playbook 能力和产物。
- `deployment.mjs` 保存部署身份；`actions-auth.mjs` 只依赖它。旧业务目标位于 `policy.json`，由按需加载的 `legacy.mjs` 和 `workflow.mjs` 兼容，不参与通用模块初始化。
- `build-preview.py` 校验并生成三个 Node 24 Function 及 OAuth 路由。服务无目标任务数据库，checkpoint 由调用方保存。

## 精选技能与原始来源

当前提供 **65 项：41 个操作技能、24 条原则，来自 4 个插件，含 655 份选取的上游资源**。每个保留技能都有适用及不适用场景、阶段、相邻方法分界，以及实际输入、必读资料、调用步骤、能力要求、具名产物和限制。原则只在对应场景中辅助。

- pstack 固定于 cursor/plugins 的 `913efebac5e15f9dfb53407b24473275efa72d26`，版本 0.15.49；吸收已合并的 [PR #1366](https://github.com/cursor/plugins/pull/1366)，保留所选文件的原始字节及 Lean 证明图配套程序和语料。
- cursor-team-kit、thermos、cli-for-agent 固定于 poteto/plugins 的 `74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12`。
- [skill-library.json](skill-library.json) 记录选取文件的 Git blob、SHA-256、大小和模式；保留原始字节、配套程序与 MIT 许可证。
- [逐技能审计与调用指南](docs/skill-usage.md) 列出全部保留项的用法、最低产物及 32 项删除理由。
- [客户端执行约定](docs/skill-client.md) 独立于原文，解释当前宿主的工具和权限映射。

移除了 Cursor SDK/Canvas/hooks/automations 专用入口、教学、视频、个人会话工具及重复技能，独占目录和资源同时从仓库与部署包删除。普通 HTML 版 `cursor-team-kit/pr-review-canvas` 保留。原文可能仍提到已删除方法；这不表示服务支持该调用。使用已删除的完整 id 会返回原因。

## 接入

MCP：`https://governance-mcp.vercel.app/api/mcp`。所有用户直接添加此地址即可读取 Skill、治理方法及公开资源，**不需要登录、GitHub 账号或服务密钥**。协议 `2025-06-18`，Streamable HTTP JSON，先 initialize，再 tools/list。REST `/api/workflow` 同样支持公开访问；无需为公开接入配置 OAuth。

公开仓库默认通过 GitHub API 匿名读取；匿名请求**不会使用部署方 `GOVERNANCE_GITHUB_TOKEN`**。固定提交的文件、Git 对象及提交响应缓存 60 秒，同实例合并同时发出的相同请求；PR head/base、分支、讨论和 CI 不做结果缓存，以保留版本漂移检查。缓存最多 64 项、总 JSON 大小 4MB；匿名上游请求最多同时 16 个，超过返回 429。GitHub 返回额度耗尽或限流时，同实例暂停匿名请求直到 reset/Retry-After，错误给出 `retryAfterSeconds`。

私有仓库按需使用调用方已有授权：优先由客户端自己的 GitHub 工具或本地 checkout 读取固定版本，再通过 `externalContext` 传入必要资料。此模式不向服务提供 GitHub 凭据，也不请求 GitHub；资料仍会交给服务处理，应只发送任务所需内容。每次续接需重新提供上下文，来源始终标为 caller_reported，见[外部续接示例](docs/governance-workflow.md#上下文失败与外部续接)。需要服务直接读取时，可显式通过 `X-Governance-Github-Token` 传入调用方拥有相应仓库读取权限的凭据；该凭据不进入匿名共享缓存。

Token 配置在 **MCP 客户端的秘密变量及请求头**中，由客户端随每次请求发送，不需要服务网页或在对话中提供。AI 可先调用 `governance_check_access` 检查凭据来源，再传目标验证仓库元数据及固定版本根目录的读取权限；后续按返回的 next 读取上下文。工具参数不接受 Token。Codex 的 `env_http_headers` 配置及其他客户端的接入边界见[客户端凭据配置](docs/skill-client.md#私仓凭据与连接检查)。

| 工具 | 用途 |
|---|---|
| governance_workflow | 返回有序方法计划、最低产物、实际版本、能力缺项和 checkpoint；支持外部固定上下文、最多 8 个独立目标及分类覆盖报告 |
| governance_list_skills | 按可选 phase、plugin、kind 浏览，或用中英文 query 排序检索；返回适用条件、相邻方法、输入、修改模式、能力和最低产物名称 |
| governance_get_skill | 返回完整原文、来源摘要和独立 usage 调用合约 |
| governance_read_resource | 读取原版配套资料，支持相对引用、目录和文本分页、图片 |
| governance_read_context | 读取规范、源码、PR patch、讨论、历史及各类 CI 元数据 |
| governance_check_access | 检查当前连接的凭据来源；传入目标时实际验证元数据及 Contents 读取权限，不返回凭据 |
| governance_verify_lean | 在 Vercel Sandbox 内检查 Lean 小文件及指定声明的公理；status 只读配置，不启动计算 |

已有 GitHub OAuth 可按需保留：在支持 OAuth 的客户端中确认连接和回调地址、登录 GitHub，客户端通过 PKCE 取得最长有效 7 天的服务令牌；若 GitHub 到期更早则遵循其期限。已签发令牌保留原到期时间，不提供 refresh token。登录仅申请公开身份及公开仓库权限，不申请 `repo`、邮箱或 GitHub 写权限，不能因此读取私仓。每次带令牌调用复核 GitHub 授权及允许列表；OAuth 用户使用自己的 GitHub 授权，**不会回退到部署方凭据**。GitHub 原始令牌不交给客户端，也不能直接作为本服务 Bearer；显式提供的无效服务凭据仍返回 401，不自动降级为匿名。兼容 Codex 同时申请 authorization_code 和 refresh_token，但注册结果只保留前者。

部署方凭据只供服务密钥和受限 Actions 身份使用；服务密钥属于受信任的维护凭据，不应分发给普通用户。生产验收 Actions OIDC 身份只读，不能 record 或触发执行。匿名公开接入不会获得 Lean 计算权限；Lean 仍只允许维护密钥及额外授权的 OAuth 用户调用。

标准 resources/list 支持 cursor 分页，resources/read 返回完整文本或 blob；URI 模板为 `governance://library/{+path}`。保留技能的旧唯一名称 URI 继续可读。

自有文档也参与资源分发与 libraryVersion：`governance` 目录提供客户端约定、治理流程、项目验收、技能调用及调研说明；README、skill-contracts.json、skill-library.json 和 verify-project.mjs 可通过同名资源读取。按返回 path 作为 relativeTo 跟随相对链接，文本按 nextOffset 读完；这份明确白名单不包含本机研究缓存或任意仓库文件。

## 一次任务

方法不确定时，先查询 `governance_list_skills`（例如 `{"query":"代码质量审查","kind":"skill","phase":"review"}`），根据 `selection.useWhen`、`notWhen` 和 `related` 判断，再加载完整原文。搜索分数仅定位候选，不自动选用或执行。任务进入新阶段或遇到新症状时重新判断辅助方法；已有最低计划继续适用。[场景选择和相邻方法说明](docs/skill-usage.md#什么情况选择哪项技能)列出具体分界。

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

## Lean 远程检查

`governance_verify_lean` 同时提供远程检查和证明图表：默认 `action=check` 使用 Lean 4.36.0；`action=chart` 使用独立的 Lean 4.34.1 快照，返回定理依赖图、可提取时的证明树、审计报告和事实数据。两者都在 Vercel Sandbox 执行，调用方无需安装 Lean。需要完整项目依赖或自定义 view 时，仍可加载 `pstack/statechart` 在自己的隔离环境运行；详见[调用示例与边界](docs/skill-usage.md#pstackstatechart)。

Lean 执行也完全使用 Vercel：MCP 保持普通 Functions，工具链放在固定 Sandbox 快照中，不需要大包函数、外部服务器或调用方安装 Lean。支持 Lean 4.36.0 的基础库，无 Mathlib；源码最多 12KiB，指定 1–8 个完整声明名。每次使用独立、断网、1 vCPU 的临时 VM；Lean 内部内存限制 768MB、20 秒 CPU 和 25 秒墙钟上限，VM 的总超时为 45 秒。超时、资源中止、输出超过 16KiB、缺少或重复公理记录都不能判为完成。

管理员先确认目标团队的 Sandbox 方案与额度。Hobby 在免费额度内可运行，超额停止创建；Pro 等方案按实际用量计费。本服务不自动升级方案或提供跨实例的个人费用上限。默认仅维护密钥可调用；OAuth 用户还需在 `GOVERNANCE_LEAN_ALLOWED_USERS` 中明确授权，Actions 只读身份不能调用。

首次可在目标 Vercel 部署环境设置 `GOVERNANCE_PREPARE_LEAN=1`，构建会用固定官方地址及 SHA-256 准备工具链，关闭外网并生成快照，将其 ID 写入部署包。后续设置 `GOVERNANCE_LEAN_SNAPSHOT_ID` 复用该 ID，并移除准备标记，避免重复准备；快照设置 30 天未使用过期，失效后重新准备。已有 Vercel OIDC 上下文的管理员也可运行 `node lean.mjs --prepare`。准备和保存快照同样消耗 Sandbox 资源；未配置时工具返回 unavailable，不创建 VM。平台需向构建/函数提供有效 Vercel OIDC；认证失败保持不可用。

```json
{"name":"governance_verify_lean","arguments":{"action":"status"}}
```

```json
{"name":"governance_verify_lean","arguments":{"source":"theorem identityProof (p : Prop) : p → p := fun h => h","theorems":["identityProof"]}}
```

```json
{"name":"governance_verify_lean","arguments":{"action":"chart","source":"theorem identityProof (p : Prop) : p → p := by intro h; exact h","theorems":["identityProof"]}}
```

远程图表每次接受一个完整 ASCII 定理名，源码上限仍为 12KiB、无 Mathlib，不拉取仓库或运行 Lake。返回的 `artifacts` 按 `lemmas.mmd`、可选 `proof.mmd`、`report.md`、`facts.json` 命名，每份含正文、MIME 与 SHA-256；`tactics=true` 可在证明树显示战术行。`audit.status` 为 clean 或 findings，对应 checked 或 rejected；超时、输出超过 256KiB、工具链不符、提取失败或产物不完整均为 incomplete。图表只审计目标定理，不能代替整个文件的独立 build 或证明认证。

图表环境使用 `node lean.mjs --prepare-chart`，或首次预览构建设置 `GOVERNANCE_PREPARE_LEAN_CHART=1`；后续以 `GOVERNANCE_LEAN_CHART_SNAPSHOT_ID` 复用快照并移除准备标记。`action=status` 的 `chart` 字段单独报告配置状态，不启动 VM；只配置 4.36.0 快照不会自动获得图表能力。执行时先核对 4.34.1 及官方提交，再上传按摘要核对的提取器和管线；supervisor 降权运行，工具文件不可由输入覆盖，VM 不持有服务凭据，退出后停止 VM。远程入口不接受 view、replay、自定义 extractor、命令或环境变量。

准备图表快照时用临时 2 vCPU 环境预编译固定提取器，保存原文 SHA-256 并导出 Lean 解释器需要的符号；执行时仍为 1 vCPU 的临时 VM，核对当前原文摘要与快照一致后运行原生提取器。图表的 Node 堆上限 256MB，supervisor 每轮检查该隔离用户及子进程的驻留内存总量，超过 1536MB 即中止；VM 的内存硬边界为 2GB。其余 CPU、墙钟与输出限制继续生效。提取器原文升级后需重新准备快照，不能只更换资源包。

结果为 checked、rejected 或 incomplete。checked 表示编译和标准公理检查完成，只允许 `propext`、`Classical.choice`、`Quot.sound`；`sorryAx` 与其他公理被拒绝。返回原始及实际编译输入摘要、快照和 Lean 版本、诊断及逐声明公理。独立 supervisor 降权后运行输入，限制输出并结束进程组；VM 最后停止，清理未确认时结果降为 incomplete。此工具不是对抗性证明认证，`independentlyVerified` 始终为 false，也不自动改变 workflow 的 caller_reported 证据或证明模型与产品代码相符。源码不上传到 GitHub，不传入服务凭据。

2026-11-28 已在 Vercel Hobby 预览完成正确证明、sorry、额外公理、错误证明和超时五项真实 MCP 验收；生产部署须配置快照及执行用户允许列表。结果与边界见[可行性及验收记录](docs/formal-verification-feasibility.md#当前验证范围)。构建将 Sandbox SDK 打成 ESM，并检查在禁用实验性 `require(ESM)` 的 Node 环境中加载，避免云端传递依赖兼容问题。

## 版本与报告

项目可提供根目录 `governance.json`，将功能、性质与已有检查关联。workflow 返回明确必跑计划，checkpoint 绑定全部 companion SHA、索引摘要及输入版本，record 分别检查方法产物和逐性质执行证据。缺项、跳过、环境失败及旧组合不能成为已完成覆盖；证据仍为 caller_reported。协议、执行器和四项目接入见[项目验收](docs/project-verification.md)。

checkpoint 绑定目标提交、任务、计划内全部技能原文摘要、整个资源包和调用合约版本。capabilities 是当前能力自报，缺项返回 capability_required；省略声明续接时保留历史缺项，历史可用声明仍为 unreported。

读取上下文时传入 checkpoint 的 `expectedRevision`；PR 还传 `expectedBaseRevision`。PR patch 读取后复查 head/base，变化返回 409；第二页起必须携带两项预期版本，直接使用返回的 next。该检查检测可观察的版本漂移；需要原子固定 diff 时由调用方检出固定提交后运行 git diff。

record 必须携带原 checkpoint 和 report。报告中的 `steps` 逐项记录 skill、原文 sha256、completed/blocked，以及命名 outputs 的摘要和证据引用。缺步骤、缺产物或版本不符返回 **report_incomplete**；版本变化返回 context_changed，旧报告放入 previousCheckpoint，覆盖标为 unverified。报告声明完整时返回 caller_reported、next 为 null。

服务只能检查报告结构与版本，不能证明客户端真的调用了方法、运行了命令或证据存在。声明完整、CI 成功、没有发现，都不等于行为验证通过。报告示例、每任务产物和每技能调用方式见[调用指南](docs/skill-usage.md)。

GitHub 获取失败时，REST 和 MCP 均返回 `diagnostics`，区分失败阶段、是否提供读取凭据、上游状态、可重试性及可用的请求 ID。404 保留“目标不存在或凭据无权访问”的不确定性。调用方可显式提交 `externalContext`，用本地已授权渠道获得的 head/base、资料及证据引用继续创建/续接 checkpoint；外部资料始终为 caller_reported，每次调用须重新提交。批量 `targets` 分别保存各 PR 的 checkpoint，汇总源码覆盖、方法产物、验收结果及未执行项。完整参数见[失败续接与批量审查](docs/governance-workflow.md#上下文失败与外部续接)。

`report.coverage` 分别记录 source、synthetic、database、http、browser、ci 的 passed/failed/blocked/not_run；未提供的类别返回 unreported。source 的 passed 仅表示源码已审，CI 类别仅表示该类证据。项目执行器在执行前核对 Node 约束和计划测试文件；可选消费者覆盖声明要求额外的导入链或变异证据，退出码 0 不自动完成这些义务，见[项目验收](docs/project-verification.md)。

MCP 还会在 record 时核对逐项 preflight：缺失预检、Node 约束不符、测试清单缺项和展开命令不符均返回未完成；声明了旧共享执行器摘要时提供当前资源读取入口。调用方可用自己的工具提供这些证据；获取当前共享执行器不需要修改目标仓库。

0.5.0 的目录精简和报告要求是接口行为变化：旧 checkpoint 会要求复查；仅提交 summary 的客户端应读取 plan 并提交步骤产物。

## 构建和验证

公开接入无需设置认证环境变量。若需启用可选 GitHub 登录，部署方在 [GitHub OAuth Apps](https://github.com/settings/developers) 创建一个专用于登录的 OAuth App，Homepage URL 为服务公开地址，Authorization callback URL 为 `https://governance-mcp.vercel.app/oauth/callback`，然后配置：

| 环境变量 | 用途 |
|---|---|
| `GOVERNANCE_GITHUB_CLIENT_ID` | 上述 OAuth App 的 Client ID |
| `GOVERNANCE_GITHUB_CLIENT_SECRET` | 上述 OAuth App 的 Client Secret，仅保存于部署环境 |
| `GOVERNANCE_OAUTH_SECRET` | 独立的 32 字节随机值，编码为 64 位小写十六进制；加密客户端注册、授权状态及服务令牌 |
| `GOVERNANCE_PUBLIC_URL` | HTTPS 公开源地址，默认 `https://governance-mcp.vercel.app`，不含路径；反向代理及不同域名必须显式配置 |
| `GOVERNANCE_GITHUB_ALLOWED_USERS` | 可选，仅限制 OAuth 登录用户，逗号分隔、忽略大小写；不配置允许所有 GitHub 用户，空值或通配符拒绝启用；移出后已有令牌失效，不限制匿名公开层 |
| `GOVERNANCE_KEY_SHA256` | 可选，仅为已有受信任自动化保留的服务密钥 SHA-256；不配置即可停用服务密钥 |
| `GOVERNANCE_ALLOWED_ORIGIN` | 可选，设置后仅允许此浏览器 Origin 调用 MCP/REST；未设置时接受任意 Origin，支持 CORS 预检 |
| `GOVERNANCE_GITHUB_TOKEN` | 可选，仅供服务密钥/Actions 请求使用的 GitHub 读取凭据 |
| `GOVERNANCE_PREPARE_LEAN` | 可选，首次设置为 `1`，在 Vercel 构建中准备并打包 Lean 快照 ID；有现成快照时不重复准备 |
| `GOVERNANCE_LEAN_SNAPSHOT_ID` | 可选，复用已准备且版本一致的 Lean 快照；优先于部署包配置 |
| `GOVERNANCE_PREPARE_LEAN_CHART` | 可选，首次设为 `1`，在构建中准备并打包独立的 Lean 4.34.1 图表快照 |
| `GOVERNANCE_LEAN_CHART_SNAPSHOT_ID` | 可选，复用图表快照；不替换 4.36.0 检查快照 |
| `GOVERNANCE_LEAN_ALLOWED_USERS` | 可选，允许调用 Lean 的 GitHub 用户名，逗号分隔；不配置时仅维护密钥可用 |

生成加密密钥：`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`，直接保存在部署方的密钥管理中。三个 OAuth 必需变量要一起配置；不完整配置时 OAuth 端点及依赖它的认证返回 503，公开无凭据请求仍可使用。轮换加密密钥会使现有注册、登录状态和服务令牌失效，客户端需重新连接。预览环境使用独立的公开地址、OAuth App 和密钥，避免与生产混用。不记录或提交任何明文凭据。

可选 OAuth 提供 `/.well-known/oauth-protected-resource/api/mcp`、`/.well-known/oauth-protected-resource/api/workflow` 和 `/.well-known/oauth-authorization-server`；无效凭据的 401 包含 `WWW-Authenticate`，公开请求不触发登录挑战。授权端点为 `/oauth/authorize`，注册、回调和交换端点分别为 `/oauth/register`、`/oauth/callback`、`/oauth/token`。服务令牌绑定 MCP 或 REST 的具体 resource，不能互换；REST 客户端须使用 `/api/workflow` resource 单独授权。

GitHub 未认证 REST API 默认每个来源 IP 每小时只有 60 次请求，多个用户经 Vercel 访问可能共享出口额度，见 [GitHub 速率限制](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)。以上缓存、请求合并和退避仅在当前函数实例生效，不能保证跨实例额度。长期可接入仅安装于获授权仓库、仅有必要读取权限的 GitHub App；当前尚未实现安装授权和令牌签发。

向所有用户开放前，建议在 [Vercel WAF](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) 设置一条按 IP 的固定窗口限流，例如每 60 秒 120 次、超过返回 429，覆盖 `/api/mcp`、`/api/workflow`、`/api/oauth` 和 `/oauth/`，再按共享出口和实际调用量调整。限流在函数外执行；实例内并发限制和上游退避不能替代跨实例限流。本仓库不自动修改平台防火墙，发布时需核验生效。服务无模型推理；可选 Lean 执行另消耗 Sandbox 资源。OAuth 每次带令牌请求多一次 GitHub 身份查询，仍占用用户 GitHub API 额度。公开访问不保证总用量在免费额度内，应观察项目及同团队其他项目的 CPU、内存、调用数和流量。

浏览器每次先确认发起连接的客户端和精确回调地址，再跳转 GitHub。状态使用加密值及安全 Cookie 校验，注册仅支持公开客户端、授权码和 S256 PKCE。回调时尚不兑换 GitHub 授权码；兑换只在客户端提交正确 verifier 时进行，依赖 GitHub 授权码的一次性消费，在多实例间防止重放，无需新增会话数据库。此实现不提供注册管理或单独撤销某客户端的接口；如需停止授权，可撤销 GitHub OAuth App 授权，或由部署方调整用户列表、轮换加密密钥。协议依据见 [MCP 授权规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)及 [GitHub OAuth/PKCE](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)。

```sh
npm ci --ignore-scripts
npm test
python3 build-preview.py /tmp/fresh-governance-output
PREVIEW_OUTPUT=/tmp/fresh-governance-output npm test
PREVIEW_OUTPUT=/tmp/fresh-governance-output node pilot/verify-service.mjs --service
```

真实私仓接入验收可运行 `node pilot/verify-service.mjs --private owner/private`；省略目标时选取当前账号最近更新的自有私仓，目标需包含 README。脚本只启动本地 MCP，使用已有 `gh` 凭据（或测试进程的 `GOVERNANCE_TEST_GITHUB_TOKEN`），验证公开初始化、工具发现、私仓权限检查及固定版本 README 读取，再验证匿名、无效 Token 和 Lean 权限拒绝。通过 `PREVIEW_OUTPUT` 可对部署包运行同一验收；只报告结果，不输出 Token 或文件正文，也不执行 GitHub 写操作。此验收不发布服务，也不代替可选 OAuth 的真实浏览器登录验收。

Windows 可通过 PYTHON 指向已有解释器。测试覆盖免登录接入、公开与私有凭据隔离、匿名固定内容缓存及请求合并、上游限流退避、外部资料续接、计算权限，以及 GitHub OAuth 发现、客户端同意、PKCE、授权码重放、令牌有效期和 audience、撤销与用户范围；同时覆盖原文身份、调用合约及引用、任务最低顺序、能力组合、报告产物、版本漂移、PR 跨页一致性、旧接口及带鉴权的 REST/MCP。GitHub 响应由测试模拟；若启用 OAuth，生产还需用真实 OAuth App 和实际 MCP 客户端完成浏览器授权验收。验收客户端还可读取真实 GitHub 目标；本地打包验收不代替生产验收，也不等于已运行全部技能的模型评估。

旧 registration_workflow、application_draft_clear_workflow 及 #231 回执查询继续兼容；历史执行器只由手动 Actions 运行，服务的 GitHub 客户端拒绝写请求。更多边界见[治理流程](docs/governance-workflow.md)。[来源研究](docs/poteto-research.md) 保留为历史记录，以当前调用合约与代码为准。
