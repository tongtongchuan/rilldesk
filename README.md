# RillDesk

轻量、可自定义模型供应商的非官方开源 Codex 桌面客户端。Tauri 2 用系统 WebView 显示 Svelte 界面，Rust 通过 stdio 启动本机的 `codex app-server`。界面复用当前 `CODEX_HOME`，默认是 `~/.codex`。

## 运行

安装 Rust、Node.js、pnpm（版本见 package.json）、本机 Codex CLI 和 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。目前在 Linux x86-64 上用 Codex CLI `0.175.0` 验证过。

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

首次打开后选择工作区。设置里可以指定 `codex` 二进制路径，并为各工作区选择新会话的模型供应商、模型 ID、推理强度、沙箱和审批策略。使用 OpenAI 默认供应商时，可复用 `codex login` 的认证。

「工作区设置」显示新会话的生效设置和对应的 Codex 配置来源，也可查看当前会话返回的设置。RillDesk 会记住各工作区的最近会话和未发送草稿。用输入框旁的「计划模式」可以让 Codex 在需要确认时弹出问题，也可稍后再回答。回复支持 Markdown 和代码复制，「查看变更」可按文件审阅差异。

在「添加供应商」中可选择 OpenRouter、Ollama 或 LM Studio 预设。预设会填入 Base URL 和适用的 API Key 环境变量名，保存前可以编辑。选择 Custom 可接入其他支持 OpenAI Responses API 的服务。

添加和编辑供应商时，「保存到 Codex 配置」会修改当前 Codex 配置。API Key 字段填写环境变量名，启动程序的环境需要包含对应变量。

## 开发

检查前端类型并构建可执行文件。

```bash
pnpm check
pnpm tauri build --no-bundle
```

Linux x86-64 的可执行文件位于 `src-tauri/target/release/rilldesk`。

前端回归测试通过 Playwright 模拟 Tauri 命令和 Codex 事件。首次运行前安装 Chromium。

```bash
pnpm exec playwright install chromium
pnpm test
```

也可以安装 WebKit 后运行 `pnpm test --browser webkit`。

## 源码

`src/App.svelte` 创建每个窗口的状态，协调连接、工作区切换和对话框。各模块的界面、状态和样式放在同一目录中，`src/app.css` 统一引入样式。

| 目录 | 职责 |
| --- | --- |
| `src/codex/` | 与 Tauri 通信，管理 Codex 连接、JSON-RPC 请求和事件 |
| `src/workspace/` | 工作区选择、偏好和草稿存储、侧栏和会话列表 |
| `src/conversation/` | 会话恢复、发送和停止、历史与实时消息合并、Markdown 和工具活动展示 |
| `src/requests/` | 审批、工具提问、消息追问和回答 |
| `src/settings/` | 工作区配置解析、供应商和模型设置 |
| `src/diff/` | 文件变更解析和差异查看 |
| `src/ui/` | 共用图标、可展开的活动行和基础样式 |
| `src-tauri/src/` | Rust 桌面入口和 Codex 子进程管理 |

本项目采用 MIT License。
