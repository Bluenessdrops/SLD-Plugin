// B4: compare only host observations with requirements captured BEFORE the repair.
// One-process tickets cannot be reconstructed from a transcript or a claimed verdict.
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {diagnoseRun} from './diagnosis.mjs'
import {planRepair} from './repair-plan.mjs'
import {flags} from './focus.mjs'

const tickets=new WeakMap()
const fixed={writePermission:false,closed:false}
const text=s=>typeof s==='string' && s.trim()!=='' && !['unknown','unverified','not_run'].includes(s)
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const matches=(a,b,keys)=>keys.every(k=>text(a?.[k]) && a[k]===b?.[k])
const project=['project','revision']
const target=[...project,'operation','target']
const same=[...target,'session','attempt']
const incomplete=(reason)=>({...fixed,...flags('B4'),status:'inconclusive',reason})
const fixture=r=>r?.inputs?.fixture
const observed=r=>Object.fromEntries(r.events.filter(e=>matches(e.scope,r.scope,same)).map(e=>[e.stage,e.value]))
const valid=r=>text(fixture(r)) && text(r.environment) && diagnoseRun(r).ignored===0

// The confirmed source, principal identities and fresh observations belong to the host.
// No caller-supplied repair decision, grade or success field is trusted.
export function freezeVerification(contract) {
  try {
    const snapshot=structuredClone(contract)
    const {source,owner,author,base,input,controls}=snapshot
    const {run,context}=input
    const plan=planRepair(input)
    if (source!=='confirmed' || ![owner,author,base].every(text) || owner===author)
      return incomplete('no_independent_standard')
    if (!['candidate','read_only'].includes(plan.status) || !plan.issue || !valid(run) ||
        context.cancelled!==false || context.materials!=='ready')
      return incomplete('no_current_plan')
    const cases=[{kind:'original',run}]
    const ids=new Set([fixture(run)])
    if (!Array.isArray(controls)) return incomplete('missing_controls')
    for (const c of controls) {
      const r=c?.run
      if (!['opposite','protected'].includes(c?.kind) || !valid(r) || ids.has(fixture(r)) ||
          !matches(r.scope,run.scope,project) || r.environment!==run.environment ||
          r.expected?.standard!==run.expected.standard || diagnoseRun(r).status!=='consistent')
        return incomplete('invalid_control')
      if (c.kind==='opposite' && ['action','decision','result'].every(k=>r.expected[k]===run.expected[k])) return incomplete('not_opposite')
      ids.add(fixture(r))
      cases.push({kind:c.kind,run:r})
    }
    if (!['opposite','protected'].every(kind=>cases.some(c=>c.kind===kind)))return incomplete('missing_controls')
    const ticket=Object.freeze({...fixed,...flags('B4'),status:'frozen',id:randomUUID(),
      issue:plan.issue,trace:plan.trace,standard:plan.oracle,caseCount:cases.length})
    tickets.set(ticket,{snapshot,cases,plan})
    return ticket
  } catch {return incomplete('invalid_contract')}
}

class Stop extends Error {
  constructor(status,reason){super(reason);this.status=status}
}
function demand(ok,reason,status='inconclusive') { if(!ok) throw new Stop(status,reason) }
async function call(fn,signal) {
  if (!signal) return fn()
  const stop=()=>new Stop('inconclusive','cancelled')
  if (signal.aborted)throw stop()
  let abort
  const breaker=new Promise((_,reject)=>{
    abort=()=>reject(stop())
    signal.addEventListener('abort',abort,{once:true})
  })
  try { return await Promise.race([breaker,fn()]) }
  finally {signal.removeEventListener('abort',abort)}
}

// Only the host resolves opaque artifact and fixture identities. The inspector does not
// receive expected values, the patch, the original diagnosis or the other probe's answer.
export async function verifyRepair(ticket,{snapshot,inspect,signal}={}) {
  const frozen=tickets.get(ticket)
  if (!frozen) return incomplete('invalid_ticket')
  const {snapshot:contract,cases,plan}=frozen
  const {input,author,base}=contract
  const used=new Set([...cases.map(c=>c.run.scope.session),author,
    ...['original','repeat','trial'].map(k=>input.replay?.[k]?.scope?.session)])
  const records=[]
  let candidate,mode
  const start=performance.now()
  const finish=(status,reason)=>{
    const missing=records.filter(r=>r.tokens===null).length
    const total=records.reduce((v,r)=>v+(r.tokens??0),0)
    return {...fixed,...flags(mode==='model'?'B4.model':'B4'),status,reason,issue:ticket.issue,
      trace:ticket.trace,standard:ticket.standard,ticketId:ticket.id,planId:plan.planId??plan.attemptKey,
      candidate:candidate?digest(candidate):null,records,required:cases.length*2,
      usage:{probes:records.length,unmeasured:missing,measuredTokens:total,
        totalTokens:missing || !records.length?null:total,elapsedMs:Math.round(performance.now()-start)}}
  }
  async function refresh() {
    const now=structuredClone(await call(snapshot,signal))
    demand(now?.authorized===true,'revoked','stale')
    demand(equal(now.contract,contract),'scope_changed','stale')
    demand(text(now.candidate) && now.candidate!==base,'no_new_artifact')
    demand(['local','model'].includes(now.mode),'invalid_mode')
    mode??=now.mode
    candidate??=now.candidate
    demand(mode===now.mode && candidate===now.candidate,'artifact_changed','stale')
    demand(mode!=='model'||now.allowModel===true,'model_not_authorized')
  }
  async function probe(which,c,index) {
    await refresh()
    const source=c.run, artifact=which==='before'?base:candidate
    const request={callId:randomUUID(),artifact,fixture:fixture(source),environment:source.environment,
      isolated:true,readOnly:true,mode,...flags(mode==='model'?'B4.model':'B4')}
    const record={which,kind:c.kind,index,caseId:digest(request.fixture),callId:request.callId,
      status:'inconclusive',tokens:null}
    records.push(record)
    const then=performance.now()
    try {
      const reply=structuredClone(await call(()=>inspect(structuredClone(request),{signal}),signal))
      const {observed:e,run}=reply||{}
      demand(matches(request,e,['callId','artifact','fixture','environment','mode']),'wrong_receipt')
      demand(text(e.actor) && e.actor!==author && text(e.session) && !used.has(e.session) &&
        e.fresh===true && e.isolated===true && e.readOnly===true,'not_independent')
      used.add(e.session)
      if(Number.isSafeInteger(e.tokens) && e.tokens>=0)record.tokens=e.tokens
      await refresh()
      demand(e.completed===true && e.exit===0,'environment_failure')
      demand(run?.isolated===true && run.environment===request.environment &&
        run.scope?.session===e.session && run.scope?.attempt===request.callId &&
        matches(run.scope,source.scope,target),'wrong_run')
      const expectedInputs=which==='after' && index===0 && plan.status==='candidate'?
        input.replay.trial.inputs:source.inputs
      demand(equal(run.inputs,expectedInputs),'inputs_changed','stale')
      demand(run.expected===undefined || equal(run.expected,source.expected),'standard_changed','stale')
      const facts={...run,expected:source.expected}
      const d=diagnoseRun(facts)
      demand(d.trace && !d.gaps.length && !d.ignored,'missing_evidence')
      record.evidence=digest([d.observations,observed(facts),e.actor,request.artifact,run.inputs])
      record.deviations=d.deviations
      if (which==='before') {
        if(index===0) demand(d.status==='deviation' && equal(observed(facts),observed(source)),'not_reproduced')
        else demand(d.status==='consistent','invalid_baseline')
        record.status=index===0?'reproduced':'preserved'
      } else {
        const previous=diagnoseRun(source).deviations
        record.remaining=d.deviations.filter(s=>previous.includes(s))
        record.added=d.deviations.filter(s=>!previous.includes(s))
        record.resolved=previous.filter(s=>!d.deviations.includes(s))
        record.status=record.added.length?'regression':record.remaining.length?'unresolved':'passed'
      }
    } catch(error) {
      record.reason=error instanceof Stop?error.message:'environment_failure'
      throw error
    } finally {record.elapsedMs=Math.round(performance.now()-then)}
  }
  try {
    demand(typeof snapshot==='function' && typeof inspect==='function','host_unavailable')
    for (const which of ['before','after']) {
      for (const [i,c] of cases.entries()) await probe(which,c,i)
    }
    await refresh()
    if(records.some(r=>r.status==='regression'))return finish('failed','regression')
    if(records.some(r=>r.status==='unresolved'))return finish('failed','unresolved')
    return finish('verified','all_cases_current')
  }catch(error){
    return error instanceof Stop?finish(error.status,error.message):finish('inconclusive','environment_failure')
  }
}
