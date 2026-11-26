# governance-mcp

调用方的 AI 阅读代码、选定业务承诺，在自己的隔离环境验证并决定下一轮。Vercel 两个无状态 Node Functions 共用经修改的 pstack 方法与同一判定函数。仓库不包含竞赛平台源码。

## pstack 二开边界

实际 clone `https://github.com/cursor/plugins.git`，检出 `b1fbf4b60ac6813b4583ccc356850dafcf492665`（pstack 0.15.48）。[原样导入提交](https://github.com/proffitteoy/governance-mcp/commit/db23f0fe122665973fc7672a3a1f63a879424574) 保留同路径的 pstack/LICENSE 与三个 SKILL.md；四个文件的 Git blob 均与 clone 相同。后续修改限定 /correct、行为测试原则和验证维护三个方法，并由两个入口返回其正文。原许可证为 MIT，版权归 Lauren Tan。可用 `git diff db23f0fe122665973fc7672a3a1f63a879424574 HEAD -- pstack` 逐项比较。其他上游插件、自动化和执行工具均未接入。

## 从真实上下文到回传

1. 在调用方有权读取的 Web 仓库检出 `efaff8e0287c2a1f20ec7a130909d83ddc44c8e2`。阅读 [格式化入口](https://github.com/gduf-community/ai-data-competitions-ui/blob/efaff8e0287c2a1f20ec7a130909d83ddc44c8e2/src/lib/competition-date.ts) 和 [竞赛卡片](https://github.com/gduf-community/ai-data-competitions-ui/blob/efaff8e0287c2a1f20ec7a130909d83ddc44c8e2/src/components/competitions/competition-card.tsx)。本试点用 React 服务端渲染真实卡片，读取“报名时间”标签相邻字段；装饰组件和导航使用测试替身。
2. AI 根据源码与展示要求选择承诺和操作。向 `POST /api/workflow` 发送以下 JSON，或初始化 MCP `/api/mcp` 后以相同参数调用工具 `registration_workflow`。返回方法、计划与下一步；没有证据时状态为 unverified。

```json
{
  "target": {
    "revision": "efaff8e0287c2a1f20ec7a130909d83ddc44c8e2",
    "entry": "bf45544bc59948675b078f9b9ffedc35c4b824e5",
    "consumer": "6f1bd9318b08c417a0f99edcc0d80b48f6b22185",
    "check": "f512f04edaea550b3175e49921535fd3d2c22e3d"
  },
  "commitment": "structured_dates_then_legacy_label_then_pending",
  "operation": "registration-window/v2"
}
```

3. 在无密钥、无网络的调用方隔离执行器中用 Node 24+ 运行 `node pilot.mjs /path/to/reviewed/web > receipt.json`。执行器须能从 Web 工作目录解析 TypeScript 5.9.3、React 与 React DOM 19.3.1。程序校验两个文件和检查器的 blob，编译真实 TSX 卡片并以真实格式化函数生成静态 HTML。三种受控输入涵盖有开始时间且同时有旧文案、仅旧文案、无时间。在内存中修改真实卡片表达式，将旧文案错误置顶。同一检查应拒绝变体；以修改后源码的实际 blob 查询并回传旧证据，应得到 unverified。保留退出码和输出；缺执行条件时维持 unverified。
4. 在请求中增加 `evidence`，值是 receipt.json 的对象。成功标作 caller_reported_pass；反例漏检或行为错误进入调查并重跑。服务密钥只在向接口发请求的进程中使用。对新版本、新入口、消费者或验证器，旧报告失效。登记历史错误类别前需两次独立出处；本试点仅证明优先级回归可被捕获，未证实历史上已重复发生。
5. 本地复验：从此仓根目录运行 `PILOT_RECEIPT=receipt.json node --test *.test.mjs`。不提供回执时 HTTP 用例使用合成回执，只验协议。原有 `competition.mjs` 和 `verify.py` 分别作为历史双仓证据和合成回归入口保留。

## 部署边界

两个入口都要求独立、随机服务密钥的 Bearer 头。服务配置只存其 SHA-256 十六进制摘要 `GOVERNANCE_KEY_SHA256`；可选 `GOVERNANCE_ALLOWED_ORIGIN` 指定可信浏览器源。首版单项目单密钥，无状态，无模型调用、仓库执行、账单资源或网页。MCP 使用 Streamable HTTP JSON 响应、协议版本 2025-06-18。部署前需由目标账户确认私仓接入资格、项目用途与零新增费用；此分支未部署。[Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js) · [MCP 传输](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) · [软件工程中的行为测试](https://abseil.io/resources/swe-book/html/ch12.html)

## 历史双仓证据（2026-11-26）

- 历史通过：API `5d1e10ae707f2c5ed1a1ea34e4d929fe7893f736`，Web `284b1841358febfb5844b56a3bf5e618bd1eb911`，检查 `9f3bddbbbb781fdb77b2e3b2de25ba8b1299023f`。核对作业中两个 checkout 输出及集成步骤结论。[作业](https://github.com/gduf-community/competition-Q-A-website/actions/runs/44249712796/job/134617342548) · [检查定义](https://github.com/gduf-community/competition-Q-A-website/blob/5d1e10ae707f2c5ed1a1ea34e4d929fe7893f736/.github/workflows/ci.yml)
- 当前目标未覆盖：此处记录历史 main 快照。按 API head_sha 查询返回零次运行；成功的 Web checks 的检查文件 blob 为 `19a0d15adbbc84e28dbf6fabfe7a86b17cbba4f3`，仅作 Web 证据。此状态表示已审查证据范围。[API 查询](https://api.github.com/repos/gduf-community/competition-Q-A-website/actions/runs?head_sha=858154284308382639313559c534889f684c068b) · [Web 运行](https://github.com/gduf-community/ai-data-competitions-ui/actions/runs/45224435416) · [Web 定义](https://github.com/gduf-community/ai-data-competitions-ui/blob/efaff8e0287c2a1f20ec7a130909d83ddc44c8e2/.github/workflows/ci.yml)
- 最近一次 API PR 检查整体失败，Production build 失败，PostgreSQL regression 成功。两个 job 的结论分别归属各自检查。[运行](https://github.com/gduf-community/competition-Q-A-website/actions/runs/45212047843)


## 离线预览构建

从仓库根目录运行。构建器使用 Python 标准库，在新目录中生成 Vercel Build Output API v3 产物，逐文件校验内容，静态目录为空。两个函数各自带有运行模块、三份 Skill 和 pstack/LICENSE。可在未来经授权的预览中使用这一预构建产物；普通 Git 自动构建不属于这项验收。

```sh
tmp=$(mktemp -d)
python3 build-preview.py "$tmp/output"
PREVIEW_OUTPUT="$tmp/output" node --test workflow.test.mjs
```

有可运行的真实 Web 检出时，先执行 `node pilot.mjs /path/to/web > "$tmp/receipt.json"`，再执行 `PILOT_RECEIPT="$tmp/receipt.json" PREVIEW_OUTPUT="$tmp/output" node --test *.test.mjs`。这会通过打包后的 REST 与 MCP 回传真实卡片结果。默认构建路径为 .vercel/output；构建器要求输出目录尚不存在。[Build Output API v3](https://vercel.com/docs/build-output-api/v3/primitives)

## 真实 PR 行为验证：报名草稿（Web #19）

第二个显式许可的 operation 是 `application-draft-clear/v1`，commitment 为
`draft_removal_feedback_matches_storage_outcome`。发送给同一个 `POST /api/workflow`，
或通过 MCP 调用 `application_draft_clear_workflow`；两个入口使用同一判定。
原 `registration_workflow` 保持不变。

调用方在有授权的 GitHub 与隔离环境中取得 PR 的实际 head/base，检查三份文件，
用同一份候选测试分别运行候选代码和基线代码。判断用户点击清除、或恢复时遇到坏草稿，
在存储删除成功和失败时看到的反馈。只有基线触发预期的行为断言失败时，才将其记
作 `negative: "rejected"`；安装失败、缺依赖或其他运行错误不算。服务端不获取或执行代码。

`target` 包含 `repository`（固定为 `gduf-community/ai-data-competitions-ui`）、
正整数 `pullRequest`、`revision` 和 `baseRevision`，以及 head 的
`app`、`storage`、`check` 和 base 的 `baseApp`、`baseStorage`。
提交与 Git blob 均用完整 40 位小写 SHA。文件路径依次对应
`src/components/competitions/application-form.tsx`、`src/lib/safe-storage.ts`、
`tests/form-models.test.ts`。请求不含源码或运行命令。

首轮不带 `evidence` 时返回 `unverified`。回执带同一个 `operation` 和 `target`，
及 `positive`（`passed` / `failed` / `unverified`）和
`negative`（`rejected` / `accepted` / `unverified`）。
可附 `ci: {runId, headSha, conclusion}`；数字 ID 与 head SHA 以调用方读到的实际
运行记录为准，pending 的结论写 `null`，不得把合并检查或其他提交的记录写成 PR head。
缺行为证据不能靠 CI 绿灯补足，任一目标身份变更须重新运行。
候选通过且基线被拒仅表示 `caller_reported_pass`，不表示服务已独立核实 GitHub、运行记录或行为。

### 复现报名草稿 PR 的行为回执

1. 读取本仓约定的平台 PR（GitHub REST `GET /repos/gduf-community/ai-data-competitions-ui/pulls/<number>`），保存原始 JSON 到本地 `pr.json`。检出并审查响应给出的 head 和 base；在调用方安装同一 lockfile 的依赖。
2. 在不放入服务密钥、最好禁止联网的独立环境运行 `python3 pilot/application-draft-receipt.py /path/to/reviewed/web pr.json > receipt.json`。检查器只接受来自该 Web 仓的同仓 PR；用两份隔离的 worktree 执行同一份候选测试。基线的预期失败不计作运行基础设施错误。
3. 由单独的调用进程把同一 JSON 发送给 REST 或 MCP 工具。先去掉 `evidence` 检查无回执状态，再提交完整回执；如已查到实际 PR CI，可另附匹配的 run ID、head SHA 和结论。最终再读一次 GitHub 的 head：如果已更新，不继续沿用旧回执。服务端不自行查 GitHub，旧回执和新目标相对比不匹配时才拒绝沿用。

### 调用方一键验证报名草稿 PR

在隔离的调用方环境准备 Web clone、目标 head/base 对象以及从相同锁文件安装的依赖。先审查候选 checker，固定其 Git blob。以下命令默认只输出本地 JSON，实时读取 GitHub 两次；无需服务凭据。

```sh
python3 pilot/draft-pr.py 231 /path/to/web --checker 84b1a059d67ad95f31787958103af8dda11c369f --run-id 45754315704
```

可省略 `--run-id`。提供时要求 GitHub 的 pull_request 运行同时匹配仓库、PR、head 和 base。私有读取使用调用方已有的 `GH_TOKEN`。向可信 Preview 提交时，在调用进程提供 `GOVERNANCE_KEY` 并加 `--submit https://governance-p6lmuftv4-proffitteoys-projects.vercel.app/api/workflow`。凭据只用于对应的 HTTPS 请求，HTTP 重定向被拒绝。回执生成子进程使用独立环境，测试进程由已有生成器再次清理环境。使用隔离执行器运行已审查代码；环境变量清理本身不提供操作系统隔离。提交地址固定为已验收 Preview。若当前环境有已授权 VERCEL_OIDC_TOKEN，只随治理请求发送。服务回复须匹配完整目标、操作和承诺。提交前后均复读 PR；这些请求无法组成原子事务，调用方须按回执中的 revision 使用结果。

运行调用方受控测试：`python3 -B pilot/test_draft_pr.py`。
