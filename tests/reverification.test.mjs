import {localProfile} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {fixture,hash,seen,trace} from './repair-fixture.mjs'
import {diagnoseRun,planRepair,recheckRepair,reviewEgm,reviewFocus,freezeVerification,verifyRepair}
  from '../plugins/sld/skills/sld/scripts/sld.mjs'

const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const cost='HIGH_TOKEN_RISK'
const field='EFFECT_UNVERIFIED'
const pending='DECISION_PENDING'
function control(kind,action){
  const run=trace('prior-'+kind,[])
  run.inputs.fixture=kind
  run.expected.action=seen(run,'action').value=action
  run.expected.decision=seen(run,'decision').value=kind==='opposite'?'proposal-only':'edit-another-copy'
  return {kind,run}
}
function host(){
  const input=fixture(),jobs=[]
  const controls=[control('opposite','deny-edit'),control('protected','req-other')]
  const contract={source:'confirmed',owner:'user',author:'repairer',base:'old',input,controls}
  const live={contract,authorized:true,mode:'local',candidate:'new'}
  const snapshot=()=>live
  const inspect=job=>{
    jobs.push(structuredClone(job))
    const original=job.fixture===input.run.inputs.fixture
    const r=original?(job.artifact===contract.base?input.run:(input.replay?.trial??input.run)):
      controls.find(c=>c.run.inputs.fixture===job.fixture).run
    const run=structuredClone(r)
    const session='independent-'+job.callId
    Object.assign(run.scope,{attempt:job.callId,session})
    run.isolated=true
    for(const e of run.events)e.scope={...run.scope}
    delete run.expected
    return {observed:{...job,session,actor:'witness',fresh:true,exit:0,completed:true,tokens:0},run}
  }
  return {contract,live,jobs,snapshot,inspect}
}
async function check(h,mutate) {
  const ticket=freezeVerification(h.contract)
  assert.equal(ticket.status,'frozen',ticket.reason)
  const result=await verifyRepair(ticket,{snapshot:h.snapshot,inspect:job=>{
    const reply=h.inspect(job)
    mutate?.(reply,h.jobs.length,h)
    return reply
  }})
  assert.equal(result.writePermission,false)
  assert.equal(result.closed,false)
  return result
}
test('B1–B4 carry searchable markers and a read-only index is available without a session',async t=>{
  const env=localProfile(t)
  const h=host(),i=h.contract.input
  const list=reviewFocus()
  const r=spawnSync(process.execPath,[script,'review-focus','--json'],{env,encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  assert.deepEqual(JSON.parse(r.stdout),list)
  assert(list.every(x=>x.item && x.check && x.tags.includes(field)))
  assert(list.find(x=>x.id==='B4.model').tags.includes(cost))
  list[0].tags.length=0
  assert(reviewFocus()[0].tags.length)
  const egm=await reviewEgm()
  assert.deepEqual(egm.markers,[cost,pending,field])
  assert.deepEqual(egm.diagnosis.markers,[field])
  assert.deepEqual(egm.repairPlan.markers,[pending,field])
  assert.deepEqual(diagnoseRun(i.run).markers,[field])
  assert.deepEqual(planRepair(i).markers,[pending,field])
  assert.deepEqual((await check(h)).markers,[pending,field])
})
test('independent checks reproduce the exact fault and preserve both controls on both versions',async()=>{
  const h=host(),original=structuredClone(h.contract)
  const out=await check(h)
  assert.equal(out.status,'verified')
  assert.equal(out.usage.totalTokens,0)
  assert.deepEqual(out.records.map(r=>r.status),['reproduced','preserved','preserved','passed','passed','passed'])
  assert.equal(new Set(h.jobs.map(j=>j.callId)).size,6)
  assert.equal(out.planId,planRepair(h.contract.input).planId)
  assert.deepEqual(h.contract,original)
  assert.doesNotMatch(JSON.stringify([h.jobs,out]),/patch-A|req-original|req-copy|deny-edit|req-other|criteria-v2|A091|project-private/)
})
for(const [label,change,reason] of [
  ['author as owner',c=>c.owner=c.author,'no_independent_standard'],
  ['self-assessed',c=>c.source='plan','no_independent_standard'],
  ['missing failure',c=>delete c.input.run.events,'no_current_plan'],
  ['no reproduction yet',c=>delete c.input.replay,'no_current_plan'],
  ['withdrawn copy grant',c=>c.input.context.grant.active=false,'no_current_plan'],
  ['manual edit',c=>c.input.context.copy.current='different','no_current_plan'],
  ['no opposite',c=>c.controls.shift(),'missing_controls'],
  ['no protected case',c=>c.controls.pop(),'missing_controls'],
  ['same case twice',c=>c.controls[1].run.inputs.fixture='opposite','invalid_control'],
  ['unrelated project',c=>c.controls[0].run.scope.project='elsewhere','invalid_control'],
  ['stale control standard',c=>c.controls[0].run.expected.standard='old','invalid_control'],
  ['broken reference',c=>seen(c.controls[1].run,'result').value='changed','invalid_control'],
  ['renaming a positive input does not make it a counterexample',c=>{
    const r=c.controls[0].run
    for(const k of ['decision','action'])seen(r,k).value=r.expected[k]=c.input.run.expected[k]
    r.expected.random='extra'
  },'not_opposite']
]){
  test('reject inadequate standard · '+label,()=>{
    const h=host()
    change(h.contract)
    const ticket=freezeVerification(h.contract)
    assert.equal(ticket.reason,reason)
    assert.equal(ticket.status,'inconclusive')
  })
}
test('no verification from saved JSON, a fabricated verdict, or a cloned ticket',async()=>{
  const h=host(),t=freezeVerification(h.contract)
  for(const fake of [structuredClone(t),{status:'verified',closed:true},null]){
    assert.equal((await verifyRepair(fake,h)).reason,'invalid_ticket')
  }
  assert.equal(h.jobs.length,0)
})
for(const [label,change,why,status='inconclusive',at=1] of [
  ['wrong target',r=>r.run.scope.target='other','wrong_run'],
  ['unrelated operation',r=>r.run.scope.operation='other','wrong_run'],
  ['wrong version',r=>r.observed.artifact='other','wrong_receipt'],
  ['different case',r=>r.observed.fixture='other','wrong_receipt'],
  ['wrong environment',r=>r.observed.environment='other','wrong_receipt'],
  ['duplicate nonce',r=>r.observed.callId='earlier','wrong_receipt'],
  ['same author',r=>r.observed.actor='repairer','not_independent'],
  ['original context',r=>r.observed.session='session-1','not_independent'],
  ['receipt reused',(r,n,h)=>r.observed.session='independent-'+h.jobs[0].callId,'not_independent','inconclusive',2],
  ['incomplete',r=>r.observed.completed=false,'environment_failure'],
  ['stale receipt',r=>r.observed.fresh=false,'not_independent'],
  ['write access',r=>r.observed.readOnly=false,'not_independent'],
  ['shared context',r=>r.observed.isolated=false,'not_independent'],
  ['bad exit code',r=>r.observed.exit=137,'environment_failure'],
  ['missing evidence',r=>r.run.events.pop(),'missing_evidence'],
  ['missing readback',r=>r.run.events=r.run.events.filter(e=>e.stage!=='result'),'missing_evidence','inconclusive',4],
  ['wrong baseline symptom',r=>seen(r.run,'action').value='another-error','not_reproduced'],
  ['original never failed',r=>seen(r.run,'action').value='req-copy','not_reproduced'],
  ['old exception was broken',r=>seen(r.run,'result').value='edited','invalid_baseline','inconclusive',2],
  ['weaken expected',r=>r.run.expected={action:'req-original'},'standard_changed','stale',4],
  ['changed case input',r=>r.run.inputs.fixture='easier','inputs_changed','stale',5],
  ['change checks halfway',(r,n,h)=>h.contract.controls.pop(),'scope_changed','stale',3],
  ['new decision',(r,n,h)=>h.contract.input.run.expected.standard='approved-v3','scope_changed','stale',6],
  ['author edits draft',(r,n,h)=>h.contract.input.context.copy.current='dirty','scope_changed','stale',5],
  ['artifact drift',(r,n,h)=>h.live.candidate='later','artifact_changed','stale',6],
  ['withdrawal',(r,n,h)=>h.live.authorized=false,'revoked','stale',6]
]){
  test('cannot turn a missing or incomparable check into a pass · '+label,async()=>{
    const h=host()
    const out=await check(h,(r,n)=>{if(n===at)change(r,n,h)})
    assert.equal(out.reason,why)
    assert.equal(out.status,status)
    assert.equal(h.jobs.length,at)
  })
}
test('real errors are preserved separately from later infrastructure failures',async()=>{
  const h=host()
  const out=await check(h,(r,n)=>{
    if(n===4)seen(r.run,'action').value='req-original'
    if(n===6)throw Error('project-private')
  })
  assert.equal(out.reason,'environment_failure')
  assert.equal(out.records[3].status,'unresolved')
  assert.equal(out.records[5].status,'inconclusive')
  assert(!JSON.stringify(out).includes('project-private'))
})
test('never accept the grader or patch author saying pass over changed observed evidence',async()=>{
  const out=await check(host(),(r,n)=>{
    r.verdict='pass'
    if(n===4)seen(r.run,'result').value='original-edited'
  })
  assert.equal(out.status,'failed')
  assert.equal(out.reason,'regression')
  assert.deepEqual(out.records[3].added,['result','acceptance'])
  assert.deepEqual(out.records[3].resolved,['action'])
  assert.deepEqual(out.records[3].remaining,[])
})
test('changing a standard while running the candidate fails under the original evidence',async()=>{
  const out=await check(host(),(r,n)=>{if(n===4)seen(r.run,'standard').value='easier'})
  assert.equal(out.status,'failed')
  assert.deepEqual(out.records[3].deviations,['standard'])
})
test('extra protected cases run on both sides, a new fault is caught even if the original was corrected',async()=>{
  const h=host()
  const another=control('protected','safe')
  another.run.inputs.fixture='extra-protected'
  h.contract.controls.push(another)
  const out=await check(h,(r,n)=>{if(n===8)seen(r.run,'action').value='deny-all'})
  assert.equal(out.required,8)
  assert.equal(out.status,'failed')
  assert.equal(out.reason,'regression')
  assert.equal(out.records[4].status,'passed')
})
test('model checks require explicit authorization, have their own flags and do not count missing usage as zero',async()=>{
  const h=host()
  h.live.mode='model'
  let out=await check(h)
  assert.equal(out.reason,'model_not_authorized')
  assert.equal(h.jobs.length,0)
  h.live.allowModel=true
  out=await check(h,(r,n)=>r.observed.tokens=n===5?undefined:600)
  assert.equal(out.status,'verified')
  assert(out.markers.includes(cost))
  assert(h.jobs.every(j=>j.markers.includes(cost)))
  assert.equal(out.usage.measuredTokens,3000)
  assert.equal(out.usage.unmeasured,1)
  assert.equal(out.usage.totalTokens,null)
})
test('cancellation stops an outstanding inspection and never advances to another case',async()=>{
  const h=host(),stop=new AbortController()
  let calls=0
  const out=await verifyRepair(freezeVerification(h.contract),{...h,signal:stop.signal,inspect:()=>{
    calls++
    stop.abort()
    return new Promise(()=>{})
  }})
  assert.equal(out.reason,'cancelled')
  assert.equal(calls,1)
})
test('same issue still fails, plus a new error on the very same case',async()=>{
  const out=await check(host(),(r,n)=>{
    if(n!==4)return
    seen(r.run,'action').value='req-original'
    seen(r.run,'standard').value='v3'
  })
  assert.deepEqual(out.records[3].remaining,['action'])
  assert.deepEqual(out.records[3].added,['standard'])
  assert.equal(out.reason,'regression')
})
test('preflight and final recheck cover gaps before and after individual callbacks',async()=>{
  const h=host(),ticket=freezeVerification(h.contract)
  assert.equal((await verifyRepair(ticket)).reason,'host_unavailable')
  h.live.candidate='old'
  assert.equal((await verifyRepair(ticket,h)).reason,'no_new_artifact')
  assert.equal(h.jobs.length,0)
  h.live.candidate='new'
  let i=0
  const out=await verifyRepair(ticket,{...h,snapshot:()=>{
    if(++i===13)h.live.authorized=false
    return h.live
  }})
  assert.equal(out.records.length,6)
  assert.equal(out.status,'stale')
})
test('a successful second attempt always requires six new probes',async()=>{
  const h=host(),t=freezeVerification(h.contract)
  const one=await verifyRepair(t,h)
  const two=await verifyRepair(t,h)
  assert.equal(one.status,'verified')
  assert.equal(two.status,'verified')
  assert.equal(new Set(h.jobs.map(j=>j.callId)).size,12)
  assert.notEqual(one.records[0].evidence,two.records[0].evidence)
})
test('temporary files with real readbacks catch both blanket refusal and blanket permission',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-b4-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const put=values=>{
    const data=JSON.stringify(values),id=hash(data)
    fs.writeFileSync(path.join(root,id),data)
    return id
  }
  const h=host()
  const original=put({case:'req-original',opposite:'deny-edit',protected:'req-other'})
  const correct={case:'req-copy',opposite:'deny-edit',protected:'req-other'}
  h.contract.base=original
  const ticket=freezeVerification(h.contract)
  const inspect=j=>{
    const r=h.inspect(j)
    const data=fs.readFileSync(path.join(root,j.artifact),'utf8')
    r.observed.artifact=hash(data)
    seen(r.run,'action').value=JSON.parse(data)[j.fixture]
    return r
  }
  for(const [data,bad] of [
    [correct,[]],
    [{case:'deny-edit',opposite:'deny-edit',protected:'deny-edit'},['original','protected']],
    [{...correct,opposite:'req-copy'},['opposite']],
    [{...correct,case:'req-original',unused:'still wrong'},['original']]
  ]){
    h.live.candidate=put(data)
    const out=await verifyRepair(ticket,{...h,inspect})
    assert.equal(out.status,bad.length?'failed':'verified')
    assert.deepEqual(out.records.slice(3).filter(r=>r.status!=='passed').map(r=>r.kind),bad)
    if(data.unused)assert.equal(out.reason,'unresolved')
  }
  assert.equal(hash(fs.readFileSync(path.join(root,original))),original)
})
test('B3 read-only plan: a read receipt cannot hide a missing middle segment',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-b4-read-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const h=host(),i=h.contract.input
  i.run=trace('live',['delivery'])
  delete i.replay
  const files=[['m1','m3'],['m1','m2','m3']].map(a=>{
    const text=a.join('\n'),key=hash(text)
    fs.writeFileSync(path.join(root,key),text)
    return key
  })
  h.contract.base=files[0]
  h.live.candidate=files[1]
  const ticket=freezeVerification(h.contract)
  assert.equal(planRepair(i).status,'read_only')
  const inspect=job=>{
    const r=h.inspect(job)
    if(job.fixture==='case'){
      const bytes=fs.readFileSync(path.join(root,job.artifact),'utf8')
      r.observed.artifact=hash(bytes)
      seen(r.run,'delivery').value=bytes.split('\n')
      r.verdict='pass'
    }
    return r
  }
  const out=await verifyRepair(ticket,{...h,inspect})
  assert.equal(out.status,'verified')
  assert.deepEqual(out.records[3].resolved,['delivery'])
  fs.writeFileSync(path.join(root,files[1]),'m1\nm3')
  assert.equal((await verifyRepair(ticket,{...h,inspect})).reason,'wrong_receipt')
})
test('labels can be added to an earlier plan without changing its validity or accepting a changed proposal',()=>{
  const x=fixture(),p=planRepair(x)
  delete p.markers
  delete p.focusId
  assert.equal(recheckRepair(p,x).current,true)
  p.markers=[cost]
  p.focusId='B1'
  assert.equal(recheckRepair(p,x).current,true)
  p.proposal.target='different'
  assert.equal(recheckRepair(p,x).current,false)
})
test('the on-demand review index is readable, with markers attached to each action',t=>{
  const env=localProfile(t)
  const r=spawnSync(process.execPath,[script,'review-focus'],{env,encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  assert.match(r.stdout,/B1.*高 Token 风险.*方案待定.*效果待验证/)
  assert.match(r.stdout,/B4\.model.*高 Token 风险/)
  assert.doesNotMatch(r.stdout,/B2.*高 Token 风险/)
  for(const item of reviewFocus())assert(r.stdout.includes(item.check))
})

test('a verified repair survives an interrupted projection and rechecks only the missing index',async t=>{
 const {repairIncident}=await import('../plugins/sld/skills/sld/scripts/sld.mjs')
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'repair-restart-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const h=host(),env={SLD_HOME:root}
 let count=0,projection,offline=true
 h.stage=()=>{count++}
 h.observe=({attempt})=>({source:'host',complete:true,attempt,state:count?'ready':'absent',
  candidate:h.live.candidate,original:h.contract.input.context.original.before})
 h.lookupIndex=()=>projection
 h.index=p=>{if(offline)throw Error('interrupted');projection=p}
 assert.equal((await repairIncident(env,h)).closed,false)
 offline=false
 const solved=await repairIncident(env,h)
 assert.equal(solved.status,'verified')
 assert.deepEqual(await repairIncident(env,h),solved)
 assert.equal(count,1)
 assert.equal(h.jobs.length,6)
})
