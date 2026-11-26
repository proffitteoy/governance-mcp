# 竞赛平台治理：从 Issue 到合并后复查

## 当前能用什么

- [生产部署](https://vercel.com/proffitteoys-projects/governance-mcp/2g7j5ZLRxcGZMDd2GH4RLVnpKa93) 已上线。REST `POST /api/workflow` 和 MCP `POST /api/mcp` 都要求 Bearer 凭据；无凭据或错误凭据返回 401。MCP 先初始化，再列出或调用工具。
- 服务按规则解释**调用方提交的证据**，不读取或执行竞赛平台 PR 代码，也不独立证明结果。无合格回执返回 `unverified`；`caller_reported_pass` 只表示调用方报告候选通过、基线命中预期失败且证据身份匹配。
- 私仓的 [执行器与提交工具 PR #2](https://github.com/proffitteoy/governance-mcp/pull/2) 是试点，不是已安装的组织工作流。**没有组织自动触发、合并门禁或合并后自动复查。** 获取运行时密钥走现有安全配置，不把明文放进仓库、日志或 PR。
- 宿主资格是执行器的先决条件，不是服务发布的先决条件。初次标准 Ubuntu [实机探针](https://github.com/proffitteoy/governance-mcp/actions/runs/45774249343) 已进入探针步骤，但当前身份创建 cgroup 子组被拒。修复在同一 workflow 用 systemd 建立一次性委派子组；[第三次实跑](https://github.com/proffitteoy/governance-mcp/actions/runs/45774772167/job/139755668358) 用普通身份完成 CPU、内存、PID 上限读回和整组清理，返回 `qualified: true`。这只证明该运行的宿主能力，尚未接到真实候选执行。 未做真实验收前不能执行未审查候选，也不能用跳过或合成测试代替。

## 一次 PR 应该怎么走

| 阶段 | 谁做 | 证据和下一步 |
|---|---|---|
| Issue → 可测承诺 | 实现者或审查者 | 选一个独立可验收行为，写出触发、预期与失败信号。没有精确业务断言时，不让 AI 或 CI 猜测通过。 |
| PR → 固定被测版本 | 可信协调方 | 从 GitHub 读取仓库、PR 编号、完整 head/base、代码和 checker 的 blob。先读改动和测试；首轮只允许人工确认的目标。 |
| 验证候选，也验证基线 | 不持密钥的隔离执行器 | **同一个经过审查的 checker** 在候选与基线上运行；候选应通过，基线应因为预期业务断言而失败。超时、依赖错误、隔离失效不算基线被拒。 |
| 回传 → 给审查者结论 | 独立可信提交方 | 通过可信工件传回回执和摘要，重新读取当前 PR 身份；只持必要的读取和提交权限，不执行候选。普通 CI 检查单独展示，不充当行为证据。 |
| 合并 → 保住回归 | 仓库维护者与后续自动化 | 人工审查决定是否合并，不能由回执直接触发合并。把行为测试留在仓库；合并后单独在实际 main 提交跑回归。head/base/checker 变动时，旧结果只作历史，不标当前通过。 |

保留一次验收记录：承诺和规则版本、目标与 checker 身份、候选和基线结论、执行器来源、回执摘要、实际 CI 运行及后续负责人。绿色 CI 和合格的行为证据是两栏；状态无法判定时显式写 `unverified`。重复出现的失败先用独立实例验证，再考虑固化为可复用治理规则。

## 唯一真实试点：报名草稿清除反馈

[Web Issue #19](https://github.com/gduf-community/ai-data-competitions-ui/issues/19) → [Web PR #231](https://github.com/gduf-community/ai-data-competitions-ui/pull/231)。只修一个可测行为：删除本地草稿失败时不能提示删除成功。已核 head `805ddc4a098dbc4073d81b644d481f6b7e187c78`、base `efaff8e0287c2a1f20ec7a130909d83ddc44c8e2`、checker blob `84b1a059d67ad95f31787958103af8dda11c369f`。

同一 checker 对候选通过，基线因为错误成功提示被预期断言拒绝；[该 head 的 Web CI](https://github.com/gduf-community/ai-data-competitions-ui/actions/runs/45754315704) 4 个作业成功。精确回执已走过 **Preview** 的 REST/MCP 调用方报告通路；**生产**验证的是接口、鉴权和两端结果一致，使用合成样例，不能说该 PR 已在生产自动复验。PR 尚未合并，不存在可核实的合并后结果。

## 下一步顺序

1. 私仓资格探针已修复并实测。接入执行器时仍要确保每次执行都用专属委派组，任务启动前上限已生效，失败要停止并保留诊断。
2. 在私仓走完一次受控触发、按精确身份验证、保存可追溯回执、可信提交和结果复查。先固定已审查目标，不让任意 PR 自动获得执行机会。
3. 再接组织仓库的人工触发试点，先只向审查者展示证据，不作合并门禁。拿到一批受控记录后才扩展触发和规则；由组织维护者决定何时纳入必需检查。
