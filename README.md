# governance-mcp

部署在 Vercel 的代码长期治理 MCP 服务。用户提供 GitHub PR 或仓库，调用方 AI 从完整技能库选择方法、读取原版正文和配套资料，使用自己的工具执行，再保存证据与 checkpoint 供后续续接。

**目标与任务 → 仓库上下文 → 方法及配套资源 → 调用方执行和验证 → 版本绑定的 checkpoint。**

普通目标无需注册规则、固定 checker 或接入 Actions。服务不内置另一个模型，也不替用户运行目标代码。

## 完整技能与来源

提供 13 个插件的 **94 个技能（含原则）和 3 份单独标识的自动化说明**，连同 747 份原始文件，包括 22 份 pstack playbook、reference、agent、脚本、模板、图片和许可证。

- pstack 固定于 cursor/plugins 的 `b1fbf4b60ac6813b4583ccc356850dafcf492665`，版本 0.15.48，包含全部 59 个主技能。
- 其余 12 个插件固定于作者 poteto/plugins 的 `74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12`。保留 team-kit、thermos、orchestrate、continual-learning 等方法及其运行依赖说明。
- [skill-library.json](skill-library.json) 记录每个来源与每个文件的 Git blob、SHA-256、大小和模式。构建和读取会校验内容；原文没有被缩写或追加服务说明。
- [客户端适配约定](docs/skill-client.md) 单独返回，解释原文里的工具、模型、目录及运行环境如何映射到当前客户端。需要 Cursor SDK、Canvas、hook 或自动化运行时的内容有明确要求；提供文件不代表这些运行时已启动。

使用 `pstack/interrogate` 这样的完整 id。两个同名 `pr-review-canvas` 分别为 HTML 实现和 Cursor Canvas 实现，不能混用。目录按需搜索、分页，不把全部正文一次塞进上下文。

## 接入与工具

MCP：`https://governance-mcp.vercel.app/api/mcp`。Streamable HTTP JSON，协议 `2025-06-18`。所有工具和资源请求均携带 `Authorization: Bearer <service-key>`；先 `initialize`，再 `tools/list`。

| 工具 | 用途 |
|---|---|
| `governance_workflow` | 解析用户目标与任务，读取实际版本，选择方法，发现项目验证材料并生成或比较 checkpoint |
| `governance_list_skills` | 按 query、plugin、kind 搜索和分页；返回 id、触发条件、所需能力和固定来源 |
| `governance_get_skill` | 返回完整原文、原始 SHA-256、独立的客户端适配说明及配套资源目录 |
| `governance_read_resource` | 读取原版 playbook、reference、agent、脚本、模板、图片及许可证；支持目录和长文本分页、相对链接 |
| `governance_read_context` | 读取目标说明、源码、PR patch、讨论、提交历史及 CI 的 Actions、check runs 和外部 statuses |

公共仓库可直接读取。私仓使用部署方的 `GOVERNANCE_GITHUB_TOKEN`，或客户端通过 `X-Governance-Github-Token` 随请求提供已有读取凭据。服务密钥本身不授予 GitHub 私仓权限。

标准 MCP `resources/list` 支持 cursor 分页；`resources/read` 支持文本和二进制资源，`resources/templates/list` 提供 `governance://library/{+path}`。旧 `governance://skills/<unique-name>` URI 保持可读。

## 一次完整调用

提交用户的实际任务。省略 task 时加载 poteto-mode 任务入口，不会把一个仓库 URL 直接当作“维护已有验证”：

```json
{"name":"governance_workflow","arguments":{"target":"https://github.com/owner/repository/pull/123","action":"start","task":"review"}}
```

也可以先搜索方法，再读取原文和它引用的资料：

```json
{"name":"governance_list_skills","arguments":{"query":"verification","limit":10}}
```

```json
{"name":"governance_get_skill","arguments":{"name":"pstack/create-verification-skill"}}
```

```json
{"name":"governance_read_resource","arguments":{"path":"references/feature-map-example","relativeTo":"pstack/skills/create-verification-skill/SKILL.md"}}
```

文本按返回的 `nextOffset` 继续读取；目录的 offset 是条目数，文本的 offset 是字符位置。原始文件 SHA-256 始终指向完整内容，分页不是摘要。图片返回 base64，标准 MCP 资源使用 blob。

目标支持 PR URL、仓库 URL、`owner/repository`，或 repository 和可选 pullRequest。仓库目标可指定 ref；PR head/base 从 GitHub 实际获取。

## 任务与续接

task 支持 govern、investigate、explain、rationale、review、fix、feature、refactor、performance、verify、maintain、formal_verify、formal_maintain、correct。

- verify/maintain 先检查已知项目技能目录中的正文和 feature map。有可识别的验证材料才选择维护，否则选择创建。形式验证独立判断。发现结果是源码候选，不是运行通过。
- 可用 `verificationPath` 直接读取其它目录的项目 SKILL.md，不依赖整仓目录树。目录树被截断、无法读取、候选过多或已有技能无法自动分类时返回 `context_required`，不会把搜索或识别失败当作“没有验证”。
- `capabilities` 可报告当前客户端的实际能力，并保存在 checkpoint 中；缺项返回 `capability_required`。续接省略声明时保留上次缺项，来源标为 `checkpoint_capabilities`；历史可用声明不视为当前可用，标为 `unreported`。能力声明均不证明已经执行。
- `action` 支持 inspect、start、resume、status、record。调用方保留返回的 checkpoint，下次连同目标传回。checkpoint 绑定任务、目标提交、选定主 Skill 和整个资源包及适配说明的版本，配套模板或脚本变化同样使旧覆盖失效。
- record 必须携带审查开始时返回的 checkpoint 和 `report: {summary, findings}`；其他 action 附带 report 时也必须携带 checkpoint。报告来源始终标为 `caller_reported`，能力缺项仍优先返回 `capability_required`；有版本变化时保留旧记录并返回 `context_changed`、`previousCoverage: unverified`。

服务不保存目标任务数据库。调用方 AI 遵守用户授权、目标仓库规范及宿主规则，使用自己的命令、Git、浏览器和代理工具完成工作。技能不增加发布、合并、消息发送或修改全局配置的权限。

## 部署和验证

配置 `GOVERNANCE_KEY_SHA256`；可选 `GOVERNANCE_ALLOWED_ORIGIN` 和仓库读取凭据。不在仓库、日志或聊天中保存明文密钥。

```sh
npm ci --ignore-scripts
npm test
python3 build-preview.py /tmp/fresh-governance-output
PREVIEW_OUTPUT=/tmp/fresh-governance-output npm test
PREVIEW_OUTPUT=/tmp/fresh-governance-output node pilot/verify-service.mjs --service
```

Windows 可通过 PYTHON 指向已有 Python 可执行文件。构建生成两个 Node 24 Functions，包含经校验的完整资源包并保留脚本模式。CI 检查原文身份、资料读取、任务路由、缺失能力、版本漂移、旧接口和带密钥的 REST/MCP 调用链。

[验收客户端](pilot/verify-service.mjs) 可对本地打包产物或指定部署读取真实 GitHub 目标，检查完整目录、原文关键步骤、配套资料、上下文及 checkpoint 续接。main 的生产验收等待相同部署提交后执行；本地测试通过不代替生产验收。十个客户端使用评估问题见 [skill-evaluations.xml](pilot/skill-evaluations.xml)，不把确定性接口测试说成已完成模型评估。

保留每个插件的 MIT 许可证及归属。原 registration_workflow、application_draft_clear_workflow 和 #231 历史证据路径保持兼容，不限制普通目标。详细约定见[治理流程](docs/governance-workflow.md)，来源调研见[核查报告](docs/poteto-research.md)。
