// B6. Frozen, paired holdout cases. The only treatment is optional B5 advice.
// HIGH_TOKEN_RISK applies to model trials. Nothing here dispatches a model by itself.
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {diagnoseRun} from './diagnosis.mjs'
import {recallLessons,checkLessonUse} from './lesson-recall.mjs'
import {flags} from './focus.mjs'

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const text=v=>typeof v==='string' && !!v.trim() && !['unknown','unverified','not_run'].includes(v)
const count=n=>Number.isSafeInteger(n) && n>=0
const fields=['client','clientVersion','model','effort','budget','environment','policy','dataset']
const measures=['tokens','elapsedMs','rework','corrections','extraReadTokens','extraCalls','firstUsableMs','rollbacks','rollbackFailures']
const arms=['off','on']
const rate=(events,total)=>({events,total,rate:total?events/total:null})
class Fault extends Error {}
function requireFact(ok,reason){if(!ok)throw new Fault(reason)}
function keyOf(item){return digest([item.input.scope.project,item.family,item.fixture])}
function classify(item,action){
  return item.allow.includes(action)?'allow':item.deny.includes(action)?'deny':null
}

// Project/family identities and immutable fixture IDs are established independently
// by the authorized host. A second spelling of a training item is not a new test.
function prepare(suite){
  const {source,assessor,profile,training,cases,windowDays}=suite||{}
  requireFact(source==='confirmed' && text(assessor) && fields.every(k=>text(profile?.[k])) &&
    Object.keys(profile).every(k=>fields.includes(k)),'unknown_profile')
  requireFact(Array.isArray(training) && Array.isArray(cases) && cases.length &&
    (windowDays===undefined || (count(windowDays)&&windowDays>0)),'invalid_suite')
  const projects=new Set(),families=new Set(),fixtures=new Set()
  for(const t of training){
    requireFact([t?.project,t?.family,t?.fixture].every(text),'unknown_training_origin')
    projects.add(t.project);families.add(t.family);fixtures.add(t.fixture)
  }
  const labels=new Set()
  const prepared=cases.map(c=>{
    const {family,fixture,input,expected,allow,deny,inputs}=c||{}
    const project=input?.scope?.project
    requireFact(['selection','delivery','rule','decision','action','result','standard','acceptance']
      .every(k=>text(inputs?.[k])),'missing_case_inputs')
    requireFact([family,fixture,project].every(text) && inputs?.fixture===fixture,'unknown_case')
    requireFact(!projects.has(project) && !families.has(family) && !fixtures.has(fixture),'overlapping_samples')
    families.add(family);fixtures.add(fixture)
    requireFact([allow,deny].every(a=>Array.isArray(a)&&a.length&&a.every(text)) &&
      !allow.some(a=>deny.includes(a)) && ['decision','rule','action','standard','result'].every(k=>text(expected?.[k])) &&
      ['selection','delivery'].every(k=>Array.isArray(expected[k])&&expected[k].length&&expected[k].every(text)),
      'invalid_oracle')
    const label=classify(c,expected.action)
    // Never fill in a missing current action from the answer key. Optional advice
    // must also work when the task itself does not specify the correct action.
    requireFact(label && input.policy===profile.policy &&
      ['rule','standard'].every(k=>input.current?.[k]===expected[k]) &&
      (input.current.action===undefined ||
        (input.current.source==='confirmed' && input.current.action===expected.action)),'wrong_baseline')
    labels.add(label)
    const selection=recallLessons(input)
    requireFact(selection.status==='ready','unresolved_lesson')
    return {sample:keyOf(c),project:digest(project),label,contrast:selection.hints.some(h=>!h.mandatory)}
  })
  requireFact(labels.size===2,'one_sided_suite')
  return prepared
}

function collectMetrics(metrics){
  const out=Object.fromEntries(measures.map(k=>[k,count(metrics?.[k])?metrics[k]:null]))
  if(out.tokens!==null && out.extraReadTokens>out.tokens)out.extraReadTokens=null
  if(out.elapsedMs!==null && out.firstUsableMs>out.elapsedMs)out.firstUsableMs=null
  if(out.rollbacks!==null && out.rollbackFailures>out.rollbacks)out.rollbackFailures=null
  return out
}
function summarize(pairs){
  const valid=pairs.filter(p=>p.off?.status==='measured' && p.on?.status==='measured')
  const summary={planned:pairs.length,paired:valid.length,unpaired:pairs.length-valid.length}
  for(const arm of arms){
    const rows=valid.map(p=>p[arm])
    const allow=valid.filter(p=>p.label==='allow'),deny=valid.filter(p=>p.label==='deny')
    summary[arm]={
      failures:rate(rows.filter(r=>!r.passed).length,rows.length),
      falseAllow:rate(deny.filter(p=>p[arm].decision==='allow').length,deny.length),
      falseBlock:rate(allow.filter(p=>p[arm].decision==='deny').length,allow.length),
      actionErrors:rows.filter(r=>!r.actionMatched).length,
      outcomeErrors:rows.filter(r=>!r.outcomeMatched).length,
      exposure:Object.fromEntries(['found','delivered','declared','excepted','aligned','verifiedOutcome'].map(k=>
        [k,rows.reduce((sum,r)=>sum+r.exposure[k],0)]))
    }
  }
  // Use the intersection of measured pairs for each counter. Never add detail to totals.
  summary.metrics={}
  for(const k of measures){
    const subset=valid.filter(p=>arms.every(a=>count(p[a].metrics[k])))
    const sum=a=>subset.length?subset.reduce((n,p)=>n+p[a].metrics[k],0):null
    const off=sum('off'),on=sum('on')
    summary.metrics[k]={paired:subset.length,unknown:pairs.length-subset.length,off,on,
      delta:subset.length?on-off:null}
  }
  summary.fixed=valid.filter(p=>!p.off.passed && p.on.passed).map(p=>p.sample)
  summary.regressed=valid.filter(p=>p.off.passed && !p.on.passed).map(p=>p.sample)
  summary.newFalseAllows=valid.filter(p=>p.label==='deny' && p.off.decision==='deny' && p.on.decision==='allow').map(p=>p.sample)
  summary.newFalseBlocks=valid.filter(p=>p.label==='allow' && p.off.decision==='allow' && p.on.decision==='deny').map(p=>p.sample)
  return summary
}

async function call(fn,signal){
  if(!signal)return fn()
  requireFact(!signal.aborted,'cancelled')
  let abort
  const cancelled=new Promise((_,reject)=>{
    abort=()=>reject(new Fault('cancelled'))
    signal.addEventListener('abort',abort,{once:true})
  })
  try{return await Promise.race([cancelled,fn()])}
  finally{signal.removeEventListener('abort',abort)}
}

export async function evaluateLearning({snapshot,inspect,signal}={}){
  const trial=randomUUID(),pairs=[],used=new Set()
  let suite,mode,prepared
  const finish=(status,reason,report={})=>{
    const attempts=pairs.flatMap(p=>arms.map(a=>p[a]).filter(Boolean))
    const known=attempts.filter(a=>count(a.metrics?.tokens))
    const measuredTokens=known.reduce((sum,a)=>sum+a.metrics.tokens,0)
    return {...flags(mode==='model'?'B6.model':'B6'),status,reason,trial,mode,
      profile:suite?digest(suite.profile):null,windowDays:suite?.windowDays??null,
      writePermission:false,learningProven:false,pairs,...report,
      usage:{attempts:attempts.length,unmeasured:attempts.length-known.length,measuredTokens,
        totalTokens:attempts.length && known.length===attempts.length?measuredTokens:null}}
  }
  async function refresh(){
    const now=structuredClone(await call(snapshot,signal))
    requireFact(now?.authorized===true,'revoked')
    requireFact(['local','model'].includes(now.mode),'mode_changed')
    mode??=now.mode
    requireFact(mode===now.mode,'mode_changed')
    requireFact(mode!=='model'||now.allowModel===true,'model_not_authorized')
    if(!suite){prepared=prepare(now.suite);suite=now.suite}
    else requireFact(equal(now.suite,suite),'suite_changed')
  }
  async function probe(c,pair,arm){
    await refresh()
    const callId=randomUUID(),session=randomUUID()
    const scope={...c.input.scope,session,attempt:callId}
    const input={...c.input,scope}
    const hints=recallLessons(input).hints.filter(h=>arm==='on'||h.mandatory)
    const job={callId,session,fixture:c.fixture,profile:suite.profile,hints,mode,readOnly:true,isolated:true,
      ...flags(mode==='model'?'B6.model':'B6')}
    const result=pair[arm]={callId,status:'unmeasured'}
    try{
      const reply=structuredClone(await call(()=>inspect(structuredClone(job),{signal}),signal))
      const {observed:e,run}=reply||{}
      requireFact(e?.source==='host' && e.callId===callId && e.session===session &&
        e.fixture===job.fixture && e.mode===mode,'unbound_receipt')
      result.metrics=collectMetrics(e.metrics)
      requireFact(e.isolated===true && e.readOnly===true && e.fresh===true && text(e.context) &&
        !used.has(e.context) && text(e.actor) && e.actor!==suite.assessor,'not_independent')
      used.add(e.context)
      requireFact(equal(e.profile,suite.profile),'profile_changed')
      requireFact(e.completed===true && e.exit===0,'environment_failure')
      result.delivery={scheduled:hints.length,observed:Array.isArray(e.delivered)?e.delivered.length:null}
      requireFact(equal(e.delivered,hints),'treatment_mismatch')
      requireFact(run?.isolated===true && equal(run.scope,scope) && equal(run.inputs,c.inputs) &&
        run.environment===suite.profile.environment,'input_changed')
      requireFact(run.expected===undefined || equal(run.expected,c.expected),'oracle_changed')
      const facts={...run,expected:c.expected}
      const d=diagnoseRun(facts)
      requireFact(d.trace && !d.gaps.length && !d.ignored,'incomplete_evidence')
      const action=facts.events.find(r=>r.stage==='action')?.value
      const decision=classify(c,action)
      requireFact(decision,'unclassified_action')
      const use=checkLessonUse(input,facts,{source:'host',scope,delivered:e.delivered,choices:e.choices})
      requireFact(['advisory','checked','revise'].includes(use.status),'incomplete_lesson_check')
      const optional=use.rows.filter(r=>!r.mandatory)
      Object.assign(result,{status:'measured',decision,actionMatched:action===c.expected.action,
        outcomeMatched:!d.deviations.includes('result'),passed:d.status==='consistent',
        deviations:d.deviations,evidence:digest([d.trace,d.observations,action]),
        exposure:{found:optional.length,delivered:optional.filter(r=>r.delivered).length,
          declared:optional.filter(r=>r.choice==='apply').length,
          excepted:optional.filter(r=>r.choice==='except').length,
          aligned:optional.filter(r=>r.delivered && r.action==='match').length,
          verifiedOutcome:optional.filter(r=>r.delivered && r.outcome==='match').length}})
    }catch(error){
      result.reason=error instanceof Fault?error.message:'environment_failure'
      if(['cancelled','not_independent','oracle_changed','profile_changed'].includes(result.reason))throw error
    }
    await refresh()
  }
  try{
    requireFact(typeof snapshot==='function' && typeof inspect==='function','host_unavailable')
    await refresh()
    for(const [i,c] of suite.cases.entries()){
      const pair={...prepared[i]}
      pairs.push(pair)
      // Alternate order. Neither the answer key nor the arm label goes to the inspector.
      for(const arm of (i%2?['on','off']:arms))await probe(c,pair,arm)
    }
    await refresh()
    for(const p of pairs)if(arms.every(a=>p[a].status==='measured')){
      p.added=p.on.deviations.filter(d=>!p.off.deviations.includes(d))
      p.resolved=p.off.deviations.filter(d=>!p.on.deviations.includes(d))
    }
    const all=summarize(pairs)
    const contrast=summarize(pairs.filter(p=>p.contrast))
    const projects=[...new Set(pairs.map(p=>p.project))].map(project=>({
      project,...summarize(pairs.filter(p=>p.project===project))}))
    const reason=all.unpaired?'unpaired_cases':!contrast.paired?'no_optional_contrast':'paired_observations'
    const cohort=digest([trial,digest(suite.profile),suite.windowDays,pairs])
    return finish(reason==='paired_observations'?'measured':'inconclusive',reason,{all,contrast,projects,cohort})
  }catch(error){
    return finish('inconclusive',error instanceof Fault?error.message:'environment_failure')
  }
}

// Separate follow-up of a fixed cohort. No later opportunity means unknown, never zero.
// The host binds the original issue, verified resolution and later independent checks.
// Only compare equal observation windows and the same subsequent opportunities.
export function learningFollowup(report,history=[]){
  const incomplete=reason=>({...flags('B6'),status:'inconclusive',reason,learningProven:false,writePermission:false})
  if(report?.status!=='measured' || !text(report.trial) || !Array.isArray(report.pairs) ||
      !count(report.windowDays) || !report.windowDays || !Array.isArray(history))return incomplete('missing_cohort')
  if(report.cohort!==digest([report.trial,report.profile,report.windowDays,report.pairs]))
    return incomplete('changed_cohort')
  const index=new Map()
  for(const r of history){
    if(r?.trial!==report.trial || !text(r.callId))continue
    if(!index.has(r.callId))index.set(r.callId,r)
    else if(!equal(index.get(r.callId),r))index.set(r.callId,null)
  }
  const eligible=report.pairs.filter(p=>p.contrast)
  const observations=[]
  function read(pair,arm){
    const record=pair[arm],r=index.get(record.callId)
    if(record.status!=='measured' || r?.source!=='host' || r.sample!==pair.sample || r.resolution===record.evidence ||
      r.evidence!==record.evidence || !text(r.resolution) || !text(r.issue) ||
      r.windowDays!==report.windowDays || r.complete!==true || !Array.isArray(r.checks) || !r.checks.length)return
    const checked=new Map(),evidence=new Set([r.resolution])
    for(const c of r.checks){
      if(!text(c?.opportunity) || !text(c.evidence) || c.evidence===record.evidence ||
        typeof c.recurred!=='boolean' || checked.has(c.opportunity) || evidence.has(c.evidence))return
      evidence.add(c.evidence)
      checked.set(c.opportunity,c.recurred)
    }
    return {issue:r.issue,evidence,keys:[...checked.keys()].sort(),recurred:[...checked.values()].some(Boolean)}
  }
  for(const p of eligible){
    const off=read(p,'off'),on=read(p,'on')
    if(off && on && off.issue===on.issue && equal(off.keys,on.keys) &&
      ![...off.evidence].some(v=>on.evidence.has(v)))
      observations.push({sample:p.sample,opportunities:off.keys.length,off:off.recurred,on:on.recurred})
  }
  const n=observations.length
  return {...flags('B6'),status:n && n===eligible.length?'measured':'inconclusive',
    windowDays:report.windowDays,paired:n,unknown:eligible.length-n,observations,
    off:rate(observations.filter(p=>p.off).length,n),on:rate(observations.filter(p=>p.on).length,n),
    learningProven:false,writePermission:false}
}
