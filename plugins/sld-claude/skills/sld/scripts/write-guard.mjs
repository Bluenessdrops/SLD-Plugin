import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {isDeepStrictEqual as equal} from 'node:util'
import {checkCurrentPlan} from './main-handoff.mjs'
import {checkLessonPlan,checkLessonUse} from './lesson-recall.mjs'
import {classify,describe,digest,inspectFile} from './targets.mjs'
import {diagnoseRun} from './diagnosis.mjs'
import {recordIncident,runChecked} from './gate.mjs'
import {resolveProject} from './projects.mjs'

const id=x=>typeof x==='string'&&!!x.trim()
const need=(x,why)=>{if(!x)throw Error(why)}
const denied=why=>({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'SLD · '+why}})
const hints={
 not_authorized:'没有本次操作的有效授权，保持原件不变。',outside_scope:'整批修改的目标或预期与授权不符，移除越界部分后重新检查。',
 wrong_rule:'当前决定与请求不符，请按最新决定调整计划。',wrong_lesson:'经验与本次操作不匹配。',lesson_incomplete:'先补齐本次必用规则并重新检查。',
 reading_incomplete:'交接留存或理解证据不完整，请先补读并复核。',
 waiting:'正在核对交接，先完成必读材料。',scope_changed:'本轮授权范围已变化，按最新决定重新核对。',
 unresolved_target:'无法确认全部修改对象，检查路径、关联文件与授权。',opaque:'此操作的影响范围无法核实。请使用只读工具或受隔离的执行入口。',
 host_missing:'未取得可信客户端的当前阅读和授权证据。可继续只读核对。',
 pending:'结果尚未核实，请先回读。',replay:'同一操作已处理，不重复执行。'
}
// Session-wide index prevents a cwd change from looking like a fresh task.
// The working copy and the protected state store must have separate permissions.
export function guardStore(env,session,transaction){
 const dir=path.join(home(env),'guard-v1',digest(session))
 const file=path.join(dir,'state.json'),lock=path.join(dir,'write.lock')
 function read(){
  for(const d of [path.dirname(dir),dir]){
   const info=fs.lstatSync(d,{throwIfNoEntry:false})
   if(info)need(info.isDirectory(),'invalid_state')
  }
  const st=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!st)return null
  need(st.isFile()&&st.nlink===1,'invalid_state')
  const state=JSON.parse(fs.readFileSync(file,'utf8'))
  need(id(state.epoch)&&id(state.version)&&id(state.root),'invalid_state')
  return state
 }
 const alter=fn=>{read();return transaction({dir,file,lock},fn)}
 function begin(cwd,version,portable=false){
  const root=fs.realpathSync(cwd),epoch=randomUUID()
  alter(s=>{Object.assign(s,{root,epoch,version,project:null,waiting:true,turn:null,refs:[]})})
  return (files=[],linked=null)=>{
   const binding=portable?null:resolveProject(env,'general',{version})
   alter(s=>{
    need(s.epoch===epoch,'selection_changed')
    s.portable=portable
    s.selectionRoot=root
    if(portable&&linked){
      s.root=fs.realpathSync(linked.root)
      s.project=linked.projectId
    }else s.project=binding?.status==='identified'?binding.projectId:null
    // Check only locally selected names here. The CLI validates contents and version.
    s.refs=files.map(f=>f.path)
    s.waiting=false
   })
  }
 }
 return {session,env,read,alter,begin}
}
function signature(x){
 return digest(JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v))
}
const keyFor=(s,e)=>signature([s.session,e.tool_use_id])
function identity(store,e,state){
 const {epoch,root,project,version}=state
 need(id(e.tool_use_id)&&id(e.turn_id)&&id(project)&&!state.waiting&&
  store.session===e.session_id&&(!state.turn||e.turn_id===state.turn)&&fs.realpathSync(e.cwd)===root,'scope_changed')
 return {session:store.session,root,project,version,epoch,turn:e.turn_id,call:e.tool_use_id,tool:e.tool_name,
  input:signature(e.tool_input)}
}
// This is a candidate for comparison, never permission. Only an independent
// host can supply the approved request, the decision basis and trusted traces.
export function candidate(store,e){
 const s=store.read()
 if(e.tool_name==='sld_commit_batch'){
  const {changes}=e.tool_input
  need(Object.keys(e.tool_input).length===1&&Array.isArray(changes)&&changes.length>0,'outside_scope')
  const targets=changes.map(item=>describe({tool_name:'mcp__filesystem__write_file',tool_input:item},
    s.root,fs.realpathSync(home(store.env)))[0])
  need(new Set(targets.map(t=>t.name.normalize('NFC').toLowerCase())).size===targets.length,'outside_scope')
  return {...identity(store,e,s),targets}
 }
 const input=e.tool_name==='sld_commit_copy'?{...e,tool_name:'mcp__filesystem__write_file'}:e
 return {...identity(store,e,s),targets:describe(input,s.root,fs.realpathSync(home(store.env)))}
}
function confirmPlan(env,request,grant){
 const {targets,project,version,session}=request
 need(grant?.source==='host'&&grant.authorized===true&&grant.cancelled===false&&grant.isolated===true&&
  grant.complete===true&&id(grant.account)&&id(grant.operation)&&equal(grant.request,request),'not_authorized')
 need(Array.isArray(grant.items)&&grant.items.length===targets.length,'outside_scope')
 const scopes=[],actions=[]
 for(const [i,t] of targets.entries()){
  const row=grant.items[i],{input,receipt,plan}=row.lesson||{}
  need(row.name===t.name&&row.action===t.action&&
   (['delete','move-from'].includes(t.action)?row.after===null:/^[a-f0-9]{64}$/.test(row.after))&&
   row.after!==t.before,'outside_scope')
  // The exact authorized bytes and the underlying rule are independent.
  // A real but unrelated 'preserve' decision must not justify an update.
  const subject='file-'+digest(t.name)
  need(row.scope?.target===subject&&row.scope.aspect==='file'&&row.scope.condition==='now'&&
   row.decision?.value===t.action&&equal(row.decision.scope,row.scope),'wrong_rule')
  scopes.push(row.scope);actions.push(row.decision)
  const a=input?.scope
  need(a?.project===project&&a.session===session&&a.revision===version&&a.operation===grant.operation&&
   a.target===t.name&&input.file===t.name&&input.workflow==='general'&&input.current?.action===t.action&&
   input.current?.rule===row.decision.basis&&equal(plan?.scope,a)&&plan.action===t.action,'wrong_lesson')
  const v=checkLessonPlan(input,plan,receipt)
  need(['aligned','advisory'].includes(v.status),'lesson_incomplete')
 }
 const r=checkCurrentPlan(env,'general',project,scopes,actions)
 need(r.status==='consistent'&&r.version===grant.main,'wrong_rule')
}
function verify(store,e,host,review){
 const request=candidate(store,e)
 need(typeof host.writeReceipt==='function'&&typeof host.writeSnapshot==='function','host_missing')
 const ask=()=>structuredClone(host.writeSnapshot({session:store.session,call:request.call,turn:request.turn}))
 const grant=ask()
 confirmPlan(store.env,request,grant)
 const check=review(request)
 need(check?.status==='reviewed'&&typeof check.current==='function','reading_incomplete')
 const refresh=()=>{
  need(check.current()===true,'reading_incomplete')
  confirmPlan(store.env,request,grant)
  need(equal(ask(),grant)&&equal(candidate(store,e),request),'scope_changed')
 }
 return {request,grant,refresh}
}
function reserve(store,e,request,grant){
 const key=keyFor(store,e)
 const op=signature([grant.account,request.project,grant.operation])
 const targets=request.targets
 const record={request,op,proof:signature(grant),after:grant.items.map(i=>i.after)}
 store.alter(s=>{
  need(!s.waiting&&s.epoch===request.epoch,'scope_changed')
  s.pending??={};s.used??={}
  need(!s.used[key]&&!s.used[op],'replay')
  const names=new Set(targets.map(x=>x.name.normalize('NFC').toLowerCase()))
  for(const item of Object.values(s.pending)){
   need(item.request.root!==request.root||!item.request.targets.some(t=>names.has(t.name.normalize('NFC').toLowerCase())),'pending')
  }
  s.used[key]=s.used[op]=true
  s.pending[key]=record
 })
 return record
}
// Restricted command path. The controller locks all destinations and applies
// a single compare-and-swap. Never replay an interrupted batch as individual writes.
export function commitBatch(store,event,host,review){
 const e=structuredClone(event)
 const result=(status,reason)=>({status,reason,writePermission:false})
 try{
  need(e.tool_name==='sld_commit_batch'&&host?.continuation&&!host.readOnly&&
    typeof host.commitBatchIfUnchanged==='function','host_missing')
  if(store.read()?.pending?.[keyFor(store,e)])return reconcile(store,e,host)
  const {request,grant,refresh}=verify(store,e,host,review)
  const items=request.targets.map((t,i)=>{
    const content=e.tool_input.changes[i].content
    need(t.action==='update'&&digest(content)===grant.items[i].after,'outside_scope')
    return {...t,content,expected:grant.items[i].after}
  })
  refresh()
  reserve(store,e,request,grant)
  try{
    refresh()
    host.commitBatchIfUnchanged({request:structuredClone(request),operation:grant.operation,items})
  }catch{ /* Only the independent receipt can resolve an interrupted command. */ }
  return reconcile(store,e,host)
 }catch(e){
  const reason=Object.hasOwn(hints,e.message)?e.message:'commit_unverified'
  const version=store.read()?.version
  if(version)recordIncident(store.env,{session:store.session,version,action:'write',reason,position:keyFor(store,event)})
  return result('blocked',reason)
 }
}
function authorize(store,e,host,review){
 const {request,grant,refresh}=verify(store,e,host,review)
 refresh()
 reserve(store,e,request,grant)
 // Let the client's ordinary permission checks run. Never grant sandbox permissions.
 return {}
}
const warning=()=>({systemMessage:'SLD · 写入结果尚未核实。先按原操作回读，禁止重发。'})
function finish(store,e,host){
 const key=keyFor(store,e)
 const item=store.read()?.pending?.[key]
 if(!item)return {}
 const {request:r,after,proof}=item
 const incident=(state)=>recordIncident(store.env,{session:r.session,version:r.version,action:'write',reason:'unverified_result',position:key,state})
 try{
  need(e.tool_name===r.tool&&e.turn_id===r.turn&&signature(e.tool_input)===r.input&&
   fs.realpathSync(e.cwd)===r.root,'wrong_event')
  const observed=host?.writeReceipt?.({call:r.call,turn:r.turn,session:r.session})
  need(observed?.source==='host'&&signature(observed.grant)===proof&&observed.complete===true&&observed.applied!==false&&
   observed.operation===observed.grant.operation&&observed.traces?.length===r.targets.length,'no_result')
  const actual=r.targets.map(t=>inspectFile(r.root,t.name))
  need(equal(actual,after),'partial')
  for(const [i,t] of r.targets.entries()){
   const {input,receipt}=observed.grant.items[i].lesson,trace=observed.traces[i]
   const v=checkLessonUse(input,trace,receipt)
   const diagnosis=diagnoseRun(trace)
   need(diagnosis.trace&&!diagnosis.gaps.length&&!diagnosis.deviations.length&&
    ['checked','advisory'].includes(v.status)&&trace.expected.action===t.action&&
    trace.events.some(a=>a.stage==='action'&&equal(a.scope,input.scope)&&a.value===t.action),'use_unverified')
  }
  store.alter(s=>{
   need(s.pending?.[key]?.proof===proof,'wrong_event')
   delete s.pending[key]
  })
  incident('rechecked')
  return {}
 }catch{
  incident('blocked')
  return warning()
 }
}
// A separate single-file commit path. It is never entered by a PreToolUse
// payload. The controller must lock the destination and perform a conditional
// replace with the exact approved bytes. No blind filesystem fallback.
export function commit(store,e,host,review){
 const key=keyFor(store,e)
 const previous=store.read()?.pending?.[key]
 if(previous)return reconcile(store,e,host)
 const {session,env}=store
 try{
  need(e.tool_name==='sld_commit_copy'&&e.session_id===session&&host?.continuation&&
   !host.readOnly&&typeof host.commitIfUnchanged==='function','host_missing')
  const body=e.tool_input.content
  const {request,grant,refresh}=verify(store,e,host,review)
  const target=request.targets[0]
  need(request.targets.length===1&&target.action==='update'&&typeof body==='string'&&
   digest(body)===grant.items[0].after,'outside_scope')
  const a={action:'write',account:grant.account,project:request.project,session,version:request.version,
   operation:grant.operation,target:target.name,baseline:target.before,expected:digest(body),rules:signature(grant)}
  need(typeof host.writeReceipt==='function','host_missing')
  const report=runChecked(env,a,{
   snapshot(){
    refresh()
    return {source:'host',authorized:true,isolated:true,complete:true,reviewed:true,cancelled:false,action:a}
   },
   inspect(){
    const receipt=host.writeReceipt?.({session,turn:request.turn,call:request.call})
    const backed=receipt?.source==='host'&&receipt.complete===true&&receipt.operation===a.operation&&
     signature(receipt.grant)===a.rules
    return {...a,version:inspectFile(request.root,target.name),operation:backed?a.operation:null,
     pending:false,complete:backed===true}
   },
   apply(){
    // Neither the request nor a successful approval implies permission to
    // execute a second time. Recheck after the sent record is durable.
    refresh()
    reserve(store,e,request,grant)
    host.commitIfUnchanged({...a,root:request.root,content:body,epoch:request.epoch})
   }
  })
  if(report.status!=='verified')return report
  if(!store.read()?.pending?.[key])return {status:'blocked',reason:'replay',writePermission:false}
  return reconcile(store,e,host)
 }catch(error){
  const reason=Object.hasOwn(hints,error.message)?error.message:'commit_unverified'
  const version=store.read()?.version
  if(version)recordIncident(env,{session,version,action:'write',reason,position:key})
  return {status:'blocked',reason,writePermission:false}
 }
}
// Recovery never reissues an operation. A final independent observation that
// nothing was applied can release this target, but cannot revive its old grant.
export function reconcile(store,e,host){
 const key=keyFor(store,e),item=store.read()?.pending?.[key]
 const result=(status,reason)=>({status,reason,writePermission:false})
 if(!item)return result('unknown','no_pending_record')
 const r=item.request
 if(r.session!==e.session_id||r.tool!==e.tool_name||signature(e.tool_input)!==r.input||
   e.turn_id!==r.turn||fs.realpathSync(e.cwd)!==r.root)return result('unknown','wrong_event')
 const receipt=host?.writeReceipt?.({session:r.session,call:r.call,turn:r.turn})
 if(receipt?.source==='host'&&receipt.final===true&&receipt.applied===false&&
   signature(receipt.grant)===item.proof&&receipt.operation===receipt.grant.operation){
  if(!r.targets.every(t=>inspectFile(r.root,t.name)===t.before))return result('partial','check_affected_scope')
  store.alter(s=>{
   need(s.pending?.[key]?.proof===item.proof,'wrong_event')
   delete s.pending[key]
  })
  recordIncident(store.env,{session:r.session,version:r.version,action:'write',reason:'not_applied',position:key})
  return result('not_applied','fresh_approval_required')
 }
 const checked=finish(store,e,host)
 return checked.systemMessage?result('unknown','unverified_result'):result('verified','read_back')
}
export function guardEvent(store,event,host,review){
 const {env,session}=store,e=event
 const state=store.read()
 if(!state)return null
 if(['Interrupt','UserPromptSubmit','SessionStart'].includes(e.hook_event_name)){
  store.alter(s=>{
   s.epoch=randomUUID()
   s.turn=e.hook_event_name==='UserPromptSubmit'?e.turn_id||null:null
   if(e.hook_event_name!=='UserPromptSubmit')s.waiting=true
  })
  return null
 }
 if(!['PreToolUse','PostToolUse'].includes(e.hook_event_name))return null
 if(e.hook_event_name==='PostToolUse')return state.pending?.[keyFor(store,e)]?finish(store,e,host):null
 const kind=classify(e,{cwd:e.cwd,root:state.root,version:state.version,session,refs:state.refs})
 if(kind==='design-read')return null
 if(kind==='read')return {}
 try{
  need(!state.waiting,'waiting')
  need(fs.realpathSync(e.cwd)===state.root&&(!state.turn||e.turn_id===state.turn),'scope_changed')
  need(kind==='file','opaque')
  describe(e,state.root,fs.realpathSync(home(env)))
  need(typeof host?.writeSnapshot==='function'&&host.continuation&&!host.readOnly,'host_missing')
  return authorize(store,e,host,review)
 }catch(err){
  const reason=Object.hasOwn(hints,err.message)?err.message:
    /retention_|delivery_gap|review_mismatch|reading_gap|source_unavailable/.test(err.message)?'reading_incomplete':'unresolved_target'
  recordIncident(env,{session,version:state.version,action:'write',reason,position:digest(JSON.stringify([e.tool_name,e.tool_input]))})
  return denied(hints[reason])
 }
}
