# 技能调用与最低产物

当前目录包含 67 项（43 个操作技能、24 条原则），其中 1 项为项目自有技能，文档导航见[索引](README.md)。另有 32 项及其独占资源未纳入。656 份上游文件保留原始字节与许可证。pstack 固定至 0.15.51，沿用 [PR #1366](https://github.com/cursor/plugins/pull/1366) 的 Lean 图表程序，纳入 [PR #1389](https://github.com/cursor/plugins/pull/1389) 的图表说明及 [PR #1422](https://github.com/cursor/plugins/pull/1422) 的 no-prose 和 Eval 更新。

[skill-contracts.json](../skill-contracts.json) 定义适用条件、输入、必读资源、步骤、能力、具名产物、限制及任务最小顺序。请按返回的 id 读取完整 SKILL.md。上游版本见 [skill-library.json](../skill-library.json)，自有技能以服务返回的正文 SHA-256 和 `libraryVersion` 为准。

## 什么情况选择哪项技能

每项都有独立的 `selection` 说明。选择方法时先查操作技能，原则只在对应场景中辅助。服务保留原版描述和正文，单独维护适用说明。目录直接返回 `selection`、`inputs` 和 `mode`，可在加载正文前核对使用条件。`resources/list` 也展示适用描述。

| 当前情况 | 方法 | 相邻分界 |
|---|---|---|
| 当前源码如何运行、组件归属 | pstack/how | 历史设计原因用why |
| 为什么这样设计、回归及约束来源 | pstack/why | 当前运行机制用how |
| 实现前确定类型、签名和边界 | pstack/architect | 同题竞争候选和择优用arena |
| 明确要求对混乱仓库开展一次全面治理与实际清理 | pstack/figure-it-out，以repository_cleanup组织 | 首次使用和只读扫描不自动触发；局部任务使用对应方法 |
| 跨模块架构重构、职责或状态所有权迁移 | pstack/figure-it-out，以architecture_refactor组织 | 只读设计用architect，局部结构调整用refactor |
| 对比同题方案、按rubric择优 | pstack/arena | 并行切片覆盖和汇总优先swarm |
| 划分独立区域并行探索或实施 | pstack/swarm | 同题候选择优和移植强项优先arena |
| 对抗审查并实际证明未知缺陷 | pstack/interrogate | 已明确主张的核验用verify-this |
| 仅维护性 / 仅正确性安全 / 两者都要 | thermos/thermo-nuclear-code-quality-review / thermo-nuclear-review / thermos | 按审查目标选择，不把两个角色称为多模型 |
| 本次改动是否有效 | cursor-team-kit/verify-this | 建立长期项目验证用create，核对已有验证用maintain |
| 没有项目验证技能 / 已有技能需同步 | pstack/create-verification-skill / maintain-verification-skill | 先发现目标材料；形式验证另选对应formal方法 |
| 当前CI失败 / 持续等检查终态 | cursor-team-kit/fix-ci / loop-on-ci | loop可循环修复；纯watch不推导推送授权 |
| Git已产生合并冲突 | cursor-team-kit/fix-merge-conflicts | 根据双方意图修复并验证，不自动push |
| 编译或类型检查失败 / 已有冒烟套件 | cursor-team-kit/check-compiler-errors / run-smoke-tests | 使用项目真实命令；不假设示例脚本存在 |
| 技术文档结构及事实 / 已有文字去冗余 | pstack/technical-writing / unslop | 清理产品代码噪声用deslop |
| 明确要求精简 AGENTS.md、规则或技能说明 | [pstack/no-prose](#pstackno-prose) | 追查重复错误用 correct，清理代码注释用 no-comments |
| 评估技能或提示词改动 | pstack/poteto-mode 的 [Eval](../pstack/skills/poteto-mode/playbooks/eval.md) | 单次验证具体主张用 verify-this |
| 整理已有PR / 新建PR / 检查修复后交付 | cursor-team-kit/make-pr-easy-to-review / new-branch-and-pr / review-and-ship | 已有PR、修改需求及用户授权决定分支 |

选择接口示例：

```json
{"query":"代码质量审查","kind":"skill","phase":"review","limit":5,"responseMode":"compact"}
```

`phase` 可选 understand、design、implement、verify、review、deliver，不确定时省略。`query` 支持中英文短语及任务别名，按字段权重排序，返回 `match.score` 和 `match.terms`。英文词按字母和数字边界匹配，因此 `CI` 可命中 `fix-ci` 和“CI失败”，不会命中 `principle`。中文可查片段。单独输入已知插件的完整 ID（如 `cursor-team-kit/verify-this`）时只查该项，仍遵守阶段和类别筛选。

比较 `useWhen`、`notWhen`、`related`、输入和能力后，再加载选中的完整原文。精简目录保留这些条件，默认完整目录还提供来源和摘要。`notWhen` 和 `related` 中的替代技能名不参与搜索打分。词法检索无法判断否定或隐含意图，也不自动执行。无匹配时检查 `suggestions` 或去掉 `query` 浏览，有分页时用 `nextOffset` 继续。

用 `debug` 或“排查故障”可找到 `pstack/poteto-mode`，再根据目标选择调查或修复流程。用 `draft PR`、`PR delivery` 或“草稿 PR”可找到 `cursor-team-kit/new-branch-and-pr`。新建分支、推送及创建 PR 仍需用户授权。

task表保留粗任务的最低组合；具体技能可独立发现和加载，不能把“未在task表列出”当成“不适用”。使用workflow时按既有计划执行，并按新阶段和实际症状选择additionalSkills。明确目标的小任务不额外叠加原则、竞赛或审计流程。

选择说明采用[Agent Skills的渐进披露](https://agentskills.io/client-implementation/adding-skills-support)、[Superpowers的触发描述经验](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-skills/references/discovery.md)及[Context7的场景与工具分工](https://github.com/upstash/context7#add-a-rule)。本地场景回归检查目录、候选排序和相邻分界，不等于真实模型的隐式触发评估；后者应参考[OpenAI的显式、隐式、上下文及反例评估方法](https://developers.openai.com/blog/eval-skills)。

## 每个任务至少做什么

先读取返回的 plan.steps，按顺序调用每项 readWith，再完整读取其 readBefore。routing.primarySkill 是主要方法，next 是第一个尚未报告完成的必需步骤。$selected 由目标项目的验证材料发现结果决定；不完整发现只调查，不宣称没有验证。

| task | 用途 | 最少技能读取/启动顺序 | 主要方法的最低产物 |
|---|---|---|---|
| govern | 目标分流 | pstack/poteto-mode | intent、scope、selected_task |
| repository_cleanup | 全面仓库清理 | pstack/how → pstack/figure-it-out → thermos/thermos → cursor-team-kit/verify-this | 主方法原有七项及cleanup_inventory、cleanup_backlog、coverage_matrix、change_results、cleanup_acceptance；审查另需六方面产物 |
| investigate | 源码调查 | pstack/how；精确读取 investigation.md | source_map、runtime_flow、boundaries、gaps |
| explain | 架构解释 | pstack/how | source_map、runtime_flow、boundaries、gaps |
| rationale | 历史动机 | pstack/why | decision_history、tradeoffs、inferences、record_gaps |
| review | 只读审查 | pstack/how → pstack/interrogate | intent、verified_findings、dropped_findings |
| fix | 修复 | pstack/how → pstack/poteto-mode → cursor-team-kit/verify-this；精确读取 bug-fix.md | reproduction、root_cause、rejected_hypotheses、fix_scope |
| feature | 新增功能 | pstack/how → pstack/architect → pstack/poteto-mode → cursor-team-kit/verify-this；精确读取 feature.md | acceptance_criteria、data_shape、throughput_checkpoint、implementation |
| refactor | 结构调整 | pstack/how → pstack/poteto-mode → cursor-team-kit/verify-this；精确读取 refactoring.md | behavior_contract、baseline_pin、target_shape、equivalence_evidence、reader_load_delta |
| architecture_refactor | 跨模块架构重构 | pstack/how → pstack/architect → pstack/figure-it-out → cursor-team-kit/verify-this | figure-it-out原有七项，以及behavior_contract、target_architecture、migration_plan、consumer_migration、architecture_acceptance |
| performance | 性能 | pstack/how → pstack/benchmark-checklist → pstack/poteto-mode → cursor-team-kit/verify-this；精确读取 perf-issue.md | baseline_trace、limiter、treatment_trace、performance_verdict |
| verify | 行为验证 | pstack/how → 发现后选择创建或维护 | repo_interview、generated_skill、feature_map、end_to_end_proof、cleanup_evidence |
| maintain | 行为验证维护 | pstack/how → 发现后选择创建或维护 | feature_source_coverage、live_feature_coverage、drift_classification、cleanup_evidence、maintenance_outcome |
| formal_verify | 形式验证 | pstack/how → 发现后选择创建或维护 | formal_target_selection、formal_property、tool_choice、code_mapping、scope_limits、generated_skill、mutation_evidence、verification_verdict |
| formal_maintain | 形式验证维护 | pstack/how → 发现后选择创建或维护 | covered_changes、change_classification、verification_updates、mutation_evidence、counterexamples、maintenance_outcome、sync_revision |
| no_prose_audit | 只读盘点代理指令 | pstack/no-prose | claim_inventory、audit_findings |
| no_prose | 将指令落实为检查 | pstack/no-prose | claim_inventory、enforcement_evidence、early_stop |
| eval | 评测技能或提示词 | pstack/poteto-mode 和 Eval | preregistration、paired_runs、probe_results、transcript_audit、pruning_decision |
| no_prose_eval | 三组盲测剩余指令 | pstack/no-prose 和 Eval | eval 的五项及 claim_inventory、enforcement_evidence、full_instructions、domain_only、minimal_root、blind_judgment |
| correct | 重复错误纠正 | pstack/why → pstack/correct | mistake_classes、enforcement_choice、historical_failure_proof、rule_enforcement_table |

how 的 source_map、runtime_flow、boundaries、gaps 是源码调研底线；why 的 decision_history、tradeoffs、inferences、record_gaps 是历史调研底线。没有发现或没有历史记录也要明确写出，并引用真实读取结果。

计划顺序是读取和启动顺序，不要求把每个辅助技能完整执行结束后才启动主方法。主playbook拥有执行阶段：TDD的先红后绿、benchmark-checklist的前后测量和statechart的模型运行嵌入对应阶段，阶段结束后再记录其产物。

why 只在动机、回归、防御逻辑或历史契约问题触发。architect 在新增功能和架构重构必需，在跨函数边界等分支触发；大型或争议设计再进入arena。界面/终端行为应分别加入control-ui/control-cli。条件在 plan.conditional 返回；命中后用 additionalSkills 加入计划，使对应能力和产物也成为必需。review/investigate/explain/rationale/no_prose_audit 拒绝加入会修改工作区或外部系统的技能。

verify-this 与playbook共享同一组baseline/treatment工件，不重复启动测量。既有验证技能必须实际执行：发现正文不是验证通过。形式验证必须记录覆盖代码、边界、破坏变体和sync commit，阻塞时不推进同步提交。

## 全面仓库治理

当用户明确要求把一个混乱仓库完整整理到可持续开发和维护的状态时，选择repository_cleanup。是否首次使用MCP只是背景；缺少governance.json、全仓阅读或只读扫描都不能单独推导修改范围。局部修复、局部重构和专门架构迁移继续使用各自方法。

最低读取/启动顺序为how → figure-it-out → thermos/thermos → verify-this。figure-it-out负责整轮目标、完整问题队列和执行阶段，thermos负责正确性与维护性两种审查角色，verify-this核对实际前后行为。辅助方法嵌入相应阶段并共享工件，方法列表不表示先完成全部清理再开始审查。

六方面都需要形成调查、处理或有依据保留、最终复查的记录，按模块追踪覆盖。不适用时提供依据，第三方原始资源、生成物等排除范围也要具名。

| 方面 | 实际检查与处理 | thermos追加产物 |
|---|---|---|
| 代码与架构 | 主业务链、职责、依赖方向、状态所有权、重复规则与无效复杂度；落实必要重构 | code_architecture_review |
| 历史残留与冗余 | 核实真实调用方，清理死代码、重复实现、遗留入口与过时路径，记录兼容义务 | legacy_cleanup_review |
| 仓库工程 | 目录、依赖、配置、构建和开发脚本的一致性及可运行性 | engineering_review |
| 正确性与可靠性 | 错误处理、边界、状态一致性、恢复行为和已确认缺陷的实际修复 | reliability_review |
| 测试与验证 | 现有测试和CI、有效基线、关键行为覆盖及真实使用链路 | verification_review |
| 文档与示例 | README、开发说明、配置及命令示例与最终实现的一致性和残留引用 | documentation_review |

执行阶段：

1. **摸清实际仓库。** 固定提交及工作区改动，读取规范，追踪全部自有模块和主要业务链，发现实际启动、构建和验证方法。未用过MCP不代表没有测试；优先复用已有检查。
2. **建立整轮队列和基线。** 六方面逐项调查，按证据、严重性和依赖安排处理批次。实际运行基线，区分已有产品问题与环境阻塞；写出整轮完成判据和需要执行的检查，再声明requiredChecks或使用真实项目验收索引。
3. **分批落实。** 每批从完整队列取明确问题，执行清理、修复和必要重构，核对调用方、旧路径、配置及文档。需要时读取具体bug-fix/refactoring方法；职责或状态迁移加入architect并复用架构重构的验收要求，历史契约不明用why，跨边界影响用blast-radius。多候选设计或独立切片分别按需选择arena、swarm，不为调用数量叠加方法。
4. **审查与逐批验证。** thermos的两个角色使用相同明确范围及真实源码上下文，合并优先级发现并核实分歧；既检查基线问题，也审查修改后的回归。按最小实际表面验证本批结果，行为修复单独具名，避免把既有bug冻结为正确契约。失败则修正或撤销当前单元并保留证据。
5. **按整轮目标收敛。** 再检查六方面、完整问题队列、全部已声明模块和主要使用链路，核对必跑验证、构建、文档示例与遗留路径。小批次是实施节奏；完成一批不能代替整轮验收。关键未覆盖或阻塞项写入open_work，并将主步骤保持blocked。每批保存checkpoint及证据，长任务保存恢复包。

主方法保留figure-it-out原有七项产物，通过additionalOutputs追加以下五项。thermos原有四项审查产物也保留，additionalStepOutputs仅为本任务追加上表六项，不改变普通审查方法的调用合约。

| 主方法追加产物 | 必须说明 |
|---|---|
| cleanup_inventory | 版本、工作区、全部自有模块、主链路和六方面清单，及排除范围依据 |
| cleanup_backlog | 每个问题的证据、根因、严重性、依赖、批次、基线、处理状态与验收入口 |
| coverage_matrix | 按六方面及模块记录已调查、已修改、有依据保留、阻塞和未覆盖；后两项不计为完成 |
| change_results | 问题与实际修改、调用方和旧路径迁移、配置文档同步及共享前后证据的对应关系 |
| cleanup_acceptance | 对照最初整轮目标的验收结果、必跑验证、剩余问题和未完成范围 |

record检查这些具名产物、步骤状态、检查清单和声明的必跑检查，不读取引用文件来独立认证清理效果。缺少任一产物或主步骤blocked时为report_incomplete；方法报告完整但必跑验证未通过时仍不能完成。没有加选、用户声明的检查和必跑项目验收时仅得到methods_only，不能扩大为整仓已验证。各方面的关键遗漏应由实际审查如实标为blocked，不用一份总评覆盖未知项。

```json
{"name":"governance_workflow","arguments":{"target":"owner/repo","task":"repository_cleanup","action":"start","capabilities":["command_execution","subagents","current_session_transcript","cross_vendor_models"]}}
```

只声明当前真实能力；完整figure-it-out审计的能力缺项须披露，不能冒称完整执行。调用方在已有授权内推进可逆修改，提交、PR、合并和部署按各自授权执行。

## 架构治理与重构

先从用户原话、对话和仓库事实理解目标，再选择执行任务。范围、深度、动作和推进节奏分别判断：“全局扫描”通常先调查；“深入清理”需要追到实际职责与约束；“增量治理”可能是全仓目标下的分批交付，不必局限于diff。调用方先推进共同需要的调查，只对无法从上下文判断且会改变工作方向的分歧提问。词法搜索只帮助发现方法，不自动解释指令。

| 实际目标 | 选择 |
|---|---|
| 解释架构、调查职责与依赖 | explain/investigate，最低how |
| 只提出目标结构、比较类型或模块形状 | 在只读任务中加入architect |
| 边界明确、局部到中等规模的行为保持调整 | refactor，跨函数边界时加入architect |
| 重划跨模块职责、依赖或状态所有权，并实施分阶段迁移 | architecture_refactor，主方法figure-it-out |

architecture_refactor最低读取/启动顺序为how → architect → figure-it-out → verify-this。figure-it-out负责整体范围、完成判据、风险强度和执行阶段；下列工作嵌入其流程，读取方法不等于已经完成该阶段。

1. **现状与约束。** 固定版本，追踪入口、职责、依赖方向、状态读写和真实调用方。历史契约或防御逻辑不清时加入why；跨服务、存储、协议或依赖边界时加入blast-radius，先核实安全事实。
2. **目标架构。** architect比较至少两种具体形状，说明状态所有者、接口及调用方需要知道什么，将结构收益写成可检查条件。大型或争议设计加入arena，在实施前完成候选比较。
3. **基线与迁移计划。** 先固定可观察行为、外部兼容义务和实际旧状态。把迁移分成按依赖排序、可独立验证的单元，每批明确调用方、旧路径、检查入口及失败后的恢复方式。行为变化单独具名，不混入等价性声明。
4. **分批迁移。** 按figure-it-out的假设、最小改动、检查、保留或撤销循环执行，逐批核对真实调用方及残留引用。已有清晰隔离边界且共享写入已分离时，可加入swarm。对外仍有真实消费者的兼容路径记录其义务，未完成部分保留在open_work。
5. **双重验收。** 核对目标职责、依赖和状态归属是否达成，再用verify-this与项目已有检查验证真实前后行为。共用同一组有效baseline/treatment。界面和交互终端分别加入control-ui/control-cli。文件拆分、行数减少、编译或测试为绿都不能单独证明架构目标达成。

主方法保留figure-it-out的七项产物：done_predicate、quantified_scope、rigor_level、designed_playbook、decision_trail、verification_verdict、open_work。任务合约通过additionalOutputs追加以下五项，由record一并检查；已有技能的原文与产物不被替换。

| 追加产物 | 必须说明 |
|---|---|
| behavior_contract | 迁移前的可观察行为、外部契约、基线及单独具名的行为变化 |
| target_architecture | 现状和目标的职责、依赖、接口、状态所有权，以及具体完成条件 |
| migration_plan | 各批次的依赖、调用方、兼容义务、验证入口和恢复方式 |
| consumer_migration | 实际调用方与旧路径的迁移结果，保留路径的真实消费者及未完事项 |
| architecture_acceptance | 逐项对应目标的源码、调用关系或执行证据，以及阅读负担的实际变化 |

只报告通用执行结果、行为测试或结构草图，缺少上述产物时仍为report_incomplete。完整报告仍是caller_reported，服务不把引用当成独立验证。

```json
{"name":"governance_workflow","arguments":{"target":"owner/repo","task":"architecture_refactor","action":"start","capabilities":["command_execution","subagents","current_session_transcript","cross_vendor_models"]}}
```

capabilities只声明当前真实能力。完整figure-it-out审计需要本次会话transcript、子代理和跨厂商模型能力；session_history和multiple_models不能替代这两项精确要求。缺项返回capability_required，调用方说明降级范围。原文中的外部提交与PR步骤仍按用户授权执行。

## 一次具体调用

1. 用 governance_workflow 提交 target、task 和当前 capabilities，核对规范和受影响范围。按[检查清单](governance-workflow.md#选择检查范围)询问用户一次，未回答时不加选。调用方保存 checkpoint。
2. 按plan.steps的readWith加载完整技能，读取readBefore；子代理、模型及命令全部映射到当前宿主实际允许的工具。
3. 使用workflow返回的instructions读取仓库规范。读取其它上下文时传checkpoint中的expectedRevision；PR还传expectedBaseRevision。PR文件下一页使用返回的next，不能自行丢掉版本参数。
4. 调用方执行、验证并保存原始工件；每步填写稳定的output名称、真实观察摘要和可定位的证据引用。
5. 用原 checkpoint、report.steps 和逐项的 report.checkResults 调用 record。缺步骤、缺产物、blocked或skill摘要不符返回report_incomplete；合法报告保留为caller_reported。只有声明完整时next为null。

下面的示例只展示方法报告和一项检查。提交时按 `selection.ids` 补齐所有检查，使用实际执行的摘要和证据。

```json
{
  "target": "owner/repository",
  "task": "explain",
  "action": "record",
  "checkpoint": "替换为start返回的完整对象",
  "report": {
    "summary": "实际解释范围及未查清事项",
    "checkResults": [{"id":"B1","status":"passed","summary":"实际模块职责和边界","evidence":["源码路径:行号"]}],
    "findings": [],
    "steps": [{
      "skill": "pstack/how",
      "sha256": "替换为该步骤返回的原文SHA-256",
      "status": "completed",
      "outputs": [
        {"name":"source_map","summary":"实际组件及位置","evidence":["源码路径:行号"]},
        {"name":"runtime_flow","summary":"实际入口、调用及数据变化","evidence":["源码路径:行号"]},
        {"name":"boundaries","summary":"实际状态及外部边界","evidence":["源码路径:行号"]},
        {"name":"gaps","summary":"未核实事项或明确说明没有遗漏","evidence":["调研工件路径或原始输出引用"]}
      ]
    }]
  }
}
```

report.steps最多16项，每项最多12个output；每个摘要1–1000字符，证据引用1–4个、每个最多500字符。整体HTTP请求仍受32KiB限制。报告结构完整不等于检查通过：NOT VERIFIED、发现bug和INCONCLUSIVE都可以是如实完成的调研结果。服务检查计划、版本与报告结构，不能独立证明客户端真实加载了正文、运行了命令，或证据引用存在。

## 逐技能调用审计

每项必须先用 governance_get_skill 的 name 参数传下列完整id。返回content是完整原文，usage是独立调用合约；下面的配套资料仅列基础必读项，条件分支写在限制中。所有技能继续受用户授权和目标仓库规范约束。

### cli-for-agent/cli-for-agents

- 输入：真实CLI子命令、参数、help、错误和副作用；项目现有命令设计及用户工作流。
- 能力：repository_read；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：审读实际命令结构和输入输出。 按正文逐项核查agent能否非交互完成任务及安全重试。 给出最小具体改进和真实调用示例。
- 最低产物：`cli_contract_review`：覆盖非交互、分层help、真实示例、stdin、错误、幂等、dry-run、统一结构及机器可用成功输出；`cli_examples`：与当前真实命令一致的可复制调用例。
- 限制：实际执行验证增加command_execution；交互终端检查增加terminal_control。 不把示例命令视为目标项目已有功能。

### cursor-team-kit/check-compiler-errors

- 输入：实际项目编译和typecheck命令；当前失败输出和相关源码。
- 能力：repository_read、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：运行项目真实compile/typecheck。 归组错误，优先处理最可信的问题。 重跑到通过或有明确blocker。
- 最低产物：`compile_status`：当前编译和类型检查结果；`error_groups`：按文件和类别归组的错误；`applied_fixes`：最高置信度最小修复；`remaining_blockers`：仍失败或无法运行的原因。
- 限制：正文包含修复，不应在只读审查中自动应用。

### cursor-team-kit/control-cli

- 输入：实际CLI命令和最小可复现工作区；现有PTY/tmux/Expect/录制或测试harness。
- 能力：repository_read、command_execution、terminal_control；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：发现并优先使用项目已有harness。 在隔离会话启动，先捕获当前屏幕再逐动作输入。 每次等待具体prompt或屏幕模式并保存记录。 完成后清理自己创建的会话和进程。
- 最低产物：`harness_recipe`：来自目标项目的启动、等待及逐步输入方式；`terminal_transcript`：动作及结果的可重放终端记录；`profile_artifacts`：性能或内存任务实际采集的profile；`cleanup_evidence`：只清理本次创建的会话、进程和临时状态。
- 限制：POSIX示例按当前宿主真实PTY能力适配，不在Windows假称支持pty模块。 不向受控会话输入凭据或破坏性命令。

### cursor-team-kit/control-ui

- 输入：实际启动命令、目标URL或窗口和稳定标记；已有浏览器/Playwright/CDP/Electron harness。
- 能力：repository_read、command_execution、browser_control；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：按项目命令启动并发现真实可控制表面。 用最新结构和稳定标记选页面与目标。 每次只做一个结构动作，立刻取得新状态验证。 保存必要证据并清理自己的实例。
- 最低产物：`surface_identity`：正向标记确认正确页面或窗口；`interaction_evidence`：每次结构动作前后新snapshot及预期状态变化；`screenshots`：所需前后截图及可用性证据；`traces`：按任务采集的console、network、CPU、memory或渲染证据；`cleanup_evidence`：本次启动的dev server、debug会话和临时profile退出。
- 限制：必须遵守当前宿主指定的浏览器API和安全边界，不能因上游Playwright示例改用被禁止的控制方式。 不为一次探针新增项目依赖，优先宿主已有工具。

### cursor-team-kit/deslop

- 输入：本分支相对base的diff；邻近代码和当前仓库风格。
- 能力：repository_read；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：只检查本分支引入的多余注释、异常防御、any绕过和嵌套。 按已有风格做最小清理并保持行为。
- 最低产物：`cleanup_summary`：一至三句说明删去的本分支冗余；`behavior_preservation_evidence`：有行为敏感改动时的必要回归证据。
- 限制：实际运行回归增加command_execution。 不是大规模重构入口，也不自动清理未改历史代码。

### cursor-team-kit/fix-ci

- 输入：实际PR及完整附着checks；失败job日志或外部check链接和获授权修复范围。
- 能力：repository_read、command_execution、git_write、github_write；执行边界：external_write。
- 配套必读：无额外文件。
- 调用：以完整PR checks识别失败。 读取真实日志找到第一个可行动错误。 修一项、推送并重新读取完整checks，迭代到通过。
- 最低产物：`failing_check`：当前首个可行动失败job；`root_error`：来自真实日志的根错误；`fix_iterations`：逐次最小修复和复查结果；`current_ci_status`：完整PR check集合的当前状态和下一步。
- 限制：保留正文push语义，所以基础需要git_write/github_write及相应用户授权。 不能只看GitHub Actions而忽略外部checks；不修改身份或绕过hooks。

### cursor-team-kit/fix-merge-conflicts

- 输入：git实际冲突文件和双方行为意图；项目lockfile生成器及检查命令。
- 能力：repository_read、command_execution、git_write；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：从git状态和标记找全冲突。 以最小改动保持正确行为，lockfile用包管理器重建。 运行必要检查并stage解决文件，说明取舍。
- 最低产物：`resolved_files`：实际解决的全部冲突文件；`resolution_choices`：不能同时保留双方时的具体正确性决策；`validation_evidence`：compile、lint及相关测试结果。
- 限制：本文明确不push或tag；不额外要求github_write。

### cursor-team-kit/get-pr-comments

- 输入：明确PR或可解析当前branch；目标PR review和conversation内容。
- 能力：repository_read；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：解析正确PR。 完整读取review及discussion评论。 归组并整理可行动列表。
- 最低产物：`feedback_groups`：按严重性及可行动性归类的真实意见；`prioritized_actions`：优先级明确的行动列表；`open_questions`：尚缺的任务澄清。
- 限制：可由服务context读取完成；仅选择CLI执行方式时才需要command_execution。 只读取不要求github_write，也不自动发表评论。

### cursor-team-kit/loop-on-ci

- 输入：实际PR及当前完整check集合；已授权的修复范围和推送方式。
- 能力：repository_read、command_execution；执行边界：external_write。
- 配套必读：无额外文件。
- 调用：先读checks；已失败则先诊断，pending则watch。 修复后重新读取全部checks集合。 持续到通过、失败有明确原因或需要用户介入。
- 最低产物：`current_ci_status`：每轮真实完整PR check状态；`fix_iterations`：失败根因及修复过程；`flake_evidence`：仅重试一次后的flaky证据；`pr_url`：检查通过的实际PR链接。
- 限制：真正修复并push时增加git_write/github_write；纯watch分支不需要写权限。 不要创建automation代替当前任务watch；禁止为强行通过而跳过hooks。

### cursor-team-kit/make-pr-easy-to-review

- 输入：明确PR、commits、diff和当前description；用户是否授权重写历史。
- 能力：repository_read、github_write；执行边界：external_write。
- 配套必读：无额外文件。
- 调用：读实际PR历史、diff和说明。 找审查负担并优先改说明与导航。 历史重写只有授权后实施，并证明内容没有意外变化。
- 最低产物：`reviewability_issues`：噪声、无关改动、混合机械和逻辑变化等具体问题；`cleanup_plan`：任何历史重写前可审阅的方案；`reviewer_guidance`：真实意图、重点文件、风险及验证入口；`content_identity_proof`：历史重写前后的tree一致性或明确授权内容变化。
- 限制：只编辑PR说明增加github_write；真正改历史才增加command_execution/git_write。 force-push或历史重写需要具体用户授权；不能把普通整理说明当成授权。

### cursor-team-kit/new-branch-and-pr

- 输入：单一变更集和已获授权的PR交付；当前工作区状态及目标base。
- 能力：repository_read、command_execution、git_write、github_write；执行边界：external_write。
- 配套必读：无额外文件。
- 调用：显式处理已有工作区修改。 从正确base建分支，完成单一范围实现及检查。 选择性提交、推送并创建准确PR。
- 最低产物：`branch_name`：实际创建的独立描述性分支；`verification_notes`：实现和必要检查的真实结果；`pr_summary`：范围明确的PR摘要；`pr_url`：实际创建成功的PR链接。
- 限制：普通分析或准备checkpoint任务不能因本技能存在自动进入发布。 写操作遵守用户账号核验及现有git作者配置。

### cursor-team-kit/pr-review-canvas

- 输入：明确PR及完整diff、patch和讨论；需向reviewer解释的核心逻辑。
- 能力：repository_read、command_execution；执行边界：workspace_write。
- 配套必读：[cursor-team-kit/skills/pr-review-canvas/styles.css](../plugins/cursor-team-kit/skills/pr-review-canvas/styles.css)；[cursor-team-kit/skills/pr-review-canvas/renderer.js](../plugins/cursor-team-kit/skills/pr-review-canvas/renderer.js)；[cursor-team-kit/skills/pr-review-canvas/template.html](../plugins/cursor-team-kit/skills/pr-review-canvas/template.html)。
- 调用：读取完整PR数据。 从真实代码写review body并按核心价值组织。 读取三份模板资源，安全注入patch JSON和正文。 本地预览并校验内容。
- 最低产物：`review_html`：实际生成且包含真实PR数据的独立HTML；`core_vs_mechanical`：按审查价值区分核心、集成和机械变化；`review_annotations`：来自代码证据的简洁讲解；`preview_evidence`：本地浏览器预览正确渲染的证据。
- 限制：预览时需要browser_control；它是普通HTML实现，不需要cursor_canvas。 patch中可能含闭合script标签，必须按原文做HTML script-safe转义。

### cursor-team-kit/review-and-ship

- 输入：当前branch和工作区diff、用户意图；已获授权的修复、提交和PR交付范围。
- 能力：repository_read、command_execution、git_write、github_write；执行边界：external_write。
- 配套必读：无额外文件。
- 调用：读取完整变更和用户意图。 运行有意义的定向检查并审查。 修复关键问题并重跑受影响检查。 选择性提交并创建或更新PR。
- 最低产物：`review_findings`：正确性、安全、回归和意图一致性发现；`test_evidence`：实际必要测试及结果；`focused_commits`：只含本任务文件的提交；`pr_url`：实际创建或更新的PR链接。
- 限制：大型diff使用子代理时增加subagents；不普遍强制multiple_models。 这是修复加交付流程，不能代替只读review。

### cursor-team-kit/run-smoke-tests

- 输入：项目真实smoke suite及构建前置；相关trace和logs。
- 能力：repository_read、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：发现并完成项目实际构建前置。 运行最相关smoke范围，失败读trace/log定位。 有修复授权时最小修复并重跑。
- 最低产物：`smoke_results`：实际执行的smoke范围及结果；`root_cause`：失败的真实根因；`fix_evidence`：最小修复后相同smoke的结果；`flake_risk`：剩余不稳定性及证据。
- 限制：UI套件按实际harness需要browser_control；示例npm scripts不保证项目存在。 不擅自隔离或弱化测试以得到通过。

### cursor-team-kit/verify-this

- 输入：具体可证伪声明、条件、指标及阈值；同机器同数据同方法的旧状态和新状态。
- 能力：repository_read、command_execution；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：将主张改写成可证伪声明。 选择最小实际表面，并以同一方法捕获旧新状态。 比较真实工件并检查混淆因素。 只给一个明确判定，负面结果不弱化。
- 最低产物：`claim`：明确可证伪条件、指标和阈值；`baseline_evidence`：旧状态的原始结果和版本；`treatment_evidence`：新状态同条件原始结果和版本；`comparison`：原始工件差异、delta及阈值比较；`verification_verdict`：VERIFIED、NOT_VERIFIED或INCONCLUSIVE之一；`confounds`：噪声、版本、环境和测量限制。
- 限制：UI时必读cursor-team-kit/skills/control-ui/SKILL.md并增加browser_control，交互CLI时必读cursor-team-kit/skills/control-cli/SKILL.md并增加terminal_control。 复用上层playbook已经生成的有效baseline/treatment，不为技能调用次数重复整套验证。 没有有效baseline应判INCONCLUSIVE，不能从当前绿测试推导前后改善。

### governance/web-performance-regression

[网页性能回归检查](skills/web-performance-regression/SKILL.md) 适用于首屏与首次转场、动画卡顿、静置与唤醒、重复请求和失败恢复。也适用于引入这些风险的新功能。可用 `governance_list_skills` 搜索“性能返修”，按完整 id 调用 `governance_get_skill`。

`investigate`、`feature`、`fix`、`refactor`、`review` 和 `performance` 会在 `plan.conditional` 中给出触发条件。命中时把 `"additionalSkills":["governance/web-performance-regression"]` 加入请求，沿用主流程已有样本。默认任务步骤保持不变。

- 遇到反复返修，先在本地核对相关原始反馈、上次承诺和用户后续纠正，再查实际访问版本和调用路径。只读分析需要 `repository_read`。历史不可用时标明缺口，不把私聊上传到服务。
- 调研按现有证据解释上轮验收漏掉了什么。只在任务需要且获准时执行脚本或驱动浏览器。
- 用 `affected_paths` 记录受影响路径与对照，用 `lifecycle_evidence` 区分实测、推断与未测状态，用 `regression_checks` 给出能抓住旧错的检查和 CI 覆盖情况。
- 没有同条件对照时保留判断边界。具体数字的测量方法见 `pstack/benchmark-checklist`。

### pstack/architect

- 输入：拟修改行为及影响范围；受影响系统的当前类型、签名、状态所有权和边界。
- 能力：repository_read；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：追踪受影响系统后再设计。 画出两种不同的类型、签名或模块形状。 选择更少共享状态和更小调用方负担的方案。
- 最低产物：`source_map`：追踪变更涉及的每个系统；`design_options`：至少两种具体类型、签名和模块形状；`design_selection`：按状态唯一所有者、任务唯一入口及调用方知识负担择优。
- 限制：仅大型或争议设计必读pstack/skills/arena/SKILL.md并进入arena；这时再要求subagents及实际多模型能力。不能把条件arena能力作为architect基础能力。

### pstack/arena

- 输入：同一份候选任务brief和交付物定义；本任务3至6项可评分rubric；候选隔离输出位置及宿主实际模型能力。
- 能力：repository_read、subagents；执行边界：workspace_write。
- 配套必读：[pstack/skills/poteto-mode/SKILL.md](../pstack/skills/poteto-mode/SKILL.md)；[pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md](../pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md)；[pstack/skills/principle-redesign-from-first-principles/SKILL.md](../pstack/skills/principle-redesign-from-first-principles/SKILL.md)；[pstack/skills/principle-prove-it-works/SKILL.md](../pstack/skills/principle-prove-it-works/SKILL.md)。
- 调用：先定义任务、交付物和评分标准，候选不看评分标准。 给每个候选隔离输出位置，同时启动并等待全部终态。 读完全部候选，按rubric评分；按正文安排一个跨厂商judge或披露其跳过。 择优为基础，逐项移植少量有价值内容。 验证最终合成产物并报告完整取舍。
- 最低产物：`candidate_artifacts`：每个候选独立产物及所拒绝的方案；`rubric_scores`：逐标准比较每个完整候选；`chosen_base`：所选基础产物及理由；`grafts`：每次移植的来源、取舍及拒绝内容；`judge_result`：跨厂商judge意见或未运行的明确说明；`verification_verdict`：合成产物的实际验证结果；`dropouts`：候选缺席及未覆盖部分。
- 限制：执行工件或探针时增加command_execution；建立git worktree时增加git_write。 多厂商评审需要multiple_models；生成任务允许重复同一模型，正文也允许judge不可用时披露跳过。不得把多个同模型代理称为多模型审查。 poteto-mode仅提供与当前任务相关的代理约定；模型slug和代理参数以当前宿主公布的值为准。

### pstack/benchmark-checklist

- 输入：拟对外作出的性能声明及阈值；测量脚本、生产配置、数据和候选方案。
- 能力：repository_read、command_execution；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：运行前写声明并读测量脚本，检查机器负载。 在不用于报告的profile中定位实际瓶颈。 统一生产配置并核对带宽、核心数和时间占比等上限。 统计错误和有效工作量，以交替顺序测量每边至少五次。 将微基准与端到端用户等待时间联系，给出判定和限制。
- 最低产物：`measurement_claim`：要决定的声明、指标、单位和误差地板；`limiter`：来自独立profile或运行计数的实际瓶颈；`production_settings`：双方调优配置、版本、冷热状态和真实工作量；`error_and_work_counts`：错误数量、输出正确性和计时区间内工作确实发生的证据；`repeated_runs`：交替A/B运行的原始结果、次数、中位数和范围；`measurement_audit`：逐项核查物理上限、重复性及端到端相关性；`performance_verdict`：更快、更慢、无可测差异或不确定及证据。
- 限制：仅用户明确要粗略ballpark时允许一次运行；仍必须核查错误和工作确实发生，并标注一次运行。 本技能读取和运行测量，可产生临时测量工件；不给产品变更、对外发布或安装任意工具的授权。

### pstack/blast-radius

- 输入：diff及实际行为变化；真实依赖的固定版本和本地patch。
- 能力：repository_read、command_execution；执行边界：read_only。
- 配套必读：[pstack/skills/unslop/SKILL.md](../pstack/skills/unslop/SKILL.md)。
- 调用：阅读diff、提交和新增修改删除的符号。 找到变更成立所依赖的关键安全事实。 跨越符号搜索继续跟踪序列化、存储、时序、依赖源码和下游消费者。 实际运行真实代码证明关键事实；无法证明则明确标未证明。 分别报告确认风险与已排除风险。
- 最低产物：`changed_behavior`：说明显性和隐含行为变化；`safety_fact`：整项安全判断依赖的一至两个事实及证据等级；`confirmed_risks`：有代码证据、概率与代价说明的实际风险；`cleared_risks`：已调查并排除的风险及理由；`cheapest_regression_check`：运行真实代码证明安全事实的最小脚本或复现。
- 限制：历史动机问题必读pstack/skills/why/SKILL.md并增加history_read；需要运行架构解释时读pstack/skills/how/SKILL.md。 大型或宽变更按正文条件进入pstack/skills/arena/SKILL.md并合并其能力；不是每次都强制多模型。

### pstack/correct

- 输入：近期提交、回滚、review意见、代理规则及workaround说明；用户指出的重复错误。
- 能力：repository_read、history_read、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：从历史中按类归纳至少发生两次的重复错误。 优先删除错误的结构性可能，其次类型和lint，再测试，最后才写文档。 逐类修复，证明新检查会拒绝真实旧错。 更新规则执行表并删除已经不可能发生的冗余文字规则。
- 最低产物：`mistake_classes`：每类至少两次真实历史实例和证据；`enforcement_choice`：结构、类型、lint、测试、文档的层级选择及更高层不可用的原因；`historical_failure_proof`：新检查对实际历史错误失败的命令和输出；`rule_enforcement_table`：代理规则与实际执行机制的对应表。
- 限制：正式提交时增加git_write，对外PR增加github_write，并遵守用户账号规则。 原文异常审批不能被解释为每个常规修复都需重新审批；依具体异常规则和现有授权判断。

### pstack/create-formal-verification-skill

- 输入：源码中的高风险承诺、危害及候选验证区域；项目可以实际安装运行的验证工具。
- 能力：repository_read、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：从源码而非容易证明的玩具目标选择性质。 按问题选择模型检查器、代码级验证器或证明工具。 将每一步验证映射回代码并写可重跑技能。 实际破坏受保护性质并确认检查失败，撤销变体再复查。 交付性质、边界、反例和运行命令。
- 最低产物：`formal_target_selection`：从危害和普通测试盲区选择最值得验证的目标；`formal_property`：一句普通语言性质及破坏危害；`tool_choice`：工具、可重现版本及选择理由；`code_mapping`：每个模型或证明步骤对应真实代码及原子性；`scope_limits`：界限、假设和未覆盖部分；`generated_skill`：实际命令、覆盖记录及sync commit齐全的项目技能；`mutation_evidence`：真实产品代码的临时破坏变体被检查捕获，撤销后恢复；`verification_verdict`：真实运行结果及反例，不能将有限模型通过写为全系统证明。
- 限制：TLA+分支必读pstack/skills/statechart/SKILL.md，生成技能只引用statechart名称，不复制其随版本变化的命令。 不擅自修改产品以消除发现；安装与网络能力属于具体所选工具的运行前置。 已选 Lean 4.34.1 定理且需要解释依赖或证明树时可另用 statechart；其他版本不为图表改 pin，图表不替代项目验证门禁。

### pstack/create-verification-skill

- 输入：实际项目和主用户表面；真实运行环境、前置条件及现有harness。
- 能力：repository_read、command_execution；执行边界：workspace_write。
- 配套必读：[pstack/skills/create-verification-skill/references/feature-map-example/README.md](../pstack/skills/create-verification-skill/references/feature-map-example/README.md)；[pstack/skills/create-verification-skill/references/feature-map-example/create-note.md](../pstack/skills/create-verification-skill/references/feature-map-example/create-note.md)；[pstack/skills/create-verification-skill/references/feature-map-example/search.md](../pstack/skills/create-verification-skill/references/feature-map-example/search.md)。
- 调用：先从项目源码和文档查清启动与驱动方式。 优先复用项目harness；生成可冷读重跑的技能及feature map。 按自己生成的指令完整跑一个feature，修正不能执行的步骤。 清理自己启动的实例并确认保留证据。
- 最低产物：`repo_interview`：源码回答surface、run、drive、observe、isolate五项；`generated_skill`：实际项目技能，含frontmatter及Launch/Doctor/Drive/Evidence/Cleanup/Helpers，无占位符；`feature_map`：README索引和初始3至5个真实feature，每项有四个规定H2；`end_to_end_proof`：按生成技能完整执行启动、doctor、一个映射feature、证据捕获、清理；`cleanup_evidence`：清理后证据仍在，自己启动的进程和临时状态已退出。
- 限制：UI表面增加browser_control，交互CLI增加terminal_control；普通HTTP或库验证不需要两者。 未实际执行的生成物只能标为draft。 上游.cursor/skills路径可映射目标项目实际宿主技能目录，不强行创建Cursor专用全局配置。

### pstack/figure-it-out

- 输入：普通playbook覆盖不了的大型或跨阶段任务；实际范围、风险、可证伪完成标准和现有验证路径。
- 能力：repository_read、command_execution、current_session_transcript、subagents、cross_vendor_models；执行边界：workspace_write。
- 配套必读：[pstack/skills/poteto-mode/SKILL.md](../pstack/skills/poteto-mode/SKILL.md)；[pstack/skills/show-me-your-work/SKILL.md](../pstack/skills/show-me-your-work/SKILL.md)。
- 调用：先完成范围、完成判据和风险强度定义。 设计独立可验证小单元，优先解决最高风险未知。 先建验证和baseline，再按假设-最小改动-测量-保留或撤销循环。 复用show-me-your-work记录并审计每个决策点。 按最初判据检查整个真实交付物并报告未完项。
- 最低产物：`done_predicate`：外部可检查的完成判据；`quantified_scope`：粗略工作单元、成本和实际blockers；`rigor_level`：与风险对应的检查门和工件；`designed_playbook`：先于实现形成的具体phase列表；`decision_trail`：贯穿运行的规范决策日志；`verification_verdict`：各单元和整体实际工件的结果；`open_work`：未通过或未验证部分。
- 限制：一向门设计条件读pstack/skills/architect/SKILL.md及必要arena。 current_session_transcript/subagents/cross_vendor_models来自完整show-me-your-work审计要求，不能只生成一个TSV便宣称完成整套流程。 不要用于已有简单playbook能覆盖的任务；外部提交、PR仍需相应git_write/github_write和授权。

### pstack/how

- 输入：有边界的源码问题；目标仓库和固定提交。
- 能力：repository_read、subagents；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：界定问题范围并找到真实入口。 给一个只读子代理用户问题和正文中的解释brief，要求从实际代码追踪。 轻量整理子代理解释，保留证据及不确定性。
- 最低产物：`source_map`：列出实际组件、符号及文件行号；`runtime_flow`：从入口跟踪调用链和数据变化；`boundaries`：说明输入、输出、外部依赖及状态边界；`gaps`：列出无法追踪的部分和未核实事项。
- 限制：原文要求一个只读子代理；没有子代理时只能提供标记为直接源码分析的降级结果，不能声称完整执行上游how。

### pstack/in-your-own-words

- 输入：用户当前目标、问题和任务上下文。
- 能力：宿主基本文本能力；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：阅读当前用户意图并简洁复述。
- 最低产物：`intent`：用自己的话准确复述用户要解决的问题和预期目标。
- 限制：作为interrogate的必要配套依赖保留，不将它自动叠加到每个任务。

### pstack/interrogate

- 输入：明确scope、固定提交及包含工作区修改的diff；用户意图、commit消息和PR说明。
- 能力：repository_read、subagents、multiple_models、command_execution；执行边界：read_only。
- 配套必读：[pstack/skills/in-your-own-words/SKILL.md](../pstack/skills/in-your-own-words/SKILL.md)；[pstack/skills/arena/SKILL.md](../pstack/skills/arena/SKILL.md)。
- 调用：复述意图并冻结审查范围。 执行arena的A3/A4及B，各对手在自己的隔离位置复现真实失败。 按arena F重新运行每条候选命令。 只保留实际输出违背意图的发现，按根因去重；不挑一个对手作为赢家。
- 最低产物：`intent`：复述本次修改需要实现的意图；`verified_findings`：每条含精确命令、实际输出、意图要求的输出、文件位置及发现者；`dropped_findings`：按每个对手列出丢弃发现的数量和原因。
- 限制：不应用修复。临时复现应放在隔离位置，不改目标工作区产品代码。 git worktree可用时增加git_write；否则按arena使用隔离临时目录。 缺少多模型能力时必须报告评审缺口，不应声称已完整执行默认的多模型对抗审查。

### pstack/maintain-formal-verification-skill

- 输入：实际项目形式验证技能、模型/性质/命令和sync commit；覆盖代码从sync commit到当前版本的全部变更。
- 能力：repository_read、history_read、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：定位所有实际检查，记录旧同步提交及覆盖范围。 修改前先运行一次旧检查。 审读所有覆盖代码变更并分类，再从源码更新模型或性质。 重跑；通过则做破坏变体，失败则在真实代码重放反例。 更新项目验证技能并按下一位代理方式重跑，独立交付验证变更。
- 最低产物：`covered_changes`：逐提交审读被覆盖及新共享状态路径的变化；`change_classification`：无影响、描述漂移、故意改变承诺或潜在真实bug；`verification_updates`：从源码推导的验证更新和承诺变化的原始证据；`mutation_evidence`：更新后的验证仍能捕获真实破坏；`counterexamples`：反例逐步在实际代码重放，分清模型错误和产品bug；`maintenance_outcome`：in_sync、updated、bug或blocked，可updated且bug；`sync_revision`：实际已检查版本，blocked不向前推进。
- 限制：readBefore以动态发现的项目SKILL、模型和性质为准；不存在时指向create-formal-verification-skill。 TLA+分支读取pstack/skills/statechart/SKILL.md。 只改验证，不因结果失败而弱化性质或擅自修产品。 已选 Lean 4.34.1 定理且需要解释依赖或证明树时可另用 statechart；其他版本不为图表改 pin，图表不替代项目验证门禁。

### pstack/maintain-verification-skill

- 输入：实际项目验证技能及feature map；当前源码、近期变更和实际运行环境。
- 能力：repository_read、subagents、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：先找到实际项目技能并读其SKILL、feature索引及全部feature文件。 每feature一个只读源码子代理，汇总并核对具体漂移。 协调者独占实际驱动，每feature至少一次；惊讶或失败后重新doctor。 只修验证目录的文档、feature map及harness，产品回归单独报告。 修过的harness重新实跑，清理并报告覆盖与结果。
- 最低产物：`feature_source_coverage`：每个feature的源码入口、简述、漂移候选和一份live recipe；`live_feature_coverage`：每个feature至少一次实际驱动的证据，或明确的不可达前置；`drift_classification`：分清文档漂移、harness缺口和产品回归；`cleanup_evidence`：每次失败和最终退出均清理自己的残留，证据继续存在；`maintenance_outcome`：clean、changed或blocked及覆盖限制。
- 限制：readBefore中的自身正文之外，实际项目SKILL和全部feature文件由发现结果动态提供，不能填写样例文件冒充目标。 UI增加browser_control，交互CLI增加terminal_control；对外PR交付时增加git_write/github_write。 没有目标技能时应指向create-verification-skill，不虚构维护对象。

### pstack/no-comments

- 输入：明确允许修改的scope或当前diff；当前仓库注释例外和约束。
- 能力：repository_read、subagents；执行边界：workspace_write。
- 配套必读：[pstack/agents/comment-sicko.md](../pstack/agents/comment-sicko.md)；[pstack/skills/poteto-mode/SKILL.md](../pstack/skills/poteto-mode/SKILL.md)。
- 调用：按正文给Comment Sicko明确范围，读取并核查其报告与diff。 拒绝越界、应用代码编辑和错误例外判断；必要时按正文重跑一次。 只实施范围内最小根因修正，涉及设计先architect。 按约束编码步骤处理授权并报告所有未解决部分。
- 最低产物：`comment_audit`：删除数、恢复的注释、精确例外和被拒绝报告；`accepted_fixes`：接受的根因修正和architect设计条件；`encoding_offers`：约束的最小类型/运行时/测试/CI编码方案及所需授权；`open_constraints`：未编码约束及范围外工作；`rerun_outcome`：最多一次拒绝重跑及最终结果。
- 限制：含义不清的约束需读pstack/skills/why/SKILL.md并增加history_read；有设计变化需读pstack/skills/architect/SKILL.md。 真正运行检查时增加command_execution。 本技能具有删除注释和改代码的意图，绝不能自动作为只读review的前置。 Comment Sicko的偏好服从仓库规范及用户范围；合法许可、公有API契约和外部约束不能因偏好删除。

### pstack/no-prose

仅在用户明确要求审计或精简代理指令时使用。按工作流返回的 `readWith` 传入技能名和任务，先读[把经验落实为检查](../pstack/skills/principle-encode-lessons-in-structure/SKILL.md)。普通审查和全面清理都不会自动加入这一步。

- **只读盘点**用 `no_prose_audit`，仅需 `repository_read`。记录已读文件和未覆盖范围，逐条区分已有保障、可转为检查和依赖判断的规则。只列证据和建议。
- **落实检查**用 `no_prose`，另需 `command_execution` 和工作区修改授权。用真实违规及修复后的结果验证检查，再删除已覆盖的文字。仅在无剩余文字或单个短文件只剩无法编码的简短操作或政策约束时报告 `early_stop`。其它情况保留待评文字，按授权转入盲测。
- **三组盲测**用 `no_prose_eval`。在下述 Eval 能力之外还需 `cross_vendor_models`。先定裁剪阈值，选择 1–2 个真实任务，完整指令、仅领域指令、最少根指令各隔离运行 3 次。核对实际读取、未读文件、退出及泄漏。先跑探针，再由另一厂商的模型交换呈现顺序盲评匿名产物。报告分数分布、探针通过率和字节变化。缺少条件时标明阻塞并保留待评文字。

三种任务的最低产物见上表。调用和试验记录格式见[指令审计与评测](governance-workflow.md#指令审计与评测)。

### pstack/poteto-mode

- 输入：用户目标、任务种类和可检查成功标准；当前宿主工具、授权、模型及仓库规范。
- 评测技能或提示词用 `task=eval`。按计划读取 [Eval](../pstack/skills/poteto-mode/playbooks/eval.md)、[worker](../pstack/skills/poteto-mode/worker.md) 和 [arena](../pstack/skills/arena/SKILL.md)，使用 `command_execution`、`subagents`、`multiple_models` 和 `current_session_transcript` 在隔离目录中运行。先冻结判据，设置同任务、同模型的配对对照，必要时加负对照。先看确定性检查，有主观维度再做跨厂商盲评。先报告全部分配结果，再单列遵循分组的样本。
- 基础路由仅读取仓库，无额外必读文件。具体任务的模式、资料和产物以 `readWith` 返回的合约为准。
- 调用：识别用户任务并读取最窄适用playbook。 将其步骤转成实际计划，读取实际触发的依赖技能与原则。 按宿主工具执行已授权工作并复用验证证据。 以结果为中心报告实际取舍和未完成项。
- 最低产物：`selected_playbook`：具体选中的任务playbook及理由；`task_plan`：来自实际playbook的步骤和完成判据；`data_shape`：写代码前选定的现有或最简数据形状；`principles_applied`：确实读取并改变具体决策的原则及证据；`verification_evidence`：实际表面上的结果和未验证项。
- 限制：这是路由器的基础合约；选定任务后必须合并对应playbook和实际子技能能力，不得仅以repository_read宣称fix等任务能力齐全。 常规任务分别读playbooks/investigation.md、bug-fix.md、feature.md、refactoring.md或perf-issue.md；路径前缀均为pstack/skills/poteto-mode/。 直接spawn代理时必读pstack/skills/poteto-mode/worker.md；使用其专用角色时读pstack/agents/poteto-agent.md。 上游setup-pstack已从本服务删除，不提供全局模型配置；不猜模型slug，不写用户全局配置。 上游/loop、/create-skill、/automate和专用shipping等是宿主外部能力；本服务不因原文提及而承诺支持。 开PR仅用户授权交付时读取playbooks/opening-a-pr.md并增加git_write/github_write；不从原文结尾推出发布授权。

### pstack/show-me-your-work

- 输入：多阶段或无人值守运行的实际决策和证据；当前运行的transcript以及宿主真实跨厂商评审能力。
- 能力：command_execution、current_session_transcript、subagents、cross_vendor_models；执行边界：workspace_write。
- 配套必读：[pstack/skills/show-me-your-work/references/decision-log-template.tsv](../pstack/skills/show-me-your-work/references/decision-log-template.tsv)；[pstack/skills/unslop/SKILL.md](../pstack/skills/unslop/SKILL.md)；[pstack/skills/poteto-mode/SKILL.md](../pstack/skills/poteto-mode/SKILL.md)。
- 调用：建立一个规范日志，只记录决策和检查点。 每次追加前识别自己的run范围与其他run的start行。 结束前只审计自己运行的transcript和日志区间，核对证据实际存在。 由真实另一厂商模型审查，输出Attention及其模型身份。
- 最低产物：`decision_trail`：append-only TSV；每行有时间、阶段、决策、原因、证据指针和结果；`transcript_audit`：每一行与本运行真实行为及证据核对，错误仅用新行更正；`cross_vendor_review`：另一厂商模型检查trail与transcript的实际结果；`attention_flags`：指向具体行或时刻的风险、证据缺口及未验证事项。
- 限制：可选helper为pstack/skills/show-me-your-work/scripts/log.sh；不用helper也必须保持转义和公式字符保护规则。 日志默认不提交，只有review确需长期审计才提交。 无法读当前transcript或无其他厂商模型时必须明确缺口，不伪造审计者。

### pstack/statechart

- 输入：TLA+ spec、config及性质；或 Lean 4.34.1 文件、目标定理及固定项目依赖。可选 view 将状态、定理和分支改为读者语言。
- 能力：repository_read；TLA+ 和本地 Lean 分支另需 command_execution，远程图表需已有 Lean 执行授权；执行边界：workspace_write（远程写入仅在隔离 VM）。
- 配套必读：[pstack/skills/statechart/scripts/statechart.ts](../pstack/skills/statechart/scripts/statechart.ts)。
- 调用：保持完整脚本目录。TLA+ 在隔离 scratch 写模型和 config，运行 TLC，读取所有结果及未检查项，并在真实代码重放反例。Lean 先读 [run.ts](../pstack/skills/statechart/scripts/lean/run.ts) 与 [toolchain.ts](../pstack/skills/statechart/scripts/lean/toolchain.ts)，核对项目和实际二进制均为 4.34.1，在项目副本或隔离环境生成图表。
- 最低产物沿用同一组名称，按分支解释：`model` 为输入及摘要；`scope_limits` 为工具版本、模型边界或图省略项；`checker_report` 为 TLC 原始结果或 Lean 的 `report.md`、`facts.json`、公理与诊断；`statechart` 为实际生成的 Mermaid；`counterexample_paths` 为 TLA+ 反例或 Lean 未证明依赖路径，无发现须明确记录；`real_code_replay` 为 TLA+ 真实重放，Lean 注明状态反例不适用并另记独立 build、公理核验结果；`reproduction_command` 为固定版本、新输出目录及是否注入 facts 的命令记录。

Lean 的两种调用方式：

基础库单文件也可直接远程运行，无需下载程序或安装 Lean：

```json
{"name":"governance_verify_lean","arguments":{"action":"chart","source":"theorem identityProof (p : Prop) : p → p := by intro h; exact h","theorems":["identityProof"],"tactics":false}}
```

该分支使用单独的 4.34.1 快照，每次一个完整 ASCII 定理名，源码至多 12KiB，总输出至多 256KiB，无 Mathlib、Lake 或自定义 view。`action=status` 的 `chart` 字段只读配置；未准备图表快照时返回 unavailable，调用方不得把原有检查快照当成图表环境。成功执行后 `artifacts` 的文件条目携带正文、MIME 和 SHA-256，`audit.status` 为 clean 或 findings；异常不返回可当作完成证据的图表。权限沿用维护密钥及经客户端密钥校验且显式允许的 GitHub 用户，匿名与 Actions 身份不可执行。

完整项目或自定义 view 使用本地入口：

```powershell
Remove-Item Env:STATECHART_LEAN_REPLAY, Env:STATECHART_LEAN_EXTRACT_CMD -ErrorAction SilentlyContinue
$env:LEAN_SYSROOT = 'C:\tools\lean-4.34.1'
node 'C:\skills\statechart\scripts\statechart.ts' 'C:\scratch\proof-copy\Main.lean' MyNamespace.theoremName --out 'C:\scratch\new-proof-chart'
```

按实际路径替换，输出目录须新建或为空。可加 `--view FILE` 改读者措辞、`--tactics` 显示战术行。默认产生 `lemmas.mmd`、`report.md`、`facts.json`，有可提取的战术证明时另有 `proof.mmd`；term-mode 的树可能不生成或仅覆盖部分证明。view 不能隐藏目标、sorry、失败步骤、native code、自定义公理及被污染的依赖。

Lean 退出 0 表示指定定理的图表审计无发现，1 为审计发现，2 为参数、版本或内部检查错误，取消为 130/143。审计只看目标，可能忽略其他声明的编译错误，仍须独立 build 和公理核验；本地使用 `STATECHART_LEAN_REPLAY` 或 `STATECHART_LEAN_EXTRACT_CMD` 的结果必须标明来源，不作为本次真实 Lean 编译证据。远程 chart 不接受这类注入；原有远程 check 使用 4.36.0，两种固定版本不可互换，也不为画图更改项目 pin。

Lean 提取会运行元程序、初始化器及 `lake setup-file`。先将 Lake 项目复制到临时目录，避免更改原项目的 `.lake/` 和 `lake-manifest.json`。不受信任项目还须隔离执行。Windows 的 mise 自动安装不受此版本支持，需已有 Lean/Lake 或显式 `LEAN_SYSROOT`。TLA+ 仍需 Java、TLC 和 TypeScript 运行时。图片渲染按 [render.md](../pstack/skills/statechart/references/render.md) 在客户端使用 Pele，将 `<style>` 放在根 `<svg>` 内首位。仅取得远程图表源码时记录未渲染。

### pstack/swarm

- 输入：完成判据、交付物及工作切片或竞赛规则；每个worker的范围、输出位置及要验证的精确SHA和方法。
- 能力：repository_read、subagents；执行边界：workspace_write。
- 配套必读：[pstack/skills/poteto-mode/SKILL.md](../pstack/skills/poteto-mode/SKILL.md)。
- 调用：先声明完成判据、切片形状和竞赛选择规则。 给每个写作者隔离输出；给测量者精确版本和方法。 同时启动并等待终态。 缺少SHA或方法的报告最多重派一次，再缺则记gap。 按声明规则整合，不粘贴原始代理日志。
- 最低产物：`work_slices`：每个切片或竞赛arm的独立brief与范围；`worker_results`：每个worker的PASS/ISSUES/BLOCKED及要求的版本和方法；`coverage_gaps`：未覆盖切片、退赛和二次缺失结果；`consolidated_report`：按预先声明的覆盖或竞赛规则形成一份汇总。
- 限制：实际执行或测量需command_execution，git worktree需git_write。 原文cloud是宿主默认，允许因目标在用户机器上而local；可映射当前宿主代理，不要求Cursor SDK。 不能因多个worker自动声称多模型；模型差异仅在真实声明并实际可用时存在。

### pstack/tdd

- 输入：预期行为、当前bug及最小可观察复现；明确且便宜的现有本地测试入口。
- 能力：repository_read、command_execution；执行边界：workspace_write。
- 配套必读：无额外文件。
- 调用：查明bug并选择最窄现有测试入口。 先写行为测试，再运行确认失败原因正确。 做最小实现修复并重跑同一检查。 报告前后证据，无法便宜建测试时使用可执行替代。
- 最低产物：`failing_before`：改实现前新检查因预期错误失败的命令和输出；`passing_after`：最小修复后相同检查通过的命令和输出；`nearby_validation`：附近必要回归结果；`skip_reason`：测试不适合时的具体原因及最近的可执行替代复现。
- 限制：只有用户明确要TDD/失败测试/回归测试，或存在明显便宜本地入口时触发。 不为小改动搭昂贵mock和无关fixture，不把测试改成迎合错误实现。

### pstack/technical-writing

- 输入：文档受众、目的、真实事实和项目文风；具体文档、README、PR描述或提交说明。
- 能力：repository_read；执行边界：workspace_write。
- 配套必读：[pstack/skills/unslop/SKILL.md](../pstack/skills/unslop/SKILL.md)。
- 调用：先按读者目的选择文档模式。 使用真实符号和命令逐层组织信息。 应用unslop并校验事实和引用。
- 最低产物：`document_mode`：选择tutorial、how_to、reference或explanation之一；`document`：可一次读懂的具体技术文字；`verified_references`：符号、命令、路径、数量及链接均与实际版本相符。
- 限制：保留为技术交付所需写作依赖，不作为普通聊天润色主任务。 不为套规则拆成多个没有实际读者收益的新文档。

### pstack/typescript-best-practices

- 输入：实际.ts或.tsx源码及改动；现有类型、runtime schema与边界习惯。
- 能力：repository_read；执行边界：read_only。
- 配套必读：[pstack/skills/typescript-best-practices/references/patterns.md](../pstack/skills/typescript-best-practices/references/patterns.md)；[pstack/skills/principle-type-system-discipline/SKILL.md](../pstack/skills/principle-type-system-discipline/SKILL.md)；[pstack/skills/principle-boundary-discipline/SKILL.md](../pstack/skills/principle-boundary-discipline/SKILL.md)。
- 调用：先读类型和边界原则。 按当前项目真实类型访问方式检查最简单有效模型。 实现时重用已有schema与类型并运行必要typecheck。
- 最低产物：`type_contract_review`：判别联合、全函数类型、schema派生及穷尽性是否覆盖真实状态；`boundary_parse_review`：外部unknown在实际边界解析，内部不重复验证；`typecheck_evidence`：实际实现任务的类型检查命令和结果。
- 限制：真正运行检查增加command_execution；实现任务的编辑范围由上层任务授权。 不因上游偏好普遍加brand、接口、校验器或新抽象；项目具体规则优先。

### pstack/unslop

- 输入：技术解释、文档、PR或日志文字；需要保留的事实、语义和项目语气。
- 能力：宿主基本文本能力；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：按正文规则扫描文字。 只改影响表达清楚度的部分，保留事实和原始含义。
- 最低产物：`edited_text`：删去无信息的AI表达并保留事实、语气和必要不确定性。
- 限制：作为技术交付的配套叶保留，不自动拓展为通用聊天润色服务。

### pstack/why

- 输入：具体行为、符号、阈值或设计问题；目标版本及相关提交和PR记录。
- 能力：repository_read、history_read；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：查明首次引入目标及后续每次实质修改。 阅读提交、PR讨论及必要的其他原始记录。 从记录解释原因，保留作者原话的证据和推断标记。
- 最低产物：`decision_history`：引用作者在原始提交或讨论中的决策说明；`tradeoffs`：说明记录支持的约束、取舍和备选方案；`inferences`：将自己的推断与原始记录分开；`record_gaps`：明确历史记录没有回答的问题。
- 限制：

### thermos/thermo-nuclear-code-quality-review

- 输入：scope内diff及完整相关源码；实际所有权、边界、类型和调用路径。
- 能力：repository_read；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：从diff追踪结构、所有权和跨文件影响。 寻找能减少概念而非搬移复杂度的方案。 按结构退化优先报告少量高置信发现。
- 最低产物：`structural_findings`：具体结构退化及证据；`simplification_options`：能删除实际概念、分支或间接层的方案；`boundary_findings`：实际层次、抽象和类型契约问题；`maintainability_verdict`：按问题价值排序的简洁结论。
- 限制：实际验证方案时增加command_execution；不能因泛化的1k行偏好自动拆文件。 不把上游激进重构偏好置于当前仓库最小改动和任务范围之上。

### thermos/thermo-nuclear-review

- 输入：scope内新增或修改代码及其依赖；固定版本、用户意图和实际跨边界影响。
- 能力：repository_read；执行边界：read_only。
- 配套必读：无额外文件。
- 调用：独立追踪diff带来的正确性、安全、devex和feature gate影响。 把每个发现追踪到底，不用尚未查明的条件推测代替研究。 仅当存在PR且有中高发现时，审完再读讨论作交叉核验。
- 最低产物：`correctness_findings`：本次变更新引入的可证据支持的行为缺陷；`security_findings`：本次变更新引入的安全问题及完整路径；`devex_findings`：实际影响启动、配置或开发验证的回归；`discussion_crosscheck`：独立审完后与现有中高风险意见核对、去重和归属。
- 限制：运行证明时增加command_execution；PR讨论读取不需要github_write。 不把未修改历史代码问题冒充本PR引入，也不把故意且范围明确的行为变化报成bug。

### thermos/thermos

- 输入：相同scope diff及完整必要源码上下文。
- 能力：repository_read、subagents；执行边界：read_only。
- 配套必读：[thermos/agents/thermo-nuclear-review-subagent.md](../plugins/thermos/agents/thermo-nuclear-review-subagent.md)；[thermos/agents/thermo-nuclear-code-quality-review-subagent.md](../plugins/thermos/agents/thermo-nuclear-code-quality-review-subagent.md)；[thermos/skills/thermo-nuclear-review/SKILL.md](../plugins/thermos/skills/thermo-nuclear-review/SKILL.md)；[thermos/skills/thermo-nuclear-code-quality-review/SKILL.md](../plugins/thermos/skills/thermo-nuclear-code-quality-review/SKILL.md)。
- 调用：为两个角色提供相同明确scope和必要源码。 并行启动两份agent定义对应的审查。 等待终态，亲自核对证据并去重和处理分歧。
- 最低产物：`correctness_review`：独立正确性、安全及开发体验审查；`maintainability_review`：独立结构与维护性审查；`deduplicated_findings`：按根因去重后的统一优先级发现；`resolved_disagreements`：检查代码后处理的意见分歧与保留不确定性。
- 限制：执行复现条件增加command_execution。 两个角色并不等于两个厂商，不基础要求multiple_models。

## 原则按实际触发使用

以下24项是具体决策约束，不能靠堆名称完成任务。读取实际适用原文，产物principle_application应说明触发条件、改变的决策和证据。

- pstack/principle-attack-the-premise：两次以上修复依赖同一个前提却失败；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-boundary-discipline：数据跨CLI、配置、网络或外部API边界；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-build-the-lever：非平凡且可由小工具执行或证明的工作；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-encode-lessons-in-structure：重复写同一个指导或出现重复纠正；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-exhaust-the-design-space：新颖且项目无先例的交互或架构决策；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-experience-first：产品、UX或功能范围发生取舍；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-explain-the-number：准备测量或引用性能、评估和差异数字；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。 性能数字分支必读pstack/skills/benchmark-checklist/SKILL.md并按其运行；评估数字另需确认任务实际执行及跨试验有效性。
- pstack/principle-fix-root-causes：调试用户可观察缺陷；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-foundational-thinking：选核心类型、结构、实现顺序或共享状态；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-guard-the-context-window：输出、文件、阶段或并行工作接近上下文容量；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-laziness-protocol：重构、评估diff或想添加封装与抽象；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-make-operations-idempotent：设计会重试、重启或崩溃恢复的变更命令；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-migrate-callers-then-delete-legacy-apis：无外部兼容义务且可协调替换的内部API简化；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。 原文仅适用于没有外部用户兼容依赖且可协调破坏性更改的场景；不能删除仍被外部真实消费者依赖的API。
- pstack/principle-minimize-reader-load：代码有无价值转发层或隐含可变状态；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-model-the-domain：状态逻辑分支增长或形状假设跨处重复；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-never-block-on-the-human：可逆且授权明确的执行选择；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-outcome-oriented-execution：已经计划分阶段且可控的重写或迁移；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-prove-it-works：交付完成前准备宣称结果；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-redesign-from-first-principles：把一个实际新要求整合到既有设计；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-separate-before-serializing-shared-state：多个执行者可能写同一文件、key、branch或对象；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-sequence-verifiable-units：批量改动、迁移或多提交依赖工作；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-subtract-before-you-add：正在安排新增、重构或重写顺序；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-test-behavior-not-implementation：编写、修改或保留测试；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。
- pstack/principle-type-system-discipline：设计静态类型、函数签名或数据边界；当前任务范围、源码和相关证据。仅在触发条件实际出现时读取并应用；输出必须对应本次具体决策和证据，不只堆原则名。 具体运行实验或破坏变体时增加command_execution，真实并行子代理步骤增加subagents；原则本身不授予修改、发布或扩大范围的权限。 TypeScript具体实现分支读取pstack/skills/typescript-best-practices/SKILL.md及其patterns.md；不要普遍添加没有使用收益的新类型。

## 删除清单与依赖处理

| 删除id | 原因 |
|---|---|
| agent-compatibility/check-agent-compatibility | 技术上可适配，但固定四角色、动态latest扫描器和隐藏加权评分超出本服务的最小代码治理主线，按范围精简删除，不能称运行时绝对不可用。 |
| continual-learning/continual-learning | 依赖私有transcript、专用agents-memory-updater及宿主hook，属于用户工作习惯维护而非目标代码治理。 |
| create-plugin/create-plugin-scaffold | 专门创建Cursor marketplace插件且默认写用户全局Cursor目录，超出通用目标仓库治理。 |
| create-plugin/review-plugin-submission | 专门审核Cursor marketplace清单和组件发现规则，超出当前任务范围。 |
| cursor-sdk/cursor-sdk | 专门的第三方Cursor SDK集成手册；当前服务不承担其凭据、安装和agent运行环境。 |
| cursor-team-kit/thermo-nuclear-code-quality-review | 与thermos版本正文重复；保留thermos版本及其agents，避免同一审查准则两个入口。 |
| cursor-team-kit/weekly-review | 个人作者活动总结不属于目标仓库行为治理，且不能将已提交自动等同生产已交付。 |
| cursor-team-kit/what-did-i-get-done | 个人作者活动总结不属于目标仓库行为治理，且不能将已提交自动等同生产已交付。 |
| cursor-team-kit/workflow-from-chats | 挖掘当前宿主私有聊天并提炼个人偏好，不属于目标代码仓库上下文。 |
| docs-canvas/docs-canvas | 必需Cursor本机内置Canvas SDK，而且原文明确标为placeholder；不能宣称已适配通用文档展示。 |
| orchestrate/orchestrate | 要求显式/orchestrate、Cursor SDK和cloud-agent CLI状态工作流；本服务无此执行平台。 |
| pr-review-canvas/pr-review-canvas | 依赖Cursor专用Canvas技能和本机SDK定义；保留独立HTML版即可。 |
| pstack/automate-me | 挖掘当前宿主私有聊天、写个人模式技能及依赖内置create-skill，不属于目标仓库代码治理。 |
| pstack/benny/reproduce-and-fix-issues | Benny专用Slack触发、tracker、可信marker、媒体控制与Cursor Automations配置工作流，当前服务不具备其运行平台。 |
| pstack/benny/setup-benny | Benny专用Slack触发、tracker、可信marker、媒体控制与Cursor Automations配置工作流，当前服务不具备其运行平台。 |
| pstack/benny/triage-issue-reports | Benny专用Slack触发、tracker、可信marker、媒体控制与Cursor Automations配置工作流，当前服务不具备其运行平台。 |
| pstack/bro | 普通会话复述，与how/why和技术交付写作无关的独立入口可删除。 |
| pstack/ketchup | 只总结本聊天并组织等待用户事项，属于会话汇报而非目标仓库治理。 |
| pstack/ketchup-video | 依赖本聊天工件和视频渲染来作汇报，超出代码治理任务主线。 |
| pstack/make-bot-ui | 依赖Grok/Cursor routine、secret-request及Tailscale专用平台，无法由本服务承诺通用适配。 |
| pstack/poteto-help | 上游全产品导航会重新引回已删除的全局配置、教学、会话和专用宿主功能，应用本服务自己的任务入口说明替代。 |
| pstack/recall | 跨当前宿主聊天和共享记录重建个人上下文；服务只能保存调用方带来的checkpoint而不能读取其私有会话。 |
| pstack/reflect | 挖掘当前transcript并审批编辑用户技能，属于个人工作习惯维护。 |
| pstack/reframe | 术语教学和提示描述改写，超出当前代码治理主线。 |
| pstack/setup-pstack | 写用户全局Cursor模型规则；应使用当前宿主公布且指令允许的模型能力，不由远程服务改全局配置。 |
| pstack/sharpen | 仅改写提示词而不执行目标任务，可从治理任务库移除。 |
| pstack/teach | 上层教学与分段解释包装，现有how/why及技术写作合约已覆盖所需技术交付。 |
| ralph-loop/cancel-ralph | 依赖真实stop hook及.cursor/ralph运行状态，服务读取资源不能建立、驱动或取消该循环。 |
| ralph-loop/ralph-loop | 依赖真实stop hook及.cursor/ralph运行状态，服务读取资源不能建立、驱动或取消该循环。 |
| ralph-loop/ralph-loop-help | 依赖真实stop hook及.cursor/ralph运行状态，服务读取资源不能建立、驱动或取消该循环。 |
| teaching/create-learning-path | 长期学习路线与回顾不属于代码治理服务的任务主线。 |
| teaching/run-learning-retrospective | 长期学习路线与回顾不属于代码治理服务的任务主线。 |

已删除条目不进入工具目录、标准资源入口或部署包；用其完整id请求会返回移除原因。保留原文仍提到的setup-pstack、Cursor内置loop/automate和专用运行时不是本服务入口。使用当前宿主已公布的模型与工具；不写全局模型配置、不猜slug、不把同模型重试称为跨厂商审查。HTML版pr-review-canvas继续提供。

导入审计覆盖方法适配与文件身份。模型评估、Java/TLC 和浏览器交互需按具体任务另行验证。
