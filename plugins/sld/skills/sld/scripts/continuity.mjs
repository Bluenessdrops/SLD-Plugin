// C4–C6. No network, no external writes and no implicit choice of a winner.
import {isDeepStrictEqual as same} from 'node:util'
import {createHash} from 'node:crypto'
import {flags} from './focus.mjs'
import {lineageRecords} from './sync.mjs'
import {listProjects} from './projects.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const need=(ok,m)=>{if(!ok)throw Error(m)}
const clean=x=>typeof x==='string' && x.trim()===x && x.length>0 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(x)
const id=x=>clean(x)&&/^[\p{L}\p{N}._-]+$/u.test(x)
const distinct=xs=>Array.isArray(xs)&&xs.every(id)&&new Set(xs).size===xs.length
const uniq=xs=>[...new Set(xs)].sort()
const mark=n=>({...flags(n),writePermission:false})
function values(r){
  const data=r.relay?.data??{}
  return new Map([...Object.entries(data).map(([k,v])=>['body/'+k,v]),
    ...Object.entries(r.decisions||{}).map(([k,v])=>['decision/'+k,v]),
    ...(r.todos||[]).map(t=>['todo/'+t.id,t]),
    ...(r.relay?.files||[]).map(f=>['file/'+f.path,f]),
    ...['plan','stage','pending','waiting','checkpoint'].map(k=>['state/'+k,r[k]??null])])
}
export function compareBranches(env,mode,{projectId,left,right}){
  const project=listProjects(env,mode).projects.find(p=>p.projectId===projectId)
  need(left!==right && [left,right].every(k=>project?.heads.some(h=>h.id===k)),'unbound_heads')
  const {records}=lineageRecords(env,mode)
  const a=records.get(left),b=records.get(right)
  need(a&&b&&a.task===b.task,'different_tasks')
  const common=uniq(a.parents.filter(k=>b.parents.includes(k)))
  const missing=common.filter(k=>!records.has(k))
  const parents=new Set()
  for(const k of common){
    const p=records.get(k)
    if(!p)continue
    need(p.task===a.task && p.mode===mode && p.parents.every(v=>common.includes(v)),'broken_lineage')
    for(const prev of p.parents)parents.add(prev)
  }
  const bases=common.filter(k=>!parents.has(k))
  const base=bases.length===1&&!missing.length?records.get(bases[0]):null
  const files=new Map(),items=new Map()
  for(const r of [a,b]){
    for(const f of r.relay?.files||[])files.set(digest([f.path,f.sha256,f.role,f.purpose]),f)
    // Legacy labels group candidates only. Retain every source coordinate.
    for(const [index,line] of (r.relay?.data.next||'').split('\n').entries()){
      const m=line.match(/^\s*[-*]\s+\[([ xX])\]\s+(🔴 )?(.+?)\s*$/)
      if(!m)continue
      if(!items.has(m[3]))items.set(m[3],[])
      items.get(m[3]).push({version:r.id,line:index+1,pinned:!!m[2],open:m[1]===' '})
    }
  }
  const result={...mark('C4'),projectId,left,right,bases,missing,files:[...files.values()],
    items:[...items].map(([text,origins])=>({text,origins})),merged:[],conflicts:[]}
  if(!base)return {...result,status:'unresolved_base'}
  const root=values(base),l=values(a),r=values(b)
  for(const key of uniq([...root.keys(),...l.keys(),...r.keys()])){
    const original=root.get(key),x=l.get(key),y=r.get(key)
    if(same(x,y)&&same(x,original))continue
    if(!same(x,y)&&!same(x,original)&&!same(y,original)){
      result.conflicts.push({key,original:original??null,left:x??null,right:y??null})
      continue
    }
    const take=same(x,original)?y:x
    result.merged.push({key,source:same(x,y)?'both':same(x,original)?'right':'left',
      removed:take===undefined,value:take??null})
  }
  return {...result,status:result.conflicts.length?'conflict':'preview',basis:digest([mode,projectId,left,right,base.id])}
}

const labels={fix:'待修复',decide:'待决策',implement:'待实施',verify:'待验证',deferred:'暂缓',done:'已完成',cancelled:'已取消',conflict:'冲突'}
const closed=s=>s==='done'||s==='cancelled'
function topology(rows){
  const db=new Map(rows.map(r=>[r.id,r]))
  need(db.size===rows.length,'duplicate_node')
  const children=new Map(),remaining=new Map(),order=[]
  for(const r of rows){
    need(id(r.id)&&distinct(r.needs),'invalid_node')
    remaining.set(r.id,r.needs.length)
    if(!r.needs.length)order.push(r.id)
    for(const p of r.needs){
      need(db.has(p),'missing_dependency')
      if(!children.has(p))children.set(p,[])
      children.get(p).push(r.id)
    }
  }
  for(const k of order)for(const n of children.get(k)||[]){
    remaining.set(n,remaining.get(n)-1)
    if(!remaining.get(n))order.push(n)
  }
  need(order.length===rows.length,'dependency_cycle')
  return {db,order}
}
export function workItems(events){
  need(Array.isArray(events),'invalid_events')
  const db=new Map(),seen=new Map()
  for(const e of events){
    need(e&&id(e.itemId)&&id(e.event)&&clean(e.source)&&clean(e.reason)&&Object.hasOwn(labels,e.state)&&
      clean(e.text)&&typeof e.pinned==='boolean'&&distinct(e.needs),'invalid_work_item')
    if(seen.has(e.event)){
      need(same(seen.get(e.event),e),'event_collision')
      continue
    }
    const prev=db.get(e.itemId)
    need(e.previous===(prev?.event??null),'stale_item')
    if(closed(e.state))need(clean(e.evidence),'closure_evidence')
    if(prev?.pinned&&!e.pinned&&!closed(e.state))need(clean(e.unpinEvidence),'reminder_evidence')
    if(prev&&closed(prev.state))need(!closed(e.state)&&clean(e.reopenedBy),'reopen_evidence')
    if(e.duplicateOf!==undefined)need(e.state==='cancelled'&&db.has(e.duplicateOf)&&
      !db.get(e.duplicateOf).duplicateOf&&e.itemId!==e.duplicateOf,'unconfirmed_duplicate')
    const round=(prev?.round||1)+(prev&&closed(prev.state)?1:0)
    db.set(e.itemId,{...structuredClone(e),id:e.itemId,round})
    seen.set(e.event,e)
  }
  const rows=[...db.values()]
  topology(rows)
  const list=rows.map(x=>{
    const blockedBy=x.needs.filter(k=>db.get(k).state!=='done')
    const ready=!blockedBy.length && ['fix','implement','verify'].includes(x.state)
    return {...x,blockedBy,ready,label:labels[x.state]}
  }).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Number(b.ready)-Number(a.ready))
  return {...mark('C5'),list,ready:list.filter(x=>x.ready).map(x=>x.id),
    reminders:list.filter(x=>x.pinned&&!closed(x.state)),history:[...seen.values()]}
}
export function impactOf(nodes,observed){
  need(Array.isArray(nodes)&&Array.isArray(observed),'invalid_graph')
  const {db,order}=topology(nodes)
  const live=new Map(observed.map(x=>[x.id,x.version]))
  need(live.size===observed.length&&observed.every(x=>db.has(x.id)&&clean(x.version)),'unknown_observation')
  const affected=new Map(),results=[]
  for(const k of order){
    const node=db.get(k)
    need(clean(node.version)&&clean(node.source)&&['decision','rule','file','object','evidence','requirement'].includes(node.type),
      'invalid_source')
    const parents=node.needs.filter(p=>affected.has(p))
    const cause=!live.has(k)?'unknown':node.version!==live.get(k)?'changed':parents.length?'upstream':null
    if(cause)affected.set(k,{id:k,cause,parents})
    results.push({id:k,cause,parents})
  }
  return {...mark('C6'),results,affected:[...affected.keys()],basis:digest(nodes)}
}
export function memoryText(m){
  const items=workItems(m.events||[])
  const nodes=m.dependencies||[]
  impactOf(nodes,[])
  const rows=items.list.map(x=>'- '+(x.pinned&&!closed(x.state)?'🔴 ':'')+x.id+' · '+x.label+' · '+x.text+
    ' · 第 '+x.round+' 轮'+(x.blockedBy.length?' · 等待 '+x.blockedBy.join('、'):'')+
    ' · 依据 '+x.source+(x.evidence?' · 证据 '+x.evidence:'')+(x.duplicateOf?' · 并入 '+x.duplicateOf:''))
  const deps=nodes.map(x=>'- '+x.id+' · '+x.type+' · '+x.version+' · '+x.source+(x.needs.length?' · 依赖 '+x.needs.join('、'):''))
  return [rows.length?'## 项目事项与复发记录\n\n'+rows.join('\n'):'',
    deps.length?'## 依赖版本（执行前另核现场）\n\n'+deps.join('\n'):''].filter(Boolean).join('\n\n')
}
export function projectMenu(env,mode,readMain){
  const r=listProjects(env,mode)
  const rows=[]
  for(const p of r.projects){
    if(p.status==='inactive')continue
    // Completed histories remain addressable by version. Only open heads and
    // competing versions of the same task are candidates for project recovery.
    const candidates=p.heads.filter(h=>h.active||p.conflicts.includes(h.task))
    const main=readMain(env,mode,p.projectId)
    const m=main.status==='current'?main.manifest:null
    const reminders=new Set()
    if(m){
      for(const item of m.todos)if(item.pinned&&!item.state)reminders.add(item.text)
      for(const x of workItems(m.events||[]).reminders)reminders.add(x.id+' '+x.text)
    }
    for(const h of candidates)for(const s of h.reminders.split('\n'))if(s.startsWith('  • '))reminders.add(s.slice(4))
    const version=p.preferred??(candidates.length===1?candidates[0].id:null)
    const text=k=>m?main.markdown.slice(m.sections[k].start,m.sections[k].end).split('\n')[0].slice(0,120):null
    rows.push({projectId:p.projectId,name:p.name,status:p.status,heads:candidates.map(x=>x.id).sort(),
      version,main:m?main.version:null,state:text('state'),next:text('next'),reminders:[...reminders]})
  }
  return {mode,rows,unbound:r.unbound,warnings:r.warnings}
}

// Do not infer a missing historical identity from a title or a newer head.
// Only retain fingerprints and counts when reporting a historical audit.
export function auditHistory(menu,expected){
  need(Number.isSafeInteger(expected)&&expected>=0,'invalid_count')
  const seen=new Set(),conflicts=[],duplicates=[]
  const include=v=>{
    need(typeof v==='string'&&/^[0-9a-f]{64}$/.test(v),'invalid_version')
    if(seen.has(v))duplicates.push(v)
    seen.add(v)
  }
  for(const row of menu.rows){
    for(const v of row.heads)include(v)
    if(row.status==='conflict'||row.status==='incomplete')conflicts.push(row.projectId)
  }
  for(const row of menu.unbound)include(row.id)
  const missing=Math.max(0,expected-seen.size)
  return {expected,visible:seen.size,missing,unbound:menu.unbound.length,conflicts,duplicates,
    evidence:digest([...seen].sort()),missingEvidence:missing?['original_version','task_id','snapshot_at_cutoff']:[],
    complete:seen.size===expected&&!menu.warnings.length&&!duplicates.length&&!conflicts.length&&!menu.unbound.length}
}
