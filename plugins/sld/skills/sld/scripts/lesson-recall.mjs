// B5. Only the host supplies the authorized inventory and the effective decision.
// Matching is local. No publication, write permission, semantic inference or auto-approval.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {diagnoseRun} from './diagnosis.mjs'
import {flags} from './focus.mjs'

const object=x=>!!x && typeof x==='object' && !Array.isArray(x)
const text=x=>typeof x==='string' && x.trim() && !['unknown','unverified','not_run'].includes(x)
const pin=x=>text(x?.id) && Number.isSafeInteger(x.version) && x.version>0
const keys=['project','session','revision','attempt','target','operation']
const same=(a,b)=>keys.every(k=>text(a?.[k]) && a[k]===b?.[k])
const hash=x=>createHash('sha256').update(JSON.stringify(x,(_,v)=>object(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex')
const summary=t=>text(t) && t.length<=300 && !/[\p{Cc}\p{Cf}]|https?:\/\/|github_pat_|gh[pousr]_|Bearer\s/iu.test(t)
const scalar=x=>typeof x==='boolean'||Number.isFinite(x)||!!text(x)
const predicate=p=>object(p) && Object.keys(p).length>0 && Object.values(p).every(scalar)
function match(p,facts){
  let missing=false
  for(const [key,value] of Object.entries(p)){
    if(!Object.hasOwn(facts,key) || !scalar(facts[key]))missing=true
    else if(facts[key]!==value)return false
  }
  return missing?null:true
}

// Retain a valid approval behind an unreviewed edit, never behind a suspension.
// Identical records are idempotent. Two incompatible records for one version are not votes.
function index(rows,local,history=false) {
  const groups=new Map(),result=new Map()
  for(const row of rows){
    if(!local(row)||!text(row.id))continue
    if(!groups.has(row.id))groups.set(row.id,new Map())
    const versions=groups.get(row.id)
    const version=pin(row)?row.version:Infinity
    if(versions.has(version) && !equal(row,versions.get(version)))versions.set(version,null)
    else versions.set(version,row)
  }
  for(const [id,versions] of groups){
    for(const v of [...versions.keys()].sort((a,b)=>b-a)){
      const row=versions.get(v)
      if(!pin(row)){result.set(id,null);break}
      if(history && ['pending','rejected'].includes(row.state))continue
      result.set(id,row)
      break
    }
  }
  return result
}

// Only explicit edges carry evidence. Recheck the entire ancestry at the time of use.
// A broken branch cannot suppress unrelated lessons.
function provenance(lessons,sources,policy){
  const memo=new Map(),visiting=new Set()
  function check(id){
    if(memo.has(id))return memo.get(id)
    if(visiting.has(id))return {reason:'cycle'}
    const d=lessons.get(id)
    if(!d || d.state!=='approved')return {reason:d?'inactive':'ambiguous_or_missing'}
    if(d.policy!==policy)return {reason:'policy_changed'}
    if(!Array.isArray(d.sources) || !d.sources.length || !Array.isArray(d.depends))return {reason:'missing_origin'}
    const origins=new Set(),parents=new Set()
    for(const p of d.sources){
      const actual=sources.get(p?.id)
      if(!pin(p) || p.kind!=='explicit' || actual?.version!==p.version || actual.state!=='resolved')return {reason:'stale_source'}
      origins.add(actual.originKey??hash([p.id,p.version]))
    }
    visiting.add(id)
    for(const p of d.depends){
      const parent=pin(p)&&p.kind==='explicit' && lessons.get(p.id)?.version===p.version?check(p.id):null
      if(!parent || parent.reason){
        visiting.delete(id)
        const result={reason:parent?.reason==='cycle'?'cycle':'stale_dependency'}
        memo.set(id,result)
        return result
      }
      parents.add(parent.stamp)
      for(const origin of parent.origins)origins.add(origin)
    }
    visiting.delete(id)
    const stamp=hash([id,d.version,d.policy,d.practice,d.when,d.unless,d.action,[...origins].sort(),[...parents].sort()])
    const result={stamp,origins}
    memo.set(id,result)
    return result
  }
  return check
}

const info=()=>({...flags('B5'),writePermission:false,benefit:'unmeasured'})
const invalid=reason=>({...info(),status:'incomplete',reason,hints:[],excluded:[],missing:[]})
function select(input){
  const {scope,workflow,file,trigger,policy,facts,current}=input||{}
  if(!same(scope,scope)||![workflow,file,trigger,policy].every(text) || !object(facts) ||
      ![current?.rule,current?.standard].every(text) || !Array.isArray(current.required) ||
      !current.required.every(pin) || !Array.isArray(input.lessons) || !Array.isArray(input.sources))
    return invalid('missing_context')
  const required=new Map(current.required.map(p=>[p.id,p]))
  if(required.size!==current.required.length || (required.size && current.source!=='confirmed') ||
      current.required.some(r=>r.except!==undefined && typeof r.except!=='boolean') || ((required.size||current.action!==undefined)&&!text(current.action)))
    return invalid('invalid_decision')
  const local=r=>r?.project===scope.project && r.workflow===workflow && r.file===file
  const lessons=index(input.lessons,local,true)
  const sources=index(input.sources,local)
  if(input.notes||[...sources.values()].some(r=>r?.note)){
    // An external observation can invalidate a pinned source but cannot
    // promote a new note, restore a retired rule or change an exception.
    for(const [id,row] of sources)if(row?.note){
      const n=input.notes?.entries?.[hash([row.note.source,row.note.part])]
      if(!n||n.state!=='available'||n.revision!==row.note.revision||n.digest!==row.note.digest)
        sources.set(id,null)
      else sources.set(id,{...row,originKey:hash(['note',row.note.source,row.note.part,n.digest])})
    }
  }
  const inspect=provenance(lessons,sources,policy)
  const blocked=[],eligible=[],satisfied=new Set(),checks=[]
  const basis=hash([keys.map(k=>scope[k]),workflow,file,trigger,policy,facts,current])
  for(const id of [...new Set([...lessons.keys(),...required.keys()])].sort()){
    const row=lessons.get(id),requiredPin=required.get(id)
    if(!requiredPin && (row?.trigger!==trigger || row?.target!==scope.target))continue
    const key=hash([scope.project,workflow,file,id])
    const exclude=reason=>blocked.push({key,reason,mandatory:!!requiredPin})
    if(!row || (requiredPin && requiredPin.version!==row.version)){exclude('missing_version');continue}
    if(row.trigger!==trigger || row.target!==scope.target){exclude('different_scope');continue}
    const p=inspect(id)
    if(p.reason){exclude(p.reason);continue}
    if(requiredPin)checks.push([key,p.stamp])
    if(!text(row.action) || !predicate(row.when) || !Array.isArray(row.unless) ||
        !row.unless.every(predicate) || ![row.practice,row.applies,row.exception,row.counterexample,row.verify].every(summary)){
      exclude('invalid_lesson');continue
    }
    const when=match(row.when,facts),unless=row.unless.map(x=>match(x,facts))
    if(when===false){exclude('not_applicable');continue}
    if(unless.includes(true)){
      if(requiredPin?.except===true && when===true)satisfied.add(id)
      exclude('exception');continue
    }
    if(when===null || unless.includes(null)){exclude('missing_facts');continue}
    if(requiredPin?.except===true){exclude('exception_unproven');continue}
    if(current.action && current.action!==row.action){exclude('current_decision');continue}
    const hint={key,version:row.version,mandatory:!!requiredPin,sourceCount:p.origins.size,
      practice:row.practice,applies:row.applies,exception:row.exception,counterexample:row.counterexample,verify:row.verify}
    // No private source body, raw issue ID or user facts in a hint.
    hint.ref=hash([basis,p.stamp,hint,row.when,row.unless,row.action])
    eligible.push({id,action:row.action,hint,terms:Object.keys(row.when).length})
  }
  const hints=[],actions=new Map()
  const conflict=new Set(eligible.map(x=>x.action)).size>1
  for(const {id,hint,action} of eligible.sort((a,b)=>b.terms-a.terms)){
    if(conflict){blocked.push({key:hint.key,reason:'conflict',mandatory:hint.mandatory});continue}
    hints.push(hint)
    actions.set(hint.ref,action)
    satisfied.add(id)
  }
  const missing=[...required.keys()].filter(k=>!satisfied.has(k)).sort().map(k=>hash([scope.project,workflow,file,k]))
  const report={...info(),...(hints.length?{modelDelivery:flags('B5.delivery')}:{}),status:missing.length?'incomplete':'ready',hints,excluded:blocked,missing}
  return {report,actions,guard:required.size?hash([basis,checks]):null}
}

export function recallLessons(input){
  const result=select(input)
  return result.report??result
}

function exposure(input,receipt,hint){
  const trusted=receipt?.source==='host' && same(input.scope,receipt.scope)
  const copies=trusted && Array.isArray(receipt.delivered)?
    receipt.delivered.filter(v=>v?.key===hint.key || v?.ref===hint.ref):[]
  const delivered=copies.length>0 && copies.every(v=>equal(v,hint))
  const choices=delivered && Array.isArray(receipt.choices)?receipt.choices.filter(c=>c?.ref===hint.ref):[]
  const choice=choices.length===1 && ['apply','except'].includes(choices[0].choice)?choices[0].choice:'unconfirmed'
  return {delivered,choice}
}

// Compare the intended next action before any tool is dispatched. A match is not a grant.
export function checkLessonPlan(input,plan,receipt){
  const selected=select(input)
  if(!selected.report)return selected
  const {hints,missing}=selected.report
  const result={...info(),guard:selected.guard,missing}
  if(!input.current.required.length)return {...result,status:'advisory'}
  if(missing.length)return {...result,status:'incomplete',reason:'unresolved_requirement',
    next:'核实必用项的版本、来源和例外，保留其他已核实的工作。'}
  const unread=hints.filter(h=>h.mandatory && !exposure(input,receipt,h).delivered).map(h=>h.ref)
  if(unread.length)return {...result,status:'incomplete',reason:'missing_delivery',unread,
    next:'只补齐本轮缺失的必用项及反例，然后重新核对第一步。'}
  if(!same(input.scope,plan?.scope) || !text(plan?.action))
    return {...result,status:'incomplete',reason:'unbound_plan',next:'核对当前目标和本次候选请求。'}
  if(plan.action!==input.current.action)
    return {...result,status:'revise',reason:'wrong_action',next:'按本轮有效决定重新拟定动作，保留原验收标准。'}
  return {...result,status:'aligned'}
}

// Delivery, declared choice, observed action and product outcome remain separate facts.
// A matching action cannot establish that the suggestion caused it.
export function checkLessonUse(input,run,receipt){
  const selected=select(input)
  if(!selected.report)return selected
  const {report,actions}=selected
  const {hints,excluded,missing}=report
  const required=input.current.required.length>0
  const result={...info(),required,guard:selected.guard,excluded,missing,rows:[]}
  const d=diagnoseRun(run)
  if(!same(input.scope,run?.scope) || !d.trace || ['rule','standard','action'].some(k=>
      input.current[k]!==undefined && input.current[k]!==run.expected?.[k]))
    return {...result,status:'incomplete',reason:'unbound_trace'}
  const step=name=>d.observations.find(o=>o.stage===name)
  const actual=run.events.find(e=>e.stage==='action' && same(input.scope,e.scope))?.value
  for(const hint of hints){
    const {ref,key,version,mandatory,sourceCount}=hint
    const {delivered,choice}=exposure(input,receipt,hint)
    const action=step('action').state==='unknown'?'unknown':actual===actions.get(ref)?'match':'deviation'
    result.rows.push({ref,key,version,mandatory,sourceCount,delivered,choice,action,
      outcome:step('result').state,evidence:step('action').evidence})
  }
  if(missing.length)return {...result,status:'incomplete',reason:'unresolved_requirement'}
  if(!required)return {...result,status:'advisory'}
  if(result.rows.some(r=>r.mandatory && !r.delivered))
    return {...result,status:'incomplete',reason:'missing_delivery'}
  if(d.gaps.length)return {...result,status:'incomplete',reason:'incomplete_trace'}
  if(d.deviations.length)return {...result,status:'revise',reason:'observed_deviation'}
  return {...result,status:'checked'}
}

// Read-only local projection of changes to already authorized note metadata.
// Versions are monotone within one source and part, independent of arrival order.
export function noteDelta(prior,changes){
  if(!Array.isArray(changes))throw Error('invalid_changes')
  const entries=structuredClone(prior?.entries??{})
  const before=structuredClone(entries)
  for(const v of changes){
    if(!text(v.source)||!text(v.part)||!Number.isSafeInteger(v.revision)||v.revision<1||
       !['available','withdrawn','counterexample','unavailable'].includes(v.state)||
       !/^[a-f0-9]{64}$/.test(v.digest))throw Error('invalid_observation')
    const id=hash([v.source,v.part]),row={revision:v.revision,state:v.state,digest:v.digest}
    if(entries[id]?.revision>v.revision)continue
    if(entries[id]?.revision===v.revision&&!equal(entries[id],row)){
      entries[id]={revision:v.revision,state:'conflict',digest:null}
    }else entries[id]=row
  }
  const changed=Object.keys(entries).filter(k=>!equal(entries[k],before[k])).sort()
  return {entries,changed,version:hash(entries),writePermission:false}
}
