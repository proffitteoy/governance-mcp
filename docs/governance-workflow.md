# 用户驱动的 MCP 长期代码治理

## 服务契约

用户通过 MCP 客户端携带服务密钥，提供目标 PR 或仓库。MCP 负责获取实际上下文、提供治理 Skill、绑定版本和生成续接记录；调用方 AI 阅读完整 Skill 并使用自身工具进行分析、修复、验证和后续治理。操作范围由用户授权及目标仓库的具体规范决定。

服务不要求目标 PR 事先注册。接入以下任意一种目标：

```json
{"target":"https://github.com/owner/repository/pull/123"}
```

```json
{"target":"https://github.com/owner/repository"}
```

```json
{"repository":"owner/repository","pullRequest":123}
```

仓库可指定 `ref`；PR 从 GitHub 获取当前 head/base。公共仓库可匿名读取，私仓使用部署方或请求方已有的 GitHub 读取凭据，服务密钥不扩大 GitHub 权限。

## 从用户目标到后续治理

| 步骤 | MCP 做什么 | 调用方 AI 做什么 |
|---|---|---|
| 提交目标 | `governance_workflow` 解析目标并读取 GitHub 实际版本 | 理解用户希望审查、修复或维护的范围 |
| 读取项目约束 | 返回 AGENT.md、AGENTS.md、README、docs 的可用入口 | 用 `governance_read_context` 阅读相关文件，遵守仓库规则 |
| 调用 Skill | `governance_get_skill` 返回完整 Markdown 和内容 SHA-256 | 按 Skill 的步骤阅读和治理；不把 Skill 正文当作已完成的工作 |
| 查看代码和讨论 | 返回指定版本文件、目录、分页 diff、普通评论、正式 Review、行内评论及 CI | 对照改动、调用者、历史纠正和现有测试形成有出处的发现 |
| 处理和验证 | 继续提供所需上下文；服务本身不执行目标源码 | 使用已获授权的本地、GitHub 或其他工具修复和验证；区分观察、计划及未验证部分 |
| 记录结果 | `record` 返回标为 `caller_reported` 的 checkpoint | 提交摘要和未解决项，并保存 checkpoint 到会话、工作区或仓库 |
| 后续访问 | `resume` 比较当前提交、目标和 Skill 版本，变化则提示重新审查 | 复查变化涉及的代码和证据，继续未完成项，固化有效规则 |

`start` 是这次治理的开始，返回下一步 Skill 调用和 checkpoint；它不要求 Actions 执行器，也不会调用另一个模型。`status` 可查看当前目标和续接状态。客户端通过 `tools/list` 发现这些工具；Skill 还可以通过 MCP resources 读取。

## 三种治理方法

- **行为测试**：从用户可观察行为选择断言，检查测试是否能捕捉行为错误，并允许内部实现变化。
- **错误纠正**：读取真实历史和纠正意见，两个独立实例才称为重复错误；用最小的架构、类型、检查或测试改动固化修复。
- **验证维护**：比较历史 checkpoint、当前源码和验证地图，复查变化，并分别报告文档漂移和产品回归。

Skill 是方法文档。具体推理和执行由调用方 AI 完成，MCP 没有内置模型或通用自动修复循环。

## 上下文和续接数据

`governance_read_context`：

- `section: overview`：PR/仓库信息、实际版本、说明文件入口。
- `section: files`：PR 变更和 patch，使用 `page`、`limit` 分页。
- `section: discussion`：Conversation、Review 和行内评论，明确保留来源。
- `section: ci`：实际 GitHub Actions 元数据，标为 `ci_only`。
- `path`：读取文本文件或目录；PR 可使用 `side: head/base`。长内容明确标记截断，大文件交由调用方已有的仓库工具读取。

checkpoint 包含 `target`、`skillVersions`，可附 `summary` 和 `findings`。服务不持久保存用户任务。调用方负责保留 checkpoint，并在下次调用时传回。提交或方法变化时，历史记录会返回为 `previousCheckpoint`，旧覆盖标为 `unverified`。新的调用方报告仍不构成服务独立完成的审查或测试。

## 生产发布与验收

main 触发正常 Vercel 生产部署；服务 CI 完成后触发 `production-acceptance.yml`。验收等待健康入口确认相同生产提交，再通过真实生产接口：

1. 提交用户目标 PR URL，并另提交一个仓库目标，验证通用接入。
2. 加载三份完整 Skill，核对内容摘要。
3. 阅读真实 README 和 PR patch。
4. 带 checkpoint 续接治理，检查 REST/MCP 结果一致。
5. 验证 CI 短期身份不能提交治理报告。

正式验收使用 GitHub OIDC 和短期读取令牌；用户访问继续使用 Bearer 服务密钥。OIDC 身份绑定服务仓库数字 ID、main、生产验收工作流、生产提交及有效期，支持 GitHub 新旧两种 subject 格式。

生产地址：`https://governance-mcp.vercel.app/api/mcp`。部署状态：`https://governance-mcp.vercel.app/api/workflow?health=1`。

## 历史 #231 回归

#231 曾用于证明同一 checker 对候选通过、对错误基线触发预期断言，以及证据来源和摘要能被生产服务核验。历史 [正式执行](https://github.com/proffitteoy/governance-mcp/actions/runs/45804976298) 与 [生产核验](https://github.com/proffitteoy/governance-mcp/actions/runs/45805169894) 保留可追溯记录。

这些固定提交、checker 和回执摘要属于回归案例，不能限制普通用户目标。旧 `governance-pilot.yml` 仅供手动历史回归；普通请求不会执行它，也不再周期性复跑固定 PR。兼容工具及带 `runId` 的旧 #231 证据查询只解释或验证该历史路径，不参与通用 Skill 治理的准入。
