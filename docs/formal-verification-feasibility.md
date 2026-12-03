# 远程形式化验证环境可行性调研（历史记录）

调研与实现日期：2026-11-28，图表记录补充于 2026-11-30（Asia/Shanghai）。本文保留当时的实验、预览和备选方案，后续规划不等于已实现能力；当前配置、路径和发布步骤以[部署文档](deployment.md)为准。

依据为当时的代码、官方文档、本地实验及 Vercel 预览。首次实现完成了五项真实 MCP 云端验收。本记录区分预览验收与生产发布，不升级付费方案。

## 结论

技术上可行，适合给现有 MCP 增加由调用方主动使用的远程验证工具。调用方负责理解代码、选择性质、编写模型或证明、解释反例和迭代；服务提供固定工具链、隔离执行和可追溯结果。

用户已明确要求**完全使用 Vercel**，并希望优先使用免费资源。因此当前方案以 **Lean 优先、Vercel 内部执行**为准，排除另租 VPS、常开电脑、E2B 和 Daytona。TLC/Z3 是后续按项目需要选择的工具，不是接入 Lean 的前置步骤。

主要工作在 Lean 打包、执行隔离、声明与公理判定、资源限制和结果绑定。短检查可以同步返回，不必先增加任务队列或数据库。暂不需要多后端抽象、模型编排平台或新的 MCP 服务。

当前实现为 **Vercel Functions + Vercel Sandbox + Lean 4.36.0**，入口为 `governance_verify_lean`。源码位于 [lean.mjs](../src/lean.mjs) 和 [pilot/lean-check.py](../pilot/lean-check.py)，接入与调用示例见 [README](../README.md#lean-远程检查)，当前准备步骤见[部署文档](deployment.md#lean-执行环境)。原生 Functions 大包路径仅保留为下文的测量记录，首版不依赖 Large Functions Beta。

2026-11-30 增加同一入口的 `action=chart`：独立 Lean 4.34.1 快照提供预编译的固定上游提取器，隔离 VM 内运行 [图表入口](../pilot/lean-chart.mjs) 和已核对摘要的 TypeScript 管线，返回具名 Mermaid、报告、facts 及各文件 SHA-256。默认 `action=check` 仍为 4.36.0。图表每次限定一个完整定理名和 12KiB 基础库源码，无 Mathlib、Lake 或自定义 view；审计只覆盖目标，不能代替完整 build。

真实云运行发现直接解释编译提取器会超过受限内存，故移至 2 vCPU 的一次性快照准备阶段原生编译，并核对原文摘要；每次执行仍为断网、1 vCPU、45 秒上限的临时 VM。Node 堆限制 256MB，supervisor 轮询该隔离用户及子进程的驻留内存，超过 1536MB 中止，VM 硬内存为 2GB。未采用虚拟地址总量限制，因为它会阻止 Lean 线程初始化。25 秒执行期限、20 秒 CPU、256KiB 总输出上限及执行后停止 VM 共同约束图表动作。

在代码 `4524043` 的构建包上，通过真实 MCP HTTP 入口及 Vercel Sandbox 完成八例：战术证明和 term-mode 返回 checked；sorry、自定义公理、native_decide、错误证明返回 rejected 并保留报告；目标缺失和超时返回 incomplete。term-mode 不伪造证明树，所有返回文件核对 SHA-256，匿名执行被拒绝。无语料回放；`executionVerified=true` 只证明执行发生，`independentlyVerified=false`，不声称独立证明认证。此次未做 Pele 图片渲染。

同一代码已在[实际 Vercel 预览](https://governance-ej7901r0e-proffitteoys-projects.vercel.app)完成正常证明、sorry 及匿名拒绝验收；由平台请求身份启动独立 Sandbox，正常证明约 8 秒、sorry 约 10 秒返回，均含四份具名产物。测试凭据及临时保护绕过已撤销，生产配置未变；独立图表快照当时仅配置于该 PR 预览分支。原始回执在本地 Git 忽略目录 `.verification/statechart-lean-20261130/`，不随 checkout 分发。该预览为有时效的验收证据，该记录未验证后续生产配置和发布。

## 完全使用 Vercel 的方案

### 原生 Functions 路径（测量记录，首版未采用）

在 Vercel 构建时准备固定 Lean 工具链，将检查所需文件随独立函数部署；运行时把单个小输入写入 `/tmp`，执行检查并同步返回诊断、目标定理和公理信息。输入与输出应绑定摘要。预先打包的文件不能依赖某个函数实例长期保留，也不应每次请求重新下载完整工具链。

已校验官方 Lean `4.36.0` Linux 发布包的 SHA-256，并在本地 Linux 测量：完整发行文件约 **3.22GB**；去掉原生 C 构建工具链等后，本次检查 profile 的归档逻辑大小约 **2.41GB**，含 Lean 基础库，不含 Mathlib。该 profile 需要保留 `.olean`、`.olean.server`、`.olean.private` 和本次保留的解释执行文件；实测缺少前两类配套元数据时不能完成检查。公开 `.olean` 加二进制约 588MB 的初始裁剪方案不能运行，不能把它当成可用部署包。

因此本次版本需启用符合条件的 **Large Functions Beta**，不能按普通 250MB 限额部署。官方目前列出 Hobby 最高 2GB 内存、Fluid Compute 最长 300 秒、大包函数最高 5GB；仓库当前仍设置 60 秒。包体账面可容纳不等于云端运行已经验收。参见 [Functions 限制](https://vercel.com/docs/functions/limitations)和 [Lean 固定发布](https://github.com/leanprover/lean4/releases/tag/v4.36.0)。

原生 Lean 源码可以执行 IO，普通 Functions 不能直接被当作每次调用独立、面向任意代码的沙箱。本路径首先适合严格限定的受信任调用方和小输入；执行函数应与主服务凭据隔离。仅删掉或过滤 `#eval` 不能证明任意 Lean 源码已被安全隔离。

### 当前执行路径：Vercel Sandbox

当前采用同在 Vercel 内的 Sandbox，使用固定 Lean 快照、每任务独立 workspace、禁网和时间限制。MCP 继续由 Functions 提供，不增加外部机器或第三方执行平台。执行仅向维护密钥及经客户端密钥校验且显式允许的 GitHub 用户开放。

Hobby 有 Sandbox 免费额度；达到额度后暂停创建，不是无限免费。该方案适合限量开放，容量与费用见下文。普通 Functions 不负责直接运行提交的 Lean 代码。

### 当前验证范围

连接器最初没有定位到项目；随后通过现有 Vercel CLI 登录确认了 `proffitteoys-projects/governance-mcp`，团队方案为 Hobby。已在真实 Sandbox 中下载并校验固定 Lean 发行包、关闭网络并生成快照；[受保护的预览](https://governance-c4ag1se2q-proffitteoys-projects.vercel.app/api/mcp)部署为 `dpl_A6pLZ5kqoyMoAJhuUbb7jmwmQ7RP`，以 `proffitteoy` 身份完成实际 MCP 调用。

| 云端输入 | 实际结果 | 服务内耗时 |
| --- | --- | --- |
| 正确恒等证明 | `checked`，无额外公理 | 4.882 秒 |
| `by sorry` | `rejected`，检测到 `sorryAx`，尽管 Lean 退出 0 | 8.296 秒 |
| 自定义公理推出 `False` | `rejected`，检测到 `assumed`，尽管 Lean 退出 0 | 6.019 秒 |
| 无法完成的 `False` 证明 | `rejected`，Lean 退出 1并返回诊断 | 5.438 秒 |
| 执行 30 秒 sleep | `incomplete` / `timeout`，25 秒墙钟限制结束进程 | 28.721 秒 |

五例均实际执行，返回 `executionVerified: true`、`independentlyVerified: false`，且停止 VM 的调用成功。耗时包含 Sandbox 启动、检查与停止，不含客户端 CLI 和 HTTP 开销，也不是性能保证。原始输入摘要、诊断及结果保存在本地忽略工件 lean-cloud-acceptance.json（本地工件：`.verification/lean-cloud-acceptance.json`）。本地实际监督器的正确/错误证明、公理、降权、输出限制与超时共 7 例通过，源码及打包产物的 63 项自动检查通过，最终 `npm audit` 为 0 漏洞。

云端验收发现 Vercel 的 Node 运行时关闭实验性 `require(ESM)`；Sandbox SDK 的传递依赖不能直接按 CJS 加载。构建现将 SDK 固定版本打成 ESM，并在相同 Node 开关下检查加载后再部署。此前预览在 `load_sdk / ERR_REQUIRE_ESM` 阶段失败；修复后的同项目预览完成上述五例，证明执行链路可用，不据此声称性能改善。

验收结束后已撤销 CLI 自动新增的临时 Automation Protection Bypass，剩余 bypass 为 0，原有 SSO `all_except_custom_domains` 保持不变；本地测试密钥与鉴权 header 文件已删除。预览现仍受保护，不能将测试时的有权限访问解释为公开可用。预览不等于生产发布，也不能替代任意项目、并发和长期容量验收。

本地包体及输入实验位于 `.verification/lean-vercel-20261128/`。完整包与精简 profile 大小见 profile-summary.json（本地工件：`.verification/lean-vercel-20261128/profile-summary.json`）；实验脚本为 probe.py（本地工件：`.verification/lean-vercel-20261128/probe.py`）。这些文件为 Git 忽略的调研工件，不会随普通 checkout 分发。

在 WSL Linux 中以 Lean `4.36.0`、`--memory=1024` 运行了以下自建样例，原始命令输出和资源测量见 Lean results.json（本地工件：`.verification/lean-vercel-20261128/results.json`）。这是本地样例结果，未施加与 Vercel 相同的宿主内存边界，也不作为云端性能保证。

| 样例 | 观察 |
| --- | --- |
| 基础 `Nat` 正确证明 | 退出 0；公理为 `propext`；峰值 RSS 约 406MiB |
| 错误的 `False` 证明 | 退出 1，返回目标未解决诊断 |
| 使用 `sorry` | 退出 0，但有警告和 `sorryAx`，不能算完成证明 |
| 自定义公理推出结论 | 退出 0，依赖自定义公理，不能按默认允许公理判为通过 |
| 使用 `Std` 的列表性质证明 | 退出 0；峰值 RSS 约 627MiB |
| `import Lean` 的小样例 | 在本次设定的 25 秒时限内未完成；杀掉本次实验进程组，结果为未完成 |
| `#eval IO.getEnv` | 成功读取本次专门传入的合成假环境值，确认编译检查也可执行 IO；未读取真实凭据 |

这组结果支持“小输入有条件部署”的可行性判断，不能扩展为完整 Mathlib、任意库导入或公开执行隔离已经验收。仅检查进程退出 0 会把未完成证明和额外公理错误地判为通过。

## 已有机器上的免费 Lean 方案（历史备选，已排除）

本节保留前一轮比较的依据，不作为当前实施建议；完全使用 Vercel 的约束优先。

Lean 开源免费，可以直接部署在已有 Linux 服务器或常开电脑上，不需要购买证明服务，也没有按次调用 Lean 的授权费用。机器、磁盘、网络和维护仍消耗现有资源。许可证见 [Lean 官方仓库](https://github.com/leanprover/lean4/blob/master/LICENSE)。本次尚未获得或核验一台供本服务使用的常驻 Linux 服务器，不能把这种部署条件当作已经具备。

最小实现是：在该机器安装固定版本 Lean/Lake，准备项目锁定的依赖和适用缓存；由 MCP 转交任务，执行器在独立受限 workspace 中运行 `lake env lean` 或项目指定目标，返回诊断、目标定理与公理检查结果。调用方仍负责写证明。初期限制少量受信任用户、单并发和短任务即可，不必同时部署多种验证工具。安装与缓存流程见[官方安装文档](https://lean-lang.org/install/manual/)。

若 MCP 同机部署，可直接调用该受限执行器；若保留当前 Vercel 部署，则 MCP 通过经过认证的私有接口访问该机器。当前 Vercel Functions 不是可长期安装环境和常驻进程的普通 VPS。把 Lean 二进制和少量库打包进函数跑短任务在技术上可探索：官方当前列出 Hobby 内存上限 2GB、Fluid Compute 单次最长 300 秒，以及符合条件并启用 Large Functions Beta 后最高 5GB 的部署包。仓库自身仍配置为 60 秒；未核验生产账号是否启用了相关功能。完整 Lean/Mathlib 项目能否适配该内存、包体、时间和隔离条件需要专项实测，本次尚未验证，不能承诺可用。参见 [Functions 限制](https://vercel.com/docs/functions/limitations)。

Lean 可执行 IO 和元程序，因此公共输入需要与主服务及其凭据隔离；对“证明通过”的判断还需处理 `sorry`、自定义公理和目标声明，不能只看构建退出码。若验证对象是应用代码的并发状态机，使用 Lean 仍需编写与真实代码对应的形式化模型或证明，不会自动替代 TLC 或项目测试。

## 当前实现能复用什么

- 既有任务仍由调用方执行；[http.mjs](../src/http.mjs) 新增可选 `governance_verify_lean`，按部署方权限配置在隔离环境中运行小文件。
- [coordinator.mjs](../src/coordinator.mjs) 已发现形式验证材料并规划 `formal_verify` / `formal_maintain`；[skill-contracts.json](../skill-contracts.json) 已规定性质、代码映射、边界和破坏变体等产物。
- [project-verification.mjs](../src/project-verification.mjs) 已绑定目标、companion 提交、索引和输入版本，但只接受 `caller_reported` / `ci`，执行与来源验证标志均为 false。[verify-project.mjs](../scripts/verify-project.mjs) 是调用方本地执行器。
- [http.mjs](../src/http.mjs) 通过客户端密钥查询 GitHub `/user`，核验登录名与数字用户 ID；Lean 另检查执行允许名单，仓库读取凭据不会自动获得计算权限。数字 ID 可作为后续任务归属依据，目前没有持久任务记录。
- [http.mjs](../src/http.mjs) 的请求体上限为 32 KiB；模型包、仓库和长日志不能无界塞进现有 JSON 请求。
- [build-preview.py](../scripts/build-preview.py) 显式设置函数 `maxDuration: 60`。这是仓库配置，不是 Vercel 所有产品的时限。长任务应使用独立执行环境，函数接收请求并返回任务标识。
- [pilot/fixed-task-sandbox.sh](../pilot/fixed-task-sandbox.sh) 和历史 Actions 包含隔离、资源限制和固定案例回执经验，但绑定 #231、特定运行时与 Linux 布局，不是可直接开放的通用形式验证执行器。

## 执行后端比较（历史研究，当前仅保留 Vercel 候选）

| 方案 | 适配性 | 主要限制 | 建议 |
| --- | --- | --- | --- |
| Vercel Sandbox | 与现有 Node/Vercel 服务接近；独立 Firecracker microVM，可使用固定镜像和后台命令 | CPU 密集任务消耗免费额度较快；任务和工件仍需收尾 | 首个试运行后端 |
| E2B | 隔离 Linux VM、模板、命令和文件接口，支持禁用外网 | 新增供应商与凭据；长会话及自定义资源受方案限制 | 当 Vercel 成本或容量不合适时再评估切换 |
| Daytona | 支持执行、镜像与网络限制，并区分容器和 VM 类别 | 必须核实实际选择的隔离类别、账户额度和价格 | 可用备选，首期不同时接入 |
| 自建 Linux worker | 可长期保存审核过的 Lean/Mathlib 工具链和缓存，控制资源配置 | 需要维护隔离、更新、队列、清理与宿主；普通容器不能等同独立 VM | 长时间、高内存或高频 Lean 任务再考虑 |
| 项目自己的 GitHub Actions | 自身项目 CI 已有固定提交、日志和工件，可由调用方触发 | 当前服务的 GitHub 客户端只读；调度权限与等待时间不同 | 保留为项目验证路径 |

Vercel 的 microVM 和镜像能力见[安全模型](https://vercel.com/docs/sandbox/concepts/security)、[镜像文档](https://vercel.com/docs/sandbox/concepts/images)。E2B 的会话与网络能力见[生命周期](https://docs.e2b.dev/sandbox)、[网络控制](https://docs.e2b.dev/network/internet-access)。Daytona 的[隔离说明](https://www.daytona.io/docs/en/isolation/)区分了容器与独立内核的 VM，不能统一称为相同的隔离级别。

不建议把本仓库的 GitHub-hosted Actions 包装成供任意仓库使用的公共计算后端。GitHub 对 Actions 作为应用后端、独立商业服务及与所在仓库无关的计算有明确限制；项目在自身仓库执行验证是另一条使用路径。参见[附加产品条款中的 Actions 部分](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions)。

## 工具链与结果含义

| 工具 | 适用问题 | 建议输入 | 可以报告的结论 |
| --- | --- | --- | --- |
| TLC | 并发、重试、授权或事务状态机中的顺序与不变量 | `.tla`、`.cfg`，明确性质、常量和边界 | 给定模型、假设和配置内的检查结果及反例 |
| Z3 | 约束、位向量、整数算术等逻辑义务 | SMT-LIB 文件及预期查询含义 | `sat`、`unsat`、`unknown`，以及适用的模型或原因 |
| Lean/Lake | 数学定理或算法性质的演绎证明 | 固定 `lean-toolchain`、依赖锁、目标定理与允许公理 | 指定声明在允许公理下通过的证明检查 |

TLC 与 Z3 处理模型或公式，不会自动证明 JavaScript、Python 或 Rust 产品代码。仍需保留项目已有的代码映射、建模假设、覆盖边界和真实代码破坏变体验证。代码映射未复核时，服务不得把模型通过扩大为产品正确。

Z3 的 `sat` 不天然代表失败，`unsat` 也不天然代表通过。例如对“前提推出性质”的验证，应检查前提与性质否定的合取是否不可满足，并区分前提本身不可满足造成的空洞通过。`unknown` 保持未完成。参见[官方基本命令说明](https://microsoft.github.io/z3guide/docs/logic/basiccommands/)。

Lean 的成功编译不排除 `sorry` 和自定义公理，Lake 配置和元程序也能执行代码。最新官方文档提供 `lake check` / `lake comparator`，涉及公理检查、内核重放和可信题面比较；这些能力需按项目实际工具链版本核实，不能假定旧版本具备。公共、不受信任提交应采用相应的构建隔离和可信检查边界。参见[证明验证](https://lean-lang.org/doc/reference/latest/ValidatingProofs/)和 [Lake 验证命令及前提](https://lean-lang.org/doc/reference/latest/Build-Tools-and-Distribution/Lake/)。本次实测了 Lean 编译与标准公理检查，尚未实现独立内核重放或可信题面比较，不能作为对抗性证明认证。

## 本地实验

仅在 Windows 本机运行自建小输入，没有运行用户项目的目标代码。工具下载到 Git 忽略目录 `.verification/formal-feasibility-20261128/`，未安装到系统或修改 PATH。实验不验证远程 Sandbox、Linux 镜像、账户权限或生产接口。

使用的版本：

- Temurin JRE `21.0.13.1+2`，来自 [Adoptium 官方发布](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.13.1%2B2)。下载包 SHA-256 与 Adoptium API 元数据一致。
- [`tlaplus/tlaplus v1.7.4`](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4)，程序报告 TLC `2.19`、revision `5a47802`。发布页只提供 SHA-1；下载与该摘要一致，并另记实际 SHA-256，未把自算 SHA-256 当作独立发布认证。
- [`Z3 5.3.3`](https://github.com/Z3Prover/z3/releases/tag/z3-5.3.3)，下载包 SHA-256 与 GitHub release API 的 digest 一致。

| 用例 | 实际观察 | 接入要求 |
| --- | --- | --- |
| TLC 有限计数器 `0..3` | 退出 0；4 个不同状态；完成遍历 | 成功还需确认必需性质、完整结束和输入配置 |
| 将计数器条件 `< 3` 改为 `<= 3` | 退出 12；`Safe` 违反，反例到达 `x = 4` | 返回违反与反例，不能包装成程序启动成功 |
| TLC 语法错误 | 退出 150 | 单独报告无效输入，不能解释为性质已证伪 |
| TLC 无限计数器，父进程限时 1.8 秒 | `ETIMEDOUT`，无成功退出码 | 未完成；本机限时不是远程取消机制的验收 |
| Z3 正确蕴含 | 两次查询分别为 `sat`、`unsat`；退出 0 | 分别解释前提可满足性和反例不存在 |
| Z3 错误蕴含 | 两次均为 `sat`，给出 `x = 3`；退出 0 | 退出 0 不等于性质成立 |
| Z3 资源限制 | `unknown` / `max. resource limit exceeded`；退出 0 | 未完成 |
| Z3 无效输入后继续查询 | 输出错误和 `sat`；退出 1 | 不能忽略前面的错误只解析最后一行 |
| 同一 TLC 错误模型加 `-continue` | 退出 0，同时出现违反消息 2110 和成功消息 2193 | 初期禁止此参数；完整消息中的违反优先于成功标记 |

`-continue` 的观察与上游[问题 #1385](https://github.com/tlaplus/tlaplus/issues/1385)一致。另一次兼容性探测发现：[当前 TLC Wiki](https://docs.tlapl.us/using:tlc:start)介绍的 `-dumpTrace` 在本次固定的稳定发布中不受支持，直接返回未知选项。版本、可用参数和输出格式必须一起验证；不能照最新文档猜测固定二进制支持的功能。

原始结果、输入摘要、完整 stdout/stderr 和命令保存在 results.json（本地工件：`.verification/formal-feasibility-20261128/results.json`）；首次不兼容命令另存 compatibility-probe.json（本地工件：`.verification/formal-feasibility-20261128/compatibility-probe.json`）。probe.mjs（本地工件：`.verification/formal-feasibility-20261128/probe.mjs`） 重跑基础 8 例，continue-probe.mjs（本地工件：`.verification/formal-feasibility-20261128/continue-probe.mjs`） 增加第 9 例。这些文件与下载包均未纳入 Git，其他 checkout 不会自动具备它们。9 项观察已按原始结果核对；小输入的运行时间不作为性能基准。

## 接入设计

当前只提供一个 Lean 检查工具：Functions 接收固定 profile 下的小输入和目标声明，同步调用临时 Sandbox，返回诊断、公理与输入/工具版本摘要；超时保持未完成。不要求调用方先经过异步任务或四个新工具。下面的任务生命周期设计仅是确实需要后台长任务时的后续参考，不是当前接口。

若以后支持后台长任务，可参考数据流：调用方提交固定输入 → MCP 校验身份与额度 → 创建任务并启动隔离 checker → 返回任务标识 → 调用方查询结果或取消 → 服务回收工件并关联 checkpoint。

1. **环境发现。** 返回实际可用 profile、精确版本、镜像摘要、输入限制和时间/内存上限。远程 TLC 能力不能替代整个技能计划所需的本地编辑、Git、浏览器或 subagent 能力。
2. **提交任务。** 接受项目提交及模型文件摘要、必需性质与少量审核过的参数。按照固定 profile 运行选定的 checker；不开放任意宿主 shell。调用方可以提交尚未入仓的模型，但必须绑定文件摘要，并明确其与远端源码提交的关系。
3. **查询与工件读取。** 返回 `queued/running/completed/cancelled/timed_out/error` 等生命周期状态，并独立给出每项工具判定、范围、退出码和证据。大文件使用受控工件引用，日志分页。过期或丢失的结果保持未完成。
4. **取消。** 操作绑定原任务及原 provider session，确认执行终止。查询旧任务不得因 SDK 自动恢复而创建新 VM 或重跑命令。

可用四个 MCP 工具承载发现、提交、查询/读工件、取消。具体命名和协议在实施时确定，不需要先设计多提供商调度框架。

### 需要落到现有代码的改动

- `http.mjs`：加入执行工具，显式区分会消耗计算资源的提交/取消和只读查询。Actions 的现有只读身份继续不能触发执行。把认证身份安全传给执行入口；当前仅传 GitHub client 不足以做任务归属校验。
- 身份与归属：沿用 `http.mjs` 实时核验的数字 `userId` 绑定后续任务归属；仓库读取权限不自动授予计算额度。先配置少量执行用户和严格额度即可试运行。
- `project-verification.mjs` / `coordinator.mjs`：允许引用服务器签发的任务回执，由服务器读取并核对固定输入、性质和产物。不能只放开请求里的 `source: server_executed`，让调用方自行声明来源。
- 执行器：按工具版本解释结果。TLC 要检查必需性质和完整消息，Z3 要绑定查询数与含义；解析错误、截断、未知和资源中止都不能转成通过。
- `build-preview.py` 和依赖锁：只打包调用 SDK 所需代码；工具链预装在固定镜像或可信快照中，避免每次安装 Java、下载证明库。实施时解析并固定 SDK 的精确版本，验证其真实 API。
- 文档、调用示例与检查：覆盖通过、真实违反、无效输入、超时、取消、重试去重、用户隔离、输入漂移和工件丢失。更新“服务不执行目标代码”的现有边界说明，准确限定为新增隔离执行路径。

`executionVerified` 可以在服务器确认实际执行后表示“该任务确实运行”。`provenanceVerified` 需要可信回执和完整绑定；`independentlyVerified` 不应仅因远程执行就变成 true。模型与代码的对应关系、性质是否充分仍属于另外的审查义务。

### 生命周期与隔离的必要条件

以下同时包含公开多用户和后台长任务的后续要求；当前接口为限权的同步小文件检查，不提供持久任务、主动取消或独立回执认证。

- 每个任务独立 workspace、明确资源预算、有限日志和输出。服务的 GitHub、Vercel 凭据不进入运行用户环境。受控下载依赖和执行用户代码分开，准备好环境后禁外网；TLC 首期不接受用户 Java override/class/JAR。
- microVM 保护服务宿主，但不会自动保证 VM 内任意用户构建脚本输出可信。checker 二进制与受信任收尾路径需要保护；Lean 等可执行元程序的输入应隔离构建，并由可信检查路径验证目标声明、公理和导出结果。
- 持久化少量任务元数据和最终工件，支持提交幂等、原子预留额度、取消和重试。不要使用函数实例内存计数作为跨实例额度或任务状态。公开多用户运行前必须有原子额度控制；单用户原型可先严格限量试验。
- Vercel SDK 支持后台命令及命令限时，命令句柄绑定原会话。短 HTTP 请求可以提交任务，但不能假定请求返回后函数还会可靠收尾。参见 [SDK](https://vercel.com/docs/sandbox/sdk/javascript)。
- 需要在沙箱销毁前回收结果。一次性任务适合显式关闭持久化，保存工件后立即停止；这与“客户端可能永远不再轮询”存在收尾需求，正式服务要安排可信收集器或可恢复执行机制。没有最终工件只能报告未完成。
- [Sandbox 生命周期 Webhook](https://vercel.com/docs/sandbox/lifecycle-webhooks)需要 Pro/Enterprise，事件针对会话而非每条 checker 命令；停止原因不等于任务成功。免费原型可由调用方轮询，但不能依赖此 Webhook。若使用事件，验证签名并处理重复、乱序和漏事件。

## 费用与容量

以下是 2026-11-28 官方公开价格的估算，不是已核验账户的账单。统一按 Linux、2 vCPU、4 GB/GiB 级内存、连续运行 5 分钟计算；Vercel 按两核均满载估算，因为形式验证可能持续使用 CPU。

| 方案 | 单次边际计算费用估算 | 未包含 |
| --- | --- | --- |
| Vercel Sandbox，`iad1` 公开 Pro 单价 | `2 × 0.128 × 5/60 + 4 × 0.0212 × 5/60 = $0.0284` | 方案基础费、工件/快照、流量、控制接口和状态存储 |
| E2B 公开单价 | `(2 × 0.000014 + 4 × 0.0000045) × 300 = $0.0138` | 适用方案基础费及其他资源费用 |
| Daytona 公开 Linux 计算单价 | `(2 × 0.0504 + 4 × 0.0162) × 5/60 = $0.0138` | 所选类别差异、存储及其他费用 |

价格来源：[Vercel](https://vercel.com/docs/sandbox/pricing)、[E2B](https://e2b.dev/pricing)、[Daytona](https://www.daytona.io/pricing)。E2B 和 Daytona 的计算费按运行时长，Vercel CPU 费取决于实际活动量；上述估算不代表所有负载的价格排序，也未实测这些云平台的耗时。

Vercel Hobby 每月含 5 小时活动 CPU；按上述双核满载 5 分钟的任务，只从 CPU 额度推算约 30 次，启动准备等也会消耗额度。Hobby 单会话最长 45 分钟、最多 4 核/8GB，Pro 为 24 小时、最多 8 核/16GB。会话恢复不会让已停止的证明进程继续执行。免费额度适合试用；大规模 Lean 全量构建和公共多用户容量需另评估。Pro 共享用量抵扣、地区费率、账号剩余额度及其他项目消耗均未核验。

## 实施顺序与准入条件

**第一阶段：Functions + Sandbox 的 Lean 小输入验收。** 固定工具链、基础库与快照；在独立预览中验证实际 MCP 调用、诊断与公理判定、资源中止和 VM 清理。先限制明确允许的调用方，不引入外部机器和大包函数。

**第二阶段：回执关联与适用的 Sandbox 路径。** 让现有 checkpoint 引用可核验的服务器结果。若要支持公开、任意 Lean 输入，验证 Vercel Sandbox 的隔离、免费额度控制、任务归属与工件回收。对改变目标提交、证明文件、工具或性质的任务重新运行。

**第三阶段：项目级 Lean 与按需工具。** 根据真实项目固定版本与依赖建立 profile，测量冷/热启动、增量/完整构建和峰值内存，在 Vercel Functions 与 Vercel Sandbox 的实际边界内决定支持范围。核实 `lake check` / `comparator`、内层隔离和可信题面流程是否适用；需要状态机或 SMT 验证时再增加 TLC/Z3。不承诺完整 Mathlib 或任意 Lean 项目均能在免费额度内运行。

第一阶段的受限预览验收已完成：真实 Functions 通过 MCP 启动独立 Sandbox，正确区分五类输入并停止 VM，团队 Hobby 方案与当前访问权限已确认。预览验收不覆盖生产发布、完整 Mathlib/项目构建、多用户并发、剩余额度和长期费用、对抗性证明认证，以及后台任务的取消和持久工件回收；生产上线须单独核对正式接口与发布版本。原生大包 Functions 未采用，也未验证 Large Functions 能力。
