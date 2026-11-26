# MCP 客户端执行约定

技能正文及配套文件来自返回的固定上游版本，保持原始字节。本文是 governance-mcp 的宿主适配说明，与原文分别提供。加载技能只提供方法，不代表已经分析、运行、证明、修复或授权任何外部写操作。

## 读取完整方法

先用 `governance_list_skills` 按任务搜索，或读取 `governance_workflow` 选出的入口。使用带插件名的 `id`，例如 `pstack/interrogate`。同名技能必须按插件和依赖区分。

`governance_get_skill` 返回完整原文、原始内容 SHA-256、固定来源、所需能力和资源目录。原文中的相对路径使用 `governance_read_resource`，传原样的 `path` 和当前文件的 `relativeTo`；返回路径及 URI 可继续读取。目录支持分页，长文件支持 offset/limit；按 nextOffset 读完后再运行其步骤。不要从文件名猜步骤，也不要用摘要替代原文。

脚本、模板、agent 定义、playbook、图片和许可证均可读取。把配套程序下载到本地时按目录保持路径和可执行模式，并核对内容摘要。服务分发这些文件，不在 Vercel 请求中运行它们。安装、凭据、模型及进程由当前客户端和已授权的工作区提供。

## 工具和运行环境映射

| 原文概念 | 当前客户端应如何执行 |
|---|---|
| Task / Agent / poteto-agent / generalPurpose | 使用宿主实际提供且当前指令允许的代理工具；先读取对应 agent/worker 定义。模型名和参数只能使用宿主公布的值。没有子代理或多个模型时明确缺项，不能冒称已做独立或多厂商审查。 |
| 读文件、Grep、Glob、GitHub CLI | 优先目标仓库现有工具；服务可读取固定版本源码、PR 讨论、提交历史及全部类型的 CI 元数据。 |
| shell、Git、browser/CDP、PTY、control-ui/control-cli | 使用调用方已有命令、浏览器或终端工具和项目现有 harness；发现真实启动命令、目标和选择器后执行。遵守宿主对浏览器和文件访问的具体规则。 |
| AskQuestion / todolist | 使用宿主提供的输入或计划工具；没有工具时用当前会话表达。已有授权继续有效。 |
| .cursor/skills、rules、会话目录 | 映射到当前项目及宿主的实际目录；先查项目规范。服务不能读取客户端私有会话或替客户端写全局模型配置。 |
| /loop、stop/response hooks、Cursor Automations | 需要宿主真实支持。读取方法不创建循环或自动化；没有该能力时报告不可运行的步骤和可独立完成的部分。 |
| Cursor Canvas、Cursor SDK、cloud agents | 需要对应运行环境及凭据。HTML 版 PR review 与 Cursor Canvas 版是不同技能，不互相冒充。 |

`requirements` 是方法需要的能力，不是权限授予。调用方可以通过 `capabilities` 报告已有能力；服务返回缺项并将声明保存在 checkpoint 中。续接省略声明时保留历史缺项，来源标为 `checkpoint_capabilities`；历史可用声明仍标为 `unreported`，不推定当前具备。显式传入当前声明（包括空数组）会替换历史声明。旧 checkpoint 没有能力字段时仍为 `unreported`。验证材料的发现结果只说明读到了哪些文件，行为检查与形式证明仍需实际运行。

## 范围、证据和续接

用户指令、目标仓库 AGENT.md / AGENTS.md、README、docs 和现有代码风格决定具体范围。上游关于模型、自动发布、合并、消息发送、权限或重构的默认值不能覆盖这些约束。只读审查保留发现与复现，不擅自进入修复或发布。

执行后记录目标版本、实际命令、观察结果、证据路径及未验证部分。源码检查、CI、真实用户行为和模型证明各自有覆盖范围。无法运行、环境错误、未找到反例，都不自动表示行为通过。

checkpoint 由调用方保存在会话、工作区或仓库中。提交 report 必须携带审查开始时返回的 checkpoint；`record` 同时要求 report。服务比较目标版本和整个固定资源包与本适配说明的版本；变化后保留旧记录并将旧覆盖标记为 unverified。调用方报告来源始终标为 caller_reported，不表示完整方法已执行或独立验证通过。没有隐藏的后台模型、自动修复或目标任务数据库。
