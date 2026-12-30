# 开发与贡献

## 环境与命令

从仓库根目录执行。需要 Node.js 24+、npm 和 Python 3.11+，构建不需要 Python 第三方依赖。CI 使用 Ubuntu 24.04 和 Node 24.11.1；历史 Linux 隔离执行器另有固定环境要求。

```sh
npm ci --ignore-scripts
npm test
npm run test:statechart
npm run build
```

`npm test` 执行 `tests/*.test.mjs`，包括模拟 GitHub 的协议、身份、资源、任务报告、Lean 结果判定和项目执行器测试。`test:statechart` 与 CI 一致，执行固定上游的四组离线图表/CLI 回归，需要 Linux/WSL 的 POSIX shell 和进程接口，不安装 Lean、不创建 Sandbox。上游资源身份在构建时按字节、Git blob 和 SHA-256 校验。

`npm run build` 调用 [build-preview.py](../scripts/build-preview.py)，默认创建 `.vercel/output`；为防止旧产物混入，目标已存在时失败。使用新目录验收部署包：

```sh
npm run build -- /tmp/governance-fresh-output
PREVIEW_OUTPUT=/tmp/governance-fresh-output npm test
python3 -IB pilot/test_draft_pr.py
python3 -IB pilot/test_fixed_task_group.py
python3 -IB pilot/test_runner_capability.py
```

这三组 Python 回归在 Linux CI 中运行，依赖 POSIX 系统接口，Windows 不适用。`pilot/test_bounded.py` 另依赖已核验的 Linux 隔离后端，不属于普通跨平台检查。

Windows PowerShell 中可指定已安装的 Python，不必修改全局 PATH：

```powershell
$env:PYTHON = 'C:\path\to\python.exe'
& $env:PYTHON scripts/build-preview.py .verification/fresh-output
$env:PREVIEW_OUTPUT = (Resolve-Path .verification/fresh-output).Path
npm test
Remove-Item Env:PREVIEW_OUTPUT
```

`PYTHON` 指定服务测试的解释器；`npm run build` 本身仍调用 `python3`，缺少该命令时按上例直接运行脚本。`.verification/`、`.vercel/`、`node_modules/` 和秘密配置均由 Git 忽略。

## 代码位置与调用链

| 入口或模块 | 责任 |
|---|---|
| [api/mcp.mjs](../api/mcp.mjs)、[api/workflow.mjs](../api/workflow.mjs) | 共用 [src/http.mjs](../src/http.mjs) 的协议、鉴权和分发 |
| [coordinator.mjs](../src/coordinator.mjs) | GitHub 上下文、项目材料发现、任务计划和 checkpoint |
| [check-selection.mjs](../src/check-selection.mjs) | 必做项合并、询问与表单、逐项证据校验 |
| [skills.mjs](../src/skills.mjs) | 技能、调用合约、自有文档和资源 URI |
| [project-verification.mjs](../src/project-verification.mjs) | 项目索引、版本组合和报告校验 |
| [verify-project.mjs](../scripts/verify-project.mjs) | 无第三方依赖的调用方项目执行器 |
| [lean.mjs](../src/lean.mjs) | Lean 权限、快照准备、执行及结果判定；监督器位于 pilot/ |
| [deployment.mjs](../src/deployment.mjs)、[actions-auth.mjs](../src/actions-auth.mjs) | 部署身份及受限 Actions 认证 |
| [legacy.mjs](../src/legacy.mjs)、[workflow.mjs](../src/workflow.mjs) | 按需加载的旧业务接口；历史目标位于 pilot/policy.json |
| [public/index.html](../public/index.html)、[public/checks.html](../public/checks.html) | 静态首页与勾选页。构建时从 `skill-contracts.json` 注入清单，打开输出目录的 `static/checks.html` 即可离线勾选 |

请求从 API 进入 http，完成身份和权限判断后分发到 coordinator/skills；显式 Lean 执行动作才启动临时 Sandbox。服务 GitHub 客户端只发送 GET，任务状态由调用方通过 checkpoint 传回。

## 真实服务验收

`node pilot/verify-service.mjs --service owner/repo` 启动本地服务并访问真实 GitHub；设置 `PREVIEW_OUTPUT` 可改为加载打包函数。它需要网络和相应额度，不能用离线测试结果代替。

```sh
node pilot/verify-service.mjs --private owner/private
```

私仓验收使用已有 `gh` 凭据或测试进程的 `GOVERNANCE_TEST_GITHUB_TOKEN`；目标需有 README。省略目标时选当前账号最近更新的自有私仓。检查公开初始化、客户端身份、固定版本私仓读取、无效 Token 拒绝及 Lean 权限/配置诊断；不输出 Token 或正文，不启动 Sandbox、不写 GitHub、不发布服务。匿名限流单独记为 blocked。生产验收见[部署文档](deployment.md#发布与验收)。

## 修改与贡献

先读文档和实际调用者，再做最小修改，按功能拆分提交。路径变动须同时检查 API 导入、相对文件 URL、构建白名单、测试、pilot 客户端及 Actions。根目录保留包配置及来源/合约清单；源码、测试、脚本和页面分别放入 src/、tests/、scripts/、public/。

修改接口、权限、任务产物或配置时同步指南及示例。自有文档参与 `libraryVersion`，更新也可能使旧 checkpoint 要求复查。新文档通过 MCP 分发须同时加入 `src/skills.mjs` 的 `ownedPaths` 和构建脚本的 `SHARED`，保持旧 URI 可读。

项目自有技能放在 `docs/skills/<name>/SKILL.md`，按上述自有文档方式登记为 `governance/skills/<name>/SKILL.md`。在 `skill-contracts.json` 中配置 `governance/<name>` 的调用合约和适用任务，验证目录检索、正文读取、工作流和打包结果。自有技能不写入上游来源清单。

项目自有代码与文档采用 [MIT License](https://github.com/proffitteoy/governance-mcp/blob/main/LICENSE)。`pstack/` 和 `plugins/` 保留各自版权声明、MIT 许可证与原始字节，宿主适配写在自有文档和调用合约中。更新来源须核对清单的 blob、摘要、大小及模式，同步[第三方声明](https://github.com/proffitteoy/governance-mcp/blob/main/THIRD_PARTY_NOTICES.md)，并运行对应回归。

PR 说明包括具体问题、改后行为、验证证据及未运行范围。不得提交 Token、私仓正文、本机缓存或秘密请求头；发现凭据问题时先撤销，再提供脱敏复现。

问题与 PR 的参与约定见[贡献指南](https://github.com/proffitteoy/governance-mcp/blob/main/CONTRIBUTING.md)，身份、凭据或执行隔离漏洞按[安全说明](https://github.com/proffitteoy/governance-mcp/blob/main/SECURITY.md)报告。以上根目录文件通过 GitHub 阅读；MCP 中继续使用本指南获取开发命令。
