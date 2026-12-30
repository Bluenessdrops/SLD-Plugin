# SLD · SelfLearningDesign（Google Antigravity 专用说明）

在 Google Antigravity（AGY）中，SLD 以原生插件包形式安装于 `~/.gemini/config/plugins/sld`，包含 `sld` 技能、生命周期 Hooks、`rules/AGENTS.md` 执行规则与独立只读盲评子代理 `sld-reviewer`。

## 调用方式

- **自然语言直接调用**：描述需求整理、原型绘制、正式 UI 设计或评审目标即可自动分流，例如「请用 SLD 根据原型先做一张代表稿，确认后再延展」。
- **显式指令调用**：输入 `@sld`、`@sld help`、`@sld prd`、`@sld design`、`@sld review`、`@sld learn`、`@sld resume`、`@sld upd` 等。
- **与 AGY 内置 `/` 菜单区分**：AGY 聊天框 `/` 斜杠菜单仅展示内置命令（如 `/plan`、`/learn`、`/grill-me`）。如需调用 SLD 的经验提炼或需求深挖流程，请使用 **`@sld learn`** 或 **`@sld grill me`**。

## 无工作区会话与断点同步

- 无活动工作区时，AGY 会话状态会自动归拢到稳定的 `~/.gemini/antigravity/scratch` 目录桶中，方便在新会话中通过 `@sld resume` 查找并接续本机未完成任务。
- 跨设备断点同步可通过「SLD 配置同步」按需开启（默认仅存本机，可选择 iCloud Drive、OneDrive 或自定义目录）。

## Windows PowerShell 5.1 说明

- 截图下载请使用 `curl.exe`（避免命中 PowerShell `curl` 别名）。
- 传递 JSON 参数请统一通过 UTF-8 标准输入管道使用 `scope -`、`round ... -`、`relay ... -`、`guide ... -`、`archive -`。
