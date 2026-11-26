# 从 PR 到可追溯治理证据

## 2026-11-26 的验收结果

[Web PR #231](https://github.com/gduf-community/ai-data-competitions-ui/pull/231) 的精确候选与基线已在治理仓的 [真实 Actions 运行 45792102292](https://github.com/proffitteoy/governance-mcp/actions/runs/45792102292) 通过配对验收。执行器提交是 `f9aa35694835d512d13a52219830295ab7ac91d2`，候选 `805ddc4a098dbc4073d81b644d481f6b7e187c78`，基线 `efaff8e0287c2a1f20ec7a130909d83ddc44c8e2`，checker `84b1a059d67ad95f31787958103af8dda11c369f`。

候选通过；基线命中 `clearDraft: storage denial must not report deletion`。基础设施错误不会归为业务断言失败。此次运行包括普通身份下的隔离预检、离线执行、每任务 CPU/内存/PID 限额和清组，再由可信宿主重新核对 GitHub 目标及 Web CI。

工件 `governance-231`：

- Artifact ID：`15103645687`，保留至 2026-12-26。
- ZIP 摘要：`sha256:b7e505b10607172598fb664cbc5ca37ec343e6215985d4295249e54de352a8fc`。
- 回执摘要：`2ca6ae373afe29959c72341327b279c0e084e74e3e9f833c05766b325b0fd442`。
- 打包后的 REST 和 MCP 已读取该真实工件，两端一致返回 `awaiting_review`、`independentlyVerified: true`、`mergeAllowed: false`。

这里的行为检查覆盖原 PR checker 对真实表单处理函数的观察，并使用受控存储替身；不代表浏览器整站验收。`independentlyVerified` 的范围是 GitHub 执行来源与配对回执，服务本身不执行 PR 代码。

## 为什么旧流程没有闭环

1. 原生产入口仅解释调用方填写的 `positive/negative` 并返回 Skill 正文，没有读取实际任务和持久执行结果的协调器。
2. 执行器在 #2、说明在 #4，主分支没有真正接入。#1 另含历史双仓证据 API，不能当作当前 #231 的证据。
3. 最近的 [失败运行](https://github.com/proffitteoy/governance-mcp/actions/runs/45784129895) 在 Bubblewrap 建立 UID 映射时被 Ubuntu AppArmor 拒绝，尚未进入候选执行。新工作流仅为一次性 Runner 的 `/usr/bin/bwrap` 安装允许 user namespace 的进程配置，保留宿主全局限制和负载的 seccomp 过滤；预检通过后才获取 Web 输入。

本整合分支吸收 #2 的执行器和 #4 的流程文档，保留已上线接口兼容性。#1 的历史快照查询未引入当前服务。旧 PR 不需要再按原顺序盲目合并；整合 PR 完成审查后再决定关闭或保留历史分支。

## 执行模型

| 步骤 | 负责者 | 可核查的产物 |
|---|---|---|
| 明确承诺 | 实现者、维护者 | 单个可观察行为、失败断言、经过审查的 checker |
| `inspect` | Vercel 协调器 | GitHub 当前 PR、head/base、文件 blob、策略版本；漂移则 `stale` |
| `start` | Vercel 协调器 | 确认已注册工作流、执行 ref 与固定 SHA 一致，再请求 Actions；返回 `queued` |
| 候选与基线 | 无凭据的隔离执行器 | 同一 checker 的正例、预期反例；无法运行则失败，不伪造通过 |
| 工件发布 | 可信 Runner 宿主 | 复读 GitHub，检查 CI，上传回执与执行来源；不持 Vercel 服务密钥 |
| `status` | Vercel 协调器 | 核对执行器 SHA、运行状态、工件摘要、回执目标，并再次读 PR；缺证据不通过 |
| 审查和合并 | 维护者 | 人工决定；回执不能触发合并或替代独立审批 |
| 合并后复查 | 后续经过审查的回归任务 | 实际 main 版本上的新结果；目前明确返回 `post_merge_unverified` |

工作流可人工触发，并在 main 上每周一 UTC 02:17（北京时间 10:17）运行。每个执行器版本串行运行。进程重启后 `status` 从 GitHub 重建状态；失败重试创建新运行，旧记录保留。工件保留 30 天，过期返回 `evidence_unavailable`。PR、基线、checker 或执行器变更需要重新审查，不自动扩大许可范围。

## 首次上线前的状态记录（历史）

在用户已登录的 [控制台](https://vercel.com/proffitteoys-projects/governance-mcp) 核实：生产 Ready，仍对应主分支 `6deb3d6`；整合分支首个 [Preview](https://vercel.com/proffitteoys-projects/governance-mcp/9ZCGX47UgwrHza5UGmJ6y8ud5UCG) 也已 Ready，对应 `f9aa356`。这证明构建部署完成，不代表新协调器已经用线上凭据跑通。

当前项目变量仅有生产的 `GOVERNANCE_KEY_SHA256`，以及限定旧 `prototype/pair-evidence` 分支的 Preview 摘要。新分支缺 Preview 鉴权配置，新协调器还缺 `GOVERNANCE_GITHUB_TOKEN`、`GOVERNANCE_RUNNER_SHA` 和适当的 `GOVERNANCE_RUNNER_REF`。连接器目前只可见 math-vault，无法通过它配置本项目。不要把密钥复制到聊天、仓库或日志中。

上线顺序：

1. 审查整合 PR。现有真实运行用 `push` 触发；`workflow_dispatch` 要求该工作流先进入默认分支，其远程派发路径尚未真实执行。
2. 在 Vercel 为目标环境配置鉴权、最小 GitHub 权限和已审查执行器 SHA/ref。读取治理私仓 Actions 工件只需要读取权限；派发还需 Actions 写权限。
3. 对目标部署执行下面的客户端，复核真实工件在部署后的 REST/MCP 上一致，再决定生产切换。生产环境目前未做此项验收。

```sh
# GOVERNANCE_KEY 由部署方安全注入；不在命令行内写值。
GOVERNANCE_ENDPOINT=https://YOUR-DEPLOYMENT/api/workflow \
  node pilot/verify-service.mjs 45792102292
```

不设置 `GOVERNANCE_ENDPOINT` 时，客户端启动本地服务。可用 `PREVIEW_OUTPUT=/path/to/output` 选择打包产物；用 `GOVERNANCE_GITHUB_TOKEN` 和 `GOVERNANCE_RUNNER_SHA` 安全配置读取身份与执行器版本。客户端不读取或执行 Web 产品代码。

## 正式生产运行

用户授权后，治理仓 #1、#2、#4、#5 和生产诊断 #6 已合并。首个 main 正式版本 `9eeff29c4017da24834875d848e5189a4bb9cd73` 已由生产健康入口确认 Ready；[正式隔离运行 45802419740](https://github.com/proffitteoy/governance-mcp/actions/runs/45802419740) 先确认生产版本，再执行候选和基线并上传真实工件。

正式流程以生产环境为准：

1. main 触发 Vercel 生产构建，构建产物固化其提交与环境。
2. 治理工作流等 `GET /api/workflow?health=1` 返回相同的生产提交，再开始执行目标。
3. 成功后触发 `production-acceptance.yml`，用 GitHub 官方 OIDC 短期身份及仓库短期读取令牌调用真实生产 REST/MCP，核对同一运行的工件，并验证该身份不能派发任务。
4. 生产结果保存在 `production-governance` 工件；失败保留在 Actions，不把部署 Ready 或隔离执行成功当作生产 API 验收成功。

此正式读取路径不需要长期 GitHub Token 或手工配置 runner SHA。保留旧服务密钥；需要由主账号通过 MCP 派发时，可单次提供 GitHub 令牌。OIDC 同时精确支持 GitHub 传统 subject 和包含账号/仓库数字 ID 的不可变 subject；两者均须通过同一签名、仓库 ID、main、工作流、生产提交及有效期校验。首次生产调用的 401 就来自旧 subject 假设，定位记录见 [生产诊断运行](https://github.com/proffitteoy/governance-mcp/actions/runs/45803719034)。

当前正式目标仍是待审查的 Web #231；Web 产品 PR 合并及合并后 main 回归是产品治理的后续阶段，不由回执自动触发。

## 首次生产 API 验收通过

2026-11-26，生产版本 `b340d48838bfb49597963fb047ff326edd2e7cc8` 的 [正式执行 45804244359](https://github.com/proffitteoy/governance-mcp/actions/runs/45804244359) 和 [生产验收 45804436397](https://github.com/proffitteoy/governance-mcp/actions/runs/45804436397) 均成功。生产工件实际记录 `transport: deployed_functions`、`restMcpMatch: true`、`actionsReadOnly: true`，生产 REST/MCP 对同一正式执行一致返回 `awaiting_review`、`positive: passed`、`negative: rejected`、`independentlyVerified: true`。无长期 GitHub 凭据被存入 Vercel。

对应行为工件 ID `15109155403`，ZIP 摘要 `sha256:b052c0c0d9fcae98fe808ac9a8b94d2cb23681fd18021d9aa4d505e739df8a3e`。生产验收 JSON 在该运行的 `production-governance` 工件中保留。当前生产版本可通过[健康入口](https://governance-mcp.vercel.app/api/workflow?health=1)查询，后续 main 发布按同一流程自动正式运行。
