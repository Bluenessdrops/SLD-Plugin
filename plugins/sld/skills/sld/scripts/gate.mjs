// Generic host transaction journal. Store fingerprints and status, never raw
// source text, model answers or credentials. A missing receipt is not a retry.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {home} from './source.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const ok=x=>typeof x==='string'&&!!x.trim()
const need=(x,msg)=>{if(!x)throw Error(msg)}
function folder(env,type,id){
  let dir=home(env)
  for(const part of [type,digest(id)]){
    dir=path.join(dir,part)
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    need(fs.lstatSync(dir).isDirectory(),'unsafe_directory')
  }
  return dir
}
function append(dir,name,data){
  const tmp=path.join(dir,'.tmp-'+randomUUID())
  const fd=fs.openSync(tmp,'wx',0o600)
  try{
    try{fs.writeFileSync(fd,JSON.stringify({data,hash:digest(data)}));fs.fsyncSync(fd)}
    finally{fs.closeSync(fd)}
    try{fs.linkSync(tmp,path.join(dir,name));return true}
    catch(e){if(e.code!=='EEXIST')throw e;return false}
  }finally{fs.unlinkSync(tmp)}
}
function read(dir,name){
  const file=path.join(dir,name),st=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!st)return null
  need(st.isFile(),'invalid_journal')
  const r=JSON.parse(fs.readFileSync(file))
  need(r.hash===digest(r.data),'journal_changed')
  return r.data
}
export function incidents(env,{session,version}){
  need(ok(session)&&ok(version),'unknown_incident_scope')
  const dir=path.join(home(env),'incident-v1',digest([session,version]))
  if(!fs.existsSync(dir))return []
  need(fs.lstatSync(dir).isDirectory(),'unsafe_directory')
  return fs.readdirSync(dir).filter(f=>!f.startsWith('.tmp-')).sort().map(f=>read(dir,f))
}
export function recordIncident(env,{session,version,action,reason,position='',state='blocked'}){
  need([session,version,reason,action].every(ok)&&/^[a-z0-9_]+$/.test(reason)&&
    ['proposal','read','relay','write','finish'].includes(action)&&['blocked','rechecked'].includes(state),'invalid_incident')
  const dir=folder(env,'incident-v1',[session,version])
  const key=digest([version,action,reason,position])
  for(let i=0;i<8;i++){
    const events=incidents(env,{session,version})
    const last=events.filter(e=>e.key===key).at(-1)
    if(last?.state===state)return last
    if(!last&&state==='rechecked')return null
    const event={key,action,reason,state,round:(last?.round||1)+Number(last?.state==='rechecked'),
      sequence:events.length+1,at:new Date().toISOString()}
    if(append(dir,String(event.sequence).padStart(12,'0')+'.json',event))return event
  }
  throw Error('incident_busy')
}
export function runChecked(env,input,host){
  const a=structuredClone(input)
  need(['write','relay','finish'].includes(a?.action)&&
    ['operation','account','project','session','target','baseline','expected','rules','version'].every(k=>ok(a[k])),
    'invalid_action')
  const dir=folder(env,'operation-v1',[a.account,a.project,a.operation])
  const key=digest(a),result=(status,reason)=>({status,reason,key,writePermission:false})
  const prior=read(dir,'sent')
  if(prior)need(prior.key===key,'operation_collision')
  const actual=()=>host.inspect(structuredClone(a))
  const sameTarget=o=>o?.account===a.account&&o?.project===a.project&&o?.target===a.target
  const observed=status=>{
    for(const cause of ['unknown','partial']){
      if(status===cause||status==='verified')recordIncident(env,{...a,reason:cause,position:a.operation,
        state:status===cause?'blocked':'rechecked'})
    }
  }
  const reconcile=()=>{
    try{
      const o=actual()
      if(!sameTarget(o)||o.operation!==a.operation)return result('unknown','unverified_target')
      if(o.version!==a.expected||o.complete!==true)return result('partial','check_affected_scope')
      if(!append(dir,'verified',{key,version:o.version}))need(read(dir,'verified')?.key===key,'collision')
      return result('verified','read_back')
    }catch{return result('unknown','read_back_failed')}
  }
  const confirm=()=>{
    const report=reconcile()
    observed(report.status)
    return report
  }
  if(prior)return confirm()
  const blocked=reason=>{
    recordIncident(env,{...a,reason,position:a.operation})
    return result('blocked',reason)
  }
  const authorized=()=>{
    const s=host?.snapshot?.()
    return s?.source==='host'&&s.authorized===true&&s.isolated===true&&s.complete===true&&
      s.reviewed===true&&s.cancelled===false&&equal(s.action,a)
  }
  if(!authorized())return blocked('authorization_missing')
  const o=actual()
  if(!sameTarget(o)||o.version!==a.baseline||o.pending!==false)return blocked('baseline_changed')
  if(!authorized())return blocked('authorization_changed')
  if(!append(dir,'sent',{key})){
    need(read(dir,'sent')?.key===key,'operation_collision')
    return confirm()
  }
  try{host.apply(structuredClone(a))}catch{ /* reconcile from independent evidence */ }
  return confirm()
}

// A repair can create an isolated candidate, never change a production
// target. Records contain fingerprints only. A missing completion receipt
// always goes to independent observation, never to another submission.
import {planRepair,recheckRepair} from './repair-plan.mjs'
import {freezeVerification,verifyRepair} from './reverification.mjs'
export async function repairIncident(env,host,{signal}={}){
  const stop=(reason,detail={})=>({status:'inspect',reason,closed:false,writePermission:false,...detail})
  const snapshot=async()=>structuredClone(await host.snapshot())
  const initial=await snapshot()
  const contract=initial?.contract,scope=contract?.input?.run?.scope
  const plan=planRepair(contract?.input)
  if(!scope||!plan.issue||!ok(scope.project)||!ok(scope.session)||!ok(scope.revision))return stop('no_trace')
  const id=digest([scope.project,plan.issue])
  const incident={session:scope.session,version:scope.revision,action:'write',reason:'repair_needed',position:id}
  const dir=folder(env,'repair-v1',id)
  const attempt=digest([plan.planId??plan.trace,scope.attempt])
  const key=digest(contract)
  const record=(phase,value)=>{
    const name=attempt+'-'+phase
    if(!append(dir,name,value))need(equal(read(dir,name),value),'repair_changed')
  }
  const prior=name=>read(dir,attempt+'-'+name)
  const done=()=>({id,status:'verified',closed:true,writePermission:false,plan:plan.planId??plan.attemptKey})
  if(prior('verified')?.key===key){
    recordIncident(env,{...incident,state:'rechecked'})
    return done()
  }
  recordIncident(env,incident)
  const pause=(reason,more)=>stop(reason,{id,stage:plan.stage,...more})
  const readOnlyPlan=plan.status==='read_only'
  if(initial.mode!=='local'||initial.authorized!==true||(!readOnlyPlan&&plan.status!=='candidate'))
    return pause(plan.reason??plan.status,{next:plan.next})
  const ticket=freezeVerification(contract)
  if(ticket.status!=='frozen')return pause(ticket.reason)
  // A corrected read or rule is independently supplied. Never turn a
  // read-only plan into permission to stage a copy or write an index.
  if(readOnlyPlan){
    const report=await verifyRepair(ticket,{snapshot:async()=>{
      const now=await snapshot()
      return now.mode==='local'?now:null
    },inspect:job=>host.inspect(job),signal})
    if(report.status!=='verified'||signal?.aborted)return pause(report.reason??'unverified')
    record('verified',{key})
    recordIncident(env,{...incident,state:'rechecked'})
    return done()
  }
  const current=async()=>{
    const live=await snapshot()
    return !signal?.aborted&&live?.authorized===true&&live.mode==='local'&&
      equal(live.contract,contract)&&recheckRepair(plan,live.contract.input).current
  }
  try{
    if(!await current())return pause('scope_changed')
    const op=attempt+'-sent'
    const sent={key,plan:plan.planId,standard:ticket.standard}
    const observe=()=>host.observe({id,attempt,plan:plan.planId})
    let observation=await observe()
    if(!prior('sent')&&observation?.state==='absent'){
      if(observation.source!=='host'||observation.complete!==true||observation.attempt!==attempt||
         typeof host.stage!=='function'||!await current())return pause('unconfirmed_baseline')
      if(append(dir,op,sent)){
        if(!await current())return pause('scope_changed')
        try{await host.stage({id,attempt,plan:plan.planId,change:structuredClone(contract.input.context.intended),
          baseline:contract.input.context.copy.before})}catch{ /* inspect the candidate below */ }
      }
      observation=await observe()
    }
    if(!equal(prior('sent'),sent)||observation?.state!=='ready'||observation.attempt!==attempt||
       observation.source!=='host'||observation.complete!==true||!ok(observation.candidate)||
       observation.original!==contract.input.context.original.before)return pause('unverified_candidate')
    const candidate=observation.candidate
    record('staged',{key,candidate:digest(candidate)})
    const live=async()=>{
      const s=await snapshot()
      return s?.candidate===candidate&&s.mode==='local'?s:null
    }
    if(!prior('checked')){
      const report=await verifyRepair(ticket,{snapshot:live,inspect:job=>host.inspect(job),signal})
      if(report.status!=='verified'||report.planId!==plan.planId)return pause(report.reason||'verification_failed')
      record('checked',{key,candidate:digest(candidate)})
    }
    if(!equal(prior('checked'),{key,candidate:digest(candidate)})||!await current()||
       !equal(await observe(),observation))return pause('scope_changed')
    // Missing index? Repair only that projection of the verified candidate.
    const projection={id,attempt,candidate,plan:plan.planId}
    if(host.lookupIndex){
      if(!equal(await host.lookupIndex(id),projection)){
        if(!host.index||!await current())return pause('index_missing')
        await host.index(structuredClone(projection))
        if(!equal(await host.lookupIndex(id),projection))return pause('index_missing')
      }
    }
    if(!await current()||!(await live())||!equal(await observe(),observation))return pause('scope_changed')
    record('verified',{key})
    recordIncident(env,{...incident,state:'rechecked'})
    return done()
  }catch{return pause('interrupted')}
}
