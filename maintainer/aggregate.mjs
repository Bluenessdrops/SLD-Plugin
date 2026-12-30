// Owner-side analysis. No transport, scheduler, raw project data or publisher.
// The archive supplies the receipt sequence, revision and consent metadata;
// the feedback payload cannot supply its own authorization.
import {validateReport} from '../plugins/sld/skills/sld/scripts/feedback-report.mjs'
import {consentScope} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {check,hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const validNumber=n=>Number.isSafeInteger(n)&&n>=0
const validTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t
export const empty=()=>({cursor:0,rows:{},last:null})
const sum=values=>values.reduce((a,b)=>{
  check(validNumber(a+b),'合计超出可核实范围。')
  return a+b
},0)
function facts(r){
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
function sample(values){
  const known=values.filter(validNumber).sort((a,b)=>a-b),n=known.length
  const median=n?(known[Math.floor((n-1)/2)]+known[Math.floor(n/2)])/2:null
  return {total:n?sum(known):null,known:n,missing:values.length-n,median,p90:n?known[Math.ceil(n*.9)-1]:null}
}
const metrics=turns=>({tokens:sample(turns.map(t=>t.tokens)),seconds:sample(turns.map(t=>t.seconds))})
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
    toolUnionMs:sample(covered.map(x=>x.wait)),tools:table(tools,r=>r.type),
    toolsByType:Object.keys(table(tools,t=>t.type)).map(type=>{
      const group=tools.filter(t=>t.type===type)
      return {type,elapsedMs:sample(group.map(t=>t.elapsedMs)),errors:sum(group.map(t=>t.failed)),gaps:sum(group.map(t=>t.gaps))}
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
export function analyze(index,after=0){
  check(validNumber(after)&&after<=index.cursor,'月报范围无效。')
  const all=Object.values(index.rows)
  const selected=all.filter(r=>r.changed>after)
  const fresh=selected.filter(r=>r.first>after)
  const revisions=selected.filter(r=>r.first<=after)
  const months=[...new Set(selected.map(r=>r.at.slice(0,7)))].sort().map(month=>{
    const inMonth=row=>row.at.startsWith(month)
    return {month,newRecords:summarize(fresh.filter(inMonth)),revised:revisions.filter(inMonth).length,
      restated:summarize(all.filter(inMonth))}
  })
  const groups=grouped(selected,all)
  return {after,through:index.cursor,months,current:summarize(fresh),revisions:revisions.length,
    groups:groups.map((g,i)=>({...g,ref:'E'+(i+1)}))}
}
