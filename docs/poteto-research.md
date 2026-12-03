# poteto 插件集与 governance-mcp 的来源、能力和接入核查（历史记录）

核查日期：2026-11-26，后续导入记录补充至 2026-11-30。当前文档导航见[文档索引](README.md)，接入及维护以对应指南为准。目标是判断这个插件集有哪些能用于“用户提供 PR/仓库、调用方 AI 执行长期代码治理”的能力，以及当时服务遗漏了什么。本文前述实现判断是 ec16263 的研究快照；本次重做后的接口、完整资源包与验收方式见 [治理流程](governance-workflow.md)。历史缺口不代表当前分支仍保留相同行为。

## 结论与前次答复的纠正

1. 原作者 fork、当前上游和本地改编版本是三份不同的材料。前次答复用上游数量概括作者仓库，来源交代不完整。
2. 可利用的内容包括任务路由、调查、设计、复现、审查、CI、验证生成与维护、会话续接、决策记录，以及带实际脚本的执行工具。只取三个方法没有覆盖这条工作链。
3. “三个 skill 不值得 MCP”不能由数量推出。本项目 README 已规定通过远程 MCP 提供统一入口，调用方 AI 执行，checkpoint 由调用方保管。应按这个契约评价接入完整性，不能替用户改成仅本地安装，也不需要借此引入数据库、后台调度或另一个模型服务。
4. 复制所有 SKILL.md 同样不等于完成接入。需要保留其配套文件、依赖、触发条件、输入输出和运行环境，并明确哪些能力只是方法分发，哪些必须在调用端实际执行。

## 来源、版本与核查范围

| 材料 | 固定版本 | 已确认事实 |
|---|---|---|
| [作者 fork](https://github.com/poteto/plugins/tree/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12) | `74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12` | GitHub 元数据标记 fork，parent/source 均为 cursor/plugins；pstack manifest 为 0.9.0。marketplace 有 13 个插件，插件目录合计 69 个 SKILL.md，pstack 占 34 个。 |
| [本项目初次导入时的上游](https://github.com/cursor/plugins/tree/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack) | `b1fbf4b60ac6813b4583ccc356850dafcf492665` | pstack manifest 为 0.15.48；主 skills 目录有 59 个 SKILL.md，另有 22 份 playbook。 |
| 2026-11-26 查询的上游 main | `b7b93c36be9bcc36a74db438e0fd385d660bc559` | 查询 main ref 后比较 tree：pstack 子树与上述固定版本完全相同，均为 `971573532de6714a4ddff8ec39b52d021ebf161a`。这一结论只覆盖 pstack 子树。 |
| 本地服务 | `ec16263` 时运行路由夹具 | 目录、资源读取、构建复制清单仍只绑定三个技能。本地技能正文已做改编，不能等同于完整原版。 |

数量口径：

- 69 是作者 fork 的文件数，不是 69 个无重复、可跨客户端直接执行的能力。存在两个同名 pr-review-canvas；thermo-nuclear-code-quality-review 在两处有相同正文。
- 59 不包含 Benny 的三个文件。Benny 文档明确：它们是 automation pack 内的直接操作说明，不注册为插件 slash skills。前次把它们与普通 skill 并列计数，缺少这个限定。
- 作者 fork 的 README 说十五种任务 playbook；树内还包含 opening-a-pr 文件。因此正文列出的任务类别与目录文件数也不能直接混用。
- 59 个上游主技能中，34 个路径也存在于作者 fork，但这 34 份正文的 Git blob 全部不同，不能按同名认定语义未变。例如旧 how/why 包含大量调查模板，新版 how 是单个只读解释代理，新版 why 已收缩为从记录取证的简短要求。

本轮获取并按 Git blob 校验了 191 个文本文件：作者 fork 的 69 个技能与 13 个插件 README，上游 pstack 的 59 个主技能与 22 个 playbook，另加 28 个 agent、hook、脚本、适配说明和 automation 文件。69 项清单逐项检查了触发条件、正文结构和依赖；对核心路由、验证、审查、控制、CI、执行脚本做了深入阅读。**获取文件不等于运行了它，也不把所有配套脚本列为已完整审计。**

原始材料及本地复现留在忽略目录：

- 来源正文缓存（本地工件：`.verification/poteto-research-20261126/sources.json`）
- 配套文件缓存（本地工件：`.verification/poteto-research-20261126/support-sources.json`）
- 逐文件来源与 Git blob（本地工件：`.verification/poteto-research-20261126/source-ledger.json`）
- 路由夹具（本地工件：`.verification/poteto-research-20261126/route-probe.mjs`）与观察结果（本地工件：`.verification/poteto-research-20261126/route-evidence.json`）

这些缓存是本地研究证据，不属于服务部署产物。远程复查可使用本文固定提交链接。

## 按完整工作链检查能复用什么

| 工作 | 实际来源和行为 | 接入时必须保留的部分 |
|---|---|---|
| 识别任务并选方法 | [poteto-mode](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/poteto-mode/SKILL.md) 按调查、修复、性能、新功能、重构、续接、交付等任务读对应 playbook。 | 完整路由正文、被选 playbook、principles 和 worker 说明；不能只有一个返回三个名字的列表。 |
| 理解代码与决策 | [how](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/how/SKILL.md) 解释实际结构；[why](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/why/SKILL.md) 从提交与 PR 讨论取设计证据；[blast-radius](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/blast-radius/SKILL.md) 要求运行那个支撑安全判断的关键事实。 | 源码、调用者、历史与讨论的可访问途径；推断与观察要分开。当前 context 工具没有独立的提交历史/日志接口，需要调用方已有工具补足。 |
| 设计与对抗审查 | architect 从调用者用法导出类型/签名；arena 比较候选并综合；interrogate 只保留实际运行证明的问题。 | 模板、隔离工作区、可用模型映射和复现命令。不能把一个模型多跑几次说成独立多厂商评审，也不能把 AI 意见当 GitHub 正式批准。 |
| 可运行的行为验证 | [verify-this](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/verify-this/SKILL.md) 要求 baseline/treatment 使用同条件；control-ui/control-cli 驱动真实界面。 | 实际应用、浏览器或终端控制面、前后证据、清理和证据保留。MCP 返回文本本身不产生这些证据。 |
| 生成和维护项目验证 | [create-verification-skill](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/create-verification-skill/SKILL.md) 生成 launch/doctor/drive/evidence/cleanup 与 feature map，并要求实际运行一次；maintain 逐 feature 读源码、做 live pass，区分地图漂移、harness 缺口和产品回归。 | 创建与维护成对提供；feature-map-example 目录；维护的前置定位条件和全部覆盖要求。 |
| 有界形式验证 | create/maintain-formal-verification-skill 记录性质、所覆盖代码、假设、边界、同步提交，并用破坏变体证明检查能失败。 | 模型与实际代码的对应关系、反例复现和工具版本；不能由模型通过推导整个产品已证明正确。 |
| 状态图与反例 | [statechart](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/statechart/SKILL.md) 不只是画图提示词；配套程序调用 TLC，读取结果，生成 Mermaid 与违规最短路径。 | 全部脚本依赖、Java/TLC 和可写的隔离输出目录。run.ts 固定 TLC 1.7.4 与 jar SHA-256；默认经 mise 安装，或使用 TLA2TOOLS/JAVA。本轮未安装、运行。 |
| CI 和 PR 状态 | team-kit fix-ci/loop-on-ci 用完整 PR checks；[watch-pr CLI](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/poteto-mode/scripts/watch-pr/cli.ts) 支持单 PR、stack、冻结队列，输出 NDJSON。 | gh CLI 或等价 API、review threads、head 状态、check rollups、查询失败和超时。仅列 Actions runs 会漏外部 CI。watch-pr 是状态观察器，不是行为证明，也不自动等于可合并。 |
| 长任务与续接 | session-pickup 读取既有执行记录并核对实际工件；show-me-your-work 记录决策及证据；recall 按主题和范围重建上下文。 | 客户端实际可访问的会话与工作区；决策 TSV 的 log.sh/模板；当前 caller-owned checkpoint 可作为接点，不能假定远程服务能读客户端聊天目录。 |
| 可执行的任务树 | [orchestrate](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/orchestrate/skills/orchestrate/SKILL.md) 带 Bun/SDK CLI、plan/state schema、handoff 协议。loop.ts 会恢复 running 任务、调度依赖已满足的 pending 任务，并在时间预算或失败时同步 checkpoint 返回。 | 这是独立执行器候选。依赖 @cursor/sdk、云 agent 身份、本地磁盘和 Git 状态；Slack 可选。与当前 Vercel 无状态方法分发契约不同，不应未经设计就塞进请求函数。 |

### 不能直接照搬的依赖与差异

- [Claude Code 适配说明](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/docs/harness/claude-code.md) 已专门列出 Task/Agent、readonly、模型名、规则路径、会话路径和 Cursor-only 功能的映射。这证明原作者也没有把“同一份 Markdown”当成跨宿主自动可运行。Codex/MCP 客户端同样需要明确工具和能力映射。
- 同名 pr-review-canvas 有两条实现：team-kit 版本用 HTML、CSS、renderer.js、template.html 和本地 HTTP；独立插件版本依赖 Cursor Canvas 内置 skill 与 SDK。应使用插件名和路径区分，不能按 name 去重后随意选一个。
- thermos README 明确说明 quality review 从 team-kit 迁移到 thermos，旧目录保留了同内容副本。不能重复接入后把它们当两份独立检查。
- docs-canvas README 明示 initial scaffold。它的存在不能作为“已成熟可用”的证据。
- continual-learning 的自动执行依赖 stop hook、时间/回合数门槛和增量会话索引；ralph-loop 依赖 response/stop hook、scratchpad 和 promise 标记。单独分发其 SKILL.md 都不会得到后台学习或持续执行能力。
- orchestrate README 与 SKILL 对个人 key/服务账号要求的文字不一致。本轮没有验证当前 SDK 身份行为，故只确认依赖，不给出“任意账号即可直接运行”的结论。
- 上游原文有自动发布、频道消息、模型选择、全局配置路径和重构偏好。迁移时全部服从用户现有授权、GitHub 账号规范、仓库规则和调用端实际工具；加载文档不新增权限。

## 当前服务的具体缺口

以下针对本地 ec16263，不等同于已经核验该提交的生产部署。

### 1. 无验证技能的仓库仍被送去维护

coordinator.mjs 的 nextSkill 只判断是否仓库目标、resume 或版本变化，未检查项目验证技能是否存在。夹具提供一个仅有 README 的仓库，实际调用 govern 的 start：

```json
{"filesPresent":["README.md"],"observedNext":{"tool":"governance_get_skill","arguments":{"name":"maintain-verification-skill","repository":"example/blank","ref":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}}
```

调用记录只有 repository、commits/main 和根目录 contents 三次读取，没有查找项目验证目录。上游 maintain 第 0 步要求无目标时指向 create；目前创建入口未提供。这个复现证明“无条件选择维护”的事实；它没有证明某个真实产品已发生行为回归。

重跑：`node .verification/poteto-research-20261126/route-probe.mjs`。夹具不联网、不运行外部目标代码；route-evidence.json 记录对应本地源文件 SHA-256。

### 2. 改编正文与“完整 Skill”没有区分

当前 maintain 保留了前面的说明，但把上游 Pass 0–6 换成五步通用治理说明，去掉了定位目标、逐 feature source wave、完整 live pass、doctor 与清理等要求。correct 也把 Fix and prove / Keep the rule table 换成了应用于目标仓库的一段说明；行为测试原则则是在原文后追加适配段。

适配有合理需求，但应保留原文及来源，并单独明确宿主映射和有意调整，不能把当前改编版本称为未改动的完整原版。

### 3. 目录、资源与构建都只认识三个主文件

workflow.mjs 用三个硬编码路径构造 catalog；getSkill 的 name enum 来源于该 catalog；resources/read 只接受这三个 skill URI；build-preview.py 只复制这三份 Markdown。没有 playbook、reference、agent、template、CSS/JS 或脚本资源的读取路径。

因此，就算只把 poteto-mode/SKILL.md 加到目录，它引用的文件仍不可由服务取得；只加列表会造成看似接入、实际缺依赖。

### 4. “读得懂”与“运行得了”的能力没有描述

当前工具没有说明选定技能所需的本地进程、浏览器、Git 历史、模型或宿主 hook 是否可用。checkpoint 绑定 Skill 文本 SHA，不包含配套 playbook、模板或脚本版本；扩展前必须决定如何绑定实际读取的内容版本，避免主文件没变但依赖变化后仍沿用旧覆盖。

## 与现有 MCP 契约一致的接入顺序

这是基于上文材料作出的迁移建议，不是已实现状态。

1. 以已经采用且已核查的 cursor/plugins pstack 0.15.48 为固定来源；保留作者 fork 的比较记录。现有服务提供完整方法、按需读取关联文件和出处，不为每个技能另建一个 MCP 服务或独立工具。
2. 补齐工作链：任务理解与选择，how/why/blast-radius，architect/interrogate，create/maintain verification，verify-this 与 control 方法，CI 修复，checkpoint/决策记录。principles 按需提供；其它辅助技能保留可发现入口，不强塞进每个任务。
3. 按实际意图和项目已有验证材料选择入口。新项目先调查可运行面及生成验证；已有验证地图才进入维护。只读审查不会自动运行修复、提交或合并 playbook。
4. catalog 使用插件命名空间；提供主文件及其实际依赖路径、固定来源与内容摘要；构建复制依赖闭包。原文和宿主适配要求分别可核查，避免再次缩写掉关键步骤。
5. 调用方 AI 使用已授权工具执行。浏览器、终端、Git、会话和模型能力缺失时返回具体缺项。orchestrate、hooks、Benny 列为需要专门运行时或集成的候选，不把它们冒充当前 Vercel 服务已具备的功能。
6. 以真实客户端调用链验收：从完整目录选技能，读一个被引用的 playbook/模板，在目标版本上完成最小任务，保存证据，再带 checkpoint 续接并检测主文件与依赖的漂移。上线后另做实际部署核验。

## 作者 fork 的 69 个技能逐项清单

“可复用”表示方法适合由已有调用方 AI 执行；“需迁移”表示必须先接好配套资料、工具或宿主语义；“专用运行时”表示包含/要求持续执行或 SDK/hook 机制；“辅助”表示特定场景有用，但不作为通用代码治理的默认步骤。所有项目仍需目标上下文与实际验证。

| 插件 / 技能 | 用途 | 判断 | 必要条件与边界 |
|---|---|---|---|
| [agent-compatibility / check-agent-compatibility](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/agent-compatibility/skills/check-agent-compatibility/SKILL.md) | 检查仓库能否被 agent 启动、修改和验证 | 需迁移 | 依赖四个 agent 正文及外部 npm 扫描器；扫描分数不等于代码正确性。 |
| [cli-for-agent / cli-for-agents](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cli-for-agent/skills/cli-for-agents/SKILL.md) | 审查或设计可非交互驱动的 CLI | 可复用 | 方法可由调用方 AI 执行；结合目标 CLI 的现有命令。 |
| [continual-learning / continual-learning](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/continual-learning/skills/continual-learning/SKILL.md) | 从新增会话提炼稳定偏好及工作区事实 | 需迁移 | 依赖 Cursor stop hook、会话目录和增量索引；不能由 MCP 读取技能自动触发。 |
| [create-plugin / create-plugin-scaffold](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/create-plugin/skills/create-plugin-scaffold/SKILL.md) | 创建 Cursor 插件目录和清单 | 辅助 | 仅适合插件开发，默认写 Cursor 专用目录；不作为普通 PR 治理默认步骤。 |
| [create-plugin / review-plugin-submission](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/create-plugin/skills/review-plugin-submission/SKILL.md) | 核查插件清单、发现路径和元数据 | 辅助 | 用于插件目标；与运行目标代码验证分开。 |
| [cursor-sdk / cursor-sdk](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-sdk/skills/cursor-sdk/SKILL.md) | 通过 Cursor SDK 创建、续接和观察 agent | 专用运行时 | 依赖 @cursor/sdk、API 身份和本地或云执行环境；静态文档不能替代运行时。 |
| [cursor-team-kit / check-compiler-errors](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/check-compiler-errors/SKILL.md) | 运行项目自身的编译和类型检查 | 可复用 | 需调用方命令执行；通过只证明这类检查。 |
| [cursor-team-kit / control-cli](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/control-cli/SKILL.md) | 驱动 CLI/TUI 并捕获终端和性能证据 | 需迁移 | 需本地进程、PTY 或 tmux；Windows 不能原样套用 POSIX 例子。 |
| [cursor-team-kit / control-ui](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/control-ui/SKILL.md) | 驱动真实 Web/Electron UI 并采集证据 | 需迁移 | 依赖实际浏览器工具和目标应用；优先目标项目已有 harness。 |
| [cursor-team-kit / deslop](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/deslop/SKILL.md) | 按现有代码风格清理多余改动 | 可复用 | 范围限制在已授权改动；不推导为大规模重构。 |
| [cursor-team-kit / fix-ci](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/fix-ci/SKILL.md) | 定位失败检查日志并做最小修复 | 需迁移 | 需要完整 PR checks 和失败日志，且写操作遵守账号分工。 |
| [cursor-team-kit / fix-merge-conflicts](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/fix-merge-conflicts/SKILL.md) | 解决冲突并重新验证 | 需迁移 | 依赖本地 Git、依赖管理器和项目检查。 |
| [cursor-team-kit / get-pr-comments](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/get-pr-comments/SKILL.md) | 读取并汇总 PR 评论 | 可复用 | 需保留普通评论、Review、行内评论和来源信息。 |
| [cursor-team-kit / loop-on-ci](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/loop-on-ci/SKILL.md) | 持续观察全部 PR checks 并修复失败 | 需迁移 | 不能只查 Actions runs；持续等待由调用端承担。 |
| [cursor-team-kit / make-pr-easy-to-review](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/make-pr-easy-to-review/SKILL.md) | 整理 PR 描述、历史和审查引导 | 需迁移 | 改写历史和推送需遵守现有授权，不能无条件运行。 |
| [cursor-team-kit / new-branch-and-pr](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/new-branch-and-pr/SKILL.md) | 完成变更后创建分支与 PR | 需迁移 | 依赖工作区及 GitHub 写权限；先核验主账号身份。 |
| [cursor-team-kit / pr-review-canvas](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/pr-review-canvas/SKILL.md) | 按审查价值组织交互式 diff | 需迁移 | 存在两个同名实现，必须保留插件命名空间并按运行环境选用。 |
| [cursor-team-kit / review-and-ship](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/review-and-ship/SKILL.md) | 检查变更、验证并准备提交及 PR | 需迁移 | 提交与 PR 不是读 Skill 即完成；需要调用方执行和当前授权。 |
| [cursor-team-kit / run-smoke-tests](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/run-smoke-tests/SKILL.md) | 运行项目 Playwright smoke tests | 需迁移 | 依赖真实应用、浏览器和项目脚本；不能假定每个仓库都有该测试。 |
| [cursor-team-kit / thermo-nuclear-code-quality-review](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md) | 严格检查维护性、结构和边界 | 可复用 | 两个目录下正文相同，应去重；其重构偏好服从用户最小改动要求。 |
| [cursor-team-kit / verify-this](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/verify-this/SKILL.md) | 用同条件 baseline/treatment 验证可证伪主张 | 需迁移 | 需要实际测量工件；VERIFIED、NOT VERIFIED、INCONCLUSIVE 都有明确条件。 |
| [cursor-team-kit / weekly-review](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/weekly-review/SKILL.md) | 按作者提交生成每周工作回顾 | 辅助 | 按用户请求取确定时间范围；不默认创建周期任务。 |
| [cursor-team-kit / what-did-i-get-done](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/what-did-i-get-done/SKILL.md) | 按时间段总结作者实际提交 | 辅助 | 活动摘要不能当作部署或行为验证证明。 |
| [cursor-team-kit / workflow-from-chats](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/cursor-team-kit/skills/workflow-from-chats/SKILL.md) | 从会话提取稳定习惯并形成工作流 | 需迁移 | 需要授权范围内的会话来源，不能让服务臆造客户端聊天记录。 |
| [docs-canvas / docs-canvas](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/docs-canvas/skills/docs-canvas/SKILL.md) | 将文档组织成可导航 Canvas | 辅助 | README 明示 initial scaffold；依赖 Cursor Canvas SDK，不宣称可直接用于任意 MCP 客户端。 |
| [orchestrate / orchestrate](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/orchestrate/skills/orchestrate/SKILL.md) | 树形 planner/worker/verifier 调度和交接 | 专用运行时 | 真实脚本含恢复及磁盘/Git 状态；依赖 Bun、Cursor SDK 和身份，Slack 可选。 |
| [pr-review-canvas / pr-review-canvas](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pr-review-canvas/skills/pr-review-canvas/SKILL.md) | 按审查价值组织交互式 diff | 需迁移 | 存在两个同名实现，必须保留插件命名空间并按运行环境选用。 |
| [pstack / architect](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/architect/SKILL.md) | 根据调用者用法设计类型和接口 | 需迁移 | 依赖 how/why、arena 及配套 runner/rationale 模板；模型和 agent 字段需适配。 |
| [pstack / arena](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/arena/SKILL.md) | 同一任务多候选、交叉评审和综合验证 | 需迁移 | 需要隔离输出和多个可用模型；同模型重试不能冒称跨厂商审查。 |
| [pstack / automate-me](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/automate-me/SKILL.md) | 从真实会话提炼个人工作模式 | 需迁移 | 依赖会话证据和可编辑的技能目录；不等于启用后台自动化。 |
| [pstack / figure-it-out](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/figure-it-out/SKILL.md) | 为未被已有 playbook 覆盖的任务构造方法 | 需迁移 | 依赖其它工作流与模板；保留完成标准和可验证步骤。 |
| [pstack / how](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/how/SKILL.md) | 解释架构、所有者和运行流程 | 可复用 | 需读取目标实际源码；不同版本正文差异很大，不混用模板。 |
| [pstack / interrogate](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/interrogate/SKILL.md) | 对抗性审查并复现问题 | 需迁移 | 需要 review agents 和真实复现；新版明确只报告、不开修复。 |
| [pstack / poteto-mode](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/poteto-mode/SKILL.md) | 根据用户任务选择并编排完整工作流 | 需迁移 | 核心入口；需连同 playbooks、principles、worker 说明及 team-kit 依赖提供。 |
| [pstack / principle-boundary-discipline](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-boundary-discipline/SKILL.md) | 在外部边界集中校验 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-build-the-lever](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-build-the-lever/SKILL.md) | 产出可重跑的工具或检查 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-encode-lessons-in-structure](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-encode-lessons-in-structure/SKILL.md) | 将重复教训固化为检查或结构 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-exhaust-the-design-space](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-exhaust-the-design-space/SKILL.md) | 通过多个可比较方案决定设计 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-experience-first](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-experience-first/SKILL.md) | 根据用户体验取舍范围 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-fix-root-causes](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-fix-root-causes/SKILL.md) | 从复现追到根因 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-foundational-thinking](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-foundational-thinking/SKILL.md) | 先确定数据形状、所有权和共享状态 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-guard-the-context-window](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-guard-the-context-window/SKILL.md) | 控制上下文和大型材料读取 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-laziness-protocol](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-laziness-protocol/SKILL.md) | 减少代码和不必要的抽象 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-make-operations-idempotent](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-make-operations-idempotent/SKILL.md) | 保证重试和中断后的幂等性 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-migrate-callers-then-delete-legacy-apis](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) | 迁移调用者并删除旧内部接口 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-minimize-reader-load](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-minimize-reader-load/SKILL.md) | 降低读代码需要跟踪的状态和层次 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-never-block-on-the-human](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-never-block-on-the-human/SKILL.md) | 在已有授权内完成可逆工作 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-outcome-oriented-execution](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-outcome-oriented-execution/SKILL.md) | 按最终目标组织迁移 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-prove-it-works](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-prove-it-works/SKILL.md) | 用实际工件和行为核验结果 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-redesign-from-first-principles](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-redesign-from-first-principles/SKILL.md) | 从约束重新检视现有设计 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-separate-before-serializing-shared-state](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md) | 先消除不必要的共享写入 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-sequence-verifiable-units](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-sequence-verifiable-units/SKILL.md) | 把变更分成逐个可验证单元 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-subtract-before-you-add](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-subtract-before-you-add/SKILL.md) | 先删除失效和重复内容 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / principle-type-system-discipline](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/principle-type-system-discipline/SKILL.md) | 用类型表达领域约束 | 可复用 | 作为按需加载的方法约束；服从任务授权、仓库规范和当前工具能力。 |
| [pstack / reflect](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/reflect/SKILL.md) | 从本次执行提炼可落入现有技能的改进 | 需迁移 | 依赖当前工作区会话和 reviewer/synthesizer 模板；不跨项目挖私有会话。 |
| [pstack / setup-pstack](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/setup-pstack/SKILL.md) | 按角色配置可用模型和推理预算 | 需迁移 | 原文写 ~/.cursor/rules/pstack-models.mdc，不能从远程服务擅自写客户端目录。 |
| [pstack / show-me-your-work](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/show-me-your-work/SKILL.md) | 保存每个决策的理由、证据和结果 | 需迁移 | 需配套 log.sh 和 TSV 模板；记录由调用端保存。 |
| [pstack / tdd](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/tdd/SKILL.md) | 在低成本复现场景先失败再修复 | 可复用 | 非所有变更强制写测试；正文明确便宜且清楚的测试入口条件。 |
| [pstack / typescript-best-practices](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/typescript-best-practices/SKILL.md) | 以具体 TypeScript 模式约束类型设计 | 可复用 | 需连同 references/patterns.md 提供；不覆盖当前仓库语言及规范。 |
| [pstack / unslop](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/unslop/SKILL.md) | 清理写作中的空话和不清楚表达 | 可复用 | 风格指导；不能取代事实核查，也不应覆盖用户的中文表达要求。 |
| [pstack / why](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack/skills/why/SKILL.md) | 从提交、PR 和讨论解释设计决策 | 可复用 | 要保留证据与推断的区别；缺历史读取能力时明确证据不足。 |
| [ralph-loop / cancel-ralph](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/ralph-loop/skills/cancel-ralph/SKILL.md) | 取消宿主上的 Ralph 循环 | 专用运行时 | 操作本地状态目录；需确认宿主和目标，不执行通用递归删除示例。 |
| [ralph-loop / ralph-loop-help](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/ralph-loop/skills/ralph-loop-help/SKILL.md) | 解释迭代机制、完成条件和停止方式 | 辅助 | 文档说明不代表循环已安装或启用。 |
| [ralph-loop / ralph-loop](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/ralph-loop/skills/ralph-loop/SKILL.md) | 通过 stop/response hooks 驱动重复迭代 | 专用运行时 | 循环依赖宿主 hooks、scratchpad 和完成标记；MCP resource 本身不会循环。 |
| [teaching / create-learning-path](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/teaching/skills/create-learning-path/SKILL.md) | 制定学习目标与练习路线 | 辅助 | 属于学习辅助，不默认纳入代码治理。 |
| [teaching / run-learning-retrospective](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/teaching/skills/run-learning-retrospective/SKILL.md) | 根据学习成果调整后续练习 | 辅助 | 属于学习辅助；与工程行为验证分开。 |
| [thermos / thermo-nuclear-code-quality-review](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/thermos/skills/thermo-nuclear-code-quality-review/SKILL.md) | 严格检查维护性、结构和边界 | 可复用 | 两个目录下正文相同，应去重；其重构偏好服从用户最小改动要求。 |
| [thermos / thermo-nuclear-review](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/thermos/skills/thermo-nuclear-review/SKILL.md) | 对 diff 做正确性、安全及功能回归审查 | 可复用 | 跟踪真实调用链，仅报告本次改动引入的问题，不能靠风险猜测。 |
| [thermos / thermos](https://github.com/poteto/plugins/blob/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/thermos/skills/thermos/SKILL.md) | 合并正确性/安全和维护性两个审查结果 | 需迁移 | 依赖两套 agent 定义；多 agent 结果仍需证据核查和去重。 |

## 上游 pstack 相比作者 fork 新增的 25 个主技能

这 25 个路径仅存在于此次固定上游版本。不是把它们算进作者 fork，也不意味着其他 34 个同名技能没有修改。

| 技能 | 对治理的用途和接入判断 |
|---|---|
| benchmark-checklist | 对计时、限速因素、错误和有效工作量、生产配置、重复测量与端到端相关性逐项取证；与 perf/hillclimb 配套。 |
| blast-radius | 查跨边界影响，并运行支撑安全结论的关键事实；需要真实目标依赖。 |
| bro | 将上一条消息改为普通语言；属于表达辅助。 |
| correct | 从真实重复错误出发，在结构、类型、lint、测试层固化修正；要保留历史反例和执行检查。 |
| create-formal-verification-skill | 为具体高风险性质选择工具、记录代码对应关系、边界和破坏变体。 |
| create-verification-skill | 根据目标代码生成能实际运行的验证技能与 feature map；不是通用模板返回即交付。 |
| in-your-own-words | 复述目标以对齐意图；服从用户当前沟通要求。 |
| ketchup-video | 以带字幕的短视频汇报；需要媒体生成环境，不是默认代码治理步骤。 |
| ketchup | 汇总本次变化和等待用户决定的事项；依赖真实会话和工作状态。 |
| maintain-formal-verification-skill | 比较同步提交后的代码变化，更新验证并区分漂移与真实 bug。 |
| maintain-verification-skill | 维护已有项目验证技能；无验证目标时先进入 create。 |
| make-bot-ui | 为外部 bot/webhook 构建页面；依赖特定 bot、网络和密钥，单列集成。 |
| no-comments | 以 comment-sicko 读取注释和隐含约束；需要对应 agent，不能推导为无条件删除所有注释。 |
| poteto-help | 指引技能和 playbook 的选择；需 references/prompting、recipes。 |
| principle-attack-the-premise | 多次同前提修复失败后直接验证该前提。 |
| principle-explain-the-number | 信任性能与测量数字前确认限制因素和实际工作。 |
| principle-model-the-domain | 用清晰的数据或状态模型表达领域约束。 |
| principle-test-behavior-not-implementation | 检查测试是否捕捉行为破坏并容忍实现变化。 |
| recall | 在授权范围内按主题恢复会话及共享记录；不能假定远程服务读得到客户端会话。 |
| reframe | 从真实需求和已核查的项目寻找更准确的问题术语；需要外部资料。 |
| sharpen | 改写任务提示词而不执行原任务；不能当作治理执行入口。 |
| statechart | 真实 TLC 执行和反例/状态图产物；需要配套程序、Java/TLC。 |
| swarm | 分配不同工作切片，收齐证据再汇总；与 arena 的“同任务多候选”目的不同。 |
| teach | 结合 how/why 解释代码和决策，偏学习交付。 |
| technical-writing | 技术文档结构与语言要求；在现有仓库风格和中文要求内使用。 |

## 研究阶段的验证与未完成事项

- 已验证：上述 191 份缓存的原始 UTF-8 内容与对应 Git blob 一致；目录数、manifest 版本及 pstack 子树身份可核查；本地新仓库路由结果已执行复现。
- 已完成：来源、用途、依赖和接入判断的报告；当前实现与原版正文的差异核查。
- 未完成：新增能力的服务接入、Codex/MCP 宿主适配、配套脚本的完整运行测试，以及扩展后的生产验收。本轮没有安装 npm 扫描器、Java/TLC、Bun、Cursor SDK，没有启动云 agent、hook、自动化或对外发消息。
- 研究阶段仅新增本报告及忽略目录中的研究材料，没有修改服务实现或进行 GitHub 写操作。后续接入实现属于本次重做，状态以治理流程及实际验收结果为准。

## 2026-11-30：吸收 Lean statechart

[cursor/plugins PR #1366](https://github.com/cursor/plugins/pull/1366) 已于 2026-11-29 合并。本次将所选 pstack 资源固定到 PR head `913efebac5e15f9dfb53407b24473275efa72d26`（0.15.49）；与旧 pin 比较，pstack 的差异均来自该 PR。更新 9 份已有文件，新增 88 份 Lean 提取器、编译管线、测试与语料，完整资源包共 655 份，仍为 65 项技能。没有恢复已删除的 poteto-help，也未导入重复的 Claude Code harness。所有导入文件核对 Git blob，继续保留上游原始字节与 MIT 许可证。

采用其定理依赖图、证明树、未证明路径和公理审计，补齐本服务的搜索词、双分支输入和产物合约、形式验证任务的条件提示及客户端示例。保留现有报告产物名称，按 TLA+/Lean 分支说明含义；Lean 的状态反例重放注明不适用，另记独立构建和公理检查。实际调用见[技能指南](skill-usage.md#pstackstatechart)。

上游只支持 Lean 4.34.1；现有 Sandbox 检查为 4.36.0，两者分别固定，不为画图降级项目。Lean 提取会运行项目代码及初始化器，使用项目副本或隔离环境。源码中存在 `STATECHART_LEAN_REPLAY` 和 `STATECHART_LEAN_EXTRACT_CMD` 注入入口，真实编译须清除；回放事实和自定义提取结果必须标明来源。上游允许忽略无关声明的错误，审计通过只针对目标定理，不能代替完整 build、公理核验或独立证明认证。

本地验证：

- 变更前服务测试 78 项通过，变更后 79 项通过；新增用例检查 Lean 资源可读、调用合约和版本边界，现有发现测试增加中文证明树、英文依赖图和 TLC 查询。
- 上游 Lean 依赖、公理一致性、证明块与 view 测试 26 项通过；适用于原生 Windows 的 CLI 子集 13 项通过，包含全部 10 组语料回放、参数拒绝、AbortSignal 和 view 隐藏 sorry 的拒绝检查。回放通过不表示本次运行了 Lean 提取器。
- 离线构建校验 2077 个文件、3 个 Node Function；设置 `PREVIEW_OUTPUT` 后服务套件仍为 79 项通过，`git diff --check` 通过。打包校验覆盖新增资源的摘要与完整目录。
- 完整上游套件在 Windows 尝试后未通过：POSIX/shebang 调用出现 `spawn EFTYPE`，信号测试超时后中止。本次没有安装渲染测试依赖，没有完成 POSIX、真实 Lean 4.34.1 提取或 Pele 渲染验收。没有部署，也没有 GitHub 写操作；读取 PR 使用主账号 `proffitteoy` 的连接。

原始日志和导入前备份位于 Git 忽略目录 `.verification/statechart-lean-20261130/`，不随 checkout 分发。以上仅为本次本地接入记录，不更新本文件此前的历史研究结论。

PR 在最新 main `063414c` 的隔离工作树重新验证，保留主分支后续的 OAuth、私仓访问和自有文档资源改动：服务测试 82 项通过，离线构建校验 2098 个文件。CI 增加不依赖 Lean 安装及渲染依赖的管线和 CLI 测试，在 Linux 运行完整 CLI 用例；真实 Lean 4.34.1 提取和 Pele 渲染仍不在本次验收范围内。

### 远程 MCP 执行接入

后续补齐 `governance_verify_lean action=chart`，已不止分发技能原文。Functions 选择独立 4.34.1 快照，上传按摘要核对的固定管线，由降权 supervisor 在断网 VM 中执行，再返回依赖图、可用时的证明树、审计报告和 facts。调用方无需本地 Lean 或命令能力；TLA+、完整项目依赖和自定义 view 仍使用本地路径。

预编译提取器解决受限环境反复编译的内存开销；原生链接保留解释器符号，源摘要绑定快照，资源限制和 VM 收尾分别检查。八类真实 MCP/Sandbox 用例及匿名拒绝已通过，具体证据范围、资源界限和未覆盖项见[远程验收记录](formal-verification-feasibility.md#结论)。这些运行取代上一段“未做真实提取”的早期接入状态，仍未验证独立内核重放或 Pele 渲染。

实际 Vercel 预览还通过正常证明、sorry 和匿名拒绝三项检查，证明 Functions 到 Sandbox 的远程调用已接通。临时测试身份和保护绕过已撤销，调试快照已清理；仅保留通过验收的图表快照，当时仅配置于该 PR 预览分支；本记录未验证后续生产设置。
