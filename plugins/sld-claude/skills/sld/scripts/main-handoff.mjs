// C2. A single readable project brief, built from pinned topics and open work.
// C1 supplies identity. The host supplies the independent evidence, never the draft.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {home} from './source.mjs'
import {listProjects} from './projects.mjs'
import {mainSources,checkMainProjection,safeMainText} from './sync.mjs'
import {workItems,memoryText} from './continuity.mjs'
import {flags} from './focus.mjs'
import {resolveRules,comparePlan,renderRules,ruleChecks} from './rules.mjs'

const titles={purpose:'项目缘起与价值',state:'当前状态',next:'下一步',limits:'限制与禁止事项',
  history:'发展与变更',operation:'运行方式',decisions:'决定与理由',exceptions:'撤回、暂缓与例外',
  done:'已完成与证据',failures:'失败与尝试',materials:'材料、版本与缺口',recovery:'恢复条件'}
const topics=Object.keys(titles)
const sha=data=>createHash('sha256').update(data).digest('hex')
const key=data=>sha(JSON.stringify(data))
const version=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v)
const text=v=>typeof v==='string' && v.trim().length>0 && !v.includes('\0') && Buffer.from(v).toString()===v
const line=v=>text(v) && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v)
const fields=(x,keys)=>x && typeof x==='object' && !Array.isArray(x) && Object.keys(x).every(k=>keys.includes(k))
const info=mode=>({...flags(mode==='model'?'C2.model':'C2'),writePermission:false,understandingVerified:false})
class Fault extends Error {}
function need(ok,code){if(!ok)throw new Fault(code)}
const code=err=>err instanceof Fault?err.message:'unavailable'
const read=file=>{
  need(fs.lstatSync(file).isFile(),'unsafe_file')
  return fs.readFileSync(file)
}
function dir(root,...parts){
  for(const part of parts){
    root=path.join(root,part)
    const st=fs.lstatSync(root,{throwIfNoEntry:false})
    need(!st || st.isDirectory(),'unsafe_folder')
  }
  return root
}
function rootFor(env,mode,projectId){
  need(['general','design','prd'].includes(mode) && typeof projectId==='string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(projectId),'wrong_project')
  return dir(home(env),'project-main-v1',mode,projectId)
}
const slot=n=>String(n).padStart(12,'0')+'.json'
function pointer(root){
  const folder=dir(root,'commits')
  const files=fs.existsSync(folder)?fs.readdirSync(folder).filter(n=>!/^\.tmp-[a-f0-9-]+$/.test(n)).sort():[]
  if(!files.length)return {sequence:0,version:null}
  need(files.every((name,i)=>name===slot(i+1)),'missing_pointer')
  const {digest,...entry}=JSON.parse(read(path.join(folder,files.at(-1))))
  need(key(entry)===digest && entry.sequence===files.length && version(entry.version) && version(entry.review?.evidence) &&
    (entry.sequence===1?entry.base===null:version(entry.base)),'bad_pointer')
  return entry
}
function context(env,mode,projectId){
  const project=listProjects(env,mode).projects.find(p=>p.projectId===projectId)
  need(project?.status==='identified','unresolved_project')
  const heads=project.heads.map(h=>h.id).sort()
  const sources=mainSources(env,mode,heads)
  return {mode,projectId,name:project.name,heads,sources}
}
export function mainContext(env,mode,projectId){
  const head=pointer(rootFor(env,mode,projectId))
  const {name,heads,sources}=context(env,mode,projectId)
  return {...info(),mode,projectId,name,base:head.version,heads,sources}
}
function sectionText(markdown,section){
  return markdown.slice(section.start,section.end)
}
// Public read never silently substitutes a previous snapshot for missing current text.
function load(root,entry){
  const {version:id}=entry
  need(version(id),'invalid_version')
  const folder=dir(root,'versions',id)
  const file=path.join(folder,'handoff.md')
  const raw=read(file)
  const markdown=raw.toString('utf8')
  const shown={version:id,file,markdown}
  try{
    const manifest=JSON.parse(read(path.join(folder,'manifest.json')))
    need(key(manifest)===id && manifest.schema===1 && manifest.base===entry.base,'bad_manifest')
    need(manifest.sha256===sha(raw) && raw.equals(Buffer.from(markdown)),'edited_markdown')
    for(const topic of topics){
      const part=manifest.sections[topic]
      need(sha(sectionText(markdown,part))===part.sha256,'bad_section')
    }
    if(manifest.revisions){
      const view=asOf(manifest)
      need(equal(view.history,manifest.revisions) && manifest.nextChange===view.nextChange &&
        renderRules(view).every(part=>markdown.includes(part)),'bad_decision_history')
    }
    need(markdown.includes(memoryText(manifest)),'bad_memory')
    const projection=legacy(manifest,markdown,id)
    need(equal(JSON.parse(read(path.join(folder,'legacy.json'))),projection),'bad_projection')
    return {...shown,manifest,projection,status:'verified'}
  }catch(err){return {...shown,status:'unverified',reason:code(err)}}
}
export function readMain(env,mode,projectId){
  const root=rootFor(env,mode,projectId)
  let entry
  try{
    entry=pointer(root)
    if(!entry.version)return {...info(),status:'empty',version:null}
    const snapshot=load(root,entry)
    const result={...info(),...snapshot,previous:entry.base,review:entry.review}
    if(snapshot.status!=='verified')return result
    const {manifest}=snapshot
    need(manifest.projectId===projectId && manifest.mode===mode,'wrong_project')
    try{
      const live=context(env,mode,projectId)
      if(live.name===manifest.name && equal(live.heads,manifest.heads))return {...result,status:'current'}
    }catch{}
    return {...result,status:'stale'}
  }catch(err){
    return {...info(),status:'unavailable',version:entry?.version,previous:entry?.base,reason:code(err)}
  }
}

function asOf(m,at=m.at,revisions=m.revisions||[]){
  return resolveRules({mode:m.mode,projectId:m.projectId,revisions,validAt:at,knownAt:at})
}
export function readRules(env,mode,projectId,at=new Date().toISOString()){
  const main=readMain(env,mode,projectId)
  need(main.status==='current','current_unverified')
  need(at>=main.manifest.at,'clock_behind')
  return {...asOf(main.manifest,at),version:main.version}
}
// Always reload the verified edition. Stale plan input cannot override the ledger.
export function checkCurrentPlan(env,mode,projectId,required,actions){
  const view=readRules(env,mode,projectId)
  const result=comparePlan({...view,revisions:view.history},required,actions)
  return {...result,version:view.version,checkedAt:view.validAt,nextChange:view.nextChange}
}
function attachRules(m,prior,add){
  if(!prior?.revisions && !add?.length)return []
  need(!prior || m.at>=prior.at,'clock_behind')
  const existing=new Set(prior?.revisions?.map(x=>x.revision))
  for(const e of add||[]){
    need(e?.recordedAt<=m.at && (!prior || existing.has(e.revision) || e.recordedAt>=prior.at),
      'invalid_arrival')
  }
  const view=asOf(m,m.at,[...(prior?.revisions||[]),...(add||[])])
  m.revisions=view.history
  m.nextChange=view.nextChange
  return renderRules(view)
}

function obligations(prior,sources,change){
  const work=new Map(prior?.todos.map(t=>[t.id,t]))
  for(const source of sources)for(const item of source.open){
    const old=work.get(item.id)
    need(line(item.text),'invalid_open_item')
    if(!old)work.set(item.id,item)
    else if(!old.state){
      need(old.text===item.text,'item_conflict')
      if(item.pinned)old.pinned=true
    }else need(prior.heads.includes(source.id) || source.id===old.origin,'reopened_item')
  }
  const seen=new Set()
  for(const item of change.add||[]){
    need(fields(item,['id','text','pinned','origin']) && line(item.id) && /^[a-zA-Z0-9._-]+$/.test(item.id) &&
      line(item.text) && line(item.origin) && typeof item.pinned==='boolean' &&
      !work.has(item.id) && !seen.has(item.id),'invalid_new_item')
    work.set(item.id,structuredClone(item))
    seen.add(item.id)
  }
  for(const closure of change.close||[]){
    const old=work.get(closure?.id)
    need(fields(closure,['id','state','reason','evidence']) && old && !old.state && !seen.has(closure.id) &&
      ['done','cancelled'].includes(closure.state) && line(closure.reason) && line(closure.evidence),'invalid_closure')
    work.set(old.id,{...old,...closure})
    seen.add(old.id)
  }
  return [...work.values()].sort((a,b)=>Number(b.pinned)-Number(a.pinned))
}
function checklist(todos){
  return todos.map(t=>t.state?
    '- [x] '+t.text+'（'+(t.state==='done'?'完成':'取消')+'，'+t.reason+'，依据 '+t.evidence+'）':
    '- [ ] '+(t.pinned?'🔴 ':'')+t.text)
}
const references=m=>m.files.map(f=>'- '+f.path+' · '+f.purpose+' · '+f.role+' · SHA256 '+f.sha256)
function legacy(m,markdown,id){
  const body=k=>sectionText(markdown,m.sections[k])
  const combine=(...keys)=>keys.map(k=>titles[k]+'\n'+body(k)).join('\n\n')
  const active=checklist(m.todos.filter(t=>!t.state))
  const data={goal:m.name+'\n'+combine('purpose','history'),done:[combine('state','done'),...checklist(m.todos.filter(t=>t.state))].join('\n'),
    next:[...active,combine('next')].join('\n'),constraints:combine('limits','exceptions'),
    refs:[combine('materials','recovery'),...references(m),...m.heads,
      ...topics.map(k=>titles[k]+' · '+m.sections[k].source)].join('\n'),reasons:combine('operation','decisions'),attempts:body('failures')}
  const check=data=>checkMainProjection(data,m.projectId,m.at).data
  // Earlier clients cannot interpret supersession. Keep the reminders and point
  // to the verified edition rather than handing out a potentially stale plan.
  for(const x of workItems(m.events||[]).list)if(!['done','cancelled'].includes(x.state))
    active.push('- [ ] '+(x.pinned?'🔴 ':'')+x.id+' · '+x.label+' · '+x.text)
  if(!m.revisions&&!m.events&&!m.dependencies){
    try{return {kind:'full',data:check(data)}}catch{}
  }
  const location='project-main-v1/'+m.mode+'/'+m.projectId+'/versions/'+id+'/handoff.md'
  const warning='仅供定位。主文及原件未核对前不可接续执行。'
  try{
    return {kind:'locator',data:check({goal:m.name+' · '+warning,done:'完整结果见主文。',
      next:[...active,warning].join('\n'),constraints:warning,refs:location+' · SHA256 '+m.sha256,
      reasons:'完整依据见主文。',attempts:'完整复验记录见主文。'})}
  }catch{return {kind:'blocked'}}
}

function build(env,mode,projectId,input){
  const change=structuredClone(input)
  need(fields(change,['base','heads','at','sections','add','close','revisions','events','dependencies']) && fields(change.sections,topics) &&
    Array.isArray(change.heads) && ['add','close','revisions','events','dependencies'].every(k=>change[k]===undefined||Array.isArray(change[k])) &&
    line(change.at) && Number.isFinite(Date.parse(change.at)) && new Date(change.at).toISOString()===change.at,'invalid_input')
  const root=rootFor(env,mode,projectId),entry=pointer(root)
  need(change.base===entry.version,'base_changed')
  const old=entry.version?load(root,entry):null
  need(!old||old.status==='verified','preserve_manual_edit')
  const prior=structuredClone(old?.manifest)
  need(!prior||prior.mode===mode&&prior.projectId===projectId,'wrong_project')
  const {name,heads,sources}=context(env,mode,projectId)
  need(equal(change.heads,heads),'source_changed')
  const todos=obligations(prior,sources,change)
  const files=new Map()
  for(const item of [...(prior?.files||[]),...sources.flatMap(s=>s.files)])
    files.set(key([item.path,item.role,item.sha256,item.purpose]),item)
  const manifest={schema:1,mode,projectId,name,heads,base:entry.version,at:change.at,sections:{},todos,files:[...files.values()]}
  if(prior?.events||change.events?.length)
    manifest.events=workItems([...(prior?.events||[]),...(change.events||[])]).history
  if(prior?.dependencies||change.dependencies?.length){
    const graph=new Map((prior?.dependencies||[]).map(x=>[x.id,x]))
    need(new Set(change.dependencies?.map(n=>n.id)).size===(change.dependencies?.length??0),'duplicate_node')
    for(const item of change.dependencies||[])graph.set(item.id,item)
    manifest.dependencies=[...graph.values()]
  }
  const memory=memoryText(manifest)
  let markdown='# '+name+' · 项目主断点\n\n'+change.at+' · 仅说明项目现状，执行权限及原件另核。\n'
  const [decisions,history]=attachRules(manifest,prior,change.revisions)
  for(const topic of topics){
    const last=prior?.sections[topic]
    const update=change.sections[topic]
    if(update!==undefined)need(fields(update,['body','source']) && text(update.body) && line(update.source),'invalid_topic')
    need(last||update,'missing_'+topic)
    const body=update?.body??sectionText(old.markdown,last)
    const source=update?.source??last.source
    markdown+='\n## '+titles[topic]+'\n\n'
    const start=markdown.length
    markdown+=body
    manifest.sections[topic]={start,end:markdown.length,sha256:sha(body),source}
    markdown+='\n'
    if(topic==='state' && decisions)markdown+='\n'+decisions+'\n'
    if(topic==='limits')markdown+='\n## 未结与必提醒\n\n'+(checklist(todos.filter(t=>!t.state)).join('\n')||'当前无未结项。')+'\n'
  }
  if(memory)markdown+='\n'+memory+'\n'
  if(history)markdown+='\n'+history+'\n'
  const closed=checklist(todos.filter(t=>t.state))
  if(closed.length)markdown+='\n## 已完成或取消的事项\n\n'+closed.join('\n')+'\n'
  if(files.size)markdown+='\n## 登记原件（仅登记，未证明到达）\n\n'+references(manifest).join('\n')+'\n'
  markdown+='\n## 依据与版本\n\n'+topics.map(k=>'- '+titles[k]+' · '+manifest.sections[k].source).join('\n')+
    '\n\n'+heads.map(v=>'- 来源版本 '+v).join('\n')+'\n\n**主文结束**\n'
  need(safeMainText(JSON.stringify([manifest,markdown])),'sensitive_content')
  manifest.sha256=sha(markdown)
  const id=key(manifest)
  const unchanged=prior && equal(prior.heads,heads) && prior.name===name && equal(old.manifest.todos,todos) &&
    equal(prior.events,manifest.events) && equal(prior.dependencies,manifest.dependencies) &&
    equal(prior.revisions,manifest.revisions) && prior.nextChange===manifest.nextChange &&
    topics.every(k=>['sha256','source'].every(f=>prior.sections[k][f]===manifest.sections[k][f]))
  return {mode,projectId,manifest,markdown,version:id,projection:legacy(manifest,markdown,id),sequence:entry.sequence+1,unchanged:!!unchanged}
}
export function previewMain(env,mode,projectId,input){
  const draft=build(env,mode,projectId,input)
  return {...info(),mode,projectId,change:structuredClone(input),version:draft.unchanged?input.base:draft.version,
    status:draft.unchanged?'unchanged':draft.projection.kind==='blocked'?'draft':'preview',
    legacy:draft.projection.kind,open:draft.manifest.todos.filter(t=>!t.state).map(t=>t.id)}
}

function write(file,content){
  const fd=fs.openSync(file,'wx',0o600)
  try{fs.writeFileSync(fd,content);fs.fsyncSync(fd)}
  finally{fs.closeSync(fd)}
}
function stage(root,draft){
  const versions=dir(root,'versions')
  fs.mkdirSync(versions,{recursive:true,mode:0o700})
  const dest=dir(versions,draft.version)
  if(!fs.existsSync(dest)){
    const tmp=fs.mkdtempSync(path.join(versions,'.staging-'))
    try{
      write(path.join(tmp,'handoff.md'),draft.markdown)
      write(path.join(tmp,'manifest.json'),JSON.stringify(draft.manifest))
      write(path.join(tmp,'legacy.json'),JSON.stringify(draft.projection))
      try{fs.renameSync(tmp,dest)}
      catch(e){if(!['EEXIST','ENOTEMPTY'].includes(e.code))throw e}
    }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  }
  return verifyStage(root,draft)
}
function verifyStage(root,draft){
  const loaded=load(root,{version:draft.version,base:draft.manifest.base})
  need(loaded.status==='verified' && loaded.markdown===draft.markdown &&
    equal(loaded.manifest,draft.manifest) && equal(loaded.projection,draft.projection),'draft_changed')
  return loaded.file
}
function publishPointer(root,draft,review){
  const directory=dir(root,'commits')
  fs.mkdirSync(directory,{recursive:true,mode:0o700})
  const entry={sequence:draft.sequence,version:draft.version,base:draft.manifest.base,review}
  const tmp=path.join(directory,'.tmp-'+randomUUID())
  try{
    write(tmp,JSON.stringify({...entry,digest:key(entry)}))
    // A concurrent writer can only win the same slot. Never replace another pointer.
    try{fs.linkSync(tmp,path.join(directory,slot(entry.sequence)))}
    catch(e){if(e.code!=='EEXIST')throw e}
  }finally{fs.unlinkSync(tmp)}
  const winner=pointer(root)
  need(winner.version===entry.version && winner.sequence===entry.sequence && winner.base===entry.base,'concurrent_change')
}
function validateReview(s,draft){
  need(s?.authorized===true && s.source==='confirmed' && s.version===draft.version &&
    ['local','model'].includes(s.mode) && line(s.author),'no_confirmation')
  need(s.mode!=='model'||s.allowModel===true,'model_not_authorized')
  need(equal(s.close,draft.manifest.todos.filter(t=>t.state).map(({id,state,reason,evidence})=>
    ({id,state,reason,evidence}))),'closure_unconfirmed')
  for(const field of ['events','dependencies'])
    need(equal(s[field]??[],draft.manifest[field]??[]),'memory_unconfirmed')
  if(draft.manifest.revisions || (s.revisions!==undefined && !equal(s.revisions,[]))){
    const m=draft.manifest
    need(Array.isArray(s.revisions) && s.revisions.length===m.revisions?.length &&
      equal(asOf(m,m.at,s.revisions).history,m.revisions),'decisions_unconfirmed')
  }
  need(Array.isArray(s.checks) && topics.every(k=>s.checks.some(c=>c.topic===k)),'missing_checks')
  for(const c of s.checks){
    const part=draft.manifest.sections[c?.topic]
    need(topics.includes(c?.topic) && line(c.question) && text(c.quote) &&
      sectionText(draft.markdown,part).includes(c.quote),'missing_required_content')
  }
}
async function call(fn,signal){
  if(!signal)return fn()
  need(!signal.aborted,'cancelled')
  let abort
  const stopped=new Promise((_,reject)=>{
    abort=()=>reject(new Fault('cancelled'))
    signal.addEventListener('abort',abort,{once:true})
  })
  try{return await Promise.race([stopped,fn()])}
  finally{signal.removeEventListener('abort',abort)}
}

// The reader sees only this edition and questions. A successful check establishes
// evidence coverage, not semantic understanding or permission to act on the project.
export async function publishMain(env,preview,{snapshot,inspect,signal}={}){
  let file,versionId,mode,calls=0,tokens=null
  const finish=(status,reason)=>({...info(mode),status,reason,version:versionId,file,usage:{calls,tokens}})
  try{
    const ticket=structuredClone(preview)
    const {mode:workflow,projectId,change}=ticket
    const root=rootFor(env,workflow,projectId)
    const current=pointer(root)
    if(current.version && current.version===ticket.version){
      const prior=readMain(env,workflow,projectId)
      need(prior.status==='current','current_unverified')
      file=prior.file;versionId=current.version
      return finish('current','already_current')
    }
    need(['draft','preview'].includes(ticket.status) && equal(previewMain(env,workflow,projectId,change),ticket),
      'invalid_preview')
    const draft=build(env,workflow,projectId,change)
    need(ticket.version===draft.version,'preview_changed')
    versionId=draft.version
    need(typeof snapshot==='function','no_host')
    const readSnapshot=async()=>structuredClone(await call(snapshot,signal))
    const frozen=await readSnapshot()
    mode=frozen?.mode
    validateReview(frozen,draft)
    const checks=[...frozen.checks]
    if(draft.manifest.revisions)
      checks.push(...ruleChecks(asOf(draft.manifest,draft.manifest.at,frozen.revisions)))
    file=stage(root,draft)
    if(draft.projection.kind==='blocked')return finish('draft','legacy_overflow')
    need(typeof inspect==='function','no_reviewer')
    const job={callId:randomUUID(),markdown:draft.markdown,readOnly:true,isolated:true,
      questions:checks.map(c=>c.question),...flags(mode==='model'?'C2.model':'C2')}
    calls++
    const result=structuredClone(await call(()=>inspect(structuredClone(job),{signal}),signal))
    need(result?.source==='host' && result.callId===job.callId && result.mode===mode &&
      result.delivered===draft.manifest.sha256,'wrong_delivery')
    if(Number.isSafeInteger(result.tokens)&&result.tokens>=0)tokens=result.tokens
    need(result.complete===true && result.isolated===true && result.fresh===true && result.readOnly===true &&
      line(result.actor) && result.actor!==frozen.author,'review_not_independent')
    need(Array.isArray(result.answers) && result.answers.length===checks.length &&
      checks.every((c,i)=>result.answers[i]===c.quote),'review_mismatch')
    need(equal(await readSnapshot(),frozen),'authorization_changed')
    need(!signal?.aborted,'cancelled')
    const last=pointer(root)
    if(last.version!==draft.version){
      need(last.version===change.base && last.sequence+1===draft.sequence,'base_changed')
      const again=build(env,workflow,projectId,change)
      need(again.version===draft.version,'source_changed')
      verifyStage(root,draft)
      const evidence=key([draft.version,job.callId,checks,result.answers,result.delivered,result.actor])
      publishPointer(root,draft,{evidence,mode,checks:checks.length,tokens})
    }
    const check=readMain(env,workflow,projectId)
    need(check.status==='current' && check.version===draft.version,'commit_unconfirmed')
    return finish('current','verified')
  }catch(error){return finish(file?'draft':'incomplete',code(error))}
}
