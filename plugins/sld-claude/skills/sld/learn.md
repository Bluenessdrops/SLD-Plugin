# 提炼与保存经验

`@sld learn` 处理当前或刚结束的工作。`@sld learn 03`、`@sld learn 03 06 09` 限定复盘问题号。用户也可直接说明要学习什么。询问帮助、解释现状、只读或不保存时只答问题，不发起保存和投稿。

## 选取依据

在任务原目录用 `node "<本技能目录>/scripts/sld.mjs" learn`，其他命令同样带上原会话的 `--session`。指定问题时传实际数字，如 `learn 03 06`。不要把正文拼入命令。返回的 rows 是已有经验，issues 是指定问题的历史，candidates 是有处理和复测依据的线索。按原文和实际交付检查是否遗漏其他经验，不能把意见直接升级成规则。没有可证实的经验时如实说明，不编造案例。

同文件多卡先根据上下文确定原始 Section 和需求。用 `learn show -` 传 `{"section":"10:1","requirement":"pet","issues":["03"]}`。没有活动任务可传 `workflow`（prd 或 design）、`product`、`file`、`section` 和 `requirement` 明确范围。手动经验无画布时用 local。仅在确实无法判断时向用户核对。后续每条命令都带回原 scope 的各字段和最新版本 base，不能跨需求或流程借用历史。所有以 `-` 结尾的命令仅从标准输入接收 JSON。

## 增量与审核

用 `review show 原始SectionID 需求标识 since=2` 查第 2 版之后的复盘变动，保留摘要和受影响的问题号。用 `learn show -` 传入同一范围和 since 查变更行，带 id 查看原始修订历史。inspections 是当前任务的验收线索，先检查高等级复发，再核对具体需求。不得直接把整份任务的警示归入每张卡。相同内容重跑不计新来源。确需恢复旧结论时，核对现版后传 restore=true 和 reason。

已采纳只描述项目内结论。经复验的设计方法可以在本人要求时用 `learn propose -` 准备本机提案。传原 scope、base、id、previous（上次提案版本，首次 0）、trigger（stretch、icons、pills、grow、wrap 或 ellipsis）和单独改写的 practice、applies、exception、method、counterexample。分别写清做法、条件、例外、测法和反例。排除私有材料，不复制项目正文。相同文件的其他需求也可能看到核准后的摘要。

把返回的 scopeKey、编号、提案版本、正反例和影响范围交给本人。只有本人在本地交互终端运行 `node scripts/experience.mjs scopeKey L01` 并写明依据。脚本位于完整技能的 scripts 目录，沿用同一 SLD_REVIEW_HOME。代理不得代审或模拟本人。approve 核准，reject 退回，suspend 停用，restore 恢复。另有待审版本时用 L01@1 指定最近生效的版本。新提案不替代仍有效的旧版。来源修订、问题重开后需重新核实。设备本地审核不验证远端维护者身份，不向其他用户发布。

Local review only. Prepare a separate summary with scope, exceptions, a counterexample and a retest. The person reviewing the evidence decides in a local terminal. Never act on their behalf. No publication or cross-device approval.

## 先保存个人副本

提炼前按同一做法、场景和适用边界查重。相同做法复用已有 key，反例、不同原因或不同适用边界不能仅因标题相似合并。先按用户已有授权确定可写平台。用 `learn save -` 一次传入本轮有依据的项目。示例仅说明格式。

```json
{
  "workflow":"design","product":"Demo","file":"FILE","section":"10:1","requirement":"pet",
  "base":0,"destination":"figma","observed":null,
  "items":[{"key":"labels-compact","issue":"03","title":"受限空间的标签","category":"execution",
    "scenario":"同排展示多个操作","problem":"长标签遮挡操作","cause":"未查组件已有变体",
    "solution":"复用短文案变体","rule":"可用宽度不足时先核对组件内已有的紧凑展示规则",
    "exception":"可滚动且无需全部同时可见时保留完整文案","evidence":"同宽同语言复测，未见遮挡","status":"已验证"}]
}
```

- 实际复盘用 issue 关联永久问题号。独立经验省略 issue，改给稳定 source 区分不同案例，重复提炼不要换 source。一个方法来自不同问题时，在 items 用相同 key 逐个给出来源和证据。L01 等经验号独立于问题号。相同来源更新原记录，独立来源增加次数，保留过往变化和执行环境。
- category 可选 preference 个人偏好、project 项目决定、defect 可复现问题、execution 已有规则未执行、method 可复用方法。未经证实的原因标记假设。status 默认待验证，已验证必须有复测依据。仅在有明确决策时标已采纳。已失效、已采纳都写 reason，保留历史。任何状态都不会自动修改正式规则。
- `save` 写入个人记录和 Markdown 草稿，返回 copy.draft。原始正文、手工批注和设备信息不发往公开库。若可写平台只有共享区域，正文也须按可见范围处理，隐私信息只留个人副本。

## 同一需求只维护一个经验区

Figma 用 destination=figma。其他可写的原项目文档或白板用 document。只操作原任务范围内获准的载体，不能为了记经验而公开文档、邀请协作者或改动原稿。没有明确的可写平台、权限不足或写回失败，直接使用下文的 Markdown 交付。

1. 先只读核实原卡、手工批注和可用空间。用稳定 marker 查已有经验区。observed 传实际经验区节点，不能填复盘卡或原始 Section。只有确认空位并获准创建时才填 null。已有多个候选先定位，无回执先查实物。
2. create 只建一次。update 按 affected 永久编号原位更新，保留其他行及手工批注。locate 先找回原节点，再提交相同项与实际 observed 核对。none 不重写。文档将经验作为原页独立的纵向段落，保留稳定锚点。对平台仅呈现 rows 中的经验、适用边界、证据、状态和问题号，不能贴出完整 JSON。
3. Figma 在原 Section 右侧、复盘卡下方的空位建立纵向经验卡。先核对页面、字体、坐标和授权节点。用 `learn canvas -` 在最新 scope 和 base 外传 `"observed":null,"x":1700,"y":940,"font":{"family":"实际字体","style":"实际字重"}`，已有卡改传真实 ID。使用返回的 fileKey 和 code 在原文件调用客户端的 Figma 写入工具，沿用原有授权、技能、标记、目标检查及回读流程。脚本不会自行连接 Figma。定位失败或手工改动冲突时先回读，不能清空、重复创建或绕过写入限制。
4. 回读确认无重叠、无裁切、正文和原有节点正确后才用 `learn receipt -`，在原 scope 上附实际 `{"base":1,"destination":"figma","node":"12:1","rows":{"L01":"12:2"}}`。没有写入回执不得声称已写入平台。

## Markdown 交付

无平台时用 destination=markdown。发布失败或平台不可写时可用 `learn export -`，传最新 scope 和 base。遵循 [共用保存位置](memory.md) 的选择与保护规则。先给出已生成的草稿路径，再让用户选目录。可与首次社区分享一起询问，两个选择互不依赖。

## 私有归档与自愿投稿

- 维护者在个人副本保存后执行 `learn push -`，传最新 scope 和 base。按已核实的本人绑定分流，PRD 与设计分别进入对应私有库的 learn/。仅同步当前需求的经验，回执不确定时先核对远端，不把私有失败转为公开。维护者默认不打扰，不问社区授权。
- 普通用户在个人副本完成后，遵循 [复盘与经验共用授权](memory.md)。只有 learnConsent 为 on 才处理可分享的新增经验。每个方法独立改写成无法识别项目或个人的通用摘要，禁止直接复制原卡、原话、稿件、路径、任务或客户标识。无法确保去标识就不投稿。个人偏好、项目决定、已失效项不投稿。
- 先复核脱敏结果，再用 `learn share -`，传 scope、base、id（如 L01）、redacted=true，以及单独重写的 lesson。lesson 只含 category、basis、scenario、problem、cause、solution、rule、exception。每项正文 2 至 180 字，不带链接或联系方式。basis 为 candidate、spec、reproduced、retested，未验证只能用 candidate。脚本另取允许公开的执行环境，不发私有证据原文。所有投稿只作为候选。明确区分已存个人副本、已入队、未提交，不能把入队当成已归档。
