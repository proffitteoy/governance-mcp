# governance-mcp
Versioned governance protocols and CI evidence for continuous repository maintenance.

## 双仓证据原型

本地 JavaScript API 和标准输入入口，供调用方现有 agent/CI 在提交变化后重复查询。Node.js 20+，零依赖。查询当前快照：

```sh
node --test evidence.test.mjs
echo '{"target":{"apiSha":"858154284308382639313559c534889f684c068b","webSha":"efaff8e0287c2a1f20ec7a130909d83ddc44c8e2","checkSha":"7964a5a638a0c5fcb9ee10feab37d1837e19b67d"}}' | node competition.mjs
```

入口固定为下列两个仓库。checkSha 是 API 仓库 .github/workflows/ci.yml 的 Git blob SHA；测试脚本和依赖随两侧提交固定。输入可附加 report（含同样三个 SHA）。输出 passed、failed、target_uncovered 或 caller_report_unverified，以及可复核的作业链接。通过与失败均只描述该项双仓检查。对相同版本如有相互冲突的审查记录，保守返回 failed 和全部出处。

### 核对记录（2026-11-26）

- 历史通过：API `5d1e10ae707f2c5ed1a1ea34e4d929fe7893f736`，Web `284b1841358febfb5844b56a3bf5e618bd1eb911`，检查 `9f3bddbbbb781fdb77b2e3b2de25ba8b1299023f`。核对作业中两个 checkout 输出及集成步骤结论。[作业](https://github.com/gduf-community/competition-Q-A-website/actions/runs/44249712796/job/134617342548) · [检查定义](https://github.com/gduf-community/competition-Q-A-website/blob/5d1e10ae707f2c5ed1a1ea34e4d929fe7893f736/.github/workflows/ci.yml)
- 当前目标未覆盖：上例为两个 main 快照和 API 检查版本。按 API head_sha 查询返回零次运行；成功的 Web checks 的检查文件 blob 为 `19a0d15adbbc84e28dbf6fabfe7a86b17cbba4f3`，仅作 Web 证据。此状态表示已审查证据范围。[API 查询](https://api.github.com/repos/gduf-community/competition-Q-A-website/actions/runs?head_sha=858154284308382639313559c534889f684c068b) · [Web 运行](https://github.com/gduf-community/ai-data-competitions-ui/actions/runs/45224435416) · [Web 定义](https://github.com/gduf-community/ai-data-competitions-ui/blob/efaff8e0287c2a1f20ec7a130909d83ddc44c8e2/.github/workflows/ci.yml)
- 最近一次 API PR 检查整体失败，Production build 失败，PostgreSQL regression 成功。两个 job 的结论分别归属各自检查。[运行](https://github.com/gduf-community/competition-Q-A-website/actions/runs/45212047843)

### 信任边界与维护

维护者用自己的只读 GitHub 权限核对实际检出的两个提交、精确检查定义、作业与步骤结论，通过 PR 追加审查记录。每份记录只保留版本、结论和出处。调用方只能提交目标与自报结果；平台查询仅生成计划或读取已核记录。库的 createEvaluator 属于维护者接口，应由可信宿主为每个项目单独构造。当前入口只绑定一个固定项目，尚未提供网络 API、MCP 传输或跨团队密钥服务。

借鉴 poteto 的 pstack 将可验证的工程检查嵌入日常维护的思路，独立实现证据规则。核对的插件版本为 0.15.48。[上游说明](https://github.com/cursor/plugins/tree/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack) · [版本声明](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/.cursor-plugin/plugin.json)

## 本地执行与分阶段回报

从仓库根目录执行 `node --test *.test.mjs`（Node 20+、Python 3）。`python3 verify.py targets` 列出两组样本的源代码摘要。可重复执行：

```sh
python3 verify.py targets | python3 -c 'import json,sys; print(json.dumps({"mode":"run","target":json.load(sys.stdin)["compatible"]}))' | python3 verify.py
```

将 compatible 改为 incompatible，Web 消费者读取错误字段，同一 unittest 断言失败，退出码 1。mode=plan 只列入口。未知目标返回 target_uncovered。执行异常返回 run_error；请求格式错误直接拒绝。固定测试同时调用合成 API 和 Web 函数，真实仓库版本仍由调用方的可信 CI 检出。合成样本用函数源代码 SHA-256 标识，不是平台提交号。独立测试文件冻结正反例及检查摘要，变化后维护者需检查映射、重跑两例、审查后更新基线。测试范围仅为一个字段的消费契约。

competition.mjs 接受 stage：postgres_integration（默认）、artifact_upload 或 release_pair。批准的 review 使用工作流固定的 companion，改 Web SHA 用手动 ci.yml 的 companion_web_sha 并核对 API ref。产物配对另走 tests/ci/runtime-pair.test.mjs 与 scripts/verify-runtime-pair.mjs，需两个目标版本的实际产物。结果附阶段、目标、是否在此执行和已知来源。历史两次 PostgreSQL 作业均属 attempt 1；workflow_ref 和 workflow_sha 缺乏独立出处，保留 null，checkSha 单独记录工作流文件 blob。#219 的上传失败归因于存储额度，已用跨阶段回归测试固定判断。[集成作业](https://github.com/gduf-community/competition-Q-A-website/actions/runs/45212047843/job/137823863818) · [上传作业](https://github.com/gduf-community/competition-Q-A-website/actions/runs/45212047843/job/137823864156)

pstack 的 /correct 要求用历史错误检验新增规则；verify 技能维护要求从当前代码复核并实际走入口；形式验证维护要求记录性质、覆盖代码、假设和同步基线，阻塞时保留旧基线。本切片用固定版本、正反例和阶段回归落实这些做法；没有进行形式证明。[correct](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/correct/SKILL.md) · [verify 维护](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/maintain-verification-skill/SKILL.md) · [形式验证维护](https://github.com/cursor/plugins/blob/b1fbf4b60ac6813b4583ccc356850dafcf492665/pstack/skills/maintain-formal-verification-skill/SKILL.md)
