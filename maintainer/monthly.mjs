import {randomUUID} from 'node:crypto'
import {hash,check} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {analyze} from './aggregate.mjs'
import {requireOwner,name} from './review.mjs'

const verifiedTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t
const digest=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
const date=t=>t.slice(0,10)
export function nextMonth(iso){
  check(verifiedTime(iso),'缺少可信时间。')
  const d=new Date(iso),day=d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth()+1)
  const end=new Date(d)
  end.setUTCMonth(end.getUTCMonth()+1,0)
  d.setUTCDate(Math.min(day,end.getUTCDate()))
  return d.toISOString()
}

const phases={request:'请求',draft:'草稿',sample:'代表稿',batch:'批量延展',verification:'验收',review:'复盘',repair:'返工',delivery:'交付',unknown:'多阶段或未核实'}
const level={critical:'严重警示',repeat:'重点警示',verify:'待复验',author:'作者判断',sample:'留存抽查'}
const num=v=>v===null?'未知':v.toLocaleString('en-US')
const label={unknown:'未知',review:'复盘',learn:'提炼经验',acceptance:'验收',archive:'归档',design:'设计',prd:'需求',general:'通用',
  concept:'从零到一',extend:'延展',asset:'素材',structure:'结构',trial:'自适应测试',visual:'视觉',render:'截图',runtime:'运行验证'}
const distribution=x=>Object.entries(x).map(([k,n])=>(label[k]||k)+' '+n).join('、')||'未取得可用记录'
const sample=v=>num(v.total)+'（'+v.known+'/'+(v.known+v.missing)+'）'
export function renderMonthly(a,at,from){
  const x=a.current,top=a.groups.filter(g=>g.level!=='sample'),folded=a.groups.length-top.length
  const out=['# SLD Feedback 月报 · 离线演示','**模拟数据，仅供检查统计口径。未生成正式月报。**',
    (from?'上次核实日期 '+date(from):'首次汇总')+'　·　截至 '+date(at)+' UTC　·　新增 '+x.count+' 份，修订 '+a.revisions+' 份。',
    '## 优先复核','']
  for(const g of top){
    if(g.part==='lesson'){
      out.push('- **'+g.ref+'　'+name(g)+' · 候选**　'+g.cases+' 条，其中 '+g.unverified+' 条待验证。只有分类信息，需补正例、反例和适用范围。')
      continue
    }
    const desc=g.recurred?'对照最后一次通过的版本，检查母件与实例。':
      g.failed?'核对修复后仍然失败的用例。':g.rule==='visual'||g.part==='visual'?'请作者结合原稿判断。':
      g.level==='repeat'?'先复测共同场景，再判断是否同源。':'补充复验依据。'
    const context=[label[g.workflow],label[g.mode],label[g.part]].filter((v,i,arr)=>v&&arr.indexOf(v)===i).join(' / ')
    out.push('- **'+g.ref+'　'+name(g)+' · '+level[g.level]+'**　'+context+'。'+g.cases+' 条问题记录，发生 '+g.occurrences+
      ' 次，复发 '+g.recurred+' 次，修复失败 '+g.failed+' 次，末次未证实解决 '+g.unverified+' 条。'+(g.prior?'另有 '+g.prior+' 次历史同类记录。':'')+desc)
  }
  if(!top.length)out.push('本期没有需优先复核的分组。')
  if(folded)out.push('', '另有 '+folded+' 组普通修复已复验，可抽查。')
  const l=x.lessons
  out.push('',x.expensive?'Token 用量最高的关联返工轮次为 '+num(x.expensive.tokens)+' Token，用时 '+num(x.expensive.seconds)+' 秒。整轮可能含其他工作。':'缺少可比较的关联返工轮次。',
    '本期新增经验候选中，可复用方法 '+(l.method||0)+' 条，执行偏差 '+(l.execution||0)+' 条，可复现问题 '+(l.defect||0)+' 条。采纳须由作者另行审核。',
    '## 按月覆盖','| 入库月份 | 新增反馈 | 修订旧记录 | 新增发生 | 新增复发 | 更正后当月发生 | 更正后当月复发 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |')
  for(const {month,newRecords:n,revised,restated:r} of a.months)out.push('| '+[month,n.count,revised,n.occurrences,n.recurrences,r.occurrences,r.recurrences].join(' | ')+' |')
  out.push('', '修订替换原月份的贡献。优先复核包含本次修订，以下用量与事件仅统计新入库记录。',
    '## 问题与复验',
    '新增报告按来源统计为 '+distribution(x.byKind)+'。按任务统计为 '+distribution(x.byWorkflow)+'。',
    '共 '+x.stages+' 份复盘或验收报告，记录 '+x.issues+' 条问题。首次发现 '+(x.first.found||0)+' 条，复发 '+x.recurrences+' 次，修复尝试 '+x.repairEvents+' 次，修复失败 '+x.failedRepairs+' 次。',
    (x.issues?'最后一次观察为复验通过的有 '+x.verified+'/'+x.issues+' 条。':'本期没有新增问题证据。')+
      (x.stages?x.targetCoverage+'/'+x.stages+' 份报告有目标数量。':'')+'逐稿首检及最终通过率未知。'+
      (x.toolsByType.length?'工具证据缺口 '+x.gaps+' 项。':'工具记录缺失。'),
    '经验提示 '+x.hints+' 次，声明采用 '+x.applied+' 次，其中对应场景通过 '+x.scenarioPassed+' 次。不能据此判断审美提升。',
    '## 可核实的消耗','括号内为有读数的样本数与记录数。空缺不按零计算。','',
    '| 口径 | Token | 秒 |','| --- | ---: | ---: |')
  for(const r of x.phases)out.push('| '+phases[r.phase]+' | '+sample(r.tokens)+' | '+sample(r.seconds)+' |')
  out.push('| 全部观测轮次 | '+sample(x.turns.tokens)+' | '+sample(x.turns.seconds)+' |',
    '| 其中关联返工 | '+sample(x.repairTurns.tokens)+' | '+sample(x.repairTurns.seconds)+' |','',
    '另有 '+x.unlinked+' 次修正缺少整轮关联。工具等待合并同一份报告内的并行区间后为 '+sample(x.toolUnionMs)+' 毫秒。等待和返工均不再叠加到总耗时。',
    '## 工具与运行环境',
    ...x.toolsByType.map(t=>'- '+(label[t.type]||t.type)+'　调用耗时 '+sample(t.elapsedMs)+' 毫秒，失败项 '+t.errors+'，缺证项 '+t.gaps+'。'),
    '不同工具可能并行，分类耗时不可直接相加。客户端环境片段按记录计数，'+
      distribution(x.environments)+'。',
    '模型分布为 '+distribution(x.models)+'。推理强度分布为 '+distribution(x.effort)+'。SLD 版本分布为 '+distribution(x.versions)+'。',
    '现有字段无法核实首次上手、跨端交接质量或版本回归。',
    '## 项目归档与统计边界',
    x.projects?'收到 '+x.projects+' 份归档报告。仅按项目增量记录 '+x.added.versions+' 个版本、'+x.added.incidents+' 次发生和 '+x.added.recurrences+' 次复发，单独列示。':'本期无新增项目归档报告。',
    '一份反馈不能代表一个独立用户或一个完整项目。相同类型仅作筛选线索。跨报告无法核实同源时不合并问题，项目快照不与阶段事件相加。样本不足时不比较模型优劣。')
  return out.filter(Boolean).map((line,i,lines)=>{
    const block=line.startsWith('|')?'|':line.startsWith('- ')?'- ':null
    const separator=block&&lines[i-1]?.startsWith(block)?'\n':'\n\n'
    return (i?separator:'')+line
  }).join('')+'\n'
}

// Metadata is fetched independently. A reminder never reads the journal,
// invokes a model, mutates report timestamps or grants permission to write.
function inspect(port){
  requireOwner(port)
  const m=port.metadata()
  check(m?.verified===true&&digest(m.indexHash)&&Number.isSafeInteger(m.cursor)&&m.cursor>=0&&
    Number.isSafeInteger(m.changed)&&m.changed>=0&&m.changed<=m.cursor&&
    (m.changed?verifiedTime(m.first):m.first===null)&&
    (m.latest===null||m.latest?.verified===true&&verifiedTime(m.latest.at)&&digest(m.latest.proof)&&
      Number.isSafeInteger(m.latest.through)&&m.latest.through>0&&m.latest.through<=m.cursor),'月报状态无法核实。')
  return m
}
const uncovered=m=>m.changed>(m.latest?.through??0)
export function authorSession(port){
  let asked=false,pending=null
  function reminder(point,now=new Date().toISOString()){
    if(asked||!['startup','task-ended'].includes(point))return null
    try{
      const m=inspect(port)
      if(!uncovered(m)||!verifiedTime(now)||now<=nextMonth(m.latest?.at??m.first))return null
      asked=true
      pending={id:randomUUID(),head:hash(m)}
      return {id:pending.id,question:m.latest?'距离上次更新 Feedback 月报已超过一个月。要现在生成一份月报吗？':
        '首条有效反馈入库已超过一个月。要现在生成首份月报吗？',choices:['现在生成','暂不生成']}
    }catch{return null}
  }
  function generate(command,now=new Date().toISOString()){
    const invitation=pending
    pending=null
    if(command.kind!=='direct'&&!(command.kind==='accept'&&invitation&&command.id===invitation.id))return {state:'skipped'}
    const before=inspect(port)
    if(command.kind==='accept')check(hash(before)===invitation.head,'提示后版本已变化，请重新核实。')
    if(!uncovered(before))return {state:'empty'}
    check(verifiedTime(now)&&(!before.latest||now>before.latest.at),'时间或报告版本异常。')
    check(port.authorized('monthly',hash(before))===true,'等待作者本人确认。')
    const index=port.statistics()
    check(index.cursor===before.cursor&&hash(index)===before.indexHash&&index.last<=now,'统计快照未核实。')
    const after=before.latest?.through??0
    const data=analyze(index,after)
    check(data.current.count+data.revisions>0,'本期没有可汇总的记录。')
    const body=renderMonthly(data,now,before.latest?.at)
    const draft={at:now,after,through:before.cursor,body,proof:hash([now,after,before.cursor,body])}
    check(hash(inspect(port))===hash(before),'身份、归档或月报状态已变化。')
    // The simulated writer must atomically compare the source and previous head.
    // An interrupted response is not permission to append again.
    try{port.compareAndWrite(hash(before),structuredClone(draft))}catch{ /* reconcile below */ }
    try{
      const saved=inspect(port).latest
      if(saved?.proof===draft.proof&&saved.at===now&&saved.through===draft.through&&
         hash(port.readReport(saved.proof))===hash(draft))return {state:'verified',draft}
    }catch{ /* unreadable */ }
    return {state:'unverified',proof:draft.proof}
  }
  return {reminder,generate}
}
