// C1. Identity is independent of title, cwd, file, task and version.
// Local sidecar or immutable shared metadata. A binding does not select a main version or confer permission.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {home} from './source.mjs'
import {planFolders,applyFolders} from './project-folders.mjs'
import {config,validateCheckpoint,storageState,primaryCatalog,projectBrief,projectHeads,sharedProjects} from './sync.mjs'
import {materialBindings} from './vault.mjs'
import {registry,publishChange,slot,cmp} from './registry.mjs'
import {flags} from './focus.mjs'

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
const version=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
const text=x=>typeof x==='string' && !!x.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(x)
const title=x=>text(x) && x===x.trim() && x.length<=100
const unique=xs=>[...new Set(xs)].sort()
const need=(ok,msg)=>{if(!ok)throw Error(msg)}
const fields=(x,names)=>x && typeof x==='object' && !Array.isArray(x) && Object.keys(x).every(k=>names.includes(k))
const info=()=>({...flags('C1'),writePermission:false,mainVersion:null})
const clues=['workspace','repository','figma']
const names=['general','design','prd']
function folder(env,mode,create=false){
  need(names.includes(mode),'项目模式无效。')
  let dir=home(env)
  for(const part of ['project-bindings-v1',mode]){
    dir=path.join(dir,part)
    if(create)fs.mkdirSync(dir,{recursive:true,mode:0o700})
    const st=fs.lstatSync(dir,{throwIfNoEntry:false})
    need(!st || st.isDirectory(),'项目目录异常。')
  }
  return dir
}
function refs(x){
  const out=[]
  for(const k of clues)if(x[k]!==undefined){
    need(text(x[k]),'项目线索无效。')
    out.push(hash([k,x[k]]))
  }
  return out
}
function validateEntry(project){
  const {id,name,aliases,hints,sessions,anchors}=project
  need(uuid(id) && title(name) && Array.isArray(aliases) && aliases.every(title) &&
    [hints,sessions].every(xs=>Array.isArray(xs)&&xs.every(version)) &&
    Array.isArray(anchors) && anchors.length && anchors.every(a=>uuid(a.task)&&version(a.id)),'项目记录不完整。')
}
const number=n=>String(n).padStart(12,'0')+'.json'
// Rebuild from immutable changes. A broken chain must never look like an empty registry.
export function ledger(env,mode){
  const dir=folder(env,mode)
  const files=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>!/^\.tmp-[a-f0-9-]+$/.test(n)).sort():[]
  const projects=new Map(),events=new Map(),last=new Map()
  let previous=null
  for(const [i,name] of files.entries()){
    const file=path.join(dir,name)
    need(name===number(i+1) && fs.lstatSync(file).isFile(),'项目记录缺失或顺序异常。')
    const {digest,...event}=JSON.parse(fs.readFileSync(file,'utf8'))
    const {change,before,after}=event
    need(event.schema===1 && event.mode===mode && event.previous===previous && digest===hash(event) &&
      uuid(change?.id) && uuid(change.projectId) && !events.has(change.id) &&
      equal(before,projects.get(change.projectId)??null),'项目记录校验失败。')
    if(after){
      validateEntry(after)
      need(after.id===change.projectId,'项目编号不一致。')
      projects.set(after.id,after)
    }else projects.delete(change.projectId)
    if(event.pair){
      const {other,from,to}=event.pair
      need(uuid(other) && other!==change.projectId && equal(projects.get(other)??null,from),'双项目基线失效。')
      if(to){
        validateEntry(to)
        need(to.id===other,'关联编号不一致。')
        projects.set(other,to)
      }else projects.delete(other)
      last.set(other,change.id)
    }
    last.set(change.projectId,change.id)
    events.set(change.id,event)
    previous=digest
  }
  const tasks=new Map(),sessions=new Map()
  for(const p of projects.values())for(const [map,keys] of [[tasks,p.anchors.map(a=>a.task)],[sessions,p.sessions]])
    for(const key of keys){
      need(!map.has(key)||map.get(key)===p.id,'项目关联发生冲突。')
      map.set(key,p.id)
    }
  return {projects,tasks,sessions,last,previous,events}
}
// Local ledger only. Re-resolve work after renames, merges and later bindings.
// Never enumerate cloud history during a storage check.
export function workedProjects(env,mode,taskHashes){
  const tasks=new Set(taskHashes)
  return [...ledger(env,mode).tasks].filter(([id])=>tasks.has(hash(id))).map(([,project])=>hash(project))
}
const follows=(head,a)=>slot(head)===slot(a) && (head.id===a.id||head.parents.includes(a.id))
const brief=({parents,...h})=>h
const byId=(a,b)=>cmp(a.id,b.id)
const shortName=(name,mode)=>name.split(/[｜\n]/)[0].replace(/[\p{Cc}\p{Cf}\p{Zp}\p{Zl}]/gu,' ').trim().slice(0,100).trim()||mode

// Project operations on a directory use one history for all of its workflows.
// Sessions and repository hints remain private to the device.
function scoped(db,mode){
  const projects=new Map(),tasks=new Map()
  for(const p of db.projects.values()){
    const anchors=p.anchors.filter(a=>a.mode===mode).map(({task,id})=>({task,id}))
    if(!anchors.length)continue
    for(const a of anchors)tasks.set(a.task,p.id)
    projects.set(p.id,{...p,anchors})
  }
  return {...db,shared:true,projects,tasks}
}
export function bindingLedger(env,mode){
  const root=config(env,mode).path
  return root?scoped(registry(root),mode):ledger(env,mode)
}
export function sharedState(env,mode){
  const root=config(env,mode).path
  const modes=names.filter(m=>config(env,m).path===root)
  const db=registry(root),heads=[],warnings=[],views=new Map(),sources=new Map()
  const evidence=new Map()
  for(const m of modes){
    const view=primaryCatalog(env,m)
    views.set(m,view)
    heads.push(...view.heads.map(r=>({...projectBrief(r),mode:m})))
    // A pending task cannot invalidate an unrelated, explicitly verified
    // checkpoint. Its own binding and any affected project remain blocked.
    for(const h of heads)if(h.mode===m&&view.waitingTasks.has(h.task))h.pending=true
    const rows=[...view.bindings,...materialBindings(env,m,view.heads,view.warnings)]
    warnings.push(...view.warnings)
    for(const row of rows){
      const key=slot(row)
      if(db.tasks.has(key)){
        if(row.source==='layout'&&row.projectId!==db.tasks.get(key))warnings.push(m+' 项目文件和归属尚未同步完成。')
        sources.set(key,'confirmed')
        continue
      }
      if(db.last.has(row.projectId))continue
      const old=evidence.get(key)
      if(old&&old.projectId!==row.projectId){
        warnings.push(m+' 项目归属凭据不一致，须先核对。')
        continue
      }
      if(!old)evidence.set(key,row)
    }
  }
  heads.sort(byId)
  for(const h of heads){
    const key=slot(h),row=evidence.get(key)
    if(!row)continue
    const id=row.projectId,name=shortName(row.name,h.mode)
    if(!db.projects.has(id))db.projects.set(id,{id,name,aliases:[],hints:[],sessions:[],anchors:[]})
    const p=db.projects.get(id)
    if(p.name!==name&&row.source==='layout')warnings.push('项目名称存在冲突，请核对。')
    p.anchors.push({mode:h.mode,task:h.task,id:h.id})
    db.tasks.set(key,id)
    sources.set(key,row.source)
  }
  for(const p of db.projects.values())for(const a of p.anchors){
    if(!modes.includes(a.mode))warnings.push('关联工作流未指向同一主存储。')
    if(!sources.has(slot(a)))sources.set(slot(a),'confirmed')
  }
  // A choice for a previous set of heads must not survive a later save.
  db.shared=true
  db.scope=modes
  db.snapshot=hash([modes,db.previous,heads.map(h=>h.id),[...db.projects.values()].sort(byId)])
  const observed=registry(root).previous
  if(observed!==db.previous)warnings.push('读取期间共享索引已变化，请刷新。')
  return {db,heads,warnings:unique(warnings),views,sources,observed}
}
function state(env,mode,aggregate=false){
  if(config(env,mode).path){
    const s=sharedState(env,mode)
    if(aggregate)return report(mode,s)
    const db=scoped(s.db,mode)
    const heads=s.heads.filter(h=>h.mode===mode).map(({mode,...h})=>h)
    for(const p of db.projects.values())if(p.choice){
      const live=s.heads.filter(h=>s.db.tasks.get(slot(h))===p.id)
      if(equal(p.choice.heads,unique(live.map(h=>h.id)))&&heads.some(h=>h.id===p.choice.version))
        p.choice={version:p.choice.version,heads:unique(live.filter(h=>h.mode===mode).map(h=>h.id))}
      else delete p.choice
    }
    return report(mode,{...s,db,heads})
  }
  const db=ledger(env,mode)
  const {heads,warnings}=projectHeads(env,mode)
  for(const row of sharedProjects(env,mode)){
    const matches=heads.filter(h=>h.task===row.task)
    if(!matches.length||db.tasks.has(row.task))continue
    const id=row.projectId
    if(!db.projects.has(id))db.projects.set(id,{id,name:row.name,aliases:[],sessions:[],hints:[],anchors:[],shared:true})
    const p=db.projects.get(id)
    if(!p.shared){warnings.push('本机项目缺少已恢复子断点关联，请核对。');continue}
    p.anchors.push(...matches.map(h=>({id:h.id,task:h.task})))
    db.tasks.set(row.task,id)
  }
  return report(mode,{db,heads,warnings})
}
function report(mode,{db,heads,warnings}){
  const byTask=new Map()
  for(const h of heads){
    const key=slot(h)
    if(!byTask.has(key))byTask.set(key,[])
    byTask.get(key).push(h)
  }
  const projects=[...db.projects.values()].map(p=>{
    const tasks=unique(p.anchors.map(slot))
    const related=tasks.flatMap(k=>byTask.get(k)??[])
    const rows=related.filter(h=>p.anchors.some(a=>follows(h,a)))
    const missing=p.anchors.filter(a=>!rows.some(h=>follows(h,a))).map(a=>a.id)
    const unverified=related.filter(h=>!rows.includes(h)).map(h=>h.id)
    const conflicts=tasks.filter(k=>byTask.get(k)?.length>1)
    const status=warnings.length||missing.length||unverified.length?'incomplete':conflicts.length?'conflict':
      rows.some(h=>h.pending)?'pending':rows.some(h=>h.active)?'identified':'inactive'
    const preferred=p.choice && equal(p.choice.heads,unique(rows.map(h=>h.id)))?p.choice.version:null
    return {projectId:p.id,name:p.name,aliases:p.aliases,...(preferred?{preferred}:{}),status,conflicts,missing,unverified,heads:rows.map(brief)}
  })
  // Keep inactive versions available for resolving a bound task, but do not
  // resurrect completed work on the ordinary list. A conflict shows both sides.
  const unbound=heads.filter(h=>(h.active || byTask.get(slot(h)).length>1) &&
    !db.projects.get(db.tasks.get(slot(h)))?.anchors.some(a=>follows(h,a))).map(brief)
  return {db,heads,byTask,report:{...info(),mode,projects,unbound,warnings}}
}
export function listProjects(env,mode='general'){
  return state(env,mode).report
}

// A title, alias or resource location produces candidates only, even if unique.
export function resolveProject(env,mode,query={}){
  need(fields(query,['projectId','session','version','name',...clues]),'请核对项目查询字段。')
  const {db,heads,report}=state(env,mode)
  const {projectId,session,name}=query
  const hints=refs(query)
  const candidates=[...db.projects.values()].filter(p=>p.name===name || p.aliases.includes(name) ||
    hints.some(h=>p.hints.includes(h))).map(p=>p.id)
  const found=[]
  if(projectId!==undefined)found.push(db.projects.get(projectId)?.id)
  if(session!==undefined){
    need(text(session),'会话标识无效。')
    const bound=db.sessions.get(hash(['session',session]))
    if(bound)found.push(bound)
  }
  if(query.version!==undefined){
    need(version(query.version),'请提供完整版本。')
    const head=heads.find(h=>h.id===query.version)
    const p=head&&db.projects.get(db.tasks.get(head.task))
    found.push(p?.anchors.some(a=>follows(head,a))?p.id:undefined)
  }
  const result={...info(),mode,candidates}
  if(!found.length)return {...result,status:candidates.length?'candidate':'unbound'}
  if(found.includes(undefined) || new Set(found).size!==1)
    return {...result,status:'unresolved'}
  const p=report.projects.find(x=>x.projectId===found[0])
  return {...result,status:p.status,projectId:p.projectId,heads:p.heads}
}

function folderChanges(root,{before,after,pair,change}){
  if(!root||change.action==='prefer')return
  const groups=[],assigned=new Set()
  for(const p of [after,pair?.to].filter(Boolean)){
    const tasks=[]
    for(const a of p.anchors)if(!assigned.has(slot(a))){
      assigned.add(slot(a))
      tasks.push({mode:a.mode,task:a.task})
    }
    groups.push({id:p.id,name:p.name,tasks})
  }
  // Undoing the original binding restores independent, unconfirmed lineages.
  for(const p of [before,pair?.from].filter(Boolean))for(const a of p.anchors)if(!assigned.has(slot(a))){
    assigned.add(slot(a))
    groups.push({id:a.task,name:'待确认 '+a.task.slice(0,8),tasks:[{mode:a.mode,task:a.task}],unbound:true})
  }
  return planFolders(root,groups,validateCheckpoint)
}

function prepare(env,mode,change){
  const {db,byTask,heads,report}=state(env,mode,true)
  need(!report.warnings.length,'目录不完整，先核对缺失或损坏的断点。')
  const {action,id,projectId,versions,sessions,hints,aliases,name,target}=change
  need(uuid(id) && uuid(projectId) && fields(change,['action','id','projectId','versions','sessions','hints','aliases','name','target']) &&
    ['create','attach','rename','undo','merge','split','prefer','align'].includes(action) && [sessions,hints,versions].every(a=>Array.isArray(a)&&a.every(version)) &&
    Array.isArray(aliases) && aliases.every(title),'项目变更参数无效。')
  need(!db.shared||(!sessions.length&&!hints.length),'私人会话和路径线索不写入共享项目索引。')
  const before=db.projects.get(projectId)??null
  need(!before?.shared&&!db.projects.get(target)?.shared,'云端项目仅供读取，请先核对项目关联。')
  let after,pair
  if(action==='align'&&db.shared){
    const other=db.projects.get(target)
    need(before&&other&&projectId!==target&&before.name===other.name&&
      before.anchors.every(a=>a.mode===mode)&&other.anchors.every(a=>a.mode!==mode)&&
      report.projects.filter(p=>[projectId,target].includes(p.projectId)).every(p=>['identified','conflict'].includes(p.status)),
      '请核对原项目和跨工作流目标。')
    after=null
    const to={...other,anchors:[...other.anchors,...before.anchors],aliases:unique([...other.aliases,...before.aliases])}
    delete to.choice
    pair={other:target,from:other,to}
  }else if(action==='align'){
    // Re-key one workflow in a single reversible ledger event. No content or grants cross modes.
    need(before && uuid(target) && target!==projectId && !db.last.has(target) &&
      !sessions.length && !aliases.length && !hints.length && !versions.length && name===null,'请核对原项目与目标编号。')
    const source=report.projects.find(p=>p.projectId===projectId)
    need(['identified','conflict'].includes(source.status),'原项目尚未核实。')
    const refs=names.filter(m=>m!==mode).map(m=>ledger(env,m).projects.get(target)).filter(Boolean)
    need(refs.length && refs.every(p=>p.name===before.name),'目标项目不存在或名称不符。')
    after=null
    pair={other:target,from:null,to:{...before,id:target}}
    validateEntry(pair.to)
  }else if(['merge','split','prefer'].includes(action)){
    need(before && !sessions.length && !aliases.length && !hints.length,'需先确定原项目。')
    const selected=report.projects.find(p=>p.projectId===projectId)
    const current=unique(selected.heads.map(h=>h.id))
    need(['identified','conflict'].includes(selected.status),'存在未核实的项目资料。')
    if(action==='prefer'){
      need(current.includes(target),'所选版本已变化。')
      after={...before,choice:{version:target,heads:current}}
    }else{
      need(uuid(target) && target!==projectId,'项目编号无效。')
      const other=db.projects.get(target)
      if(action==='merge'){
        need(other && ['identified','conflict'].includes(report.projects.find(p=>p.projectId===target)?.status),
          '来源项目不完整。')
        after={...before,anchors:[...before.anchors,...other.anchors],
          aliases:unique([...before.aliases,other.name,...other.aliases]).filter(a=>a!==before.name),
          sessions:unique([...before.sessions,...other.sessions]),hints:unique([...before.hints,...other.hints])}
        pair={other:target,from:other,to:null}
      }else{
        need(!other && !db.last.has(target) && title(name) && versions.length && versions.every(v=>current.includes(v)),
          '拆分目标或版本无效。')
        const moving=new Set(selected.heads.filter(h=>versions.includes(h.id)).map(slot))
        need(equal(versions.slice().sort(),unique(selected.heads.filter(h=>moving.has(slot(h))).map(h=>h.id))),
          '同一任务的分支须一起保留。')
        after={...before,anchors:before.anchors.filter(a=>!moving.has(slot(a))),sessions:[]}
        pair={other:target,from:null,to:{id:target,name,aliases:[],hints:[],sessions:[],
          anchors:before.anchors.filter(a=>moving.has(slot(a)))}}
        validateEntry(pair.to)
      }
      delete after.choice
      validateEntry(after)
    }
  }else if(action==='undo'){
    const prior=db.events.get(target)
    need(prior && prior.change.projectId===projectId && db.last.get(projectId)===target &&
      prior.change.action!=='undo' && equal(before,prior.after),'项目已变化，不能覆盖后续修改。')
    if(prior.pair){
      const {other,from,to}=prior.pair
      need(db.last.get(other)===target && equal(db.projects.get(other)??null,to),'关联项目已有新修改。')
      pair={other,from:to,to:from}
    }
    after=prior.before
  }else if(action==='rename'){
    need(before && title(name) && name!==before.name,'请核对项目和新名称。')
    after={...before,name,aliases:unique([...before.aliases,before.name]).filter(a=>a!==name)}
  }else{
    need(action==='create'?!before&&!db.last.has(projectId)&&title(name):!!before,'项目不存在或编号已占用。')
    const project=before??{id:projectId,name,aliases:[],sessions:[],hints:[],anchors:[]}
    need(versions.length && unique(versions).length===versions.length,'请选择完整且不重复的末端版本。')
    const selected=versions.map(v=>heads.find(h=>h.id===v))
    need(selected.every(h=>h && (h.active||byTask.get(slot(h)).length>1)),'版本已变化，请刷新。')
    const anchors=[...project.anchors]
    for(const h of selected){
      need(!db.tasks.has(slot(h))||db.tasks.get(slot(h))===projectId,'任务已属于其他项目。')
      need(byTask.get(slot(h)).every(b=>versions.includes(b.id)),'需要同时保留该任务的全部分支。')
      if(!anchors.some(a=>a.id===h.id))anchors.push({...(h.mode?{mode:h.mode}:{}),task:h.task,id:h.id})
    }
    for(const k of sessions)need(!db.sessions.has(k)||db.sessions.get(k)===projectId,'会话已属于其他项目。')
    after={...project,anchors,aliases:unique([...project.aliases,...aliases]).filter(a=>a!==project.name),
      sessions:unique([...project.sessions,...sessions]),hints:unique([...project.hints,...hints])}
    validateEntry(after)
    need(!equal(after,before),'本次关联没有变化。')
  }
  const affected=unique([...(before?.anchors||[]),...(after?.anchors||[]),...(pair?.from?.anchors||[]),...(pair?.to?.anchors||[])].map(slot))
  const impact=affected.flatMap(t=>(byTask.get(t)??[]).map(brief))
  need(!db.shared||!impact.some(h=>h.pending),'本次项目变更仍有待同步内容或待核结果。')
  const plan=db.shared?folderChanges(config(env,mode).path,{before,after,pair,change}):null
  const placement=plan?{fingerprint:plan.fingerprint,files:plan.files.length,folders:plan.dirs.map(d=>path.basename(d.dest))}:null
  const basis=hash([mode,placement,db.shared?storageState(env).stamp:null,db.snapshot,change,db.last.get(projectId),before,after,pair??null,pair?db.last.get(pair.other):null,impact.map(h=>h.id)])
  return {...info(),mode,change,before,after,impact,basis,...(placement?{placement}:{}),...(db.shared?{previous:db.previous,scope:db.scope,snapshot:db.snapshot}:{}),...(pair?{pair}:{})}
}

export function previewProject(env,mode,input){
  const {action,projectId,name=null,versions=[],aliases=[],sessions=[],hints={},target=null}=input||{}
  const linking=['create','attach'].includes(action)
  need(fields(input,['action','projectId','name','versions','aliases','sessions','hints','target']) &&
    (action==='create'?projectId===undefined:uuid(projectId)) &&
    (['rename','create','split'].includes(action)?title(name):name===null) &&
    (['undo','merge','align'].includes(action)?uuid(target):action==='prefer'?version(target):target===null) && fields(hints,clues) &&
    Array.isArray(versions) && Array.isArray(aliases) && Array.isArray(sessions) && sessions.every(text) &&
    (linking||!((action==='split'?0:versions.length)+aliases.length+sessions.length+Object.keys(hints).length)),'项目请求与操作不符。')
  return prepare(env,mode,{action,id:randomUUID(),projectId:projectId??randomUUID(),name,
    target:action==='split'?randomUUID():target,versions:[...versions],aliases:[...aliases],sessions:unique(sessions.map(s=>hash(['session',s]))),hints:refs(hints)})
}

// The trusted host verifies an existing decision for this exact preview. Never
// accept a JSON field as authorization. Re-read after callbacks, then claim the next
// sequence by a no-clobber hard link. Interrupted temporary writes are not events.
export function applyProject(env,preview,authorize){
  const ticket=structuredClone(preview)
  const {mode,change,basis}=ticket
  const receipt=()=>({ ...info(),mode,id:change.id,projectId:change.projectId,status:'recorded',basis })
  const replay=db=>{
    const event=db.events.get(change.id)
    if(!event)return false
    need(event.basis===basis && equal(change,event.change) && equal(ticket.before,event.before) &&
      equal(ticket.after,event.after) && equal(ticket.pair,event.pair),'同一操作号对应不同内容。')
    return true
  }
  const root=config(env,mode).path
  const load=()=>root?registry(root):ledger(env,mode)
  if(replay(load()))return receipt()
  need(equal(prepare(env,mode,change),ticket),'预览已失效。')
  need(typeof authorize==='function' && authorize(structuredClone(ticket))===true,'缺少本次关联的宿主授权。')
  need(config(env,mode).path===root,'主存储已变化，请重新预览。')
  const db=load()
  if(replay(db))return receipt()
  need(equal(prepare(env,mode,change),ticket),'项目或断点已变化，请重新预览。')
  const event={schema:1,mode,previous:db.previous,change,basis,before:ticket.before,after:ticket.after,...(ticket.pair?{pair:ticket.pair}:{})}
  if(root){
    need(db.previous===ticket.previous,'共享项目记录已变化。')
    const plan=folderChanges(root,event)
    if(plan){
      need(plan.fingerprint===ticket.placement?.fingerprint,'项目文件已变化。')
      applyFolders(plan,validateCheckpoint,check=>check.fingerprint===ticket.placement.fingerprint,()=>{
        try{publishChange(root,event)}catch(e){
          // The first durable journal copy is already authoritative.
          if(!replay(load()))throw e
        }
      })
    }else publishChange(root,event)
    need(replay(load()),'项目记录待核对。')
    return receipt()
  }
  const dir=folder(env,mode,true)
  const tmp=path.join(dir,'.tmp-'+randomUUID())
  const out=path.join(dir,number(db.events.size+1))
  const fd=fs.openSync(tmp,'wx',0o600)
  try{
    try{fs.writeFileSync(fd,JSON.stringify({...event,digest:hash(event)}));fs.fsyncSync(fd)}
    finally{fs.closeSync(fd)}
    try{fs.linkSync(tmp,out)}
    catch(e){
      if(e.code!=='EEXIST'||!replay(ledger(env,mode)))throw Error('项目记录未确认，请核对并重新预览。')
    }
  }finally{fs.unlinkSync(tmp)}
  need(replay(ledger(env,mode)),'项目记录待核对。')
  return receipt()
}
