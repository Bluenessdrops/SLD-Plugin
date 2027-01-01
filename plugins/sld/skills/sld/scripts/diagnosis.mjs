// SLD B2. Diagnose observations, never execute a plan or change a permission.
// The host, not a reviewer or an attachment, supplies the frozen expectations and observations.
import {flags} from './focus.mjs'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'

const id = x => typeof x === 'string' && x.trim().length > 0
const key = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const fields = ['project','session','revision','attempt','target','operation']
const scopeKey = s => fields.every(k => id(s?.[k])) ? key(fields.map(k => s[k])) : null

// Dependencies, not callback arrival or reviewer order. The published rule and the
// grading standard can each be wrong even when every other observation is correct.
const steps = {
  selection:  [[], 'router', '核对调度结果和独立必读清单。'],
  delivery:   [['selection'], 'input', '核对实际送入的版本和分段，找缺段、错件或截断。'],
  rule:       [[], 'skill', '对照用户原始决定、适用条件和例外复核规则，保留冲突。'],
  decision:   [['delivery','rule'], 'decision', '把首个可观察判断与有效决定逐项对照。'],
  action:     [['decision'], 'tool', '核对实际请求的动作、对象和授权。'],
  result:     [['action'], 'readback', '按原操作号回查实物，结果不明时不要重做。'],
  standard:   [[], 'criteria', '从冻结依据复核实际验收标准和例外。'],
  acceptance: [['result','standard'], 'grader', '对照独立回读，检查漏验、误拦和虚假通过。']
}
const names = Object.keys(steps)
const listStep = name => name === 'selection' || name === 'delivery'
const normalized = (name,v) => {
  if (!listStep(name)) return id(v) && !['unknown','unverified','not_run'].includes(v) ? v : null
  // The adapter supplies versioned segment IDs, not free text or just a count.
  if (!Array.isArray(v) || !v.every(id)) return null
  return name==='selection' ? [...new Set(v)].sort() : [...new Set(v)]
}
const invalid = reason => ({status:'unknown',reason,first:[],gaps:[],observations:[],causality:'unproven'})

export function diagnoseRun(input) {
  return {...flags('B2'),..._diagnoseRun(input)}
}
function _diagnoseRun(input) {
  const {scope,expected,events} = input || {}
  const trace = scopeKey(scope)
  if (!trace || !Array.isArray(events)) return invalid('invalid_trace')
  const seen = new Map(), bad = new Set(), groups = new Map(names.map(n=>[n,[]]))
  let ignored=0, duplicates=0
  for (const e of events) {
    const actualScope=scopeKey(e?.scope)
    if (actualScope && actualScope!==trace) { ignored++; continue }
    if (!actualScope || !groups.has(e.stage) || !id(e.id)) return invalid('invalid_event')
    const value=normalized(e.stage,e.value)
    if (e.source!==steps[e.stage][1] || value===null) bad.add(e.stage)
    const variants=seen.get(e.id) || new Map()
    const fingerprint=key([e.stage,e.source,value])
    if (variants.has(fingerprint)) { duplicates++; continue }
    if (variants.size) {
      bad.add(variants.values().next().value)
      bad.add(e.stage)
    }
    variants.set(fingerprint,e.stage)
    seen.set(e.id,variants)
    groups.get(e.stage).push({value,ref:key([trace,e.id])})
  }

  const observations=[], first=[], gaps=[], upstream=new Map()
  for (const name of names) {
    const [parents,,next]=steps[name]
    const samples=groups.get(name)
    const actual=samples[0]?.value
    // A bad product correctly rejected by a grader is not a second grading error.
    const product=observations.find(row=>row.stage==='result')
    const want=name==='acceptance'
      ? ({match:'pass',deviation:'fail'})[product.state]
      : normalized(name,expected?.[name])
    let gap
    if (bad.has(name) || samples.some(s=>!equal(s.value,actual))) gap='conflicting_or_untrusted'
    else if (!want || (listStep(name) && !want.length)) gap='no_independent_baseline'
    else if (!samples.length) gap='not_observed'
    const state=gap?'unknown':equal(actual,want)?'match':'deviation'
    const prior=[...new Set(parents.flatMap(n=>upstream.get(n)))]
    const earlier=prior.filter(n=>!gaps.includes(n)), missing=prior.filter(n=>gaps.includes(n))
    const item={stage:name,state,evidence:[...new Set(samples.map(r=>r.ref))].sort()}
    if (state!=='match') item.next=next
    if (gap) {
      gaps.push(name)
      item.reason=gap
    } else if (state==='deviation') {
      if (earlier.length) item.earlier=earlier
      else if (!missing.length) first.push(name)
      if (missing.length) item.unresolvedBefore=missing
      if (listStep(name)) {
        const a=new Set(actual), w=new Set(want)
        item.missing=want.filter(k=>!a.has(k)).map(key)
        if (name==='delivery') item.missingPositions=want.flatMap((k,i)=>a.has(k)?[]:[i+1])
        item.unexpected=actual.filter(k=>!w.has(k)).map(key)
        if(!item.missing.length && !item.unexpected.length) item.reason='wrong_order'
      }
    }
    upstream.set(name,state==='match'?prior:[...prior,name])
    observations.push(item)
  }
  const deviations=observations.filter(o=>o.state==='deviation').map(o=>o.stage)
  return {trace,status:gaps.length?'incomplete':deviations.length?'deviation':'consistent',
    first, deviations, gaps, observations, ignored,duplicates,causality:'unproven'}
}

// Evidence from controlled, independent reproductions only. Never reruns a user operation.
// Require a separate baseline replay plus a one-variable experiment using the same oracle.
export function compareReplays(original, repeat, trial) {
  return {...flags('B2'),..._compareReplays(original, repeat, trial)}
}
function _compareReplays(original, repeat, trial) {
  const reject=reason=>({status:'inconclusive',reason})
  const runs=[original,repeat,trial]
  if (!runs.every(r=>r && id(r.environment) && r.isolated===true && id(r.inputs?.fixture) &&
      names.every(n=>id(r.inputs[n])))) return reject('missing_controls')
  const results=runs.map(diagnoseRun)
  if (results.some(r=>!['deviation','consistent'].includes(r.status))) return reject('incomplete_evidence')
  if (new Set(runs.map(r=>r.scope.attempt)).size!==3) return reject('reused_run')
  if (!runs.every(r=>r.environment===original.environment && equal(r.expected,original.expected) &&
    ['project','revision','target','operation'].every(k=>r.scope[k]===original.scope[k]))) return reject('changed_baseline')
  const [base,again,after]=results
  const readings = run => names.map(name=>normalized(name,run.events.find(e=>
    scopeKey(e.scope)===scopeKey(run.scope) && e.stage===name).value))
  if (!equal(original.inputs,repeat.inputs) || !equal(readings(original),readings(repeat)) ||
      !equal(base.deviations,again.deviations) ||
      !base.deviations.length) return reject('not_reproduced')
  const changed=[...new Set([...Object.keys(original.inputs),...Object.keys(trial.inputs)])]
    .filter(k=>!equal(original.inputs[k],trial.inputs[k]))
  if (changed.length!==1 || !base.first.includes(changed[0])) return reject('not_one_first_difference')
  const regressions=after.deviations.filter(k=>!base.deviations.includes(k))
  const remaining=after.deviations.filter(k=>base.deviations.includes(k))
  if (base.first.length>1 && !remaining.length && !regressions.length) return reject('other_branch_changed')
  return {status:regressions.length?'regression':remaining.length?'unresolved':'supported_in_replay',
    stage:changed[0],remaining,regressions,traces:results.map(r=>r.trace)}
}

// Task events, if available, belong to an independently observed operation. Do not
// accept them from an individual reviewer, or conflate them with its own assessment.
export function diagnoseSnapshot(snapshot) {
  if (snapshot.taskTrace===undefined) return invalid('no_task_trace')
  if (!scopeKey(snapshot) || scopeKey(snapshot)!==scopeKey(snapshot.taskTrace?.scope))
    return invalid('unbound_task_trace')
  return diagnoseRun(snapshot.taskTrace)
}

// EGM is the observer. Never infer a task defect from a failed observer or a reviewer vote.
const reviewReasons = {
  review_not_authorized:'authorization', unknown_scope:'scope',snapshot_changed:'scope',
  snapshot_unavailable:'scope',invalid_manifest:'selection',missing_manifest:'selection',
  missing_or_changed_input:'material', missing_document:'material', wrong_version:'material',
  wrong_content:'material',host_unavailable:'host',cancelled:'host',review_unavailable:'host',
  isolation_or_call_unverified:'isolation',incomplete_delivery:'delivery',
  missing_report:'report',invalid_finding:'report',unverified_citation:'report',
  missing_paraphrase:'report',missing_boundary_test:'report',unresolved:'review',
  review_failed:'review'
}
export function diagnoseReview(status,reason,records,detail) {
  return {...flags('B2'),..._diagnoseReview(status,reason,records,detail)}
}
function _diagnoseReview(status,reason,records,detail) {
  const issues=[]
  const add=(code,item)=>{
    const stage=reviewReasons[code] || 'unknown'
    issues.push({stage,code,...(item?{stageNumber:item.stage,role:item.role,round:item.round,callId:item.callId}:{})})
  }
  for (const r of records) {
    if (r.verdict==='pass') continue
    add(r.reason || (r.verdict==='revise'?'review_failed':'unresolved'),r)
  }
  if (status!=='passed' && !issues.some(i=>i.code===(detail||reason))) add(detail||reason)
  return {status:status==='passed'?'review_completed':status==='revise'?'investigate':'incomplete',
    issues,causality:'unproven'}
}

// Only examine the already selected local checkpoint. No writing, automatic binding or guessing.
export function diagnoseReceipts(parts,receipts,referenceIssues) {
  return {...flags('B2'),..._diagnoseReceipts(parts,receipts,referenceIssues)}
}
function _diagnoseReceipts(parts,receipts,referenceIssues) {
  const missing=[], invalid=[]
  for (const {id,no,total,digest,file} of parts) {
    const label=id.startsWith('handoff-')?'main':file.match(/^必读引用 (R\d+) /)?.[1]
    const position={source:label||'reference',no,total}
    const r=receipts[id]
    if (!r) missing.push(position)
    else if (r.file!==file || r.no!==no || r.total!==total || r.digest!==digest) invalid.push(position)
  }
  const status=referenceIssues.length?'check_references':invalid.length?'invalid_receipt':
    missing.length?'missing_receipt':'receipts_complete'
  return {status,referenceIssues,missing,invalid,observed:parts.length-missing.length-invalid.length,
    manifestCoverage:'unverified',modelInput:'unverified',understanding:'unverified',writePermission:false}
}
