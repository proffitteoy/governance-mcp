# 项目验收计划与执行证据

项目根目录的 `governance.json` 是可选的验收索引。业务要求、功能流程、检查代码和测试数据仍由项目维护。未提供索引的仓库沿用通用技能流程。服务读取固定目标提交上的索引，不执行其中命令。

## 从功能找到验证

索引 `version` 为 1，包含 `features`、`checks`，以及可选 `components`、`inputs`、`outputDirectory`、`toolchain`。每个 feature 有稳定 `id`、业务 `description`、现有文档路径 `documentation` 和必跑检查 `checks`。每个检查有 `id`、`kind`（command/browser）、非空命令参数数组 `command`、性质标识 `properties`、必要环境变量名 `requires` 和 `timeoutSeconds`；可选 testFiles、coverage 和 category 加强执行记录。索引引用现有代码与检查，不复制模块清单或安全策略。

```json
{
  "version": 1,
  "components": {"web": {"repository": "owner/web", "ref": "main"}},
  "inputs": ["fixture"],
  "features": [{"id": "clubs.publish", "description": "冲突后保留输入并先核对最新版", "documentation": ["docs/clubs.md"], "checks": ["conflicts"]}],
  "checks": [{"id": "conflicts", "kind": "command", "command": ["node", "check.mjs"], "properties": ["clubs.conflict_preserves_input"], "requires": [], "timeoutSeconds": 60}]
}
```

`governance_workflow` 返回 `plan.verification`：选中的功能及理由、每个必跑检查的功能来源、命令和性质、输入版本要求、完整目标/companion 提交、索引 SHA-256 及组合 `identity`。省略 `features` 时保守选择全部功能；显式子集是调用方的范围声明，不代表服务已证明影响面完整。调用方必须结合真实调用链、项目影响分析（例如 API 的 module-ci）判断新增验收义务。新增 scope、状态转换或性能声明要先补对应性质和失败场景。

计划还返回 `runner.sha256` 和 `runner.readWith`：可通过 MCP 资源读取当前共享执行器，核对 LF 文本的 SHA-256 后在本地使用。组合 identity 绑定这一执行合约版本，更新执行器使旧组合失效。调用方仍可使用自己的工具或 CI 适配，不要求 MCP 执行命令；只有实际使用共享执行器时才在 execution 声明 runnerSha256。

companion 必须与项目声明的仓库一致，且不能省略；请求 `components` 只能改它们的 ref。每次调用都解析实际 SHA。分支/tag 移动、目标 head/base、索引内容、功能选择或 `inputVersions` 改变都会使旧证据失效。固定提交 ref 继续绑定该提交，不代表自动验证最新 main。`inputVersions` 是非秘密环境、迁移和 fixture 身份，由调用方报告，服务不认证其真实性。

`plan.verification.required` 区分任务义务：explain/investigate/rationale 和默认 govern 路由只提供项目计划作为上下文，不强制运行检查；开发、修复、评审、性能与验证/维护任务要求执行。只读解释的未执行结果为 not_required，不能据此声称产品验收通过。

## 多仓组合和父仓前提

components还可声明依赖、权威远端、镜像、父仓gitlink和合并前提：

```json
{"sdk":{"repository":"owner/sdk","ref":"main"},"web":{"repository":"owner/web","ref":"topic","dependsOn":["sdk"],"authoritativeRemote":"https://gitea.example/team/web.git","mirrors":["https://github.com/owner/web.git"],"gitlink":"clients/web","mergeRef":"refs/heads/main"}}
```

依赖必须指向已有组件且无环。composition.order给出依赖在先、父仓在后的检查/合并顺序；missing汇总组合缺项。声明gitlink或mergeRef时必须指定权威远端，请求不能覆盖索引中的这些策略。gitlink须等于固定子仓SHA，.gitmodules的绝对HTTPS URL须与权威远端一致。默认在target中核对gitlink；SDK嵌入后端等嵌套关系可声明parent为另一组件，并让该父组件的dependsOn包含子组件。mergeRef要求权威远端分支历史包含子仓SHA。

仅在GitHub镜像找到提交不能满足Gitea的可取性或合并前提。镜像状态单独展示；权威远端及明确声明的父仓前提阻断项目完成。服务不自动合并或更新gitlink，检查来源仍是caller_reported。

## 调用方执行

[verify-project.mjs](../scripts/verify-project.mjs) 是无第三方依赖的调用方 Node 执行器，可从 MCP 资源读取到客户端临时目录，以目标检出目录为 cwd 执行，无需修改目标仓库。部分项目自有 `scripts/verify-feature.mjs`（Cocycle 为 `tools/verify-feature.mjs`）副本，副本升级由其维护者在相应仓库单独安排，MCP 不自动跨仓同步。Node 是可选治理工具依赖，不进入 Python/Rust 产品运行时。

```sh
node scripts/verify-feature.mjs clubs.publish --plan
node scripts/verify-feature.mjs clubs.publish --component web=/absolute/web --input database_schema=reviewed-schema --input fixture=synthetic-v1
```

上面命令使用项目已维护的副本；使用 MCP 当前资源时可将脚本路径换为客户端临时目录中的绝对路径，保持 cwd 和功能参数不变。报告缺少当前预检字段时按资源入口更新客户端调用方式，不能把旧副本的 passed 继续当作完成证据。

fork PR 的 checkout 可以保留 fork 的 `origin`，并用 `--repository owner/upstream --base FULL_BASE_SHA` 指定原治理目标仓库和完整 base SHA。省略 `--repository` 时继续使用 `origin`；`plan.sourceRepository` 记录 checkout 实际来源。该参数不修改 Git remote，也不证明 fork 关系或仓库访问权限。先用 `--plan` 核对目标、head/base 和检查命令。

先按项目文档安装冻结依赖、准备合成环境和构建。companion checkout 必须具有正确 GitHub origin、准确 HEAD 与干净工作树。执行器把每个命令的 stdout/stderr 写入项目忽略目录，生成 `execution.json`；`--output` 可指定工件目录。运行前后检查所有 workspace，源码/版本变化使结果为 incomplete。未提交版本可运行检查，但不会获得固定远端版本的完成覆盖。干净目标工作树的索引摘要取自固定 HEAD 的 Git blob，保留提交中的换行与尾换行；checkout 的 CRLF 转换不改变这一身份。

执行前读取目标和各 companion 的 `.nvmrc`、`.node-version`、`package.json/engines.node`，与可选 `toolchain.node` 一起比较实际 `process.version`。所有要求均须满足；支持数字固定/部分版本、x/* 通配、比较符、^、~、空格连接及 `||`，例如 `22.23.5` 或 `>=24 <25`。`lts/*` 等未支持别名或范围保持 incomplete，要求项目先解析为明确版本。Node 约束冲突同样阻止执行，日志记录要求来源、实际版本和可执行文件；直接 Node 检查及其 PATH 子命令使用该可执行文件所在目录。

`checks[].testFiles` 可声明测试文件或仓库相对 glob；直接 `node --test` 的文件参数也会自动纳入检查。每个模式须至少匹配一个文件；任何显式计划文件缺失都在子进程启动前阻止该检查，exitCode=null，failureType=environment。Node 测试文件参数中的 glob 展开为固定文件列表后再执行；`--test-name-pattern`、`--test-skip-pattern` 等选项的值保持原样，不作为测试文件或展开位置。显式 testFiles 和 coverage.tests 只增加预检文件，不会改写其它参数。`--plan` 和 `execution.json` 的 plan.preflight 保留实际 Node、要求来源、解析出的文件清单和实际命令；日志保留相同信息。封装脚本应显式声明 testFiles。文件清单证明执行器选择了哪些输入，测试是否真正加载了声明的消费者还需要下述覆盖证据。

可选 category 为 synthetic、database、http、browser，按检查的真实环境选择。执行器按声明类别生成 report.coverage；没有声明的类别保持未报告，不自动把任意命令解释为真实 DB 或浏览器验收。

Python项目可声明 `"toolchain":{"python":">=3.11","pythonModules":["pytest"]}`。执行器使用PYTHON指定的虚拟环境解释器（未指定时查找python3），读取各workspace的.python-version和pyproject.toml/requires-python，预检版本、声明模块的可发现性/发行版版本，并实际启动同一解释器的子进程核对身份。约束使用相同的有界数字范围语法，Python逗号视为空格；不支持的范围保持阻断。缺少依赖或解释器不一致时不启动项目测试，不能用跳过或旧的exit 0代替。

预检一次记录为execution.python，避免每条检查重复。直接python/python3检查固定到实际sys.executable，PYTHON和子进程PATH传递该解释器目录；Node检查也可声明所需Python环境。该探测只验证执行器的环境和声明依赖，不证明产品内部每一个自定义启动器都使用相同环境；真实测试仍需覆盖它们。配置、锁文件、解释器及模块观察纳入采集绑定，变化要求复验。

ManiMind等项目应在对应仓库维护governance.json的真实features、现有测试命令和testFiles，再按受影响功能选择检查；需要扩大范围时按仓库规范处理。此服务不复制另一仓库的私有测试列表，也不会因单次任务默认触发模型、配音或渲染。相同固定组合可以核对后复用证据，不能把另一解释器或新上游的结果标成同一基线。

缺少环境、检查的 `platforms` 与当前系统不符、超时、进程不可用和专用退出码 78（环境不可用）保持 incomplete；其他非零退出码标为 failed。标准 Node/Python/Rust 汇总中的跳过、零测试和待办也不算通过。执行器无法理解任意程序的自然语言或证明它包含充分断言；项目应使用已有测试框架并审查每条性质与测试的对应关系。成功退出的脚本本身不能建立数学证明或性能优势。

各命令拥有启动、fixture 和清理责任；平台现有 HTTP harness 自动创建/删除合成本机数据库和服务，浏览器脚本始终关闭浏览器并通知 harness 清理。强行终止进程或操作系统崩溃仍可能需人工清理已命名的本机测试资源。不得向测试传入生产数据库或真实用户数据。

## 本地采集与失效提示

当前共享执行器也提供纯采集模式，不执行项目命令；没有governance.json的普通Git仓库也可使用：

```sh
node /absolute/verify-project.mjs --collect --output /absolute/ignored-audit
node /absolute/verify-project.mjs --collect --previous /absolute/ignored-audit/workspace.json
node /absolute/verify-project.mjs --collect --component web=/absolute/web --probe-remotes
```

输出collection包含提交、工作树脏状态、补丁及未跟踪文件内容摘要、锁文件与工具链配置摘要、Node/Git/平台身份、gitlink、.gitmodules及逐检查的测试文件内容/发现清单/命令摘要。完整测试文件清单继续保留在preflight，执行结果和日志由普通执行模式生成。采集不保存补丁正文、锁文件正文、环境变量值或远端凭据。

`--probe-remotes`显式启用网络读取：在临时裸仓库fetch权威远端及各镜像的准确SHA，并在声明mergeRef时读取历史进行祖先检查。它不推送、不修改目标checkout、不只依赖ls-remote或镜像存在性；拒绝Git的URL重写和HTTP重定向，防止把实际镜像误记为权威远端。当前支持无内嵌凭据的绝对HTTPS URL；私仓认证使用本机已有Git凭据。相对/SSH .gitmodules地址保持unsupported，需由维护者提供可核对的权威声明和证据，不能推断成功。观察最多有效5分钟，父仓合并前应刷新。

普通执行自动把collection放入report.execution.workspace，运行前后比较源码、锁文件、工具链和测试发现摘要；变化时所有结果降为incomplete。`--previous`比较输出evidenceReuse，列出匹配字段和过期字段，匹配字段不自动认证方法结论。也可把最新collection传为workflow的workspace；与旧checkpoint绑定变化时返回context_changed并清除旧覆盖。保存执行报告时workspace只保留一份。

本地采集始终caller_reported。未提供采集时receipt.localBinding=not_reported；不能把缺少采集解释成工作树已核验。旧客户端继续兼容，但新采集/执行器版本会改变资源及组合身份，旧checkpoint需要复查。

## 性质与消费者的覆盖证据

性质可选声明目标路径/符号与对应测试，例如官方名单消费者：

```json
{
  "id": "official_awards",
  "kind": "command",
  "command": ["node", "--import", "tsx", "--test", "tests/official-awards.test.ts"],
  "properties": ["official_awards.consumer_contract"],
  "requires": [],
  "timeoutSeconds": 60,
  "coverage": [{"property":"official_awards.consumer_contract","targets":["lib/official-awards.ts#loadAwards"],"tests":["tests/official-awards.test.ts"]}]
}
```

路径/符号以真实项目为准；targets 可用 `path#symbol`，tests 为相对文件或模式，property 必须属于该检查。执行器先核对目标文件及测试存在。成功退出的检查仍会为有 coverage 声明的性质留下 incomplete，要求调用方核对测试确实消费该目标。

调用方实际追踪完整导入/调用链，或运行针对该目标的变异实验后，在对应 assertion 增加 `coverage: {"method":"import_trace","evidence":["audit/official-awards-trace.md"]}`；变异实验用 method=mutation，记录基线、破坏内容和失败结果。确认原检查及所有性质通过后，再将对应 assertion 和检查标为 passed，并移除 not_run。原命令、退出码、环境及日志须保留。缺少这些具名覆盖证据时，record 列出 consumer_coverage_not_reported，退出码 0 不能抵消缺项。

覆盖声明和证据仍是 caller_reported；服务校验结构与版本，不自动解析完整 JS/TS 导入语义或认证变异日志。没有 coverage 声明的旧索引保持兼容，维护者须根据真实消费者补齐，不能据此声称已自动证明每条性质都有充分测试。

## record 与结果判断

在原 checkpoint 上提交 `report.steps` 及 `report.execution`。当前执行器产物中的 `report.execution` 可以直接复用；方法步骤仍需由调用方完成并报告。执行报告包含组合 `identity`、使用共享执行器时的 `runnerSha256` 和逐检查的 `check`、`status`、`source`、`command`、`environment`、`exitCode`、`assertions`、`artifacts`、`preflight`，失败另记 `failureType`。断言逐条包含 `property`、结果及 1–4 个证据引用。

每项 preflight 包含实际 `node` 版本、`requirements: [{source, required}]`、`testFiles: [{pattern, files}]`、展开后的实际 `command` 及 `issues`。自有工具没有 Node 环节且计划与已报约束均不要求 Node 时，node 可为 null。服务端重新比较所报告的 Node 约束和索引 toolchain.node，核对每个计划测试模式均有非空文件清单、没有额外模式、实际命令与展开结果一致，且 issues 为空。缺失预检、版本不符、缺失文件或不一致命令均不能获得完成覆盖；仅提交旧执行器的 passed/exit 0 也返回 report_incomplete。若声明的共享 runnerSha256 过时，返回 runner_version_changed 和当前资源读取入口。手工执行和 CI 适配可直接提供相同预检字段，不应抄写未实际使用的执行器摘要。

这些是对调用方声明的一致性检查；服务无法认证文件确实存在、约束清单完整或客户端确已执行，independentlyVerified 仍为 false。预检文件清单也计入 32KiB 请求上限；大任务先明确功能范围，再按目标提交，不能以截断清单或漏报必跑项获得完成状态。

结果为 passed/failed/incomplete/not_applicable；必跑检查的 not_applicable、缺失断言、缺工件、空退出码和跳过均为 incomplete。命令与计划不符、报告未计划的检查/性质属于格式错误。产品失败返回 verification_failed；环境失败或缺项返回 report_incomplete。方法报告完整而项目验证尚未完成时，next 指向 execute_project_verification，不再返回 null。`verificationValidation` 分开列出 missing 与 failed。

`source=ci` 必须给具体 GitHub Actions run/job URL，但该 URL 仍是调用方声明；当前通用接口不下载或认证 CI 工件。`source=caller_reported` 始终可用。两者均不会让 `executionVerified`、`provenanceVerified` 或 `independentlyVerified` 变为 true。格式/摘要/版本一致不是独立执行证明；CI 的 skipped/neutral 也不能抵消计划义务。

checkpoint 由调用方保存，project 保留功能、companion 选择、输入版本和组合身份，execution 保留结果。版本变化时旧结果仅出现在 previousCheckpoint，新 checkpoint 不继承覆盖。报告请求仍受 32KiB 限制，使用简洁工件引用；再次 record 可携带原目标/版本/计划身份的 checkpoint，省去旧 summary/findings/steps/execution 避免重复发送旧工件。

## 四个项目的接入

竞赛 API 复用模块边界、bounded JSON、上传授权、官方名单契约、社团和用户 DB 以及完整配对 HTTP；Web 复用社团异步/编辑器、通知 SSR/已读、获奖消费和真实 Chrome 流程。API/Web 的任一提交变化都要求按新组合重新执行。生产迁移、真实对象存储、真机 IME 与发布验收仍按项目原规则报告。

Homology 的 reference 性质保护四个投影义务、solver/资源状态、transport 和恢复；native/GUDHI 的专项要求继续由原验证文档定义，reference 覆盖不能替代。Cocycle 使用公共 API/独立 oracle/资源回归及原生完整 pipeline 协议；测量绑定集成源码、构建、输入范围和环境，保留准备、转换、计算、验证与输出成本及失败、不利结果。有限快速样本不推出全局加速或复杂度界。

日常变更读取受影响功能并补新增义务；阶段集成重新固定组合并运行关键流程/适用测量；维护任务核对重复缺陷是否进入长期回归、例外是否过期、锁定上游与实际调用路径是否变化。此接口不创建定时任务，也不授权推送、合并、部署或生产写入。
