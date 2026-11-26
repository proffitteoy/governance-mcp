# 用户驱动的 MCP 长期代码治理

## 执行边界

用户提供 PR 或仓库及任务，服务获取实际 GitHub 版本、分发完整方法和配套资源，并生成续接数据。调用方 AI 使用自身已获授权的工具分析、修改、复现和验证。返回技能不等于已经执行了技能；CI 元数据不等于行为验证。

公共目标可以匿名读取。私仓使用部署方或请求方已有读取凭据。所有 MCP 工具和资源均需服务鉴权，服务密钥不扩大 GitHub 权限。

## 固定资源包

[skill-library.json](../skill-library.json) 是来源与文件身份清单。pstack 使用 cursor/plugins 的 0.15.48 固定提交，其余十二个插件使用 poteto/plugins 的固定提交，具体 SHA 在清单中。94 个主技能包括原则，另有 3 份 Benny 自动化说明；自动化说明不是普通 slash skill，也不会因读取而启用。

747 份上游文件保持原始字节。构建核对 Git blob、SHA-256 和大小，读取时再次核对 SHA-256。客户端适配说明位于 [skill-client.md](skill-client.md)，与原文分开；它同样进入资源包版本。构建复制所有来源文件并保留原脚本可执行模式。

库中的脚本和 SDK/hook 程序是给调用方或专门宿主运行的资料。Vercel 请求不运行这些程序，不持有客户端会话目录或浏览器，不自动安装 SDK、创建云 agent 或设置自动化。

## 从意图到方法与证据

| 步骤 | 服务返回什么 | 调用方要完成什么 |
|---|---|---|
| 提交目标与 task | 实际 PR head/base 或仓库提交，目标说明入口，选定方法和所需能力 | 理解用户范围，阅读 AGENT.md、AGENTS.md、README、相关 docs |
| 发现方法 | 可按 query/plugin/kind 分页搜索的目录和带插件名 id | 选择与任务相符的方法，区分普通技能、原则和运行时配置 |
| 读取方法 | 完整原版 Markdown、来源、摘要、适配说明、资源目录 | 读取原文和实际引用的 playbook/模板/agent 定义 |
| 读取配套资料 | 目录分页、文件分页、完整图片、每个文件的身份 | 按 nextOffset 读完需要的长文件；执行脚本时保持目录与模式并核对摘要 |
| 读取目标证据 | 源码、diff、讨论、提交历史、Actions/check runs/statuses | 跟踪调用关系并实际复现；必要时使用客户端自己的日志和运行工具 |
| 记录与续接 | caller_reported 的 checkpoint，或版本漂移提示与旧记录 | 保存 checkpoint；复查变化涉及的行为和证据，保留未验证项 |

MCP 核心工具为 governance_workflow、governance_list_skills、governance_get_skill、governance_read_resource 和 governance_read_context。旧两个业务示例工具继续保留，但不是普通治理的准入条件。

## 路由规则

task 的 govern 默认加载 pstack/poteto-mode。仅提供仓库 URL 不说明项目已经有验证技能，不再默认进入维护。

- investigate/explain 进入 how，rationale 进入 why；review 进入 interrogate，保留“只报告，不修复”的原版限制。
- fix、feature、refactor、performance 提供 poteto-mode 及对应原版 playbook 读取调用。
- correct 提供原版重复错误纠正流程，保留历史反例、检查能失败和规则执行表要求。
- verify/maintain 在固定目标提交上检查项目技能。搜索 .cursor/skills、.claude/skills、.agents/skills、.codex/skills 和 skills 目录；通过 Launch/Drive 章节及同目录 feature map 识别行为验证候选。
- formal_verify/formal_maintain 查找含性质、工具及命令的形式验证候选；不会用行为 feature map 代替形式验证。
- verificationPath 可以直接读取其它位置的 SKILL.md 及功能地图，不依赖整仓递归树。候选命中属于静态发现，返回 executionVerified: false，仍由原版技能定位和核查实际验证方法。
- 搜索位置没有项目技能时进入 create；有验证候选时进入 maintain。树被截断、候选超过 30、读取失败或已有技能无法分类时返回 context_required 和原因，转入调查，不把搜索失败或非英语格式视为项目缺失。
- resume 沿用 checkpoint 中的任务。通用任务可读取 session-pickup playbook；不会把所有续接变成验证维护。

capabilities 仅是客户端自报的能力列表，声明保存在 checkpoint 中。首次未报告为 unreported；缺项为 capability_required；reported_available 仍不是实际运行证明。续接省略声明时按历史声明保留缺项，来源标为 checkpoint_capabilities；历史声明满足要求时仍为 unreported，不据此宣称当前可用。显式传入当前列表（包括空数组）会替换历史声明；旧 checkpoint 没有该字段时仍为 unreported。专用 SDK、Canvas、hook 与自动化运行环境在目录中保持可识别。

## 读取接口

governance_list_skills 使用 query、plugin、kind、offset、limit，返回 total、hasMore、nextOffset。同名技能有不同插件 id；不按 name 悄悄覆盖。

governance_get_skill 返回完整正文，sha256 仅标识原始正文。独立的 adapter 字段解释工具、模型、目录、权限和证据的宿主映射。

governance_read_resource 的 path 是库内路径。读取原文中的相对链接时，relativeTo 是该原文返回的文件路径；服务只解析到清单内的资源。目录分页按条目，文本分页按字符；下一页始终使用 nextOffset。每页 sha256 指向完整原始文件。图片以 base64 返回。

标准 resources/list 使用游标分页，resources/read 返回完整文本或 blob；resources/templates/list 提供 governance://library/{+path}。旧唯一名称 URI 保持可读。不会通过资源 API 暴露服务密钥、策略文件或任意文件系统路径。

governance_read_context 的 section：

- overview：目标信息、实际版本、项目说明入口与技能库发现入口。
- files：分页 PR 变更和 patch；长 patch 明确标记截断。
- discussion：分页 Conversation、Review 和行内评论，保留来源。
- history：固定提交的提交记录，可用 historyPath 过滤文件历史。
- ci：同时读取 Actions、check runs、外部 statuses，全部标为 ci_only。
- path：固定目标版本上的文本或目录；PR 可用 side: head/base。

## checkpoint 和结果

checkpoint 由调用方保存。内容包括 target、task、skillVersions、libraryVersion，可附 capabilities、verificationPath、summary 和 findings。libraryVersion 覆盖完整来源清单、文件身份、技能元数据与适配说明，任何配套文件变化均保守地要求复查。

target、任务、主 Skill 或资源包变化时返回 context_changed，旧记录位于 previousCheckpoint，旧覆盖为 unverified；不把旧报告静默转为新版本的覆盖。record 必须携带审查开始时返回的 checkpoint 和 report；其他 action 提交 report 时同样要求 checkpoint，在读取目标前拒绝缺少 checkpoint 的报告。record 最多接受 20 条简短发现，报告来源始终标为 caller_reported，不标独立通过；存在能力缺项时顶层状态仍为 capability_required。请求体上限 32 KiB。

任务数据不进入服务数据库。start 仅准备方法与上下文；status 仅查询当前状态；服务没有隐式的定期目标任务或通用自动修复循环。

## 验收

确定性测试覆盖来源字节、目录去重、相对引用、长文件和图片、原版关键步骤、创建/维护分流、缺失能力、截断发现、目标及配套资源漂移、旧接口和鉴权。构建后的两个 Function 运行同一套 REST/MCP 检查。

pilot/verify-service.mjs --service 还通过真实 GitHub 目标检查：

1. 分页发现全部 97 项条目，区分 94 个主技能和 3 份自动化说明。
2. 加载原版入口及验证维护步骤，并分别读取 HTML/Canvas 同名实现。
3. 读取相对 playbook、feature-map 示例和图片，验证摘要及标准 resources/read 一致性。
4. 读取目标真实 README、PR patch 与提交历史，携带 checkpoint 续接。
5. 对本服务仓库执行新验证入口发现；检查 CI 身份不能 record。

生产验收等待健康入口的部署提交与验收提交一致后调用真实生产 REST/MCP。验收脚本输出方法和资源身份，不将代码部署 Ready 或本地测试结果当作生产通过。十个可供模型使用的只读问题记录在 [skill-evaluations.xml](../pilot/skill-evaluations.xml)；未运行模型评估时不声称已经运行。

## 历史 #231 回归

#231 用于同 checker 的候选/错误基线及可追溯工件回归。历史 [正式执行](https://github.com/proffitteoy/governance-mcp/actions/runs/45804976298) 与 [生产核验](https://github.com/proffitteoy/governance-mcp/actions/runs/45805169894) 保留。

旧 governance-pilot.yml 仅供手动历史回归。固定提交、checker 和回执不限制普通目标，也不因读取某个上游 shipping playbook 而授权合并或部署。
