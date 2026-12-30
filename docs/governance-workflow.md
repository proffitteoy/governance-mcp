# 用户驱动的代码治理流程

## 参数发现和字段错误

`tools/list` 的 `governance_workflow` 和 `governance_read_context` 使用根级 object/properties，直接列出 action、section、报告和 externalContext 的结构及枚举。根级不再用只含 required 的 oneOf/anyOf 分支，避免部分客户端将整个工具转换成 unknown 或宽泛字典；旧客户端可能需要刷新工具发现缓存。客户端声明生成发生在服务之外，仍需在接入端确认实际呈现。

单目标必须提供 target 或 repository；批量 targets 与其互斥。workflow 的 `$defs.record`、`$defs.replan`、`$defs.batchRecord`、`$defs.batchReplan` 保留按动作的条件要求，字段描述也列明这些规则，服务端继续强制校验：record 需要 checkpoint 和 report，report.summary 必填而 findings 可省略；replan 需要 checkpoint 和 replanReason，且不能同时提交 report。其它动作附 report 时也必须带 checkpoint。

字段形状在读取 GitHub 前检查。缺少摘要会返回 `report.summary: required`；嵌套字段使用 `targets[0].report.summary` 或 `report.findings[0]` 等路径。REST 的 diagnostics 和 MCP 参数错误的 error.data 提供相同的 `code=invalid_arguments`、`issues=[{path,message}]`。结构有效仍须满足原有语义和版本要求。

## 范围与所有权

调用方 AI 执行任务并保存 checkpoint；MCP 读取 GitHub、分发方法、给出最低流程并检查报告。可选 governance_verify_lean 在 Vercel Sandbox 的临时隔离环境执行指定 Lean 小文件，权限与启用方式见[部署文档](deployment.md#lean-执行环境)；不运行任意仓库命令。服务不持有客户端会话，不保存目标任务数据库。读取技能不会授权推送、合并、部署或对外发消息。

通用入口是 `src/coordinator.mjs` 和 `src/skills.mjs`；协议由 `src/http.mjs` 处理。`src/legacy.mjs` 按需提供旧两个业务工具和固定 #231 回执查询。`src/deployment.mjs` 的服务身份与 `pilot/policy.json` 的历史目标分离；鉴权不再依赖旧业务模块。服务 GitHub 客户端只发 GET，拒绝写请求。旧沙箱仍由手动历史 Actions 执行。

公开层无需登录或服务密钥：添加 MCP 地址即可获取 Skill、治理方法和资源，公开仓库通过 GitHub API 匿名读取。匿名请求不借用部署方 GitHub token，也没有 Lean 计算权限。固定提交的文件和 Git 对象短时缓存、相同并发读取合并；PR 版本、分支及 CI 仍实时读取。GitHub 匿名额度按来源 IP 共享，实例内缓存和限流不能替代跨实例配额控制，细节见 [部署文档](deployment.md#github-额度与流量)。

私有仓库优先由客户端已有 GitHub 工具或本地 checkout 读取，再通过 externalContext 传入必要的固定版本资料，无需将 GitHub 凭据交给服务。若显式提供 X-Governance-Github-Token，仅在本次请求中使用，不进入匿名共享缓存。连接检查及 Lean 调用通过 GitHub `/user` 实时校验账号；Lean 还需匹配部署方允许名单。部署方 GitHub token 仅供受信任维护密钥和受限 Actions 身份使用；Actions OIDC 仍只读。旧网页登录和服务令牌已移除，无效 Authorization 仍拒绝，不自动降级为匿名。

Token 通过 MCP 客户端的秘密变量及请求头配置，不通过治理工具参数或服务网页输入。AI 调用 governance_check_access 可查看连接的凭据来源；传入目标后，只有实际读取元数据和根目录 Contents 成功才返回 readable。根目录验证不扩大为所有文件、PR 或 CI 都有权限，后续继续执行返回的固定版本 next。具体配置及失败处理见[客户端凭据配置](skill-client.md#私仓凭据与连接检查)。

## 方法及资源的版本

目录包含项目自有技能和 4 个上游来源的 66 项技能（含 24 条原则）。`skill-library.json` 记录 656 份上游文件的来源，`skill-contracts.json` 定义输入、步骤、能力、配套资料、产物和任务计划。自有技能正文、两份清单与适配说明都参与 `libraryVersion`。

pstack 0.15.51 提供显式调用的 [no-prose](skill-usage.md#pstackno-prose) 和更新的 Eval 评测指南。statechart 的 Lean 图表仍使用 4.34.1，调用方可在项目副本执行，受限基础库单文件也可通过 `governance_verify_lean` 的 `action=chart` 在独立 Sandbox 快照执行。目标图表审计不能替代项目验证，4.36.0 检查仍使用 `action=check`。

自有说明通过 `governance` 资源目录和标准 resources/list 提供，与 README、调用合约、来源清单及共享执行器一起纳入 libraryVersion。客户端链接可用 governance_read_resource 的 relativeTo 跟随，目录及正文均支持分页，resources/read 返回完整文件。自有说明修改也会使旧 checkpoint 的库身份失效；本机忽略目录中的历史研究工件仍不属于分发资源。

移除32项专用运行时、个人会话、教学或重复入口，同时移除独占资源。完整清单和逐项调用方式见 [skill-usage.md](skill-usage.md)。保留原文中的旧工具或模型引用不构成支持承诺，适配规则见 [skill-client.md](skill-client.md)。

## 选择检查范围

AI 先用 `inspect` 读取目标和项目计划，核对实际改动、仓库规则、影响到的功能和可用环境。确定 `task`、`features`、`impactChecks`、`requiredChecks` 后再向人展示本轮范围。只有工作流询问检查范围，单独查目录、读技能或翻页不会触发询问。

| 来源 | 纳入规则 |
| --- | --- |
| 基础检查 | 每轮固定 16 项。A1、A2、A3、A5、A7，B1、B4，C3、C5，E11，F7，H1–H5。核对本次范围及其直接影响。 |
| 改动影响 | 18 项按条件触发。调用方对照目录的 `detail` 判断，将适用编号放入 `impactChecks`。例如改动并发控制传 `["C6"]`。未触发的项也可以加选。 |
| 任务和项目 | 合并任务固定要求、用户指定的 `requiredChecks` 和必跑项目验收。按功能选择项目范围，未指定功能时项目索引默认覆盖全部功能。 |
| 人工加选 | 其余 31 项通常可选。任何一项已由任务或项目要求时都锁定。推荐仅供参考，默认加选为空。 |

`selection.menu.groups` 按 A 代码质量、B 架构设计、C 安全与可靠性、D 性能、E 测试与实际验证、F 工程与仓库治理、G 形式化验证、H AI 工作质量审计列出完整目录。每项有稳定编号、标题、规则和具体边界。目录来自 [skill-contracts.json](../skill-contracts.json) 的 `checkGroups`。检查项和执行方法分别选择，额外检查不会自动授权修改代码、访问私仓、推送、部署或付费计算。

### 询问一次，按答复继续

当 `next.action=ask_user` 时，AI 向用户展示 `selection.mandatory` 和 `selection.menu.reasons`，说明已保留的 `retained`、推荐的 `recommended`、需要的环境和证据。给出按组或单项选择的方法。原生多选表单及可复制的勾选页见[客户端执行约定](skill-client.md#询问检查范围)。

> 本次会完成基础检查，并核对并发重试和项目要求的接口回归。建议加查 E9，确认上传失败后页面仍保留所选文件。还想加查哪些？可以回复“仅必做”“采纳推荐”“D 组、E9”“全部检查”或“取消本轮”。不回复就按必做范围继续。

**未回答时，按 `next.ifNoAnswer` 继续，保留返回的 checkpoint，省略 `checkSelection`。** `next.defaultItems=[]`，`selection.status=defaulted`。不要代选推荐项、填写虚构策略或反复追问。选过的项目在续接时保留。明确回答“仅必做”会记录为 `confirmed`，与未回答分开统计。

明确回答时，沿用同一目标、上下文和 checkpoint，用 `start` 或 `resume` 传入 `checkSelection`。例如，用户选择整个性能组及浏览器操作时，参数中增加以下字段，`scope` 要原样取自刚刚展示的 `next.scope`。

```json
{"checkSelection":{"mode":"custom","items":["D","E9"],"scope":"替换为本轮返回的64位摘要"}}
```

| mode | 行为 |
| --- | --- |
| `required` | 明确只做必做项，保留同轮已确认项 |
| `recommended` | 加入这次展示的推荐项 |
| `custom` | 传非空 `items`，可混合组号和单项编号。整组与单项重合时只检查一次 |
| `all` | 本轮覆盖目录全部 65 项 |
| `cancel` | 结束本轮，返回 `cancelled` 和 `next.action=stop`。原检查点不能恢复执行或提交报告。要重新开始，请用 `start` 创建新检查点 |

仅 `custom` 接受 `items`。范围摘要绑定目标、版本、上下文、任务和检查范围，旧答复不能套用到新预览。无人值守且有用户预先指定的适用规则时，可用 `checkSelection.policy` 引用该规则，省略 `scope`。没有规则就沿用未回答的默认行为。服务只能核对调用方的声明，无法独立认定人是否点选或改动是否已被全面识别。

### 保存选择和报告

`checkpoint.selection.ids` 是本轮需要完成的检查，`extras` 单独记录人工加选。预览时可按实际影响缩小候选功能。查询 `status` 会保留预览，之后仍可用 `start` 显示原生表单。

重规划时重新计算任务必做项，保留人工加选、已触发的 `impactChecks`、用户指定的 `requiredChecks` 和已确定的项目功能。任务或义务变化时展示差异，未回答仍不加选。例如，性能任务改为普通修复后，若 D8 只来自性能任务，就随原任务结束。若用户曾单独勾选 D8，或改动仍需性能对照，D8 继续保留。

版本变化需要重验旧证据。若只更新了资料，检查要求没变，已确认的选择继续有效，无需重复询问。尚未提交的表单仍需使用最新范围摘要。

批量任务为每个 `targets[]` 条目分别传入选择、检查点和报告。旧检查点没有选择记录时重新生成必做范围，旧方法报告不会自动补齐证据。

按 `selection.ids` 逐项填 `report.checkResults`。以下是报告片段，两项可以引用同一份真实观察。缺少的项目保留为 `not_run`。

```json
{
  "evidence":[{"id":"retry","kind":"result","summary":"并发提交只产生一条记录","reference":"audit/retry.log"}],
  "checkResults":[
    {"id":"A1","status":"passed","evidenceRefs":["retry"]},
    {"id":"C6","status":"passed","evidenceRefs":["retry"]},
    {"id":"E9","status":"blocked","summary":"当前环境没有可用浏览器"}
  ]
}
```

`passed` 和 `failed` 需要摘要及证据引用，或用 `evidenceRefs` 关联共享证据。`blocked` 和 `not_run` 也要说明原因。重复、未选或未知编号和悬空引用会被拒绝。`checkValidation.pending` 给出未通过项。另有未要求的类别失败时，`receipt.otherFailures` 单独列出，交付时应说明风险。

选中 E7、E8、E9、E13 分别要求数据库、HTTP、浏览器和 CI 的相应证据。项目索引已要求同类验收时，按项目计划提交 `report.execution`。显式 `requiredChecks` 始终独立保留。G4 允许本地 Lean，只有显式要求 `remote_lean` 才核对远程执行结果。

## 任务的最低流程

1. 确认实际 task 和目标提交，读取仓库规范，按上文询问检查范围。
2. 完整读取plan.steps中每个技能及其readBefore资料。顺序指读取和启动，主方法控制实际执行阶段。
3. 形成实际源码调研。how给出source_map、runtime_flow、boundaries、gaps；why在历史动机类问题形成带出处的decision_history、tradeoffs、inferences、record_gaps。
4. 按任务执行。修改任务必须有实际基线和处理后证据；性能必须测量；验证创建/维护必须实际执行项目检查。辅助技能嵌入主方法，复用工件。
5. 逐步记录具名产物、每项检查结果及证据引用，再用原 checkpoint 提交 report。服务不把自报当独立运行证明。

默认govern只做目标分流；explain/investigate至少how，rationale至少why，review至少how与interrogate。fix/refactor包含对应playbook及verify-this；feature增加architect；performance增加benchmark-checklist。correct要求重复错误的历史证据、约束选择、旧错失败证明和规则执行表。

repository_cleanup用于用户明确要求的一次全面仓库清理，最低组合为how → figure-it-out → thermos/thermos → verify-this。主方法保留整轮范围和问题闭环，追加调查清单、完整问题队列、覆盖矩阵、修改结果和整轮验收；thermos保留原有审查产物并追加六方面的独立审查产物。缺少任何具名产物或步骤blocked时报告不完整。它不由首次使用、缺少governance.json或只读全仓扫描自动触发，见[全面仓库治理](skill-usage.md#全面仓库治理)。

architecture_refactor明确组织跨模块架构重构：how调查现状，architect确定目标，figure-it-out制定并执行分批迁移，verify-this比较真实前后工件。主方法原有产物继续有效，并追加行为契约、目标架构、迁移计划、调用方迁移和结构验收五项；缺少任何一项都返回report_incomplete。具体选择与执行见[架构治理主线](skill-usage.md#架构治理与重构)。只读架构分析或设计继续使用explain/investigate及按需architect。

govern的intent保留用户原话及上下文解释，scope说明范围、深度和批次，selected_task依据仓库事实选择执行任务。全局范围、深入分析和增量落地可以并存；搜索词法匹配不替代这个判断。

conditional列出历史动机、跨函数设计、UI/TUI、TLA+等触发条件。命中后将对应完整id传入additionalSkills，返回计划即纳入其能力、版本及产物。review、explain、investigate、rationale、no_prose_audit不能加入修改类方法。服务无法替代调用方判断源码语义触发条件，不允许默默跳过已命中的要求。

## 指令审计与评测

| 目标 | task | 完成条件 |
| --- | --- | --- |
| 只读盘点 | `no_prose_audit` | 逐条清单和带来源的建议。只需读取仓库，项目索引默认不触发执行 |
| 落实可执行规则 | `no_prose` | 提交清单、检查证据和提前结束的依据 |
| 评估剩余指令 | `no_prose_eval` | 提交清单、检查证据、三组独立运行、跨厂商盲评和通用评测产物 |
| 比较技能或提示词 | `eval` | 提交预注册标准、配对运行、探针结果、轨迹审计和取舍结论 |

这些任务的完整计划在固定提交上查找嵌套的 `AGENT.md`、`AGENTS.md`、`CLAUDE.md`、`.cursor/rules` 和各宿主的 `skills/*/SKILL.md`。根目录材料之外最多追加 100 项。`plan.instructionDiscovery` 记录来源、额外命中数及截断情况。目录截断或只收到 `externalContext.files` 时，由调用方补查范围内的规则及设计文档，标明未读区域。路径命中不能证明实际阅读。

按 `plan.steps[].readWith.arguments` 读取对应任务的合约。仅在用户授权后修改文件。新检查须能拦住真实违规，并在修复后通过。没有文字剩余，或单个短文件仅剩无法执行化的简短操作或政策约束，才可报告 `early_stop`。否则保留待评文字，先将步骤标为 `blocked`。获准进行盲测后，在原目标和 checkpoint 上提交 `action=replan`、`task=no_prose_eval` 及 `replanReason`。可引用原有清单和检查记录，主方法按新合约重新报告。

两种评测都要求 `command_execution`、`subagents`、`multiple_models` 和 `current_session_transcript`。`no_prose_eval` 还要求 `cross_vendor_models`。每次提交报告都带上当前的 `capabilities` 或 `capabilityStates`。缺少必需能力时返回 `capability_required`，已提交的评测步骤按 `blocked` 保存。此处轨迹检查属于评测本身，`blockedOn=audit` 也不能使该步骤完成。补足能力并实际完成后重新提交报告。

`no_prose_eval` 的 `plan.steps[].trials` 要求每组 3 次独立运行。下面仅展示 `report.steps[].outputs` 中对应的三项，其余具名产物见[技能指南](skill-usage.md#pstackno-prose)。

```json
[
  {"name":"full_instructions","summary":"完整指令","evidence":["runs/a1","runs/a2","runs/a3"]},
  {"name":"domain_only","summary":"仅领域指令","evidence":["runs/b1","runs/b2","runs/b3"]},
  {"name":"minimal_root","summary":"最少根指令","evidence":["runs/c1","runs/c2","runs/c3"]}
]
```

只传脱敏引用。服务将 `evidenceRefs` 解析到共享证据的 `reference`，与直接引用一起跨组去重。独立引用不足时，`reportValidation.missing` 给出 `insufficient_distinct_trials` 和缺项。服务不执行模型试验，也无法从不同路径证明运行相互独立。

## 发现已有验证

项目也可提供 [governance.json 验收索引](project-verification.md)。verify/maintain 发现明确索引时维护既有验证；形式验证仍需对应形式化材料，不把属性测试当作证明。所有任务均可返回 plan.verification，按功能形成必跑项并绑定跨仓组合；record 的 verificationValidation 独立于方法报告检查执行/断言缺项和产品失败。

verify/maintain在目标固定提交上搜索.cursor/skills、.claude/skills、.agents/skills、.codex/skills和skills目录。行为验证识别Launch/Drive及同目录feature map；形式验证识别性质、工具和命令。没有候选才创建，有候选则维护；识别不是运行证明。

verificationPath可指定其它位置的SKILL.md。树截断、候选过多、读取失败或已有技能无法分类时返回context_required，转入调查，不能说项目没有验证。既有项目技能、每个feature文件和实际检查都需要由调用方读取及运行；executionVerified始终为false直到有真实执行证据，服务返回值本身不提升此项。

## 上下文一致性

path、history和CI在请求解析得到的提交上读取。调用方从checkpoint传expectedRevision；PR再传expectedBaseRevision，前置检查不符即409。

PR files接口本身跟随实时PR。服务读取前后比较head/base，发生漂移即409且不返回patch；跨页必须使用返回next，其中携带相同head/base。该方案检测请求边界可观察漂移，不声称GitHub实时接口具有原子快照；严格固定diff应由调用方检出head/base后运行git diff。讨论为当时读取的动态记录。

文本上下文上限、缺失patch和内容截断会明确标识；需要完整材料时使用调用方已有仓库工具。CI同时读取Actions、check runs、外部statuses，scope均为ci_only。

## 上下文失败与外部续接

GitHub 错误在 REST JSON 和 MCP `structuredContent` 中提供相同的 `error`、`diagnostics`。后者包含 `code`、`stage`、`repository`（适用时）、`authentication`（provided/not_provided）、`upstreamStatus`（已有响应时）、`requestId`（可用时）、`retryable`、可能原因和下一步。阶段区分仓库、PR、提交、内容、目录树及 Actions；错误码区分认证拒绝、权限拒绝、限流、404、超时、网络及响应格式错误。限流时还返回 `retryAfterSeconds`，REST 状态为 429；MCP 工具返回 isError。实例并发上限返回 github_concurrency_limited，上游额度或冷却期返回 github_rate_limited。不会返回原始上游正文、请求头或凭据。

404 不能单独证明目标不存在或凭据缺少权限；`possibleCauses` 保留两种可能。`authentication=provided` 也不证明凭据有效。先核对 MCP 本次使用的凭据和目标，再决定重试或用调用方已有的授权渠道获取资料。

workflow/read_context 的 GitHub 失败还返回 `diagnostics.continuation`：包含 tool、保留 repository/PR/ref、任务与既有 checkpoint 的 arguments 骨架，以及 requiredMaterials。已知 head/base 会进入 externalContext；未知提交使用明确占位符，不猜测 SHA。revisionSource 区分 server_resolved、caller_supplied 和 not_resolved；来自 checkpoint 或 expectedRevision 的版本仍需调用方复核。isTemplate=true 表示先补齐占位符、证据路径、固定版本原文及项目 companion 提交，再执行下一次调用。该提示不读取私仓、不转交凭据，也不自动声明旧覆盖仍有效。

仓库元数据已成功读取，而提交解析返回 404/422 时，单独报告 `github_ref_unavailable` 和 repositoryMetadataReadable。元数据权限不能证明具有 commit/Contents 权限，因此 404 仍保留 ref 缺失与权限不足的两种可能；422 提示检查远程 ref 或本地分支是否尚未推送。认证、限流和网络错误保持各自诊断。fixedBaseline 给出读取远程默认分支的调用，先取得其 target.revision，再以完整 SHA 开始工作；默认分支基线不能代表未推送变更。包含本地变更的任务可改用上述 externalContext 骨架。请求中显式提供的固定 SHA 优先于旧 checkpoint；切换分支时，旧分支的 revision 不会被填成新分支版本。

externalContext 可直接作为私仓接入方式，也可在 GitHub 不可用或额度耗尽时续接，无需先尝试或完成服务登录。调用方仅传治理所需资料；源码会交给本服务处理，证据文件仍由客户端保存。外部续接是显式请求，不自动切换身份或读取渠道。例如：

```json
{
  "repository": "owner/private",
  "pullRequest": 123,
  "action": "start",
  "task": "review",
  "externalContext": {
    "revision": "1111111111111111111111111111111111111111",
    "baseRevision": "2222222222222222222222222222222222222222",
    "evidence": ["audit/pr-123-metadata.json", "audit/fixed-diff.patch"],
    "files": [{"path": "README.md", "content": "完整的固定版本 README 原文"}]
  }
}
```

`revision` 和 PR 的 `baseRevision` 必须是完整提交；仓库目标只传 revision。fork PR 可传 `sourceRepository`。`files` 最多 20 项，每项含相对 path 和完整 content（最多 20000 字符），可以只提供任务相关资料；证据引用为 1–4 项。资料应来自这些固定提交，由调用方读取真实规范、源码和 diff。服务在此模式下不请求 GitHub，也不读取客户端文件系统；`instructions.readWith` 指向调用方读取动作。

返回 `context.source=caller_reported`、`repositoryVerified=false`，checkpoint.context 绑定目标、来源、文件内容、证据引用及 companion 提交的摘要。**每次续接都要重新提交 externalContext**。交换文件对象里 `path` 和 `content` 的键序不会使旧产物失效。工作区比对也忽略 JSON 对象键序。更改文件内容、证据引用、head/base、来源或 companion 提交，或切回 GitHub 模式，仍会使旧产物失效。

已知项目验收索引应以完整原文放入 `files` 的 `governance.json`，并用 `externalContext.components` 提供全部 companion 的固定 SHA，例如 `{"web":"3333333333333333333333333333333333333333"}`。companions 的仓库仍以索引为准；features、components ref 和 inputVersions 继续遵循项目验收协议。索引存在时照常建立 project identity 和执行报告闭环；verify/maintain 可按该索引选择维护方法。没有提供索引时，projectDiscovery 和项目验收显示 unavailable，不能推断项目没有验证。缺少可用材料的验证技能发现仍返回 context_required。外部模式不会免除计划内的方法、能力或产物要求。

## 批量目标与覆盖范围

`targets` 一次接受 1–8 个不同目标；与顶层 target/repository 互斥。action、task、capabilities、additionalSkills 和 verificationPath 在顶层共享，各条目保存自己的目标参数、externalContext、checkpoint、report、features、components 和 inputVersions：

```json
{"action":"start","task":"review","targets":[{"repository":"owner/api","pullRequest":221},{"repository":"owner/web","pullRequest":234}]}
```

`results` 保持输入顺序，逐项返回完整计划和 checkpoint。每个 PR 绑定自己的 head/base，适用于堆叠 PR；这些独立读取不构成跨仓原子快照。单项失败保留安全诊断和其它结果，顶层为 partial。record 时在各条目放回原 checkpoint 及 report；续接重新解析版本，变化的条目清除覆盖，其它条目继续保留。顶层不接受一份共享报告或 checkpoint。请求总量仍受 32KiB 限制，较大的报告可按目标分批 record。

`summary` 分别统计源码审查 `sourceReviewed`、方法产物 `methodsComplete`、项目验收 `projectVerificationComplete`、上下文缺失 `contextUnavailable` 和环境阻断 `environmentBlocked`。每类证据按 `passed`、`failed`、`blocked`、`not_run`、`unreported` 计数。

`userVerificationComplete` 只统计 `completion.status=complete` 的目标。`codeGovernanceComplete` 和 `auditComplete` 分别按代码治理层和审计层的结果计数。

单目标和批量条目的 `report.coverage` 使用相同格式：

```json
[
  {"category":"source","status":"passed","summary":"固定 head 相对各自 base 的源码已审","evidence":["audit/source-review.md"]},
  {"category":"synthetic","status":"passed","summary":"57 个合成 provider/router 测试通过","evidence":["audit/mail.log"]},
  {"category":"database","status":"blocked","summary":"本机没有所需测试数据库","evidence":[]},
  {"category":"browser","status":"not_run","summary":"未执行浏览器流程","evidence":[]}
]
```

六个固定类别为 source、synthetic、database、http、browser、ci；source 的 passed 只表示源码已审。passed/failed 必须提供证据，blocked/not_run 可以没有工件。省略的类别在响应 `coverage.categories` 中为 unreported。分类账与 reportValidation、verificationValidation 分开返回；没有项目索引或只提供 CI 元数据不会获得其它类别的通过记录。这些记录仍是调用方声明，服务不认证证据内容。

## 报告与续接

用户要求的验证必须在开始任务时通过 `requiredChecks` 明确声明，例如 `{"requiredChecks":["http","remote_lean"]}`。支持六个既有证据类别及 `remote_lean`；批量请求可共享要求，也可在每个目标条目独立声明。省略续接参数时保留 checkpoint 中的要求；可以增加要求，不能通过 resume、record 或 replan 删除旧要求。增加要求会使普通续接返回 `context_changed`；可审计的方法迁移使用下述 replan。

类别要求由 `report.coverage` 对应条目满足；远程 Lean 通过独立的 `report.checks` 记录，例如：

```json
{"checks":[{"check":"remote_lean","status":"passed","summary":"指定源码已完成远程 Lean 检查","evidence":["audit/remote-lean-result.json"],"result":{"action":"check","status":"checked","executionVerified":true}}]}
```

远程要求也可报告 failed、blocked 或 not_run。passed 必须带证据引用和 check/chart 的 checked 执行结果，不能用 action=status 的配置查询代替。该结果摘要仍由调用方提交，服务不认证引用真实性；`requiredVerification.executionVerified=false`、`independentlyVerified=false` 与 `source=caller_reported` 始终保留。

`reportValidation` 只描述方法产物，`checkValidation` 描述清单结果，`requiredVerification` 描述必跑证据类别和远程执行，`completion` 合并方法、清单、用户要求和项目索引检查，范围仅为 `declared_requirements_only`。方法完整但要求未完成时，顶层返回 `verification_required`（真实失败为 `verification_failed`），`next` 保留具体检查待办；远程 Lean 待办先给出安全的 status 预检，不自动启动计算。只有必做清单、没有加选、用户验证和必跑项目索引时，方法和清单全部通过也只得到 `completion.status=methods_only`，不能据此宣称整个用户任务已验证。

checkpoint绑定target、task、计划内全部skillVersions、libraryVersion和context，可带additionalSkills、capabilities、verificationPath、summary、findings、steps及分类coverage。任一目标、计划、上下文来源或资源版本变化，返回context_changed、previousCheckpoint、previousCoverage:unverified，不转移旧产物。

`record` 必须带 `checkpoint` 和 `report`。其它动作附报告时也必须带检查点。每个步骤记录 `skill`、`sha256`、`status` 和 `outputs`。每个产物都要有名称和证据，可用下文的共享证据格式。步骤不全、受阻、版本不符或缺少具名产物时，查看 `reportValidation.missing`。报告完整且无阻断时返回 `caller_reported`，`reportValidation.executionVerified` 和顶层 `independentlyVerified` 仍为 `false`。

处理询问后，`next` 依次提示缺失的方法、必跑证据和项目验收。三者都已报告完成后，如果验证材料仍不齐，`next.action=resolve_verification_context`，查看 `next.reason`。如果缺少执行能力，`next.action=resolve_capabilities`，查看 `next.missing`。剩余清单缺项通过 `next.action=complete_checks` 和 `next.items` 返回。即使 `next=null`，也要核对 `completion` 的范围。

能力来自当前声明。整个计划合并主技能、辅助技能和选定 playbook 的要求。续接省略声明时保留缺项，历史可用声明降为 `unreported`。方法产物齐全但已知能力缺失时，`completion.status=capability_required`。普通续接的顶层状态优先级为 `context_changed`、`context_required`、`capability_required`、`verification_failed`、`verification_required`、`report_incomplete` 及动作状态。

`completion` 和 `receipt` 另并列返回 `codeGovernance` 与 `audit`。前者检查代码方法产物、这些方法需要的能力、检查清单、用户必跑项及项目验收；后者检查审计方法及其完整能力要求，包括执行命令和子代理。纯审计步骤所需的能力不阻塞代码层，共享能力按各方法的实际要求分别计入。代码层的 complete 仍仅覆盖 declared_requirements_only；没有声明验证要求时为 methods_only。顶层 status、methods 和完整审计门槛继续保留，审计受阻不会变成整轮通过。

混合步骤确实只因轨迹或跨厂商审计受阻时，报告可用 `{"status":"blocked","blockedOn":"audit"}` 明确声明。服务只对原计划包含 current_session_transcript/cross_vendor_models 的步骤接受该标注，代码层仍须满足该步骤全部代码产物、版本和检查。省略 blockedOn、缺少任何代码产物、普通代码步骤 blocked、代码能力缺失或检查失败，都不会获得代码治理完成。独立的 show-me-your-work 步骤归入审计层；该分层仍为 caller_reported，不认证实际执行。

HTTP请求体限制32KiB，报告最多16个步骤、每步12个产物，每个摘要1000字符、每个产物1–4个500字符证据引用。旧summary/findings仍可保存，但不足以完成最低流程。证据引用是客户端声明，服务不检查其真实性或存在性。

## 精简回执和共享证据

`status`、`record` 默认 `responseMode=compact`；其它动作默认 full。compact 返回状态、并列 `receipt`、缺项、`next`、`changes` 和 `resourceHashes`，省略完整计划、技能目录和适配说明。record 保留一份可续接 checkpoint；status 没有状态变化时返回 `checkpointUnchanged=true` 和摘要，调用方继续保存原 checkpoint。需要详情时按 `details.arguments` 重新传入保存的 checkpoint；外部模式仍须重新提交 externalContext，并可重新声明当前能力。

已保存原 checkpoint 和本次 report 的客户端可显式传 `checkpointMode=delta`。compact 此时用 checkpointDelta 代替完整 checkpoint：baseHash 绑定原 checkpoint，set 保存其它变化，fromReport 只列出复用本次报告的字段名，removed 列出删除字段。长摘要、outputs 和证据引用可直接从已提交报告复用，无需再回传。共享执行器统一提供 checkpointHash，递归按对象键排序、保留数组顺序后计算 SHA-256；SDK 改变对象键顺序不会改变该哈希。`applyCheckpointDelta(base, delta, report, checkpointSha256)` 检查基线哈希和重建结果，拒绝错基线、缺报告或被修改的报告。必须先成功重建和保存，再续接；不能直接把 delta 当 checkpoint。

上下文变化或 replan 的增量回执用 previousCheckpointHash 引用调用方已保存的基线，不再重复旧摘要和产物。共享保存器先核对该哈希，再把基线写入恢复包的 previousCheckpoint；full/recovery 仍直接给出完整旧状态。客户端需使用当前分发的共享执行器；已有旧脚本不会随服务自动更新，默认完整 checkpoint 的路径继续兼容。

默认 checkpointMode=full 保持旧客户端兼容；没有基线时仍返回完整 checkpoint。responseMode=full/recovery 始终返回完整状态，无变化 status 继续使用 checkpointUnchanged。增量回执可直接交给共享保存器：

```sh
node /absolute/verify-project.mjs --save-recovery /absolute/ignored/recovery.json --receipt /absolute/response.json --base-checkpoint /absolute/previous-checkpoint.json --report /absolute/submitted-report.json
```

`receipt` 始终并列展示 methods、verificationScope、requiredVerification、projectVerification、evidenceSource、unconfigured、blockers、本地绑定和组合状态。有人工加选或指定 `requiredChecks` 时，`unconfigured` 不再列出 `user_required_checks`。`complete` 的范围仍是已声明要求，不能盖过未配置项。当前通用报告没有受信 CI/执行器结果获取通道；包括 `source=ci` 的声明都不提升独立验证可信度。

首次 `governance_get_skill` 仍返回完整技能原文；公共adapter默认只返回摘要和readWith，首次按引用读取或用responseMode=full展开一次。保存已完整读取的 SHA-256 后，可以通过 `knownHashes` 声明保留的技能和adapter摘要；仅匹配的原文被省略，并标记contentUnchanged。未知或改变的技能原文仍完整返回。

报告可以把具体观察、命令或结果保存为 `report.evidence`，再从多个结论引用。例如一个共享对象为：

```json
{"id":"unit","kind":"command","summary":"定向测试退出码为0","reference":"audit/unit.log","command":["node","--test"],"exitCode":0}
```

步骤产物可写成 `{"name":"verification_verdict","summary":"对应性质通过","evidenceRefs":["unit"]}`，或仅包含 name 和 evidenceRefs。完整步骤仍须携带 skill、真实 sha256、status 和全部具名 outputs。共享对象最多64项，id唯一；每个产物引用1–4个实际对象，可选sha256绑定工件内容。旧 summary/evidence 格式继续兼容。不要求不同产物使用不同措辞，也不把引用完整性当成语义证明。

## 可直接保存的恢复包

单目标的任意workflow动作可选 `responseMode=recovery`，返回独立的governance-recovery/1 JSON。包内request包含一次checkpoint，固定目标提交、方法/资源版本、已完成步骤和必需检查；另有next、证据路径列表、并列范围摘要及防误改checksum，不嵌入完整技能和证据文件。批量任务按目标分别导出。

客户端在完成有意义的步骤、阶段切换或交还用户前立即落盘，不能依赖对话输出长期保留。可保存structuredContent本身，或使用共享执行器处理原始MCP/REST返回：

```sh
node /absolute/verify-project.mjs --save-recovery /absolute/ignored/recovery.json --receipt /absolute/response.json
node /absolute/verify-project.mjs --recover /absolute/ignored/recovery.json
```

也可把一份原始返回经stdin传给--save-recovery。保存器拒绝失败的RPC/MCP结果，只选structuredContent或一份文本，不重复拼接。普通含checkpoint回执也能直接保存为恢复包；无变化status没有checkpoint时保留已有包，或明确请求recovery模式重新导出。恢复命令输出resumeRequest供调用，重新报告当前能力和工作树；省略当前能力不会把历史可用性当成当前事实。

恢复 GitHub 目标会重新读取当前引用并检测漂移。外部上下文必须先重新读取固定资料，通过 `--recover package.json --external-context fresh-context.json` 显式补交。

新恢复包沿用 `governance-recovery/1`。生成校验和时递归排序对象键，保留数组顺序。用当前共享执行器保存或恢复新包时，客户端重排对象键不影响校验。旧包仍须保留生成时的键序。校验和只检测意外修改，不认证调用方陈述或证据真实性。

## 堆叠PR分析

```json
{"repository":"owner/repo","section":"stack","limit":20}
```

将该参数传给governance_read_context。返回当前页开放PR、最多8个补查父分支、依赖边、父提交是否被子PR包含、每个开放head是否已在固定默认分支中，以及依赖顺序和afterMerge处理计划。分析区分PR状态和提交祖先关系：一个开放PR的head已经进入main，不代表GitHub会自动关闭它；父PR已合并，子PR的base仍可能指向中间分支。

afterMerge只建议先合并父项、核对已覆盖提交、重新比较diff后关闭或改base，并刷新版本/相关验证，不执行GitHub写操作。squash/rebase后的内容等价不能从提交祖先关系推断。默认分支SHA、PR head/base和查询范围随结果返回；按next分页，默认分支或预期目标变化时拒绝跨版本续页。分页、父项不明、预算耗尽或比较失败都明确保留unknown/missing，不能称为完整依赖图。

## 可审计重规划

选择方法有误时，传 `action=replan`、原 checkpoint、新 task/additionalSkills 和非空 replanReason；本次不同时提交新报告。例如目标改为 `task=refactor`，说明“行为保持重构，没有已证实的缺陷”。

返回 replan 中的方法 added/removed、reused/invalidated、原因、可复用证据、保留的检查，以及 previousCheckpoint。调用方保存完整旧 checkpoint；新 checkpoint 只保留最近一次转换及旧状态哈希，避免历史无限膨胀。审计仍是 caller_reported。

顶层 `status=replanned` 只表示计划已切换。例如，从 `explain` 切换到 `verify` 时，如果外部材料不足以发现项目验证方法，仍可复用合约一致的 `pstack/how` 调查结果。此时 `completion.status` 和 `receipt.codeGovernance.status` 均为 `unverified`。补齐材料后再核对新计划。

复用要求目标、上下文、资源库、项目组合及本地采集绑定一致，并且步骤合约摘要匹配；摘要包含原文、具名产物、能力、前置资料和 playbook。同一技能原文不保证 fix/refactor 的执行义务相同。旧 checkpoint 没有步骤合约摘要时保守要求重做。用户 requiredChecks 不能减少，已有项目功能验收范围不能缩小；源版本变化会列明失效并清除覆盖。

## 能力的当前状态

旧 capabilities 数组继续兼容。可选 capabilityStates 提供逐项 capability、supported、available、observed、ISO时间 observedAt、来源 source，以及 reason/expiresAt。支持某能力、当前可调用及本次已观察是不同字段；observed也是调用方声明。当前状态覆盖静态列表；不支持、额度耗尽、不可用或过期均保留缺项。观察最多有效5分钟，expiresAt可缩短期限；长期工作应在开始相应方法前刷新状态。

cross_vendor_models明确表示可调用另一厂商；current_session_transcript明确表示可以读取本次会话完整记录。multiple_models/session_history不自动满足这两项。show-me-your-work及依赖其完整审计的方法在开始前暴露这些要求。省略当前能力声明时仍不把旧可用性提升为当前事实。

## 检索与分页

governance_list_skills 支持精确技能 ID（如 pstack/figure-it-out）及主方法的任务别名（如 repository_cleanup、architecture_refactor）；空结果提供可直接调用的 suggestions，不把词法得分当作方法选择。list_skills 的 limit 范围为 1–50，read_context 为 1–30，均在工具 Schema 中声明；按 nextOffset 或 next 续页。

## 验收范围

确定性测试覆盖保留原文身份、全部调用合约引用、最低计划、能力组合、报告缺项、版本失效、跨页PR漂移、冷启动隔离、旧接口及鉴权。构建生成两个Node24 Function并校验全部选取资源；打包产物运行同套测试。

pilot/verify-service.mjs --service可通过真实GitHub目标检查精选目录、usage、配套资源、最低计划、能力漏项、README/patch/history/CI和checkpoint续接；CI只读身份不能record。生产验收等待部署SHA与验收提交一致。接口验收不是全部技能的模型评估，TLC、浏览器或目标行为仍需实际执行。

## 历史回归

policy.json及手动governance-pilot.yml保留#231同checker候选/错误基线回执。只有runId加status进入旧lookup；普通任务不受固定案例限制。旧回执的来源验证只覆盖该固定案例，不代替任意目标的行为验证或合并后回归。
