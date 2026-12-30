# MCP 客户端执行约定

接入概览见[项目 README](../README.md)，开发及部署说明见[文档索引](README.md)。

技能正文及配套文件来自固定上游版本，保留原始字节。usage、任务计划及本文是本服务的独立适配合约，不能替代完整原文。用户指令、当前宿主约束和目标仓库规范始终决定授权范围。

直接添加公开 MCP 地址即可读取 Skill、方法及资源，无需登录或服务密钥。公开仓库默认匿名读取，不能使用部署方的私仓凭据。私仓优先由客户端自己的已授权 GitHub 工具或固定 checkout 提供 externalContext，每次续接重新提交必要资料；GitHub 凭据可以留在客户端，传入的资料仍由服务处理。显式传入的 X-Governance-Github-Token 仅在本次请求中使用；身份与仓库访问分别核验，匿名请求不获得 Lean 计算权限。

## 询问检查范围

AI 在正式治理前核对仓库规范、改动和受影响功能，用 `governance_workflow` 预览。按[检查规则](governance-workflow.md#选择检查范围)声明适用的 `impactChecks`。每轮只用一种方式询问，续接原有范围无需重复提问。

- **对话与勾选页**。REST、使用 `initialize` 的 MCP 客户端（`2025-06-18`、`2025-11-25`）及指定 `selectionUI:"chat"` 的请求使用这一方式。看到 `next.action=ask_user` 时，说明必做项和推荐理由。可接受自然语言、组号或编号。把 `next.pickerPath` 按当前 MCP 地址的站点根路径解析为链接，例如 `new URL(next.pickerPath, mcpUrl)`。页面在本地处理选择，用户复制结果回对话。链接片段只含范围摘要、锁定编号和推荐编号，不添加仓库材料或凭据。直接打开 `/checks.html` 只得到通用清单。
- **原生表单**。`2026-07-28` 客户端使用 `server/discover`，在每次请求的 `params._meta` 提供 `io.modelcontextprotocol/protocolVersion` 和 `io.modelcontextprotocol/clientCapabilities`。HTTP 头 `MCP-Protocol-Version`、`Mcp-Method` 与请求一致，`tools/call` 和 `resources/read` 的 `Mcp-Name` 分别为工具名和资源 URI。支持表单的客户端声明 `elicitation.form`。先用 `inspect` 预览，带预览 checkpoint 调用 `start` 即可发起表单。不要再用对话重复询问。
- **表单往返**。`resultType=input_required` 时，按 `inputRequests` 中的 `elicitation/create` 显示必做项和可多选的分组。用新的 JSON-RPC id 重试原请求，将每个请求键对应的回答放入 `params.inputResponses`，与 `arguments` 同级。批量目标各自回答。收到 `resultType=complete` 后读取工具结果。服务不保存会话。宿主无法展示多选时改用 `selectionUI:"chat"`。
- **未回答**。对话未收到答复就按 `next.ifNoAnswer` 继续，省略 `checkSelection`。原生表单拒答或关闭（`decline`、`cancel`）按未回答处理。客户端仍需将该动作回传给无状态服务。两种方式都不加选，不自动采纳推荐。明确提交 `mode:"cancel"` 才取消本轮治理。

例如，以下是原生表单按项勾选后重试的参数片段。键名取自本次 `inputRequests`，保留原请求的工具名、参数和元数据。

```json
{"inputResponses":{"checks_替换为本次范围摘要":{"action":"accept","content":{"mode":"custom","C":["C6"],"E":["E9"]}}}}
```

## 私仓凭据与连接检查

MCP 面向 AI 客户端。私仓直读的 Token 由客户端的秘密配置经 `X-Governance-Github-Token` 请求头发送，无需服务网页表单；不放入工具参数、URL、对话或 checkpoint。服务不持久化该请求头，带凭据的 GitHub 读取不进入匿名共享缓存；撤销或更换凭据后，下次读取按当前凭据重新检查。

例如，本地 Codex 的客户端配置只写环境变量名：

```toml
[mcp_servers.governance]
url = "https://governance-mcp.vercel.app/api/mcp"
env_http_headers = { "X-Governance-Github-Token" = "GOVERNANCE_CLIENT_GITHUB_TOKEN" }
```

在启动 Codex 的进程环境或其秘密管理中提供 `GOVERNANCE_CLIENT_GITHUB_TOKEN`，重新连接 MCP；变量值由客户端解析并放入请求头。此变量位于客户端，无需设置到 Vercel。只访问公开功能时删去 env_http_headers，仅保留 url。配置字段依据 [Codex MCP 官方文档](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)；此示例针对本地 HTTP 连接，不假定远程执行环境也能读取本地秘密变量。

其他能配置自定义请求头的客户端使用同一头名及其自己的秘密变量机制。不能设置此请求头的客户端，使用自身已有 GitHub 工具读取私仓并提交 externalContext；该模式不提供远程 Lean 身份。GitHub Token 不应配置成 bearer_token_env_var 或 `Authorization: Bearer`：Authorization 只接受维护密钥或受限 Actions 身份，不能将 GitHub Token 冒充服务令牌。旧网页登录与服务令牌入口已经移除；迁移时清除缓存的旧服务令牌后重新连接。

优先使用仅选中目标仓库的 fine-grained PAT，Contents 只读；读取 PR、Actions、Checks 或 commit statuses 时才按对应 GitHub 接口要求补充读取权限。服务只发 GET，不需要 GitHub 写权限。组织的审批或 SSO 限制仍需满足；可见元数据不代表有 Contents 权限。

客户端 AI 先调用：

```json
{"name":"governance_check_access","arguments":{}}
```

空参数返回当前连接的凭据来源和配置方式；提供客户端 Token 时，通过 GitHub `/user` 实时校验并返回 `githubLogin`、`githubIdentityVerified=true`，无 Token 时不访问 GitHub。status 为 configuration_only，accessVerified 为 false，账号校验不等于目标仓库可读。再检查具体目标：

```json
{"name":"governance_check_access","arguments":{"target":"owner/private"}}
```

成功返回 readable、accessVerified=true、固定版本及 next 读取动作。验证范围为目标元数据和根目录 Contents；单个文件、PR 讨论或 CI 的额外权限仍由相应读取实际验证。失败按 diagnostics 区分过期/无效凭据、权限不足、404 不可见、限流及网络故障；不回显 Token 或上游正文。404 无法区分不存在和没有权限，不能推断目标公开性。

Lean 调用使用同一客户端密钥头，每次通过 GitHub `/user` 重新校验当前账号，再检查部署方的 `GOVERNANCE_LEAN_ALLOWED_USERS`（忽略大小写）。仅持有仓库读取凭据不会自动获得执行权限；未列入名单、Token 失效、GitHub 无法校验、匿名及 Actions 身份均不能执行。维护密钥继续独立可用。

`governance_verify_lean` 的 `action=status` 对匿名、未获准及 Actions 身份开放，不启动计算、不返回快照 ID 或允许名单。`authorization` 返回当前认证类型、是否已验证、是否获准及下一步；`runtime.check`、`runtime.chart` 分开报告运行环境是否配置，`canExecute` 同时要求获准和相应环境可用。`configured_not_probed` 只表示配置存在，不保证配额、快照权限或提供商健康。

诊断码区分 `lean_authentication_required`、`lean_user_not_allowed`、`lean_read_only_identity`、`lean_credentials_invalid`、`lean_identity_unavailable`、`lean_runtime_not_configured` 和 `lean_runtime_invalid`。无效的客户端 GitHub 凭据仍可读取安全状态并显示校验失败，但不能执行；无效的 Authorization 则在服务入口返回 `service_credentials_invalid`，应先清除旧服务令牌或修正请求头。`governance_check_access.permissions` 分别展示目标仓库读取验证和 Lean 执行权限；一种权限不推导另一种权限。

## 先判断场景，再加载方法

先结合用户原话、前文和仓库事实确定目标、覆盖范围、分析深度、允许的动作与推进节奏。“全局”“深入”“增量”是可同时成立的维度；增量治理可能覆盖全仓并分批落地，不能仅凭词语缩成diff，也不能把全局扫描升级成修改。信息不足时先做共同需要的调查，再澄清会改变方向的分歧。

选择方法时，先用 `governance_list_skills` 浏览 `kind=skill`，按当前 `phase` 缩小范围，或用中英文短语查询。建议用 `responseMode=compact` 比较候选。每项保留 `id`、`kind`、`invocation`、`mode`、`inputs`、`requirements` 和完整的 `selection`，搜索时还返回 `match` 分数和命中词。省略该参数或传 `full` 可获得原版描述、来源、摘要等完整目录信息。两种模式的排序和分页一致。

比较 `selection.useWhen`、`notWhen` 和 `related` 后，将选中条目的 `id` 原样传给 `governance_get_skill` 的 `name`。例如上游正文提到的 `type-system-discipline` 在目录中叫 `pstack/principle-type-system-discipline`。前置技能优先沿用 `usage.readBefore[].readWith`。名称有误时，工具仍返回 `-32602`，能识别的候选见错误消息及 `error.data.suggestions`，由调用方核对后重试。检索无结果时查看 `suggestions` 或去掉 `query` 浏览。匹配分数和阶段都不授予执行权限。

how用于当前源码机制，why用于历史动机；verify-this核验明确主张，审查方法寻找未知缺陷；arena比较同题候选，swarm侧重独立切片覆盖；已有验证材料才选择maintain，否则先发现再决定create。仅需代码质量或正确性审查时选对应thermos叶方法，两者都需要才选thermos；需要多模型对抗及运行淘汰未证实发现时选interrogate。CI单次修复用fix-ci，持续监控并在授权范围内处理后续失败用loop-on-ci，后者纯watch分支不要求推送。

任务计划给出粗流程的最低组合，不能代替全部技能的选择表。已有明确具体方法时可直接加载；进入workflow时仍遵守该task的最低计划，并用additionalSkills加入确实适用的辅助方法。任务进入新阶段或出现新症状时重新检查候选，例如冲突、CI失败、性能测量、文档或PR交付；不要为调用数量叠加技能。kind=principle是命中场景时的辅助原则，不是每次必跑的方法。

明确要求对混乱仓库做一次完整清理时，选择repository_cleanup，最低顺序为how → figure-it-out → thermos/thermos → verify-this。figure-it-out持有整轮目标和完整问题队列，thermos对正确性与维护性做双重审查，并分别报告六方面的覆盖；具体清理、修复、必要重构、测试与文档同步分批落实，最终按整轮目标验收。仅首次使用MCP、全仓阅读或只读扫描不自动进入清理。方法、产物与完成边界见[全面仓库治理](skill-usage.md#全面仓库治理)。

架构分析可用explain/investigate；只提出目标设计时可加入只读architect。局部、边界明确的结构调整用refactor；跨模块职责、依赖或状态所有权迁移用architecture_refactor，最低顺序为how → architect → figure-it-out → verify-this，figure-it-out拥有分阶段执行。先固定行为基线和目标架构，再分批迁移调用方、核对旧路径并验证整体；五项架构产物与原有七项执行产物都要报告。具体阶段、条件辅助方法及示例见[架构治理主线](skill-usage.md#架构治理与重构)。

phase值为understand（理解）、design（设计）、implement（实现）、verify（验证）、review（审查）、deliver（交付）。阶段不确定时省略，按完整适用条件选择。命中后必须用governance_get_skill读取原文和前置资料，不能把目录描述或搜索结果当成执行步骤。

`pstack/statechart` 同时覆盖 TLA+ 模型和 Lean 4.34.1 定理。对 12KiB 以内、仅依赖基础库的单文件，已获执行授权的客户端可直接调用 `governance_verify_lean` 的 `action=chart`，由服务返回依赖图、可用时的证明树、`report.md` 和 `facts.json`，无需本地命令能力。先用 `action=status` 的 `chart` 字段确认是否配置；该读取不启动 VM。完整项目、Mathlib 或自定义 view 仍由调用方在隔离环境运行。原有 `action=check` 继续使用 4.36.0，图表使用独立的 4.34.1，不为画图修改项目 pin。图表仅审计目标定理，不能替代整个项目的独立 build 和公理核验。

Lean 提取会运行项目代码、初始化器及 `lake setup-file`。先把 Lake 项目复制到临时目录，在副本中运行并将 `--out` 指向项目外的新目录。不受信任的代码还须隔离。真实编译前清除 `STATECHART_LEAN_REPLAY` 和 `STATECHART_LEAN_EXTRACT_CMD`，使用这些注入入口得到的图必须标注来源。远程 chart 返回图表源码和审计工件，SVG 渲染另在客户端完成。完整调用示例见[技能指南](skill-usage.md#pstackstatechart)。

仅盘点指令选 `no_prose_audit`。获准修改时选 `no_prose`，需要三组消融时用 `replan` 转入 `no_prose_eval`。技能或提示词的配对对照选 `eval`。两种评测提交报告时都要声明本次可用能力，只引用当前实验获准查看的轨迹，原始私密记录留在本机。三组消融还要求独立的跨厂商盲评。缺少条件时保留待评文字，见[指令审计与评测](governance-workflow.md#指令审计与评测)。

## 读取计划及完整方法

按 `plan.steps[].readWith` 或指向 `governance_get_skill` 的 `next.arguments` 读取方法，完整读取 `readBefore`。原样保留返回的可选 `task`，它只适用于相应主方法。单独按 `name` 读取会得到基础合约。例如 `{"name":"pstack/no-prose","task":"no_prose_audit"}` 返回只读步骤，原文中的修改动作不在范围内。即使通过 `knownHashes` 复用了相同正文，也要重新核对 `usage.mode`、`requirements`、`procedure` 和 `outputs`。

`routing.primarySkill` 是主方法。辅助 TDD、测量、模型检查及表面控制嵌入主流程相应阶段，额外产物以计划为准。

原文中的相对路径用governance_read_resource，传原样path及正文文件relativeTo；文本和目录按nextOffset读完。把运行脚本下载到客户端时保持完整相对依赖目录、可执行模式，并核对摘要。读取资源只分发文件；明确调用已授权的 governance_verify_lean 才会启动远程计算。

本文及自有治理说明也通过相同接口分发：先读取 `governance` 目录，或用 `{"path":"governance-workflow.md#上下文失败与外部续接","relativeTo":"governance/client.md"}` 跟随本文链接。返回的 path/uri 是后续读取与相对引用的依据；分页、SHA-256 及 libraryVersion 同样适用。自有文本按 LF 换行归一化后分发和计算摘要，Windows 与 Linux 读取相同提交得到相同身份；上游固定资源仍保留原始字节。resources/list 同时列出这些自有说明、README、调用合约、来源清单及共享执行器。仅分发明确列出的文件；研究说明中标注为本机忽略目录的工件需由其持有者提供，不会发布到服务。

how要求实际源码调用链和一个只读子代理；没有子代理时标明降级，不能宣称完整执行上游方法。why要求提交/PR原始记录，不能从源码编造动机。interrogate只报告实际运行证明的问题，不应用修复。创建或维护验证技能必须按真实项目方法实跑；未运行的生成物只称draft。

## 精简范围与宿主映射

workflow 的 `plan.execution` 集中返回宿主执行约定：合约中递归解析、按路径去重的依赖清单（SHA-256、字节数、读取动作、依赖它的方法），当前声明的能力状态、原命令的宿主替代方式，以及不支持的专用运行时。原文和依赖仍须完整读取并校验摘要；资源在读取时执行完整性检查。

这份清单只解析已审计合约中的 `readBefore`，不推断任意原文提到的技能都应触发，也不增加 `plan.steps`。已按相同摘要读取的资料可复用。`reported_available` 仅来自本次 `capabilities` 声明，不是实际探测；省略当前声明时，适配结果为 unreported，不借用旧 checkpoint 的可用性声明。缺少独立子代理、多模型或浏览器时，返回缺项和降级边界，不能把替代观察标为同等验证。

目录包含 1 项项目自有技能及 66 项上游方法。另有 32 项专用运行时、个人会话、教学及重复入口未纳入，逐项理由见 [skill-usage.md](skill-usage.md)。读取原文中的旧引用不代表被删方法仍可调用。

- Task/Agent/poteto-agent映射到宿主实际提供且指令允许的代理工具。先读对应worker/agent定义。只使用宿主公布的模型；继承宿主配置，不猜原文slug。
- setup-pstack已删除，不安装或写全局Cursor模型规则；同模型的多次调用不能冒称跨模型或跨厂商审查。缺少必要能力要报告，不用一个普通审查冒充完整interrogate。
- shell、Git、browser/CDP、PTY及control-ui/control-cli使用客户端真实已授权工具及项目已有harness，先发现真实启动命令、目标和选择器，遵守宿主浏览器规则。
- .cursor/skills可映射到当前项目和宿主实际技能目录；服务读不到客户端私有会话。show-me-your-work完整流程需要本次运行transcript和跨厂商审核能力，没有时明确缺项。
- Cursor SDK、Canvas专版、hooks、Benny、orchestrate、Ralph和专用自动化不在当前可调用目录。保留的poteto-mode等原文仍可能提到它们；这些分支标为unsupported，不安装或暗中替代。普通HTML版PR review保留。
- 原文的开PR、shipping、消息和配置步骤不扩大授权。只有用户授权相应交付时才加入git_write/github_write等要求并读取对应资料；只读任务不能进入修改或发布流程。

requirements是所需能力，不是权限授予；capabilities只是自报。任务检查合并所有必需方法和选定playbook。首次未报告为unreported；续接省略声明保留历史缺项，历史可用声明仍降为unreported；显式当前列表（包括空数组）替换旧声明。

## 调研、版本和证据

至少形成plan中具名outputs。how记录组件位置、运行流程、边界和未查清事项；历史动机任务形成有出处的why结果；修改任务有真实baseline/treatment，性能有测量有效性，形式验证有代码映射、边界及破坏变体。

读取上下文携带checkpoint的expectedRevision；PR同时携带expectedBaseRevision。文件分页直接使用next，避免跨版本拼接。发现截断或无法读取时用客户端已有工具补齐，不能把资料缺失说成没有问题。

每个report.steps条目包含skill、原文sha256、completed/blocked和outputs；每个output包含name、非空summary及证据引用。record须携带任务开始时的checkpoint。缺项返回report_incomplete，版本变化返回context_changed并保留previousCheckpoint；只提交summary不足以完成任务最低流程。

调用方保存checkpoint和实际工件。完整报告仍是caller_reported，reportValidation.executionVerified及independentlyVerified为false；服务只校验计划、结构和版本，不确认引用真实存在或客户端确已执行。VERIFIED、NOT VERIFIED、INCONCLUSIVE、源码阅读和CI元数据有不同覆盖范围，不能相互替代。

GitHub 获取失败时读取结构化 diagnostics；404 的存在性/权限原因可能无法区分。调用方可用已授权 CLI 和固定 checkout 获取 head/base，显式通过 externalContext 续接，每次调用重新提供原文/证据和版本；不要把外部自报当服务验证过的源码。批量 targets 保存逐 PR checkpoint，按各自 base 审查堆叠变更。参数和来源限制见 [治理流程](governance-workflow.md#上下文失败与外部续接)。

用 report.coverage 分别记录源码、合成实验、真实 DB、HTTP、浏览器和 CI 的状态；工具链不匹配、测试文件缺失和未执行不能记为 passed。项目计划带消费者 coverage 声明时，还需实际追踪到所声明的目标，或运行破坏目标的变异实验并提交证据，不能只引用一个 exit 0 日志。

项目执行结果逐项提供 preflight，包含实际 Node、约束来源、解析后的测试清单、命令和阻断问题；MCP 会核对这些声明与计划的一致性，旧格式的 passed 不能代替预检。需要共享执行器时按 plan.verification.runner.readWith 从 MCP 读取并核对摘要；自有工具和 CI 也可提供同样证据。完整字段见 [项目验收协议](project-verification.md#record-与结果判断)。

## 避免重复正文

workflow的status/record默认compact。先展示 receipt 中的选择状态、清单结果、方法完成、验证范围、来源、未配置项、阻断项及 otherFailures，再处理 next。保存返回的checkpoint；checkpointUnchanged=true时继续使用已保存版本。需要完整计划时传responseMode=full，外部模式继续补交externalContext。get_skill首次完整读取后，可以提交已保存的knownHashes省去匹配正文和adapter；必须真正保留并读完该摘要对应的内容。

同时展示 receipt.codeGovernance 和 receipt.audit；审计缺口保留为缺口。只有确实仅受轨迹／跨厂商审计阻塞的混合步骤才标记 blockedOn=audit，且仍提交全部代码产物。工具参数错误先按 error.data.issues 的字段路径修正；GitHub 失败时补齐 diagnostics.continuation.arguments 的占位符再续接，不自动切换身份或猜测 head/base。

若客户端保留了原 checkpoint 和本次 report，可选择 checkpointMode=delta，通过共享执行器的 applyCheckpointDelta 或 --save-recovery 的 --base-checkpoint/--report 参数重建并核对哈希。验证成功后才替换保存状态；full/recovery 始终提供完整 checkpoint。已有 knownHashes 和单份 MCP 消费约定继续适用。

get_skill默认不重复附公共adapter正文，首次通过adapter.readWith读取并保留哈希。长任务及时以responseMode=recovery或共享执行器的--save-recovery保存恢复包，重启后使用--recover生成续接参数，刷新能力和外部资料。需要跨PR关系时使用read_context的section=stack，不把“提交已在main”误作“开放PR已经关闭”，也不自动修改base。工具发现先用短query、phase和小limit定位候选，避免先打印整个目录或两份完整MCP表示。

产物也可用evidenceRefs引用report.evidence中的具体观察、命令和结果，不必反复复制同一摘要。replan需要旧checkpoint和原因，不能减少requiredChecks或已有项目功能验收范围。动态capabilityStates区分支持、当前可用和已观察，最长5分钟有效；multiple_models/session_history不能代替cross_vendor_models/current_session_transcript。协议和示例见[治理流程](governance-workflow.md#精简回执和共享证据)。

MCP 为兼容客户端，同时返回 structuredContent 和一份等价的文本 content。优先选择 structuredContent；只在缺失时解析单份文本，不拼接或重复打印两者：

```js
const result = response.result;
const data = result.structuredContent ?? JSON.parse(result.content.find(block => block.type === "text").text);
if (result.isError) {
  // 展示这份 data 的安全错误和诊断，保留失败状态。
} else {
  // 按需展示 data 的摘要，原文和分页按需要展开。
}
```

先处理 JSON-RPC 的 response.error，再使用上述工具结果。isError 不能因 HTTP 200 或可解析正文而忽略。仓库的 pilot/verify-service.mjs 使用相同的单份选择方式。
