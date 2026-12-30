# 部署与运维

## Vercel 构建

[vercel.json](../vercel.json) 使用 `npm ci --ignore-scripts` 安装锁定依赖，由 [scripts/build-preview.py](../scripts/build-preview.py) 生成 Build Output API v3：两个 Node 24 Functions（`/api/mcp`、`/api/workflow`，`maxDuration=60`）和静态首页、`/checks.html` 勾选页。构建仅允许 Vercel preview/production 环境，本地使用[开发命令](development.md#环境与命令)。

函数包保留 src/、scripts/、docs/、pilot/ 和上游资源的相对目录。revision 来自 `VERCEL_GIT_COMMIT_SHA`，本地回退到 Git HEAD。构建校验固定资源、精确输出清单，并在禁用实验性 `require(ESM)` 的 Node 下检查 Sandbox SDK 的 ESM bundle。

fork 后自托管时，更新 [src/deployment.mjs](../src/deployment.mjs) 中 `serviceIdentity` 的仓库名、仓库 ID、所有者 ID和 audience，再调整[生产验收 workflow](../.github/workflows/production-acceptance.yml) 的 endpoint 和默认目标。静态首页、README 与客户端示例中的 MCP 地址也应指向自己的域名。原仓库的 Actions OIDC 信任不会自动适用于 fork；历史 `governance-pilot.yml` 的固定业务目标也不属于通用服务部署步骤。

## 配置与凭据

公开访问、普通构建和离线测试无需认证变量。私仓凭据由客户端提供，见[客户端约定](skill-client.md#私仓凭据与连接检查)，不要当作部署变量。[.env.example](../.env.example) 仅列可选部署变量；服务和构建读取进程环境，不自动加载 `.env`。

| 部署变量 | 用途 |
|---|---|
| `GOVERNANCE_KEY_SHA256` | 可选维护密钥的 SHA-256；未配置则停用 |
| `GOVERNANCE_ALLOWED_ORIGIN` | 可选浏览器 Origin 限制；未配置时接受任意 Origin，支持 CORS 预检 |
| `GOVERNANCE_GITHUB_TOKEN` | 仅供维护密钥和受限 Actions 请求的读取凭据，匿名请求不使用 |
| `GOVERNANCE_PREPARE_LEAN` | 首次构建设为 1，准备检查快照，成功后移除 |
| `GOVERNANCE_LEAN_SNAPSHOT_ID` | 复用 Lean 4.36.0 检查快照，优先于构建包配置 |
| `GOVERNANCE_PREPARE_LEAN_CHART` | 首次构建设为 1，准备独立图表快照，成功后移除 |
| `GOVERNANCE_LEAN_CHART_SNAPSHOT_ID` | 复用 Lean 4.34.1 图表快照 |
| `GOVERNANCE_LEAN_ALLOWED_USERS` | 执行用户名单，逗号分隔、忽略大小写；未配置时仅维护密钥可执行 |

维护密钥使用高熵随机值，原值留在客户端秘密管理中，服务端只保存摘要。GitHub Token 通过专用请求头逐次使用，不持久化或进入匿名共享缓存。身份、目标读取权限和 Lean 允许名单分别核验，撤销后按当前凭据检查。Actions OIDC 身份只读，不能 record 或执行 Lean。

旧 OAuth 登录、发现、注册及交换端点已移除。清除客户端缓存的 `gov1.` 服务令牌及旧 Authorization 配置，按客户端约定重连；无效 Authorization 返回 401，不降级为匿名。

## Lean 执行环境

Functions 处理协议；Lean 在 Vercel Sandbox 的独立断网临时 VM 中执行，工具链来自固定快照。准备及执行依赖部署环境可用的 Vercel OIDC 身份和 Sandbox 权限，未配置或认证失败时保持 unavailable。

两套工具链独立准备：

```sh
node src/lean.mjs --prepare
node src/lean.mjs --prepare-chart
```

这些管理员命令需要现有 Vercel OIDC 上下文，会创建 Sandbox 和快照并消耗额度。也可首次构建时分别设置 `GOVERNANCE_PREPARE_LEAN=1` 和 `GOVERNANCE_PREPARE_LEAN_CHART=1`。成功后将 ID 保存到对应 `*_SNAPSHOT_ID`，移除准备标记。快照设为 30 天未使用过期，失效后重新准备；检查快照不会自动启用图表。

准备时下载固定官方工具链并校验 SHA-256。图表在一次性的 2 vCPU 环境预编译固定上游提取器并记录摘要，执行仍用 1 vCPU。提取器更新后须重新准备快照，不能只换资源包。

| 限制 | check | chart |
|---|---|---|
| 输入 | Lean 4.36.0 基础库，12KiB 以内，1–8 个完整声明名 | Lean 4.34.1 基础库，12KiB 以内，一个完整 ASCII 定理名 |
| 时间 | 20 秒 CPU、25 秒墙钟，VM 总超时 45 秒 | 同左 |
| 内存 | Lean 内部上限 768MB | Node 堆 256MB；监督器轮询隔离用户及子进程 RSS，超过 1536MB 中止；VM 硬边界 2GB |
| 输出 | 最多 16KiB | 最多 256KiB；lemmas.mmd、可选 proof.mmd、report.md、facts.json，附正文、MIME、SHA-256 |
| 不支持 | Mathlib、任意项目依赖 | Mathlib、Lake、view、replay、自定义 extractor、命令及环境变量 |

执行前核对工具链及固定提交，图表文件再核对摘要。监督器降权运行输入、限制输出、结束进程组，最后停止 VM。超时、资源中止、提取失败、产物不完整及清理未确认均保持 incomplete。VM 不持有服务凭据，源码不上传 GitHub。

check 只允许 `propext`、`Classical.choice`、`Quot.sound`，拒绝 `sorryAx` 和额外公理。chart 根据目标审计返回 clean/findings，`tactics=true` 可显示战术行；term-mode 无证明树时不伪造产物。`executionVerified` 仅说明实际执行发生，`independentlyVerified` 始终为 false；图表不能代替完整文件的独立 build、内核重放或模型与产品代码的一致性论证。

Hobby 在免费额度内可运行，超额停止创建；其他方案按用量计费。准备及保存快照也消耗资源。仓库不自动升级方案，没有跨实例个人费用上限；启用前核对团队方案、额度及允许名单。

## GitHub 额度与流量

GitHub 匿名 REST 默认按来源 IP 每小时 60 次请求，经 Vercel 的用户可能共享出口。固定提交的文件、Git 对象和提交响应缓存 60 秒，同实例合并并发读取；PR head/base、分支、讨论及 CI 不缓存结果。缓存最多 64 项、JSON 共 4MB，匿名上游最多并发 16 个，超出返回 429。限流时按 reset/Retry-After 暂停同实例匿名请求，返回 `retryAfterSeconds`。

这些措施只在当前实例生效。可在 [Vercel WAF](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) 为 `/api/mcp`、`/api/workflow` 配置按 IP 固定窗口限流，例如每 60 秒 120 次，再按实际用量调整；仓库不自动修改平台防火墙。身份及 Lean 权限检查查询 GitHub `/user`，使用调用者额度。公开接入不保证总用量始终免费，需观察 Functions、Sandbox、流量和同团队其他项目用量。

## 发布与验收

预览部署先核对 revision、首页、MCP 初始化、工具及资源发现、固定版本读取、鉴权拒绝和报告续接。启用 Lean 时先查 status，分别确认 check/chart 配置，再用允许的身份实际执行正确证明、sorry、错误证明、额外公理及超时；图表还须核对产物和 SHA-256。`configured_not_probed` 仅说明有配置。

[production-acceptance.yml](../.github/workflows/production-acceptance.yml) 在主线服务 CI 成功后或手动触发，等待对应生产 revision，再用只读 Actions OIDC 验收 REST/MCP 生命周期。它不执行 Lean，实际 Sandbox 验收须使用有执行权限的身份另行完成。历史 [governance-pilot.yml](../.github/workflows/governance-pilot.yml) 的固定业务回归仅手动运行。

合并、部署成功、生产服务验收和实际 Lean 执行分别记录提交、环境和证据。[历史预览记录](formal-verification-feasibility.md#当前验证范围)不能说明当前生产快照仍有效。验收后撤销临时凭据及保护绕过，回执保存在忽略的本机工件目录。
