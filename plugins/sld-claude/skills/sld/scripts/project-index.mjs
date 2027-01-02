// Only stable data from the selected storage scope participates in numbering.
// The local copy remembers what a session actually saw. It is never authority.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {home} from './source.mjs'
import {ledger,sharedState} from './projects.mjs'
import {checkpointText,config,primaryStatus,primaryCatalog,storageState,deliveryRoots} from './sync.mjs'
import {portableMenu} from './recovery.mjs'
import {cmp,digest,slot,workflows} from './registry.mjs'

export const indexRule='sld-project-list/2'
export const ordinal=/^\d+(?:\.\d+)?$/
const num=n=>String(n).padStart(2,'0')
const uniq=xs=>[...new Set(xs)].sort()
const byTime=(a,b)=>cmp(b.at||'',a.at||'')||cmp(a.id,b.id)
const clean=s=>String(s??'').normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu,' ').trim().slice(0,120)||'未命名'
const cell=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\\|\x60*_[\]~]/g,'\\$&')
const fallback=h=>clean(h.product?.split(/[｜\n]/)[0]||h.product)
const follows=(a,h)=>a.task===h.task&&(!a.mode||a.mode===h.mode)&&(a.id===h.id||h.parents.includes(a.id))
const version=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const known=(p,heads)=>p?.choice&&same(p.choice.heads,uniq(heads.map(h=>h.id)))?p.choice.version:null
const tableHead=['| 编号 | 项目 | 子断点数 |','| --- | --- | ---: |']

// Collect and retain evidence separately from its presentation. No reads of
// attachments, workspace roots, local main documents or private display names.
function collect(env,cwd,host,local){
  const facts=[],warnings=[],issues=[],seen=new Set(),merged=new Set(),roots=new Set()
  const modes=workflows.filter(m=>config(env,m).type!=='unset')
  if(!modes.length)issues.push('尚未选择主存储。')
  const scopes=[],journals=[],changes=[],history=[],archived=new Set(),refs=new Map()
  const scanned=new Set()
  function consume(mode,view,db,sources){
    const {heads,records,hidden}=view
    issues.push(...view.warnings)
    if(view.waiting)issues.push(mode+' 本机还有未同步断点，暂停编号接续。')
    for(const id of hidden){archived.add(id);seen.add(id)}
    for(const r of records.values()){
      seen.add(r.id)
      for(const id of r.parents)seen.add(id)
      history.push({mode,task:r.task,id:r.id,parents:r.parents})
    }
    for(const h of heads){
      const key=db?.shared?slot(h):h.task
      const project=db?.projects.get(db.tasks.get(key))
      const bound=project?.anchors.some(a=>follows(a,h))
      if(project&&!bound)issues.push(mode+' 发现未经核实的分支，请核对归属。')
      const id=bound?project.id:'task/'+slot(h)
      if(bound)refs.set(id,project)
      const links=Array.isArray(h.consolidation?.sources)?uniq(h.consolidation.sources.filter(version)):[]
      facts.push({id,task:slot(h),h,name:bound?clean(project.name):fallback(h),
        source:bound?(sources?.get(slot(h))||'local'):'lineage',links})
    }
  }
  for(const m of modes){
    const cfg=config(env,m)
    if(cfg.path){
      if(scanned.has(cfg.path))continue
      scanned.add(cfg.path)
      const scope=modes.filter(x=>config(env,x).path===cfg.path)
      scopes.push(scope)
      roots.add(cfg.path)
      try{
        const s=sharedState(env,m)
        issues.push(...s.warnings)
        if(s.db.recovered.length)warnings.push('已从完整副本重建项目索引，部分记录只剩一份可读副本。')
        journals.push(s.db.previous)
        for(const e of s.db.events.values()){
          const {id,action,projectId,target}=e.change
          changes.push({id,action,projectId,target})
        }
        for(const [mode,view] of s.views)consume(mode,view,s.db,s.sources)
        for(const p of s.db.projects.values())for(const a of p.anchors){
          const view=s.views.get(a.mode)
          if(!view?.heads.some(h=>follows(a,h))&&!view?.hidden.has(a.id))
            issues.push('项目关联的断点尚未完整到达。')
        }
        // Do not mix a journal revision observed before the scan with a
        // membership change published while reading its heads.
        if(s.db.previous!==s.observed)issues.push('读取期间共享索引已变化，请刷新。')
      }catch(e){issues.push('共享项目列表不完整。'+clean(e.message))}
    }else{
      scopes.push([m])
      const db=cfg.type==='local'?ledger(env,m):null
      if(db){
        roots.add(deliveryRoots(env,m).at(-1))
        journals.push(db.previous)
      }
      consume(m,primaryCatalog(env,m,host?.github),db)
    }
  }
  // Explicit consolidation hides only the exact source versions, never an
  // unrelated task with the same title or a later descendant of a source.
  const live=new Map(facts.map(f=>[f.h.id,f]))
  for(const f of facts)if(f.links.length){
    if(f.links.includes(f.h.id)||f.links.some(id=>live.get(id)?.links.includes(f.h.id))){
      issues.push('合并凭据成环，保留相关分支。')
      continue
    }
    for(const id of f.links)merged.add(id)
  }
  const children=new Map()
  for(const f of facts){
    if(!children.has(f.task))children.set(f.task,[])
    children.get(f.task).push(f)
  }
  const visible=facts.filter(f=>!merged.has(f.h.id)&&(f.h.active||children.get(f.task).length>1))
  for(const f of visible){
    const peers=children.get(f.task)
    f.fork=peers.length>1
    if(new Set(peers.map(p=>p.id)).size>1)issues.push('同一任务有多个项目归属，暂停接续。')
    f.preferred=known(refs.get(f.id),facts.filter(p=>p.id===f.id).map(p=>p.h))
  }
  const localOnly=modes.length&&modes.every(m=>config(env,m).type==='local')
  if(localOnly&&local){
    for(const s of local()){
      const id=s.portable?.id||s.id
      if(seen.has(id)||merged.has(id))continue
      const mode=s.mode==='prd'?'prd':'design',task=s.lineage||s.id
      const h={...s,mode,task,id,localId:s.id,parents:s.portable?.parents||[]}
      seen.add(id)
      visible.push({id:'task/'+slot(h),task:slot(h),h,name:fallback(h),source:'lineage',links:[]})
    }
  }
  const pairs=portableMenu(env,cwd,undefined,host,localOnly?undefined:[...roots])
  issues.push(...pairs.warnings)
  for(const p of pairs.rows.sort((a,b)=>cmp(a.version,b.version))){
    const {checkpoint,identity,kind}=p.meta
    if(kind==='archive'||merged.has(checkpoint)||seen.has(p.version))continue
    if(checkpoint&&seen.has(checkpoint)){
      const f=visible.find(x=>x.h.id===checkpoint)
      if(!f)continue
      if(f.h.mode!==p.meta.mode||p.meta.brief!==createHash('sha256').update(checkpointText(f.h)).digest('hex')){
        issues.push('交接包与断点正文不一致，暂停自动恢复。')
      }else if(f.pair&&f.pair!==p.version){
        issues.push('同一断点有多个工程包，请核对要恢复的版本。')
      }else f.pair=p.version
      continue
    }
    seen.add(p.version)
    const id='package/'+(checkpoint||identity||p.group)
    const h={id:p.version,mode:'pair',task:id,product:p.label,parents:[],active:true}
    visible.push({id,task:id,h,name:clean(p.label),source:'package',links:[]})
  }
  visible.sort((a,b)=>byTime(a.h,b.h))
  history.sort((a,b)=>cmp(a.id,b.id))
  return {facts:visible,issues:uniq(issues),warnings:uniq(warnings),scopes,journals,changes,history,
    archived:uniq(archived),merged:uniq(merged)}
}
function pick(rows,preferred){
  if(!rows.length||rows.some(r=>r.h.pending))return null
  const pinned=preferred&&rows.find(r=>r.h.id===preferred)
  if(pinned)return !pinned.fork&&pinned.h.active?pinned.h.id:null
  // Older, unrelated forks stay visible and cannot be selected via a child.
  if(rows[0].fork||!rows[0].h.active)return null
  if(rows.length>1&&(!rows[0].h.at||rows[0].h.at===rows[1].h.at))return null
  return rows[0].h.id
}
function projectRows(data){
  const groups=new Map()
  for(const f of data.facts){
    if(!groups.has(f.id))groups.set(f.id,[])
    groups.get(f.id).push(f)
  }
  return [...groups].map(([id,items])=>{
    items.sort((a,b)=>byTime(a.h,b.h))
    const first=items[0],children=new Map()
    for(const f of items){
      if(!children.has(f.task))children.set(f.task,[])
      children.get(f.task).push(f)
    }
    const tasks=[...children].map(([task,rows])=>({task,items:rows,target:pick(rows)}))
    const conflict=items.some(x=>x.fork),unbound=first.source==='lineage'
    const preferred=items.find(x=>x.preferred)?.preferred||null
    const target=pick(items,preferred)
    const status=conflict?'conflict':items.some(x=>x.h.pending)?'pending':
      !target?'ambiguous':unbound?'unbound':'active'
    return {id,name:first.name,count:first.h.mode==='pair'?0:tasks.length,at:first.h.at||'',
      status,preferred,unbound,items,tasks,target}
  }).sort(byTime)
}
function mapping(rows){
  return rows.map((p,i)=>({number:num(i+1),id:p.id,name:p.name,count:p.count,status:p.status,
    at:p.at,preferred:p.preferred,target:p.target,
    children:p.tasks.map((t,j)=>({number:num(i+1)+'.'+num(j+1),task:t.task,target:t.target,versions:t.items.map(x=>x.h.id),bundles:t.items.map(x=>x.pair||null)}))}))
}
function notices(rows,data){
  const list=[...data.warnings,...data.issues]
  const mark=(test,label)=>{
    const ids=rows.flatMap((r,i)=>test(r)?[num(i+1)]:[])
    if(ids.length)list.push(label+ids.join('、')+'。')
  }
  if(rows.some(r=>r.unbound))list.push('归属未全部确认，项目表不完整。未绑定项按任务链分列。')
  mark(p=>p.status==='conflict'&&!p.target,'分支冲突，保留各版本，暂停自动接续项目 ')
  mark(p=>p.status==='conflict'&&p.target,'旧子断点有分支冲突，已保留双方。接续仅使用无冲突的主断点，项目 ')
  mark(p=>p.status==='pending','写入结果待核，暂停接续项目 ')
  mark(p=>p.status==='ambiguous','主版本不明确，请核对项目 ')
  return uniq(list)
}
function render(rows,warnings){
  return [...(rows.length?[...tableHead,...rows.map((r,i)=>
    '| '+num(i+1)+' | '+cell(r.name)+' | '+r.count+' |')]:['暂无断点。']),...warnings].join('\n')
}

// Verify from the collected evidence using distinct sets, ordering and target
// selection. This verifier does not call the grouping, rendering or pick code.
export function verifyIndex(data,actual,text,warnings){
  const errors=[],all=data.facts
  const newest=xs=>xs.map(x=>x.h.at||'').sort().at(-1)
  const ids=uniq(all.map(f=>f.id))
  const groups=new Map(ids.map(id=>[id,all.filter(f=>f.id===id)]))
  ids.sort((a,b)=>cmp(newest(groups.get(b)),newest(groups.get(a)))||cmp(a,b))
  function expected(xs,choice){
    if(xs.some(x=>x.h.pending))return null
    const pinned=choice&&xs.find(x=>x.h.id===choice)
    const last=pinned?[pinned]:xs.filter(x=>(x.h.at||'')===newest(xs))
    return last.length===1&&last[0].h.active&&!last[0].fork?last[0].h.id:null
  }
  const lines=text.split('\n')
  if(ids.length!==actual.length)errors.push('项目数')
  if(!ids.length?lines[0]!=='暂无断点。':lines[0]!=='| 编号 | 项目 | 子断点数 |'||lines[1]!=='| --- | --- | ---: |')errors.push('表头')
  for(const [i,id] of ids.entries()){
    const xs=groups.get(id),row=actual[i],n=String(i+1).padStart(2,'0')
    const newestFirst=xs.slice().sort((a,b)=>cmp(b.h.at||'',a.h.at||'')||cmp(a.h.id,b.h.id))
    const first=newestFirst[0],tasks=[...new Set(newestFirst.map(x=>x.task))]
    const count=first.h.mode==='pair'?0:tasks.length
    const choice=xs.find(x=>x.preferred)?.preferred??null
    if(!row||row.id!==id||row.number!==n||row.name!==first.name||row.count!==count||
      row.at!==newest(xs)||row.preferred!==choice||row.target!==expected(xs,choice))errors.push(n+' 项目或接续目标')
    const columns=lines[i+2]?.match(/^\| (\d+) \| (.*) \| (\d+) \|$/)
    if(columns?.[1]!==n||columns?.[2]!==cell(first.name)||columns?.[3]!==String(count))errors.push(n+' 输出')
    if(tasks.length!==row?.children?.length)errors.push(n+' 子断点数')
    for(const [j,key] of tasks.entries()){
      const child=row?.children?.[j],tag=n+'.'+String(j+1).padStart(2,'0')
      const group=newestFirst.filter(x=>x.task===key)
      if(child?.number!==tag||child.task!==key||!same(child.versions,group.map(x=>x.h.id))||
        !same(child.bundles,group.map(x=>x.pair||null))||child.target!==expected(group))errors.push(tag+' 分支或接续目标')
    }
  }
  if(!same(lines.slice(ids.length?ids.length+2:1),warnings))errors.push('警告或多余内容')
  return errors
}
export function indexProjection(env,cwd,host,local){
  const stamp=storageState(env).stamp
  const data=collect(env,cwd,host,local)
  if(storageState(env).stamp!==stamp)data.issues.push('读取期间主存储已切换，请刷新。')
  const rows=projectRows(data),map=mapping(rows),warnings=notices(rows,data)
  const text=render(rows,warnings)
  const scope=digest(data.scopes)
  const snapshot=digest([indexRule,scope,data.journals,data.history,data.archived,data.merged,map,warnings])
  const errors=verifyIndex(data,map,text,warnings)
  const token=digest([indexRule,scope,stamp,snapshot])
  return {rule:indexRule,scope,snapshot,token,stamp,rows,data,map,text,warnings,errors}
}
function observe(view,readback){
  const {rule,scope,snapshot,data,map,errors,text,warnings}=view
  const envelope={rule,scope,snapshot}
  const ruleReceipt=digest(envelope),plan=digest(map),action=digest(text)
  const diagnostics=[...errors]
  let displayed='unverified'
  if(readback){
    const matched=readback.rule===rule&&readback.scope===scope&&readback.snapshot===snapshot
    if(!matched)diagnostics.push('显示回执版本、作用域或快照不符')
    else if(typeof readback.text==='string'){
      const diff=verifyIndex(data,map,readback.text.replace(/\r\n/g,'\n'),warnings)
      diagnostics.push(...diff)
      displayed=diff.length?'mismatch':'verified'
    }
  }
  const phases={rule:{digest:ruleReceipt,delivered:readback?.receipt===ruleReceipt?'verified':'unverified'},
    plan:{digest:plan,rows:map.length},action:{digest:action,generated:true},
    result:{program:errors.length?'mismatch':'verified',displayed}}
  const status=diagnostics.length?'mismatch':data.issues.length||data.facts.some(f=>f.source==='lineage')?'incomplete':
    displayed==='verified'&&phases.rule.delivered==='verified'?'verified':'unverified'
  return {...envelope,phases,status,diagnostics:uniq(diagnostics),recheck:!!diagnostics.length}
}
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
function cache(env,sid,key){
  const root=path.join(home(env),'project-list-v1')
  const file=path.join(root,key+'-'+digest(sid)+'.json')
  return {
    get(){
      if(!stat(root))return
      if(!stat(root).isDirectory())throw Error('项目缓存目录异常。')
      if(!stat(file))return
      if(!stat(file).isFile())throw Error('项目快照异常。')
      const {hash,...item}=JSON.parse(fs.readFileSync(file,'utf8'))
      if(digest(item)!==hash||item.rule!==indexRule)throw Error('项目快照已损坏。')
      return item
    },
    put(value){
      fs.mkdirSync(root,{mode:0o700,recursive:true})
      if(!stat(root).isDirectory())throw Error('项目缓存目录异常。')
      const item={rule:indexRule,...value},tmp=file+'.'+randomUUID()
      try{
        fs.writeFileSync(tmp,JSON.stringify({...item,hash:digest(item)}),{mode:0o600,flag:'wx'})
        fs.renameSync(tmp,file)
      }finally{if(stat(tmp))fs.unlinkSync(tmp)}
    }
  }
}
export function offlineList(env,sid){
  const stop='主存储位置暂不可用。仅供查看，暂停接续。'
  try{
    const stamp=storageState(env).stamp
    const prior=cache(env,sid,'list').get()
    const item=prior?.stamp===stamp?prior:cache(env,stamp,'last').get()
    if(!item||item.stamp!==stamp)return stop
    return stop+' 离线快照 '+item.at+'\n'+item.text
  }catch{return stop+' 本机快照损坏，联网后用 @list res 重建。'}
}
export function indexOffline(env){
  return workflows.some(m=>primaryStatus(env,m)==='offline')
}
export function showIndex(env,sid,view,host){
  const {snapshot,scope,rule,token,stamp,errors,text}=view
  const metadata={snapshot,scope,rule}
  let readback
  try{readback=host?.indexReadback?.({...metadata,receipt:digest({rule,scope,snapshot}),text})}
  catch{readback={}}
  const audit=observe(view,readback)
  if(!host?.readOnly){
    const log=cache(env,sid,'audit')
    let prior
    try{prior=log.get()}catch{}
    if(prior?.recheck||prior?.lastMismatch){
      audit.lastMismatch=prior.recheck?{snapshot:prior.snapshot,diagnostics:prior.diagnostics}:prior.lastMismatch
      audit.retest=audit.lastMismatch.snapshot===snapshot?audit.status:'different_snapshot'
    }
    try{
      log.put(audit)
      if(!errors.length){
        const item={at:new Date().toISOString(),token,stamp,snapshot,scope,text}
        cache(env,sid,'list').put(item)
        if(!view.data.issues.length)cache(env,stamp,'last').put(item)
      }
    }catch{return '本机列表缓存无法更新，请核对目录。暂停编号接续。\n'+text}
  }
  host?.onIndexAudit?.(structuredClone(audit))
  if(errors.length)return '列表核验失败，暂停编号接续。'+errors.join('、')
  if(audit.status==='mismatch')return '客户端显示与列表不符，请重新核对。\n'+text
  return text
}
export function lastAudit(env,sid){
  return cache(env,sid,'audit').get()||{rule:indexRule,status:'unverified'}
}
function candidate(env,f){
  if(f.source!=='lineage'||f.h.mode==='pair')return
  const db=ledger(env,f.h.mode)
  const p=db.projects.get(db.tasks.get(f.h.task))
  if(p?.anchors.some(a=>follows(a,f.h)))return {projectId:p.id,name:p.name,source:'local-binding'}
}
// Include neither raw session identifiers nor handoff text in migration plans.
// A plan is only evidence. applyProject still requires an exact approved ticket.
export function historyPreview(env,view){
  const projects=view.rows.map((p,i)=>{
    const tasks=p.tasks.map((t,j)=>{
      const first=t.items[0],observed=t.items.map(f=>candidate(env,f)).filter(Boolean)
      const ids=uniq(observed.map(a=>a.projectId))
      return {...view.map[i].children[j],source:first.source,mode:first.h.mode,
        ancestors:uniq(t.items.flatMap(f=>f.h.parents)),merged:uniq(t.items.flatMap(f=>f.links)),
        candidate:ids.length===1&&observed.length===t.items.length?observed[0]:null,
        conflict:t.items.some(x=>!!x.fork)}
    })
    return {...view.map[i],children:tasks}
  })
  return {rule:view.rule,snapshot:view.snapshot,scope:view.scope,readOnly:true,projects,
    changes:view.data.changes,warnings:view.warnings,diagnostics:view.errors}
}
const stale='编号已过期或无法核对。请用 @list res 刷新后重新选择。'
const blocked='先核对版本冲突或警告'
export function checklist(h){
  const rows=(h.todos||[]).map(t=>({id:h.mode+'.'+h.task+'.todo.'+t.id,text:t.text,
    state:t.resolution?'done':'open',evidence:t.resolution||null,source:h.id}))
  const lines=(h.relay?.data?.next||'').split(/\r?\n/)
  const counts=new Map()
  for(const [i,line] of lines.entries()){
    const m=/^\s*[-*]\s+\[([ xX])\]\s+(🔴 )?(.+?)\s*$/.exec(line)
    if(!m)continue
    const key=digest([h.mode,h.task,m[3]])
    counts.set(key,(counts.get(key)||0)+1)
    rows.push({id:key+'.'+counts.get(key),text:m[3],state:m[1]===' '?'open':'reported_closed',
      source:h.id,line:i+1,pinned:!!m[2],evidence:null})
  }
  return rows
}
function command(h){
  if(h.localId)return ['resume',h.localId]
  if(h.mode==='pair')return ['resume','pair',h.id]
  return h.mode==='general'?['resume',h.id]:['sync','show',h.mode,h.id]
}
export function inspectIndex(env,sid,view,{query,current,resuming,token}){
  const {rows,errors,data,warnings}=view
  const numbered=ordinal.test(query),latest=query==='latest'
  if(token!==undefined&&(!version(token)||token!==view.token))return {message:stale}
  if(numbered){
    let prior
    try{prior=cache(env,sid,'list').get()}catch{return {message:stale}}
    if(prior&&prior.token!==view.token)return {message:stale}
    if(resuming&&!prior&&!token)return {message:stale}
    if(resuming){
      try{
        const audit=lastAudit(env,sid)
        if(audit.snapshot===view.snapshot&&audit.recheck)return {message:'列表核验存在偏差，请重新执行 @list res 核对。'}
      }catch{return {message:stale}}
    }
  }
  const [index,child]=numbered?query.split('.').map(Number):[]
  const pos=latest?0:numbered?index-1:rows.findIndex(p=>p.items.some(f=>f.h.id===current||f.pair===current))
  const p=rows[pos],task=child!==undefined?p?.tasks[child-1]:null
  if(!p||(child!==undefined&&(!task||!p.count)))return {message:!rows.length&&latest?
    (warnings.length?warnings.join('\n'):'暂无断点。'):'未定位项目。用 @list res 核对编号，再用 @mem xx 只读查看。'}
  const chosen=task||p
  const target=chosen.items.find(x=>x.h.id===chosen.target)
  const ambiguous=errors.length||data.issues.length||!target||latest&&rows.length>1&&(!p.at||p.at===rows[1].at)
  const versions=chosen.items.map(({h,fork,pair})=>({number:num(pos+1)+(p.count?'.'+num(p.tasks.findIndex(t=>t.items.some(x=>x.h===h))+1):''),
    id:h.id,task:h.task,mode:h.mode,at:h.at,title:h.product,parents:h.parents,pair,
    progress:h.relay?.data?.done||h.checkpoint,remaining:h.relay?.data?.next||h.waiting,
    review:h.report||h.result,conflict:!!fork,todos:checklist(h)}))
  const args=ambiguous?null:target.pair?['resume','pair',target.pair]:command(target.h)
  const next=args?'resume '+(numbered?query:latest?'latest':num(pos+1))+' --snapshot='+view.token:null
  const result={project:p.name,projectId:p.id,versions,command:args?args.join(' '):blocked,next,
    warnings,snapshot:view.snapshot,scope:view.scope,rule:view.rule}
  return {message:JSON.stringify(result),args,result}
}
export function inspectIndexReceipt(env,sid,token){
  try{if(cache(env,sid,'list').get()?.token===token)return ''}catch{}
  return stale
}
