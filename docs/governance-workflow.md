# 用户驱动的代码治理流程

## 范围与所有权

调用方 AI 执行任务并保存 checkpoint；MCP 读取 GitHub、分发方法、给出最低流程并检查报告。可选 governance_verify_lean 在 Vercel Sandbox 的临时隔离环境执行指定 Lean 小文件，权限与启用方式见 README；不运行任意仓库命令。服务不持有客户端会话，不保存目标任务数据库。读取技能不会授权推送、合并、部署或对外发消息。

通用入口是 coordinator.mjs 和 skills.mjs；协议由 http.mjs 处理。legacy.mjs 按需提供旧两个业务工具和固定 #231 回执查询。deployment.mjs 的服务身份与 policy.json 的历史目标分离；鉴权不再依赖旧业务模块。服务 GitHub 客户端只发 GET，拒绝写请求。旧沙箱仍由手动历史 Actions 执行。

普通用户通过 GitHub OAuth 登录，客户端自动管理最长 7 天的服务令牌，且不超过 GitHub 返回的有效期；部署方只需配置一次 OAuth App。已签发令牌保留原到期时间，重新登录后才取得新有效期。登录默认仅申请公开身份及公开仓库权限。每次请求复核 GitHub 授权及当前用户列表；服务令牌绑定具体 MCP/REST resource。OAuth 请求只能使用该用户的 GitHub 授权或显式提供的读取凭据，不能借用部署方 GitHub token。服务密钥仅为受信任维护自动化兼容，Actions OIDC 仍只读；配置及路由见 [README](../README.md#构建和验证)。OAuth 使用加密状态和 Cookie，不持有目标任务或登录会话数据库，授权码的一次性兑换由 GitHub 保证。

## 方法及资源的版本

当前选取4个来源的65项技能（含24原则），567份上游文件保持原始字节和许可证。skill-library.json 管文件来源身份，skill-contracts.json 管当前服务的输入、步骤、能力、配套资料、产物和任务计划；后者及独立适配说明都参与 libraryVersion。

移除32项专用运行时、个人会话、教学或重复入口，同时移除独占资源。完整清单和逐项调用方式见 [skill-usage.md](skill-usage.md)。保留原文中的旧工具或模型引用不构成支持承诺，适配规则见 [skill-client.md](skill-client.md)。

## 任务的最低流程

1. 确认实际task和目标提交，读取仓库规范。
2. 完整读取plan.steps中每个技能及其readBefore资料。顺序指读取和启动，主方法控制实际执行阶段。
3. 形成实际源码调研。how给出source_map、runtime_flow、boundaries、gaps；why在历史动机类问题形成带出处的decision_history、tradeoffs、inferences、record_gaps。
4. 按任务执行。修改任务必须有实际基线和处理后证据；性能必须测量；验证创建/维护必须实际执行项目检查。辅助技能嵌入主方法，复用工件。
5. 逐步记录具名产物及证据引用，再用原checkpoint提交report。服务不把自报当独立运行证明。

默认govern只做目标分流；explain/investigate至少how，rationale至少why，review至少how与interrogate。fix/refactor包含对应playbook及verify-this；feature增加architect；performance增加benchmark-checklist。correct要求重复错误的历史证据、约束选择、旧错失败证明和规则执行表。

conditional列出历史动机、跨函数设计、UI/TUI、TLA+等触发条件。命中后将对应完整id传入additionalSkills，返回计划即纳入其能力、版本及产物。review、explain、investigate、rationale不能加入修改类方法。服务无法替代调用方判断源码语义触发条件，不允许默默跳过已命中的要求。

## 发现已有验证

项目也可提供 [governance.json 验收索引](project-verification.md)。verify/maintain 发现明确索引时维护既有验证；形式验证仍需对应形式化材料，不把属性测试当作证明。所有任务均可返回 plan.verification，按功能形成必跑项并绑定跨仓组合；record 的 verificationValidation 独立于方法报告检查执行/断言缺项和产品失败。

verify/maintain在目标固定提交上搜索.cursor/skills、.claude/skills、.agents/skills、.codex/skills和skills目录。行为验证识别Launch/Drive及同目录feature map；形式验证识别性质、工具和命令。没有候选才创建，有候选则维护；识别不是运行证明。

verificationPath可指定其它位置的SKILL.md。树截断、候选过多、读取失败或已有技能无法分类时返回context_required，转入调查，不能说项目没有验证。既有项目技能、每个feature文件和实际检查都需要由调用方读取及运行；executionVerified始终为false直到有真实执行证据，服务返回值本身不提升此项。

## 上下文一致性

path、history和CI在请求解析得到的提交上读取。调用方从checkpoint传expectedRevision；PR再传expectedBaseRevision，前置检查不符即409。

PR files接口本身跟随实时PR。服务读取前后比较head/base，发生漂移即409且不返回patch；跨页必须使用返回next，其中携带相同head/base。该方案检测请求边界可观察漂移，不声称GitHub实时接口具有原子快照；严格固定diff应由调用方检出head/base后运行git diff。讨论为当时读取的动态记录。

文本上下文上限、缺失patch和内容截断会明确标识；需要完整材料时使用调用方已有仓库工具。CI同时读取Actions、check runs、外部statuses，scope均为ci_only。

## 报告与续接

checkpoint绑定target、task、计划内全部skillVersions和libraryVersion，可带additionalSkills、capabilities、verificationPath、summary、findings、steps。任一目标、计划或资源版本变化，返回context_changed、previousCheckpoint、previousCoverage:unverified，不转移旧产物。

record必须带checkpoint和report；其它action附report也必须带checkpoint。每个步骤记录skill、sha256、status和outputs，每个output包含name、summary和evidence。步骤不全、blocked、摘要不符或缺少具名产物时返回report_incomplete，并列出reportValidation.missing。完整自报返回caller_reported；reportValidation.executionVerified和顶层independentlyVerified仍为false。next指向首个未完成声明的技能，完整时为null。

能力来自当前声明。未报告为unreported，缺项为capability_required；整个计划合并主技能、辅助技能和选定playbook的要求。续接省略声明保留缺项，历史可用声明仍降为unreported。状态优先级为context_changed、context_required、capability_required、report_incomplete及动作状态；细节分别在verification、execution、reportValidation中保留。

HTTP请求体限制32KiB，报告最多16个步骤、每步12个产物，每个摘要1000字符、每个产物1–4个500字符证据引用。旧summary/findings仍可保存，但不足以完成最低流程。证据引用是客户端声明，服务不检查其真实性或存在性。

## 验收范围

确定性测试覆盖保留原文身份、全部调用合约引用、最低计划、能力组合、报告缺项、版本失效、跨页PR漂移、冷启动隔离、旧接口及鉴权。构建生成两个Node24 Function并校验全部选取资源；打包产物运行同套测试。

pilot/verify-service.mjs --service可通过真实GitHub目标检查精选目录、usage、配套资源、最低计划、能力漏项、README/patch/history/CI和checkpoint续接；CI只读身份不能record。生产验收等待部署SHA与验收提交一致。接口验收不是全部技能的模型评估，TLC、浏览器或目标行为仍需实际执行。

## 历史回归

policy.json及手动governance-pilot.yml保留#231同checker候选/错误基线回执。只有runId加status进入旧lookup；普通任务不受固定案例限制。旧回执的来源验证只覆盖该固定案例，不代替任意目标的行为验证或合并后回归。
