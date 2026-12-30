// Project-local evidence. Never include this ledger in the community payload.
const ruleTitle={
  width:'宽度跟随',icon:'图标固定尺寸',radius:'全圆角变量',grow:'容器增高',overflow:'内容越界',
  overlap:'元素重叠',wrap:'长文换行',clip:'文本截断',size:'布局尺寸',align:'对齐与间距',
  marker:'原型标记',graphic:'图形与符号',visual:'目检',structure:'其他结构',runtime:'运行验证',render:'截图'
}
const hint={
  width:'先查父级可用宽度、内层固定宽度及最大宽度。',icon:'检查图标槽固定规格和等比约束。',
  marker:'对照图例、真实数据状态和 Q 编号，复查对应位置与说明。',
  radius:'核对全部四角的变量绑定及作用模式下的 999 值。',grow:'检查内容行高、内距和父层高度约束。',
  wrap:'检查剩余宽度、自动高度与最大行数。',clip:'核实省略规则及裁切容器。',
  overlap:'检查同排兄弟节点的空间分配和间距。',size:'对照已确认的轴向预期，排查内层约束。',
  overflow:'核实父层内距及宽高限制。'
}
const has=(o,k)=>Object.hasOwn(o,k)
export function acceptanceText(s){
  const warnings=priorities(s)
  const gaps=Object.values(s.verification||{})
  if(!warnings.length&&!gaps.length&&!s.inspections?.length)return ''
  const rows=(s.inspections||[]).map(x=>{
    const logged=x.events.filter(e=>e.kind==='repair')
    return [x.id+' · '+ruleTitle[x.rule]+' · '+({open:'待修正',repairing:'待复验',verified:'复验通过'})[x.status],
      ...logged.map(e=>'v'+e.rev+' '+e.method+' · 预防 '+e.prevention+' · '+
        (e.cost?'整轮截至采样点 '+e.cost.tokens+' tokens，'+(e.cost.seconds??'未知')+' 秒':'用量未单独统计'))].join('\n')
  })
  return ['## 验收与返工',...warnings,...gaps.map(x=>'未验证 · '+x),...rows].join('\n\n')
}
const label=x=>x.level===3?'🔴 严重警示':x.level===2?'🟠 重点警示':'🟡 首次发现'
const keyOf=(root,part,rule,node)=>JSON.stringify([root,part,rule,node])
function classify(text){
  if(/重叠/.test(text))return 'overlap'
  if(/裁切|越界/.test(text))return 'overflow'
  if(/对齐|间距|居中|距根/.test(text))return 'align'
  if(/图标|符号|点号/.test(text))return 'graphic'
  if(/期望|FIXED|FILL|HUG/.test(text))return 'size'
  return 'structure'
}
export function missingCheck(s,root,part,description){
  const m=s.verification??={}
  m[JSON.stringify([root,part])]=description
}
export function clearCheck(s,root,part){
  if(s.verification)delete s.verification[JSON.stringify([root,part])]
}
export function checkResult(s,root,part,failures,gaps=[],elapsedMs=null,covered=null){
  const time=new Date().toISOString()
  if(Number.isSafeInteger(elapsedMs)&&elapsedMs>=0){
    const end=Date.parse(time)
    const timing=s.feedbackTiming??={}
    const tools=timing.tools??=[]
    tools.push({type:part,start:end-elapsedMs,end,failed:failures.length,gaps:gaps.length})
  }
  if(gaps.length)missingCheck(s,root,part,gaps.join(' / '))
  else clearCheck(s,root,part)
  const issues=s.inspections??=[]
  const broken=new Set()
  for(const item of failures){
    const message=typeof item==='string'?item:item.message
    const rule=typeof item==='string'?classify(item):item.rule
    const nodes=message.match(/I?\d+:\d+(?:;\d+:\d+)*/g)
    const node=typeof item==='string'?(nodes?.join('→')||root):item.node
    const key=keyOf(root,part,rule,node)
    if(broken.has(key))continue
    broken.add(key)
    let row=issues.find(r=>r.key===key)
    if(!row){
      const same=issues.filter(r=>r.rule===rule)
      row={id:'A'+String(issues.length+1).padStart(3,'0'),key,root,node,part,rule,
        occurrences:0,repairs:0,failedRepairs:0,level:same.length?2:1,events:[]}
      issues.push(row)
      for(const peer of same)peer.level=Math.max(2,peer.level)
    }
    const event={rev:s.rev,at:time,message,elapsedMs,kind:'found'}
    if(row.status==='verified'){
      row.level=3;event.kind='recurred'
    }else if(row.status==='repairing'){
      row.level=3;row.failedRepairs++;event.kind='repair-failed'
    }else if(row.status==='open'){
      if(row.lastRev===s.rev)continue
      event.kind='still-open'
    }
    if(['found','recurred'].includes(event.kind))row.occurrences++
    row.status='open'
    row.lastRev=s.rev
    row.events.push(event)
  }
  for(const row of issues){
    if(row.root!==root||row.part!==part||row.status==='verified'||broken.has(row.key))continue
    // A new successful probe may confirm an external fix. Gaps or missing targets never do.
    if(gaps.length||failures.length||s.rev<row.lastRev||!covered&&s.rev===row.lastRev&&row.status!=='repairing')continue
    if(typeof covered==='function'&&!covered(row))continue
    if(covered instanceof Set&&!row.node.split('→').every(k=>covered.has(k)))continue
    const start=row.events.at(-1)
    row.events.push({kind:'verified',rev:s.rev,at:time,elapsedMs,
      intervalMs:start?Math.max(0,Date.parse(time)-Date.parse(start.at)):null})
    row.status='verified';row.lastRev=s.rev
  }
}
export function repair(s,id,method,prevention,sample){
  const row=s.inspections?.find(r=>r.id===id)
  if(!method?.trim()||!prevention?.trim()||!row||row.status!=='open'||s.pending||s.recovering||s.reviewOnly||s.rev<=row.lastRev)
    throw Error('先完成修正并取得新版回执，再用 repair A编号 "修法" "可优化项"。')
  const measured=Number.isSafeInteger(sample?.total)&&sample.total>=0&&sample.start&&sample.through
  const cost=measured?{basis:'turn',from:sample.start,through:sample.through,tokens:sample.total,seconds:sample.seconds??null}:null
  row.events.push({kind:'repair',rev:s.rev,at:new Date().toISOString(),method,prevention,cost})
  row.status='repairing';row.repairs++
  return id+' 已登记返工，需重新验收。用量为整轮观测值，不作单项消耗。'
}
export function advice(row){
  return label(row)+' '+row.id+' '+ruleTitle[row.rule]+' · '+row.node+' · '+row.occurrences+' 次'+(row.occurrences>1?'，修复后复发 '+(row.occurrences-1)+' 次':'')+'，返工 '+row.repairs+' 次，失败 '+row.failedRepairs+' 次。'+
    (hint[row.rule]||'对照上次通过与本次失败的版本和需求变化。')+(row.level===3?' 对比最后通过与本次失败之间的改动，检查同类实例。':'')
}
export function priorities(s){
  return [...(s.inspections||[])].sort((a,b)=>b.level-a.level).filter(r=>r.status!=='verified'||r.level>1)
    .map(r=>advice(r)+(r.status==='verified'?' 已复验，后续重点检查。':r.status==='repairing'?' 待复验。':' 未解决。'))
}
export function outstanding(s){
  return [...(s.inspections||[]).filter(r=>r.status!=='verified').sort((a,b)=>b.level-a.level).map(r=>advice(r)+(r.status==='repairing'?' 待复验。':' 待修正。')),
    ...Object.values(s.verification||{}).map(s=>'未验证 · '+s)]
}
// Transfer only a compact index. Personal notes, timings, repair text and raw samples stay local.
export function portableEvidence(s){
  const out={}
  if(s.inspections?.length)out.inspections=s.inspections.map(({id,key,root,node,part,rule,status,occurrences,repairs,failedRepairs,level,lastRev})=>
    ({id,key,root,node,part,rule,status,occurrences,repairs,failedRepairs,level,lastRev}))
  if(Object.keys(s.verification||{}).length)out.verification=s.verification
  return out
}
export function validEvidence(r){
  const str=x=>typeof x==='string'&&x.length<=1000
  const rows=r.inspections??[]
  return Array.isArray(rows)&&rows.every((x,i)=>x&&x.id==='A'+String(i+1).padStart(3,'0')&&
    [x.root,x.node,x.part,x.rule].every(str)&&has(ruleTitle,x.rule)&&x.key===keyOf(x.root,x.part,x.rule,x.node)&&
    [1,2,3].includes(x.level)&&['verified','open','repairing'].includes(x.status)&&
    [x.occurrences,x.repairs,x.failedRepairs,x.lastRev].every(n=>Number.isSafeInteger(n)&&n>=0))&&
    (!r.verification||typeof r.verification==='object'&&!Array.isArray(r.verification)&&
     Object.entries(r.verification).every(([k,v])=>k.startsWith('["')&&typeof v==='string'))
}
