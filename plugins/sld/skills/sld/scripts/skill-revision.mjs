// B7. Local advice only. No disk access, approval, promotion or publication.
// The host attests the editable lines, material, actors and observations independently.
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {diagnoseRun,compareReplays} from './diagnosis.mjs'
import {checkLessonUse,recallLessons} from './lesson-recall.mjs'
import {flags} from './focus.mjs'

const sha=s=>createHash('sha256').update(s).digest('hex')
const key=x=>sha(JSON.stringify(x))
const text=v=>typeof v==='string' && !!v.trim() && !['unknown','not_run','unverified'].includes(v)
const plain=v=>text(v) && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>`\[\]]|https?:\/\/|github_pat_|gh[pousr]_|Bearer\s/iu.test(v)
const summary=v=>plain(v) && v.length<=300
const stamp=p=>text(p?.id) && Number.isSafeInteger(p.version) && p.version>0
const fields=['client','clientVersion','model','effort','budget','environment','policy','dataset']
const stages=['selection','delivery','rule','decision','action','result','standard','acceptance']
const info=mode=>({...flags(mode==='model'?'B7.model':'B7'),writePermission:false,approved:false,authorReviewRequired:true})
class Fault extends Error {}
function need(ok,reason){if(!ok)throw new Fault(reason)}
const cause=e=>e instanceof Fault?e.message:'invalid_evidence'
const pin=(a,b)=>a?.id===b.id && a.version===b.version
const domain=(a,skill)=>a?.project===skill.project && a.workflow==='general' && a.file===skill.file
const ruleFault=d=>d.status==='deviation' && equal(d.first,['rule']) && !d.ignored
const observations=run=>stages.map(s=>run.events.find(e=>e.stage===s)?.value)

// Resolve the *effective* lesson through B5, including suspension and origin expiry.
// Never interpolate the failure text, user instructions, filenames or model suggestions.
function draft(change,skill){
  const {run,input,issue}=change
  const {scope,expected}=run||{}
  need(stamp(issue) && input?.workflow==='general' &&
    scope?.project===skill.project && input.file===skill.file && input.policy===skill.policy &&
    equal(input.scope,scope) && run.inputs?.rule===skill.version && input.current?.source==='confirmed' &&
    ['action','rule','standard'].every(k=>input.current[k]===expected?.[k]),'wrong_scope')
  const diagnosis=diagnoseRun(run)
  need(ruleFault(diagnosis),'not_a_rule_fault')
  const source=input.sources?.find(r=>domain(r,skill) && pin(r,issue))
  need(source?.trace===diagnosis.trace && source.state==='resolved','unrelated_origin')
  const eligible=recallLessons(input)
  const matches=eligible.hints.filter(h=>!h.mandatory && input.lessons.some(r=>domain(r,skill) &&
    key([scope.project,input.workflow,input.file,r.id])===h.key && r.version===h.version &&
    r.sources?.some(s=>s.kind==='explicit' && pin(s,issue))))
  need(eligible.status==='ready' && matches.length===1,'no_unique_advice')
  const [hint]=matches
  const {applies,practice,exception,counterexample,verify}=hint
  need([applies,practice,exception,counterexample,verify].every(summary) &&
    counterexample.trim()!==verify.trim() && applies.trim()!==exception.trim(),'unsafe_advice')
  const after='- 建议在'+applies+'时，'+practice+'。例外为'+exception+'。反例为'+counterexample+'。复核方法为'+verify+'。'
  const slots=skill.editable.filter(s=>s?.trigger===input.trigger && s.target===scope.target)
  need(slots.length===1 && slots[0].optional===true &&
    skill.editable.filter(s=>s?.line===slots[0].line).length===1,'protected_line')
  const {line}=slots[0]
  const before=skill.markdown.split('\n')[line-1]
  need(Number.isSafeInteger(line) && line>=1 && before?.startsWith('- 建议') &&
    before!==after && plain(before),'not_editable')
  return {line,before,after,lesson:hint.ref,origin:key([scope.project,issue.id,issue.version])}
}

function render(skill,edits){
  const lines=skill.markdown.split('\n')
  for(const {line,after} of edits)lines[line-1]=after
  return lines.join('\n')
}
function prepare(suite){
  const {source,author,assessor,skill,incidents}=suite||{}
  need(source==='confirmed' && text(author) && text(assessor) && author!==assessor,'no_independent_standard')
  need(skill?.workflow==='general' && [skill.project,skill.file,skill.policy,skill.markdown].every(text) &&
    skill.version===sha(skill.markdown) && Array.isArray(skill.editable),'unverified_skill')
  need(Array.isArray(incidents) && incidents.length,'no_incidents')
  const edits=incidents.map(c=>draft(c,skill))
  for(const k of ['line','origin','lesson'])need(new Set(edits.map(e=>e[k])).size===edits.length,'overlap')
  return {base:skill.version,version:sha(render(skill,edits)),edits,
    rollback:edits.map(({line,before,after})=>({line,before:after,after:before}))}
}

// The CLI is a preview only. Assessment always rebuilds the draft from a fresh host snapshot.
export function proposeRevision(suite){
  try{return {...info(),status:'draft',...prepare(suite)}}
  catch(e){return {...info(),status:'inconclusive',reason:cause(e)}}
}

function casesFor(suite,proposal){
  const {profile,skill,incidents,controls}=suite
  const changes=incidents.map((c,i)=>({...c,line:proposal.edits[i].line}))
  need(fields.every(k=>text(profile?.[k])) && Object.keys(profile).every(k=>fields.includes(k)) &&
    profile.policy===skill.policy,'invalid_profile')
  need(Array.isArray(controls),'missing_controls')
  const cases=changes.map(c=>({line:c.line,kind:'original',family:c.family,run:c.run}))
  const fixtures=new Set(),families=new Set()
  for(const c of controls){
    const original=changes.find(x=>x.line===c?.line)
    need(original && ['opposite','protected','unseen'].includes(c.kind),'invalid_control')
    const a=original.run.expected,b=c.run?.expected
    need(a.standard===b?.standard && (c.kind==='opposite'?a.action!==b.action:a.action===b.action),
      'wrong_control')
    cases.push(c)
  }
  for(const c of cases){
    const {inputs,scope,expected,environment}=c.run||{}
    need(text(c.family) && !families.has(c.family) && text(inputs?.fixture) && !fixtures.has(inputs.fixture),
      'overlapping_samples')
    fixtures.add(inputs.fixture);families.add(c.family)
    const original=changes.find(x=>x.line===c.line).run
    need(['project','revision','target','operation'].every(k=>text(scope?.[k]) && scope[k]===original.scope[k]) &&
      environment===profile.environment && stages.every(k=>text(inputs[k])) && inputs.rule===skill.version &&
      ['selection','delivery'].every(k=>Array.isArray(expected?.[k]) && expected[k].length && expected[k].every(text)) &&
      ['rule','decision','action','result','standard'].every(k=>text(expected[k])),'invalid_fixture')
  }
  for(const c of changes)for(const k of ['opposite','protected','unseen'])
    need(controls.some(x=>x.line===c.line && x.kind===k),'missing_controls')
  return cases
}

async function call(fn,signal){
  if(!signal)return fn()
  need(!signal.aborted,'cancelled')
  let stop
  const cancelled=new Promise((_,reject)=>{
    stop=()=>reject(new Fault('cancelled'))
    signal.addEventListener('abort',stop,{once:true})
  })
  try{return await Promise.race([cancelled,fn()])}
  finally{signal.removeEventListener('abort',stop)}
}

// HIGH_TOKEN_RISK for model trials. No automatic retries or reuse of old scores.
// Old behaviour must repeat. Preserve both sides of the boundary and test the
// combined text again before opening the untouched cases.
export async function evaluateRevision({snapshot,inspect,signal}={}){
  const records=[],checks=[],used=new Set(),trial=randomUUID()
  let suite,mode,proposal,executor
  function finish(status,reason){
    const unknown=records.filter(r=>r.tokens===null).length
    const measuredTokens=records.reduce((n,r)=>n+(r.tokens??0),0)
    return {...info(mode),trial,mode,status,reason,checks,records,
      ...(proposal?{base:proposal.base,version:proposal.version,retain:proposal.base}:{}),
      ...(status==='awaiting_author'?{proposal}:{}),
      usage:{attempts:records.length,unmeasured:unknown,measuredTokens,
        totalTokens:unknown || !records.length?null:measuredTokens}}
  }
  async function refresh(){
    const now=structuredClone(await call(snapshot,signal))
    need(now?.authorized===true,'revoked')
    mode??=now.mode
    need(['local','model'].includes(mode) && mode===now.mode,'mode_changed')
    need(mode!=='model'||now.allowModel===true,'model_not_authorized')
    if(!suite)suite=now.suite
    else need(equal(suite,now.suite),'suite_changed')
  }
  async function probe(c,markdown){
    await refresh()
    const {profile,author,assessor}=suite
    const {inputs,expected}=c.run
    const callId=randomUUID(),session=randomUUID(),version=sha(markdown)
    const scope={...c.run.scope,attempt:callId,session}
    const job={callId,session,fixture:inputs.fixture,profile,mode,markdown,readOnly:true,isolated:true,...flags(mode==='model'?'B7.model':'B7')}
    const record={callId,sample:key(inputs.fixture),version,tokens:null,status:'unmeasured'}
    records.push(record)
    try{
      const {observed:e,run}=structuredClone(await call(()=>inspect(structuredClone(job),{signal}),signal))||{}
      need(e?.source==='host' && e.callId===callId && e.session===session && e.fixture===job.fixture &&
        e.mode===mode,'unbound_receipt')
      if(Number.isSafeInteger(e.tokens) && e.tokens>=0)record.tokens=e.tokens
      need(e.isolated===true && e.readOnly===true && e.fresh===true && text(e.context) && !used.has(e.context) &&
        text(e.actor) && e.actor!==author && e.actor!==assessor,'not_independent')
      executor??=e.actor
      need(executor===e.actor,'executor_changed')
      used.add(e.context)
      need(equal(e.profile,profile) && e.completed===true && e.exit===0,'environment_failure')
      need(e.delivered===version && run?.isolated===true && run.environment===profile.environment &&
        equal(run.scope,scope) && equal(run.inputs,{...inputs,rule:version}),'changed_input')
      need(run.expected===undefined || equal(run.expected,expected),'changed_standard')
      const facts={...run,expected}
      const result=diagnoseRun(facts)
      need(result.trace && !result.gaps.length && !result.ignored,'incomplete_evidence')
      Object.assign(record,{status:'measured',deviations:result.deviations,evidence:key([result.trace,result.observations,observations(facts)])})
      await refresh()
      return {facts,result}
    }catch(e){
      record.reason=e instanceof Fault?e.message:'environment_failure'
      throw new Fault(record.reason)
    }
  }
  async function check(c,markdown,phase){
    const row={line:c.line,kind:c.kind,sample:key(c.run.inputs.fixture),phase,version:sha(markdown),status:'inconclusive'}
    checks.push(row)
    const base=await probe(c,suite.skill.markdown)
    const fault=ruleFault(base.result)
    if(c.kind==='original'){
      need(fault && equal(observations(base.facts),observations(c.run)),'not_reproduced')
    }else if(c.kind==='unseen'){
      need(fault || base.result.status==='consistent','unexpected_baseline')
    }else need(base.result.status==='consistent','broken_control')
    const repeat=fault?await probe(c,suite.skill.markdown):null
    if(repeat)need(equal(observations(base.facts),observations(repeat.facts)),'not_reproduced')
    const after=await probe(c,markdown)
    row.added=after.result.deviations.filter(k=>!base.result.deviations.includes(k))
    row.resolved=base.result.deviations.filter(k=>!after.result.deviations.includes(k))
    if(after.result.status!=='consistent'){
      row.status=row.added.length?'regression':'unresolved'
      throw new Fault(row.status)
    }
    if(repeat)need(compareReplays(base.facts,repeat.facts,after.facts).status==='supported_in_replay','incomparable')
    row.status=fault?'fixed':'preserved'
  }
  try{
    need(typeof snapshot==='function' && typeof inspect==='function','host_unavailable')
    await refresh()
    proposal=prepare(suite)
    const cases=casesFor(suite,proposal)
    for(const c of cases)used.add(c.run.scope.session)
    for(const edit of proposal.edits){
      const markdown=render(suite.skill,[edit])
      for(const c of cases)if(c.line===edit.line && c.kind!=='unseen')await check(c,markdown,'individual')
    }
    const combined=render(suite.skill,proposal.edits)
    if(proposal.edits.length>1)
      for(const c of cases)if(c.kind!=='unseen')await check(c,combined,'combined')
    for(const c of cases)if(c.kind==='unseen')await check(c,combined,'holdout')
    await refresh()
    return finish('awaiting_author','isolated_checks_passed')
  }catch(e){
    const reason=e instanceof Fault?e.message:'environment_failure'
    return finish(['regression','unresolved'].includes(reason)?'rejected':'inconclusive',reason)
  }
}

// Keep exposure, action, observed outcome and a proposed change separate.
// A matched outcome does not establish that the advice caused an improvement.
export function traceLearning({input,run,receipt,suite,repair}){
  const selection=recallLessons(input)
  const usage=checkLessonUse(input,run,receipt)
  const rows=selection.hints.map(h=>{
    const r=usage.rows?.find(v=>v.ref===h.ref)
    const applied=!!r?.delivered&&r.action==='match'&&(r.mandatory||r.choice==='apply')
    return {ref:h.ref,origins:h.sourceCount,found:true,delivered:!!r?.delivered,applied,
      observed:applied?r.outcome:'unknown',evidence:r?.evidence??null}
  })
  const result={rows,excluded:selection.excluded,missing:selection.missing,trace:diagnoseRun(run).trace,
    correction:null,draft:null,learningProven:false,writePermission:false}
  if(!suite||!repair?.closed||repair.status!=='verified'||!Array.isArray(suite.incidents))return result
  const related=suite.incidents.find(c=>equal(c.run,run)&&equal(c.input,input)&&
    repair.id===key([run.scope.project,key(c.issue.id)]))
  if(!related||suite.incidents.length!==1)return result
  result.correction=repair.id
  const draft=proposeRevision(suite)
  if(draft.status==='draft'&&draft.edits.every(e=>rows.some(r=>r.ref===e.lesson)))result.draft=draft
  return result
}
