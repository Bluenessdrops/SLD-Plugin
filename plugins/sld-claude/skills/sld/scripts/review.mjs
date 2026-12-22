// Only adapter identities and allowlisted host metadata enter a task's local record.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {localVersion} from './update.mjs'

const clients=['codex','claude','cursor','gemini','agy','dsh']
const phases=['request','draft','sample','batch','verification','review']
const unknown='unknown'
const label=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._:+-]{0,70}$/i.test(v)&&
  !/^(?:sk-|gh[pousr]_|github_pat_|bearer)/i.test(v)?v:unknown
const version=v=>typeof v==='string'&&/^v?\d+(?:\.\d+){1,4}(?:[-+][a-z0-9.-]+)?$/i.test(v)?label(v):unknown
const count=n=>Number.isSafeInteger(n)&&n>=0?n:0
function clean(row){
  return {turn:count(row.turn),rev:count(row.rev),phase:phases.includes(row.phase)?row.phase:unknown,
    client:clients.includes(row.client)?row.client:unknown,application:['Codex Desktop','codex_cli_rs','codex_vscode'].includes(row.application)?row.application:unknown,
    clientVersion:version(row.clientVersion),
    cliVersion:version(row.cliVersion),provider:label(row.provider),model:label(row.model),
    effort:label(row.effort),sld:version(row.sld)}
}
const current=localVersion()
export function observed(client,event={}){
  return clean({client,application:event.originator??event.application,clientVersion:event.client_version??event.clientVersion,cliVersion:event.cli_version??event.cliVersion,
    model:event.model?.id??event.model_id??event.modelId??event.model,
    provider:event.model_provider??event.modelProvider??event.provider,
    effort:event.reasoning_effort??event.reasoningEffort??event.effort,sld:current})
}
export function record(s,host,phase,newTurn=false){
  if(newTurn)delete s.reviewSample
  const rows=s.reviewRuntime??=[]
  const prev=rows.at(-1)
  const turn=(prev?.turn||0)+(newTurn||!prev?1:0)
  const row=clean({...host,phase,turn,rev:s.rev})
  // A tool hook often omits the host's version or model. Never infer across turns.
  if(prev&&prev.turn===turn&&prev.client===row.client){
    for(const k of ['application','clientVersion','cliVersion'])if(row[k]===unknown)row[k]=prev[k]
    if(row.model===unknown)row.model=prev.model
    if(row.model===prev.model)for(const k of ['provider','effort'])if(row[k]===unknown)row[k]=prev[k]
  }
  if(JSON.stringify(row)!==JSON.stringify(prev))rows.push(row)
}
// A Codex snapshot contains all changes since this turn started. Retain only
// the unseen transitions and the final current setting for a new phase.
export function sampleRuntime(s,snapshot,phase){
  if(!snapshot?.environment?.models?.length||!snapshot.start)return
  const {environment:env,start}=snapshot
  const prior=s.reviewSample
  const same=prior?.start===start
  const from=same?Math.min(prior.length,env.models.length-1):0
  const rows=env.models.slice(phase==='review'?-1:from)
  for(const [index,model] of rows.entries()){
    const host=observed('codex',{...env,application:env.client,...model})
    record(s,host,phase,!!prior&&!same&&index===0)
  }
  s.reviewSample={start,length:env.models.length}
}
export function environments(rows){
  return Array.isArray(rows)?rows.filter(r=>r&&typeof r==='object').map(clean):[]
}
export function reviewData(s){
  if(!s.id||(!s.active&&!s.report)||s.route?.mode&&s.route.mode!==(s.mode==='prd'?'prd':'design'))return {status:'no-task'}
  const workflow=s.mode==='prd'?'prd':'design'
  const rows=environments(s.reviewRuntime)
  const groups=new Map()
  for(const {turn,rev,...row} of rows){
    const key=JSON.stringify(row)
    if(!groups.has(key))groups.set(key,{...row,turns:[]})
    const group=groups.get(key)
    if(group.turns.at(-1)!==turn)group.turns.push(turn)
  }
  // Only current, in-scope structure probes qualify. Opinions and visual verdicts stay out.
  let checked=0,failed=0
  if(!s.pending&&s.ui&&s.ui.file===s.file&&s.ui.version===s.source?.id&&
     s.audit?.rev===s.rev&&s.audit.nonce===s.ui.nonce){
    for(const {root} of s.ui.targets){
      const proof=s.audit.results[root]?.structure
      if(!proof?.call||!Array.isArray(proof.errors))continue
      checked++
      if(proof.errors.length)failed++
    }
  }
  return {workflow,environment:rows,groups:[...groups.values()],structure:{checked,failed}}
}

// Local preference only. No task data or GitHub writes. Bind to numeric identities,
// repository and disclosure schema. A failed lookup cannot select a public destination.
const target='Bluenessdrops/SelfLearningDesign-Feedback'
const scope='environment-structure-v1'
export function feedback(env,action,api){
  if(!['status','on','off','ask'].includes(action))throw Error('feedback status|on|off')
  const local={route:'local',consent:'off'}
  let user,repo
  try{
    user=api('user')
    if(!Number.isSafeInteger(user?.id)||user.id<=0||!user.login)return local
    if(user.login.toLowerCase()==='bluenessdrops')return {route:'private',consent:'not-applicable'}
    repo=api('repos/'+target)
  }catch{return local}
  if(!Number.isSafeInteger(repo?.id)||repo.id<=0||repo.full_name!==target||
     repo.private!==false||repo.visibility!=='public'||repo.archived||!repo.has_issues)return local
  if(repo.owner?.id===user.id)return {route:'private',consent:'not-applicable'}
  const dir=path.join(home(env.SLD_FEEDBACK_HOME?{SLD_HOME:env.SLD_FEEDBACK_HOME}:env),'feedback')
  const file=path.join(dir,user.id+'-'+repo.id+'-'+scope+'.json')
  const output=consent=>({route:'community-preview',target,scope,consent})
  if(action==='on'||action==='off'){
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    const tmp=file+'.'+randomUUID()
    fs.writeFileSync(tmp,JSON.stringify({consent:action}),{flag:'wx',mode:0o600})
    fs.renameSync(tmp,file)
    return output(action)
  }
  if(action==='ask'){
    // Reserve the first question once, even if the user dismisses it.
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    try{
      fs.writeFileSync(file,JSON.stringify({consent:'off'}),{flag:'wx',mode:0o600})
      return output('ask-once')
    }catch(e){if(e.code!=='EEXIST')return local}
  }
  if(!fs.existsSync(file))return output('unset')
  try{return output(JSON.parse(fs.readFileSync(file,'utf8')).consent==='on'?'on':'off')}
  catch{return local}
}
