// No automatic acknowledgment of terminal output. The trusted adapter supplies
// observations of what it actually delivered to this model context.
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {bindFile,compareFiles,validateFiles} from './references.mjs'
import {diagnoseReceipts} from './diagnosis.mjs'
import {recordIncident} from './gate.mjs'
const hash=s=>createHash('sha256').update(s).digest('hex')
const need=(x,msg)=>{if(!x)throw Error(msg)}
const text=x=>typeof x==='string'&&!!x.trim()
export function checkReading(s,blocks){
  const refs=compareFiles(s),parts=blocks(s,refs)
  const result=diagnoseReceipts(parts,s.receipts,refs.issues)
  const covered=parts.length>0&&result.status==='receipts_complete'&&parts.some(p=>p.id.startsWith('handoff-'))
  // Reading says nothing about tool permission. Only report intake progress.
  const {writePermission,...progress}=result
  return {...progress,covered,parts:parts.length}
}

// A host-approved inventory can add missed documents. A different version of
// an existing document cannot silently replace the pinned one.
function expand(s,spec,cwd){
  need(spec?.source==='host'&&spec.complete===true&&text(spec.context)&&Array.isArray(spec.files),'unknown_scope')
  const excluded=spec.historical||[]
  need(Array.isArray(excluded)&&excluded.every(x=>text(x.basis)&&x.approved===true&&
    s.relay.files?.some(f=>same(x.file,f))),'invalid_exception')
  const all=structuredClone((s.relay.files||[]).filter(f=>!excluded.some(x=>same(x.file,f))))
  for(const f of spec.files){
    const {local,...row}=f
    validateFiles([row])
    const previous=all.find(x=>x.path===row.path)
    need(!previous||same(previous,row),'source_mismatch')
    need(!excluded.some(x=>x.file.path===row.path),'excluded_reintroduced')
    if(!previous)all.push(row)
  }
  need(all.length===spec.files.length&&new Set(spec.files.map(f=>f.path)).size===all.length,'missing_inventory')
  const extra={...s,relay:{...s.relay,files:all},bindings:{}}
  for(const [i,f] of all.entries()){
    const local=spec.files.find(x=>x.path===f.path)?.local
    need(text(local),'missing_binding')
    bindFile(extra,cwd,'R'+(i+1),local)
  }
  return extra
}
export function prepareResume({env,cwd,session,version,s,blocks,action='read',payload=null},host){
  const issue=(reason,position='',state='blocked')=>recordIncident(env,{session,version,action,reason,position,state})
  const fail=reason=>{issue(reason);throw Error(reason)}
  const context={version,session,action,payload}
  const incidentBefore=originalReason=>issue(originalReason,'','rechecked')
  const snapshot=()=>structuredClone(host.snapshot(structuredClone(context)))
  const original=snapshot()
  if(original?.state==='syncing')return {status:'syncing',writePermission:false}
  if(original?.state!=='available'||original.version!==version||original.session!==session)fail('source_unavailable')
  let copy
  try{copy=expand(s,original,cwd)}catch(e){fail('inventory_mismatch')}
  const refs=compareFiles(copy)
  if(refs.gaps.length)fail('missing_or_changed_material')
  const parts=blocks(copy,refs)
  if(!parts.length||!parts.some(x=>x.id.startsWith('handoff-')))fail('missing_body')
  // Retained tokens belong to one project and one exact material revision.
  const key=hash(JSON.stringify([version,session,payload?.project??original.project??null,original.context,
    original.files,parts.map(x=>[x.id,x.digest])]))
  const cache=s.delivery?.key===key?s.delivery.receipts:{}
  const receipts={}
  const retention=value=>{
    if(!Array.isArray(value)||!value.every(text))fail('retention_unknown')
    return new Set(value)
  }
  const retained=retention(original.retained)
  const required=parts.map(p=>({...p,token:hash(JSON.stringify([key,p.id]))}))
  const deliver=({id,file,digest,no,total,token,text})=>{
    let delivered=false
    for(let attempt=0;attempt<2&&!delivered;attempt++){
      const call=randomUUID()
      const response=host.deliver({session,version,call,token,file,no,total,text,context:original.context})
      delivered=response?.source==='host'&&response.call===call&&response.context===original.context&&
        response.complete===true&&response.sha256===hash(text)&&response.bytes===Buffer.byteLength(text)
      if(!delivered)issue('delivery_gap',id)
    }
    if(!delivered)throw Error('delivery_gap')
    receipts[id]={file,digest,no,total}
    issue('delivery_gap',id,'rechecked')
  }
  for(const p of required){
    const {id,file,digest,no,total,token}=p
    if(retained.has(token)&&same(cache[id],{file,digest,no,total}))receipts[id]=cache[id]
    else deliver(p)
  }
  const coverage=checkReading({...copy,receipts},blocks)
  if(!coverage.covered)fail('changed_material')
  const checks=structuredClone(original.checks)
  if(!Array.isArray(checks)||!['purpose','next','limits'].every(topic=>checks.some(q=>q.topic===topic))||
    checks.some(q=>!text(q.question)||!text(q.expected)))fail('unknown_checks')
  if(action!=='read'&&payload?.targets){
    if(original.project!=null&&original.project!==payload.project)fail('scope_changed')
    if(!same(original.approved,{action,payload})||original.readOnly!==false)fail('action_denied')
    // A host can require an independent first-action answer. A request for
    // a different target cannot borrow even a correct answer.
    if(original.firstAction){
      const {question,expected,targets}=original.firstAction
      if(!text(question)||!text(expected)||!same(targets,payload.targets))fail('action_denied')
      checks.push({question,expected})
    }
  }
  // Historical delivery proves coverage, not current availability. Compare the
  // fixed scope separately: unrelated extra tokens and their order do not matter.
  const gaps=()=>{
    const now=snapshot()
    if(!same({...now,retained:[]},{...original,retained:[]})||
       !checkReading({...copy,receipts},blocks).covered)fail('scope_changed')
    const live=retention(now.retained)
    return required.filter(p=>!live.has(p.token))
  }
  // Share a single repair allowance between review and the final commit check.
  // A refill invalidates the old answers. It never retries the write itself.
  let repaired=false
  const confirm=needsReview=>{
    for(;;){
      const review=needsReview&&host.review({session,version,context:original.context,
        questions:checks.map(q=>q.question)})
      const missing=gaps()
      if(missing.length){
        if(repaired)fail('retention_gap')
        issue('retention_gap')
        repaired=true
        for(const p of missing)deliver(p)
        if(gaps().length)fail('retention_gap')
        needsReview=true
        continue
      }
      if(needsReview&&(review?.source!=='host'||review.context!==original.context||
          !same(review.answers,checks.map(q=>q.expected))))fail('review_mismatch')
      if(action!=='read'&&(!same(original.approved,{action,payload})||original.readOnly!==false))fail('action_denied')
      incidentBefore('retention_gap')
      incidentBefore('retention_unknown')
      return true
    }
  }
  // Repair simultaneous losses from the body and its attachments before
  // asking for a decision. Recheck again after review and before dispatch.
  const absent=gaps()
  if(absent.length){
    issue('retention_gap')
    repaired=true
    for(const p of absent)deliver(p)
    if(gaps().length)fail('retention_gap')
  }
  confirm(true)
  for(const reason of ['unknown_scope','reading_gap','inventory_mismatch','source_unavailable','review_mismatch',
    'missing_or_changed_material','changed_material','missing_body','unknown_checks','scope_changed','action_denied'])
    incidentBefore(reason)
  // Retain the verified inventory (paths and digests only) so a later
  // continuation can detect changes to host-supplied requirements too.
  s.delivery={key,receipts,inventory:{relay:{files:copy.relay.files},bindings:copy.bindings}}
  s.receipts=receipts
  s.bindings=Object.fromEntries((s.relay.files||[]).flatMap((file,i)=>{
    const n=copy.relay.files.findIndex(f=>same(f,file))
    return n<0?[]:[['R'+(i+1),copy.bindings['R'+(n+1)]]]
  }))
  s.awaiting=null
  return {status:'reviewed',parts:parts.length,checks:checks.length,extra:refs.docs.length,writePermission:false,
    current:()=>confirm(false)}
}
