// Review annotations only. They never authorize an action, lower quality or alter a verdict.
const cost='HIGH_TOKEN_RISK', pending='DECISION_PENDING', field='EFFECT_UNVERIFIED'
const rows=[
  ['A1.3',[cost,pending,field],'补读及纠正后复验','按首次和续做比较整项用量、等待、返工与人工纠正。降本条件未定。'],
  ['B1',[cost,pending,field],'EGM 完整评审','先保留 16 次评审。按阶段实测用量、漏放与误拦，再定轮数。'],
  ['B2',[field],'独立采集与偏差定位','验证宿主能否发现应读清单和实际输入同时漏项。'],
  ['B3',[pending,field],'修复计划适用范围','实测撤权、用户手改、回退边界和跨会话去重，再考虑扩展修法。'],
  ['B4',[pending,field],'独立复验','核实身份、样本覆盖、环境稳定性。真实误判率和反例数量待评估。'],
  ['B4.model',[cost,pending,field],'由模型运行隔离对照','旧版和新版逐例复验。记录实际用量，比较重复运行的一致性。'],
  ['B5',[pending,field],'筛选经验与核对行动','核实触发条件、例外、来源撤回和误提示。动作相符不能证明经验产生效果。'],
  ['B5.delivery',[cost,pending,field],'向模型送入多条经验','本地筛选不调用模型。多条提示及反例反复送入时，核对用量、重叠率和漏送。'],
  ['B6',[pending,field],'经验成效与复发','核对同题分组、近重复、误放、误拦、返工、人工纠正和后续机会。样本量、观察期及判定条件待实测。'],
  ['B6.model',[cost,pending,field],'模型成对试验','每题两次独立运行，另计重试与完整评审开销。先核实授权、可比预算与实测用量。'],
  ['B7',[pending,field],'Skill 建议修订','核对规则偏差、来源、反例、合并影响与旧版恢复。可改范围与泛化效果待验证。'],
  ['B7.model',[cost,pending,field],'逐项与合并复测','原错例重跑、正反例和新题对照均有高 Token 风险。按实测记录，缺测保留未知。'],
  ['B8',[pending,field],'设计审美与偏好','后置。评审标准及与硬规则的分界待讨论。'],
  ['C1',[pending,field],'项目身份与旧断点归属','检查同名、重命名、分支、路径变化和撤销。跨设备、旧记录归属和真实宿主待核。本地比对不调用模型。'],
  ['C2',[pending,field],'单文件主断点','复核未结项、撤回、例外和原件状态。语义覆盖、跨端恢复和容量待实测。'],
  ['C2.model',[cost,pending,field],'只读新版的独立复核','完整主文送入模型及复验有高 Token 风险。记录实测值，缺测保留未知。'],
  ['C3',[pending,field],'决定的纠正与撤回','复核范围、迟到消息、例外和计划失效。自然语言识别与跨端时钟待验证。'],
  ['C4',[pending,field],'分支与撤销','比较共同基线，显式保留冲突。跨端并发尚待验证。'],
  ['C5',[pending,field],'事项与复发','核实旧编号归属与复发依据，原历史仍缺六条。'],
  ['C6',[pending,field],'依赖追溯','核对漏登材料、变更传播与现场证据。'],
  ['A1.2',[cost,pending,field],'接力连续阅读','模拟宿主核对分段、引用和目标，真实模型送达仍待核。'],
  ['D',[pending,field],'跨设备交接与归档','容量、速度预算待定。当前只验证目录适配器，需异地取回实测。'],
  ['F',[pending,field],'原型业务状态','检查条件、可见含义、跳转和节点。真实回读与产品判断待实测。'],
  ['G',[pending,field],'复盘计量与归档保护','区分尝试、复发与轮次，实际空间回收未执行。'],
  ['J',[pending,field],'外部资料意图','按链接核对否定、用途和分支身份。复杂表达待验证。'],
  ['K',[pending,field],'宿主与面板核验','核对真实加载和阻止副作用的回读。安装不证明当前会话生效。'],
  ['C3.model',[cost,pending,field],'从长交接提取和复核改口','本地计算不调用模型。整份历史反复送入模型时记录用量、重试和遗漏。']
]
export function reviewFocus(id) {
  return rows.filter(([key])=>id===undefined || key===id)
    .map(([key,tags,item,check])=>({id:key,tags:[...tags],item,check}))
}
export const flags=id=>({focusId:id,markers:reviewFocus(id)[0].tags})
export function focusSummary() {
  const labels={[cost]:'高 Token 风险',[pending]:'方案待定',[field]:'效果待验证'}
  return reviewFocus().map(({id,item,tags,check})=>
    id+'　'+item+'　'+tags.map(k=>'【'+labels[k]+'】').join('')+'\n  '+check).join('\n')
}
