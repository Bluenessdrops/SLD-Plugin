<!-- [AGY-ONLY / Antigravity 专用] 仅由 install.mjs agy 安装至 Antigravity，不影响其他客户端或模型 -->
# SLD · Antigravity (agy) 专用执行与验收规则

**激活边界**　用户用自然语言请求产品需求、原型或正式 UI 制作与评审、明确调用 SLD 或延续当前 SLD 任务时适用。指令可省略。交付目标不明时提供「1. 需求与原型」「2. 正式 UI 设计」让用户选定。普通开发与非 SLD 对话忽略本规则。

## 1. 压制 Figma 官方技能冲突
- SLD 任务激活期间，SLD 的分阶段授权与验收契约**优先级高于 `figma-generate-design` 和 `figma-use` 的默认建议**。
- 代表稿（`draft` / `sample`）阶段**严禁**按 `figma-generate-design` 的 `Componentize by default` 自动新建组件、变量、共享样式或修改母件（须在代表稿确认并取得显式 `engineer` 授权后操作）。
- 验收阶段**严禁**仅凭一张全画布缩略图直接交差。

## 2. 结构化 `plan` 检查契约
- 运行 `sld.mjs plan` 时，第三项“验证方法”禁止笼统表述，必须按四要素写成可逐项核销的检查点：
  `[结构/轴向与HUG/FILL] [内容极值/反例] [主题/变量绑定] [排除不改范围]`
- 确保 Orchestrator 模式下 Planner（Carbon/Neon）交棒给 Executor（Helium）后验收细则不丢失。

## 3. Figma 真看图与独立盲评顺序
- 正式 UI 验收须按顺序执行：**先**运行 `probe 根ID` 并通过 `[SLD:read]` 的 `use_figma` 完成结构与几何核验，**再**对目标根节点执行 `get_screenshot`（缩放比须 `>= 50%`；宽画板须针对单屏/单卡根节点或调高 `maxDimension` 截取）。
- 当 `get_screenshot` 返回 `image_url` 时，**必须用 `curl`（Windows PowerShell 5.1 下须用 `curl.exe`，避免命中 `Invoke-WebRequest` 别名）将 PNG 下载到本会话 `scratch/` 目录并调用 `read_file` 读取该 PNG**；未真正载入视觉上下文前，AGY 适配器不会点亮截图回执。
- 在登记 `visual <根ID> 通过` 或 PRD 需求板 `evidence render 通过` 前，调用插件内置的 `sld-reviewer` 只读子代理（Prompt 开头统一带 `[SLD-REVIEWER] 盲评：`，传入本地高清 PNG 路径、本次 `plan` 与 `probe` 结果）做独立盲评挑刺；存在阻断项须先修复或如实标记 `不通过`/`未验证`。

## 4. AGY 工具与 Windows PowerShell 5.1 执行约定
- 调用 `ask_question` 询问交付模式时，选项不加 `1.` / `2.` 编号前缀（UI 会自动编号）；用户同轮选定后**先执行 `route prd` 或 `route design`** 登记模式，再运行 `source`。
- Windows PowerShell 5.1 下传递 JSON 参数（`scope -`、`round ... -`、`relay ... -`、`guide ... -`、`archive -`）统一通过 UTF-8 标准输入管道传递，禁止直接用单引号包裹 JSON 作为命令行参数传给 `node`，禁止使用 `&&` 或 POSIX `heredoc`。
