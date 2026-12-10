# RillDesk

轻量、可自定义模型供应商的非官方开源 Codex 桌面客户端。Tauri 2 用系统 WebView 显示 Svelte 界面，Rust 通过 stdio 启动本机的 `codex app-server`。界面复用当前 `CODEX_HOME`，默认是 `~/.codex`。

## 运行

安装 Rust、Node.js、本机 Codex CLI 和 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。目前在 Linux x86-64 上用 Codex CLI `0.175.0` 验证过。

```bash
npm ci
npm run tauri dev
```

首次打开后选择工作区。设置里可以指定 `codex` 二进制路径，并为各工作区选择新会话的模型供应商、模型 ID、推理强度、沙箱和审批策略。使用 OpenAI 默认供应商时，可复用 `codex login` 的认证。

添加和编辑自定义供应商时，「保存到 Codex 配置」会修改当前 Codex 配置。API Key 字段填写环境变量名，启动程序的环境需要包含对应变量。

## 开发

检查前端类型并构建可执行文件。

```bash
npm run check
npm run tauri build -- --no-bundle
```

Linux x86-64 的可执行文件位于 `src-tauri/target/release/rilldesk`。

## 源码

- `src/App.svelte` 提供工作区、会话、审批、变更和设置界面。
- `src/codex.ts` 维护 JSON-RPC 请求和事件。
- `src-tauri/src/main.rs` 管理 Codex 子进程。

本项目采用 MIT License。
