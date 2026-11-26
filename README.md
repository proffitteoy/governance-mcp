# governance-mcp

在 Vercel 上运行的仓库治理协调器。把业务承诺、PR 版本、隔离行为验证和可追溯证据连起来，返回明确的下一步。首个受控适配器是 [报名草稿 PR #231](https://github.com/gduf-community/ai-data-competitions-ui/pull/231)。

## 架构与边界

`REST / MCP → 协调器 → GitHub Actions 隔离执行 → 回执工件 → 协调器核验 → 人工审查 → 合并后回归`

- [policy.json](policy.json) 是首个适配器的目标、checker、承诺和固定回执摘要来源。目标或 checker 变动先审查、重建基线；不自动执行其他 PR。
- [coordinator.mjs](coordinator.mjs) 从 GitHub 获取当前 PR 和文件 SHA，派发已固定版本的工作流，查询持久运行历史，并核验工件摘要、执行器提交、行为回执和提交前后版本。
- [governance-pilot.yml](.github/workflows/governance-pilot.yml) 在一次性 Linux Runner 上执行。候选与基线使用同一 checker；无凭据、离线、只读挂载、独立 PID/用户/挂载空间、系统调用过滤和每任务 cgroup 限额。可信宿主负责工件发布。
- Actions 运行和保留 30 天的工件承载历史；Vercel 不用进程内存或临时文件保存任务。工件过期显式返回 `evidence_unavailable`。
- pstack 的三个方法保留为兼容接口的参考材料；新流程由执行代码和证据推进。保留 `pstack/LICENSE`（MIT，Lauren Tan），不把 Skill 正文视为执行结果。

## 使用

两个入口均要求 `Authorization: Bearer <service-key>`。MCP 先 `initialize`，再调用 `governance_workflow`，参数与 REST 相同：

```json
{"action":"inspect","repository":"gduf-community/ai-data-competitions-ui","pullRequest":231}
```

`action` 可为 `inspect`、`start`、`status`；`status` 可附正整数 `runId`，不指定时查询固定执行器提交的最新运行。客户端只传目标和意图，不传命令、源码或 `passed`。`start` 要求工作流已安装到默认分支，先核实实际 GitHub 身份为主账号 `proffitteoy`，并检查执行 ref 与固定 SHA 一致。并发请求由 Actions 串行化，重复调用仍可能产生新运行。

主要状态：`configuration_required`、`ready`、`queued`、`running`、`execution_failed`、`evidence_unavailable`、`stale`、`awaiting_review`、`post_merge_unverified`。每个结果包含 `next`。`awaiting_review` 仅证明 GitHub 来源和配对回执匹配，始终 `mergeAllowed: false`。CI 结果不能代替行为断言。合并后的实际 main 需要另一次回归；当前不自动合并或宣称合并后通过。

兼容 `registration_workflow`、`application_draft_clear_workflow` 和原 REST 请求格式，它们仍仅解释调用方报告，返回 `caller_reported_*`，不获得独立证据的地位。

## 配置和部署

通过 Vercel 的环境变量安全配置以下值，不写入仓库：

| 变量 | 用途 |
|---|---|
| `GOVERNANCE_KEY_SHA256` | 随机服务密钥的 SHA-256；沿用已有接口鉴权 |
| `GOVERNANCE_ALLOWED_ORIGIN` | 可选，允许的浏览器 Origin |
| `GOVERNANCE_GITHUB_TOKEN` | 可选的手工 GitHub 凭据；正式工作流使用随请求传递的短期读取令牌，派发另需 Actions 写权限 |
| `GOVERNANCE_RUNNER_SHA` | 手工覆盖的已审查执行器提交；正式生产默认使用构建时固化的部署提交 |
| `GOVERNANCE_RUNNER_REF` | 指向该 SHA 的分支或 tag，默认 `main`；变更时停止派发并要求重新审查 |

工作流不持 Vercel 服务密钥，Git checkout 不保存凭据。新分支在 `push` 上运行真实试点以供上线前审查；合并后支持手工触发和每周复查。Vercel Git 构建运行 `npm ci --ignore-scripts` 和 `python3 build-preview.py`，生成两个独立 Node 24 Functions。

正式 main 运行先等待生产健康入口报告相同提交，再开始获取和执行候选。执行结束后，`production-acceptance.yml` 用 GitHub 官方 OIDC 短期身份调用生产 REST/MCP，核验该正式运行的工件。身份必须绑定本仓库数字 ID、main、指定工作流和生产部署提交，只允许读取证据；GitHub 短期读取令牌仅在请求头传递，不存入 Vercel。这个正式读取路径无需配置长期 GitHub Token，执行器 SHA 使用构建时固化的生产提交。原服务密钥和手工配置方式保留。

`GET /api/workflow?health=1` 只返回服务版本和部署环境。需要使用主账号派发时，仍核对主账号身份；可通过 `X-Governance-Github-Token` 随单次请求提供 GitHub 身份，或使用上述环境变量。

## 验证

```sh
npm ci --ignore-scripts
npm test
python3 build-preview.py /tmp/fresh-governance-output
PREVIEW_OUTPUT=/tmp/fresh-governance-output npm test
python3 -IB pilot/test_draft_pr.py
python3 -IB pilot/test_fixed_task_group.py
python3 -IB pilot/test_runner_capability.py
```

Python 的隔离与 cgroup 测试针对 Linux。Node 测试覆盖状态恢复、版本漂移、工件篡改、错误执行器、重定向凭据隔离，以及打包后的 REST/MCP 一致性。真实验证以 Actions 运行及其工件为准。

流程、待合并工作和验收记录见 [治理流程](docs/governance-workflow.md)。
