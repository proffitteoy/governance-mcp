# 第三方来源与许可

governance-mcp 的自有服务代码和文档采用根目录的 [MIT License](LICENSE)。下列目录包含按治理用途选取的第三方原文及配套文件，版权属于各自作者，继续适用目录中的原始 MIT 许可证。

| 目录 | 来源与固定提交 | 版本 | 原版权声明与许可 |
| --- | --- | --- | --- |
| [`pstack/`](pstack/) | [cursor/plugins](https://github.com/cursor/plugins/tree/913efebac5e15f9dfb53407b24473275efa72d26)，`913efebac5e15f9dfb53407b24473275efa72d26` | 0.15.49 | Copyright (c) 2026 Lauren Tan；[MIT](pstack/LICENSE) |
| [`plugins/cursor-team-kit/`](plugins/cursor-team-kit/) | [poteto/plugins](https://github.com/poteto/plugins/tree/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12)，`74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12` | 1.2.0 | Copyright (c) 2026 Cursor；[MIT](plugins/cursor-team-kit/LICENSE) |
| [`plugins/thermos/`](plugins/thermos/) | 同上，`74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12` | 1.0.0 | Copyright (c) 2026 Cursor；[MIT](plugins/thermos/LICENSE) |
| [`plugins/cli-for-agent/`](plugins/cli-for-agent/) | 同上，`74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12` | 1.0.0 | Copyright (c) 2026 Cursor；[MIT](plugins/cli-for-agent/LICENSE) |

本仓库分发的是选取的资源集，不是完整上游插件安装。每个文件的 Git blob、SHA-256、大小及模式记录在 [`skill-library.json`](skill-library.json)，构建会核对原始字节。governance-mcp 的适配约定和调用合约独立于上游正文；选取、适配或分发不表示原作者为本服务提供背书。

重新分发这些目录时，应保留对应许可证和版权声明。新增或更新来源时，同时更新索引、此表和[技能指南](docs/skill-usage.md)。运行时与构建依赖的准确版本见 [`package-lock.json`](package-lock.json)；这些包仍适用各自随包提供的许可证，本声明不改变其许可。
