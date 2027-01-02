// Owner-side analysis. No transport, scheduler, raw project data or publisher.
// The archive supplies the receipt sequence, revision and consent metadata;
// the feedback payload cannot supply its own authorization.
import {validateReport} from './feedback-report.mjs'
import {consentScope} from './sharing.mjs'
import {check,hash} from './notes.mjs'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const validNumber=n=>Number.isSafeInteger(n)&&n>=0
const validTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t
export const empty=()=>({cursor:0,rows:{},last:null})
const sum=values=>values.reduce((a,b)=>{
  check(validNumber(a+b),'合计超出可核实范围。')
  return a+b
},0)
export function facts(r){
  const issues=new Map(),repairs=new Set()
  for(const c of r.checks){
    const row=issues.get(c.issue)||{target:c.target,rule:c.rule,part:c.part,first:c.action,
      final:null,found:0,recurred:0,failed:0,repairs:0,uncertain:0}
    check(c.rule===row.rule&&c.part===row.part&&c.target===row.target,'同一问题的定位信息冲突。')
    check(c.turn===null||c.action==='repair','返工轮次关联异常。')
    if(row.final==='verified')check(c.action==='recurred','复验通过后不能直接重记失败。')
    if(row.final==='repair')check(['repair-failed','verified'].includes(c.action),'修复结果未核实。')
    if(c.action==='repair-failed')check(row.final===null||row.final==='repair','缺少修正记录。')
    if(c.action==='found'){
      check(!row.final,'同一问题首次发现重复。')
      row.found++
    }
    if(c.action==='recurred'){
      check(!row.final||row.final==='verified','复发记录与复验顺序冲突。')
      row.recurred++
    }
    if(c.action==='repair'){
      row.repairs++
      if(c.turn)repairs.add(c.turn)
      else row.uncertain++
    }
    if(c.action==='repair-failed')row.failed++
    row.final=c.action
    issues.set(c.issue,row)
  }
  const durations=r.tools.map(x=>x.elapsedMs)
  if(r.toolUnionMs!==null){
    check(durations.length&&durations.every(validNumber)&&r.toolUnionMs>=Math.max(...durations)&&
      r.toolUnionMs<=sum(durations),'工具用时与并行区间不一致。')
  }
  return {kind:r.kind,workflow:r.workflow,mode:r.mode,targets:r.targets,
    issues:[...issues.values()],lessons:r.lessons,experience:r.experience,
    turns:r.turns.map((t,i)=>({phase:t.phase,seconds:t.seconds,tokens:t.total,repair:repairs.has(i+1)})),
    tools:r.tools,wait:r.toolUnionMs,added:r.project?.added??null,
    // Snapshot totals are deliberately not additive. Only retain the coverage flag.
    coverage:r.project?.coverage??null,
    environments:r.environments.map(({client,phase,model,effort,sld})=>({client,phase,model,effort,sld}))}
}
export function advance(base,changes){
  check(validNumber(base.cursor)&&Array.isArray(changes),'增量位置无效。')
  const next=structuredClone(base)
  for(const item of changes){
    check(item.seq===next.cursor+1&&validTime(item.at)&&(!next.last||item.at>=next.last),'归档顺序不完整。')
    next.cursor=item.seq
    next.last=item.at
    if(item.state!=='archived'||item.authorized!==true||item.scope!==consentScope)continue
    check(typeof item.id==='string'&&uuid.test(item.id)&&validNumber(item.revision)&&item.revision>0,'缺少可信回执和修订编号。')
    const r=validateReport(item.report)
    check(r.kind!=='learn'||!r.checks.length,'学习候选不能夹带验收事件。')
    check(item.proof===hash(r),'归档内容与回执不一致。')
    const old=next.rows[item.id]
    if(old){
      if(item.revision<old.revision)continue
      if(item.revision===old.revision){
        check(old.proof===item.proof,'同一回执版本存在冲突。')
        continue
      }
      check(old.facts.kind===r.kind&&old.facts.workflow===r.workflow,'修订不能跨记录类别。')
    }
    next.rows[item.id]={first:old?.first??item.seq,at:old?.at??item.at,changed:item.seq,
      updated:item.at,revision:item.revision,proof:item.proof,facts:structuredClone(facts(r))}
  }
  return next
}

// The injected store stages data independently of its cursor. A failed readback
// leaves the old cursor intact. A lost commit response is reconciled by reading.
export function refresh(reader,store){
  const before=store.current()
  const batch=reader.after(before.cursor)
  const next=advance(before,batch.changes)
  check(next.cursor===batch.through,'归档截点不一致。')
  if(next.cursor===before.cursor)return before
  const key=hash(next)
  store.stage(key,structuredClone(next))
  check(hash(store.read(key))===key,'增量结果回读失败。')
  try{store.commit(hash(before),key)}catch{ /* The commit may have succeeded. */ }
  check(hash(store.current())===key,'进度未核实，需要重新读取。')
  return next
}
const table=(list,key)=>{
  const counts=new Map()
  for(const x of list){
    const label=key(x)??'unknown'
    counts.set(label,(counts.get(label)||0)+1)
  }
  return Object.fromEntries([...counts].sort(([a],[b])=>a.localeCompare(b)))
}
function statistics(values){
  const known=values.filter(validNumber).sort((a,b)=>a-b),n=known.length
  const median=n?(known[Math.floor((n-1)/2)]+known[Math.floor(n/2)])/2:null
  return {total:n?sum(known):null,known:n,missing:values.length-n,median,p90:n?known[Math.ceil(n*.9)-1]:null}
}
const metrics=turns=>({tokens:statistics(turns.map(t=>t.tokens)),seconds:statistics(turns.map(t=>t.seconds))})
function summarize(rows){
  const all=rows.map(x=>x.facts),stages=all.filter(x=>['review','acceptance'].includes(x.kind))
  const issues=stages.flatMap(x=>x.issues)
  const environments=stages.flatMap(x=>x.environments)
  const turns=stages.flatMap(x=>x.turns)
  const repairs=turns.filter(t=>t.repair)
  const tools=stages.flatMap(x=>x.tools)
  const experience=stages.flatMap(x=>x.experience)
  const projects=all.filter(x=>x.kind==='archive')
  const covered=stages.filter(x=>x.tools.length)
  const phases=Object.keys(table(turns,t=>t.phase))
  return {count:rows.length,byKind:table(all,x=>x.kind),byWorkflow:table(all,x=>x.workflow),
    stages:stages.length,issues:issues.length,occurrences:sum(issues.map(i=>i.found+i.recurred)),
    recurrences:sum(issues.map(i=>i.recurred)),failedRepairs:sum(issues.map(i=>i.failed)),
    verified:issues.filter(i=>i.final==='verified').length,first:table(issues,i=>i.first),final:table(issues,i=>i.final),
    targetCoverage:stages.filter(x=>x.targets!==null).length,
    environments:table(environments,e=>e.client),models:table(environments,e=>e.model),
    effort:table(environments,e=>e.effort),versions:table(environments,e=>e.sld),
    toolUnionMs:statistics(covered.map(x=>x.wait)),tools:table(tools,r=>r.type),
    toolsByType:Object.keys(table(tools,t=>t.type)).map(type=>{
      const group=tools.filter(t=>t.type===type)
      return {type,elapsedMs:statistics(group.map(t=>t.elapsedMs)),errors:sum(group.map(t=>t.failed)),gaps:sum(group.map(t=>t.gaps))}
    }),
    gaps:sum(tools.map(t=>t.gaps)),turns:metrics(turns),repairTurns:metrics(repairs),
    repairEvents:sum(issues.map(i=>i.repairs)),unlinked:sum(issues.map(i=>i.uncertain)),
    expensive:repairs.filter(t=>t.tokens!==null).sort((a,b)=>b.tokens-a.tokens)[0]??null,
    phases:phases.map(phase=>({phase,...metrics(turns.filter(t=>(t.phase??'unknown')===phase))})),
    applied:experience.filter(x=>x.choice==='apply').length,hints:experience.length,
    scenarioPassed:experience.filter(x=>x.choice==='apply'&&x.result==='scenario-passed').length,
    lessons:table(all.flatMap(x=>x.lessons),v=>v.category),
    projects:projects.length,added:Object.fromEntries(['versions','incidents','recurrences','fixes'].map(k=>
      [k,projects.length?sum(projects.map(x=>x.added[k])):null]))}
}

function grouped(rows,all){
  const groups=new Map(),prior=new Map()
  function collect(row,include){
    const f=row.facts
    if(f.kind==='learn'&&!include)return
    if(f.kind==='learn')for(const [i,v] of f.lessons.entries()){
      const key=hash([f.workflow,f.mode,'lesson',v.category])
      const g=groups.get(key)??{key,workflow:f.workflow,mode:f.mode,part:'lesson',rule:v.category,prior:0,
        cases:0,occurrences:0,recurred:0,failed:0,unverified:0,targets:new Set(),changes:[]}
      g.cases++
      if(!v.verified)g.unverified++
      g.changes.push([row.first,row.revision,row.proof,i])
      groups.set(key,g)
    }
    if(!['review','acceptance'].includes(f.kind))return
    for(const [i,v] of f.issues.entries()){
      const unknown=v.rule===null||v.part===null||f.mode===null
      const key=hash([f.workflow,f.mode,v.part,v.rule,unknown?[row.first,i]:null])
      if(!include){
        prior.set(key,(prior.get(key)||0)+v.found+v.recurred)
        continue
      }
      const g=groups.get(key)??{key,workflow:f.workflow,mode:f.mode,part:v.part,rule:v.rule,prior:0,
        cases:0,occurrences:0,recurred:0,failed:0,unverified:0,targets:new Set(),changes:[]}
      g.cases++;g.occurrences+=v.found+v.recurred;g.recurred+=v.recurred;g.failed+=v.failed
      if(v.final!=='verified')g.unverified++
      g.targets.add(row.first+'/'+v.target)
      g.changes.push([row.first,row.revision,row.proof,i])
      groups.set(key,g)
    }
  }
  const selected=new Set(rows.map(r=>r.first))
  for(const row of all)collect(row,selected.has(row.first))
  return [...groups.values()].map(({targets,changes,...g})=>{
    g.prior=prior.get(g.key)||0
    const level=g.recurred||g.failed?'critical':g.occurrences&&g.prior+g.occurrences>1?'repeat':
      g.rule==='visual'||g.part==='visual'||g.part==='lesson'?'author':g.unverified?'verify':'sample'
    return {...g,targets:targets.size,level,version:hash([g.key,changes,g.prior])}
  }).sort((a,b)=>priority.indexOf(a.level)-priority.indexOf(b.level)||b.occurrences-a.occurrences||a.key.localeCompare(b.key))
}
const priority=['critical','repeat','author','verify','sample']

// Use the original month for an amended contribution. Previously reported rows
// are restated separately, never counted as fresh work.
export function analyze(index,after=0,removed=[]){
  check(validNumber(after)&&after<=index.cursor,'月报范围无效。')
  const all=Object.values(index.rows)
  const selected=all.filter(r=>r.changed>after)
  const fresh=selected.filter(r=>r.first>after)
  const revisions=selected.filter(r=>r.first<=after)
  const amendments=[...revisions,...removed]
  const months=[...new Set([...selected,...removed].map(r=>r.at.slice(0,7)))].sort().map(month=>{
    const inMonth=row=>row.at.startsWith(month)
    return {month,newRecords:summarize(fresh.filter(inMonth)),revised:amendments.filter(inMonth).length,
      restated:summarize(all.filter(inMonth))}
  })
  const groups=grouped(selected,all)
  return {after,through:index.cursor,months,current:summarize(fresh),revisions:amendments.length,
    groups:groups.map((g,i)=>({...g,ref:'E'+(i+1)}))}
}

const names={
  method:'可复用方法',execution:'执行偏差',defect:'可复现问题',width:'宽度跟随',icon:'图标固定尺寸',radius:'全圆角',grow:'内容增高',overflow:'越界',overlap:'重叠',
  wrap:'换行',clip:'文字截断',size:'布局尺寸',align:'对齐',marker:'原型标记',graphic:'图形',
  visual:'视觉判断',structure:'结构',runtime:'运行验证',render:'截图'
}
export const name=g=>names[g.rule]||'规则未核实'

const verifiedTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t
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
export function renderMonthly(a,at,from,live=false){
  const x=a.current,top=a.groups.filter(g=>g.level!=='sample'),folded=a.groups.length-top.length
  const out=[live?'# SLD Feedback 月报':'# SLD Feedback 月报 · 离线演示',live?'**作者私有草稿，待人工审核。**':'**模拟数据，仅供检查统计口径。未生成正式月报。**',
    (from?'上次核实日期 '+date(from):'首次汇总')+'　·　截至 '+date(at)+' UTC　·　'+(live?'阶段与归档报告新增 ':'新增 ')+x.count+(live?' 份，修订或撤回 ':' 份，修订 ')+a.revisions+' 份。',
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
    '## 按月覆盖','| 入库月份 | 新增反馈 | '+(live?'修订或撤回':'修订旧记录')+' | 新增发生 | 新增复发 | 更正后当月发生 | 更正后当月复发 |',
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
