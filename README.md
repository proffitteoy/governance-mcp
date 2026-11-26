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

### 分两段验证和提交报名草稿回执

**阶段一：隔离执行器。** 由调用方准备一次性 VM 或容器，使用可信治理工具副本和已审查的 Web PR。执行器只能访问所需 checkout、锁定依赖和输出目录。不要挂载提交方 HOME、凭据文件、宿主 socket、治理仓可写目录或共享进程空间。启动执行器前准备好 PR 的 GitHub REST JSON、head/base 对象和依赖；运行 checker 时关闭网络。Linux 上可在无凭据的专用执行账户使用仓内 Bubblewrap 入口。它创建独立的挂载、PID 和网络命名空间，只读挂载指定 Git 对象库、依赖、PR JSON 与运行时，在临时文件系统生成 worktree。宿主需提供 Bubblewrap、Python、Git、Node 及标准 Debian 系统目录。

```sh
sh pilot/isolated-draft.sh /path/to/web pr.json > receipt.json
```

默认入口要求创建网络命名空间。对已验证的 Debian 布局、Linux x86-64 LP64、Python 3.13、libseccomp.so.2 和 Node 24，可显式使用下列后端：

```sh
sh pilot/isolated-draft.sh --seccomp-x86_64 /path/to/web pr.json > receipt.json
```

该模式保留宿主网络命名空间。Bubblewrap 创建独立 user、PID、IPC 和 mount 命名空间，关闭新增 user namespace，清空环境并移除能力。libseccomp 在执行程序前安装原生 ABI 的系统调用允许列表；未列入的调用默认拒绝。socket 创建、连接、传输、io_uring、ptrace、process_vm、pidfd_getfd、setns 和挂载均不在允许列表。标准输入来自 /dev/null，输出使用管道，过滤器 FD 只交给 Bubblewrap。预检检查标记文件、环境、打开的 FD、命名空间、父子进程 socket 拒绝及过滤器状态。初始化、预检或行为断言未满足时，命令失败退出。

此后端用 Web 锁定的 TypeScript 在单个 Node 测试进程内编译并加载整份原始 checker 和其真实依赖，候选和基线各用一个新进程。这样无须为 tsx 的编译子服务开放 socketpair。读入 Git 对象、依赖、PR 元数据、可信脚本和指定的系统运行文件；不挂载主目录、宿主工作区或凭据。部署时仍需可信的输入准备方、无凭据的专用执行账户及宿主资源限制。本机预检只覆盖列出的可观察条件，不构成对内核或所有候选代码的完整安全证明。

当前执行入口仅接受已审查的 #231 head、base 和 checker。两侧各有 60 秒墙钟上限，单侧 checker 的 stdout 与 stderr 合计最多 65,536 字节；每次 Bubblewrap 调用最多 240 秒、两路输出合计 16,384 字节。逐块读取，收到超额的第一个字节即中止。回执生成器作为独立 PID 命名空间的 PID 1 运行，内层超限或超时会终止该命名空间。宿主监督器负责外层超限和超时，只在成功退出后输出回执。

开放其他候选之前，调度方须能为每个任务建立独立的进程树资源组，设置并读回 CPU 配额、内存和进程数硬上限，并验证整组清理。本次 Work 环境未提供可委派的 cgroup 控制器；墙钟超时与管道字节上限仅约束各自对应的资源。合成回归：`python3 -IB pilot/test_bounded.py -v`。

候选与基线均运行候选 checker，基线须命中预期断言。执行器退出后由可信调度方收集 JSON 并登记其 SHA-256。经只读工件通道交给提交方，从可信运行记录单独取得摘要。摘要绑定传输的字节；执行结果的可信度仍取决于执行器及工件来源。工作树和清空环境变量都不能替代系统隔离。

**阶段二：可信提交方。** 只需治理工具和回执 JSON，无需 Web checkout、Node 或执行器。下面的命令从 GitHub 重新核对仓库、PR、head/base、五个文件 blob、固定 checker 和指定 Actions 运行。默认只验证并输出回执；添加 `--submit` 才向固定 Preview 提交。

```sh
python3 -I pilot/draft-pr.py 231 receipt.json --receipt-sha256 "$EXECUTOR_RECEIPT_SHA256" --run-id 45754315704 --submit
```

服务密钥 `GOVERNANCE_KEY` 和现有 Preview 身份 `VERCEL_OIDC_TOKEN` 只配置在提交方。GitHub 读取可使用独立的 `GH_TOKEN`。已有 CI 字段必须匹配真实运行；行为证据须同时满足候选通过和基线被拒。提交前后复读 PR，返回结论只适用于回执中的提交。复读与 HTTP 提交不能组成原子事务。

运行回归测试：`python3 -B pilot/test_draft_pr.py`。

### Runner 的 cgroup 能力自检

在可信调度身份下运行 `python3 -IB pilot/runner-capability.py /path/to/delegated-parent`。父目录须来自已获委派的 cgroup v2，且已为子组启用 cpu、memory、pids。工具只创建临时子组，使用半核 CPU 配额、64 MiB 内存和 8 个任务作为能力探针，逐项读回；这些值仅用于这个小型测试。受信探针先加入子组再派生一个休眠进程。只有核实两个 PID、整组终止、组变空且子目录移除成功后，命令才返回零和 `qualified: true`。其他结果均按拒绝处理。

此结果仅描述该父目录和调用身份在运行时的能力。真正的调度器仍须把每个任务在启动候选代码前置入专属组，防止候选迁出或修改上限，并落实每次任务的清理。单元测试使用普通临时文件模拟控制器响应；可执行 `python3 -IB pilot/test_runner_capability.py -v`。合成用例不能用于授予 runner 资格。

### 固定 #231 任务的 cgroup 接入

两种隔离后端都从 `pilot/isolated-draft.sh` 启动。普通调度身份需设置 `GOVERNANCE_CGROUP_PARENT` 为已委派并启用 cpu、memory、pids 的父组。每次运行创建独立子组，任务预算为一核、1 GiB 和 64 个线程/进程。它与能力探针的低负载测试预算独立。宿主监督器读回限额、验证清组能力，子进程在 exec 隔离启动器之前加入子组并确认只有自身。两侧行为测试及其后代继承同一任务限额；沙箱内不挂载 cgroup 文件系统。监督器在组外，退出时清组并删除子目录，成功后才释放与固定试点摘要一致的回执。运行环境仍须由可信调度器管理监督器的生命周期（包括宿主监督器遭 SIGKILL 或断电时的回收）。内部启动脚本只供监督器调用。缺委派时直接失败，不回退。测试：`python3 -IB pilot/test_fixed_task_group.py -v`。
