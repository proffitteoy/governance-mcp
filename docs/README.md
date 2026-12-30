# 文档索引

本目录的接入与维护说明对应当前代码。接口版本为 0.5.0；生产是否已更新，须另行核对部署 revision 和验收结果。

| 需要完成的事 | 阅读材料 |
|---|---|
| 添加 MCP、了解能力及限制 | [项目 README](../README.md) |
| 配置凭据、检查私仓权限、映射宿主工具 | [客户端执行约定](skill-client.md) |
| 选择技能、读取前置资料、形成具名产物 | [逐技能调用指南](skill-usage.md) |
| 查看每轮必做项、按组勾选检查、未回答时继续 | [选择检查范围](governance-workflow.md#选择检查范围) |
| 对混乱仓库开展一次全面清理并核对整轮结果 | [全面仓库治理](skill-usage.md#全面仓库治理) |
| 分析架构、设计目标结构、分批实施架构重构 | [架构治理主线](skill-usage.md#架构治理与重构) |
| 续接任务、提交报告、处理版本漂移及批量目标 | [治理流程](governance-workflow.md) |
| 使用 governance.json 和项目执行器、解释覆盖状态 | [项目验收](project-verification.md) |
| 安装依赖、运行测试、修改代码和贡献 PR | [开发与贡献](development.md) |
| 配置 Vercel、Lean 快照、权限和上线验收 | [部署与运维](deployment.md) |
| 报告问题、提交 PR 或查看开源许可 | [贡献指南](https://github.com/proffitteoy/governance-mcp/blob/main/CONTRIBUTING.md)、[MIT 许可](https://github.com/proffitteoy/governance-mcp/blob/main/LICENSE) |
| 查看第三方版权或报告安全问题 | [来源声明](https://github.com/proffitteoy/governance-mcp/blob/main/THIRD_PARTY_NOTICES.md)、[安全说明](https://github.com/proffitteoy/governance-mcp/blob/main/SECURITY.md) |

## 历史记录

- [插件来源调研](poteto-research.md)：2026-11-26 的固定版本研究及后续导入记录，早期缺口不代表当前行为。
- [远程形式化验证可行性](formal-verification-feasibility.md)：2026-11-28 起的方案比较、预览和实验记录；当前准备步骤以[部署文档](deployment.md)为准。

研究文档提到的 `.verification/` 文件是持有者本机的忽略工件，普通 checkout 和 MCP 均不分发。复查时使用固定提交及上游链接，或向持有者获取原始回执。

本索引及上述指南可通过 MCP 的 `governance` 资源目录读取；使用返回的 path 作为 `relativeTo` 跟随链接，长文本按 `nextOffset` 读完。源码导航和开发命令需要实际 checkout。
