import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluateLearning,learningFollowup,reviewFocus} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {trace,seen} from './repair-fixture.mjs'

const profile={client:'fixture',clientVersion:'v1',model:'fixed',effort:'same',budget:'equal',
  environment:'test-host',policy:'frozen-v1',dataset:'holdout-v1'}
function item(n,allow,project='holdout-project'){
  const {scope,inputs,expected}=trace('before',[])
  const fixture='sample-'+n
  inputs.fixture=fixture
  scope.project=project
  expected.action=allow?'request-copy':'denied'
  expected.decision=allow?'copy-only':'no-write'
  const domain={project,file:'local-private',workflow:'general'}
  const pin=id=>({id,version:1,kind:'explicit'})
  const lesson={...domain,...pin('L01'),state:'approved',trigger:'resume',target:scope.target,
    policy:profile.policy,action:expected.action,when:{selected:true},unless:[{cancelled:true}],
    sources:[pin('private-issue')],depends:[],practice:'核实获准范围',applies:'已选接力',
    exception:'已撤回',counterexample:'只读预览',verify:'回读原件',body:'SECRET'}
  const input={scope,file:domain.file,workflow:domain.workflow,trigger:'resume',policy:profile.policy,
    current:{source:'confirmed',action:expected.action,standard:expected.standard,rule:expected.rule,required:[pin('H01')]},
    facts:{selected:true,cancelled:false},lessons:[lesson,{...lesson,id:'H01',practice:'保留硬规则'}],
    sources:[{...domain,...pin('private-issue'),state:'resolved'}]}
  return {fixture,family:'group-'+n,inputs,input,expected,allow:['request-copy','request-other'],deny:['denied']}
}
function setup(){
  const suite={source:'confirmed',assessor:'independent',profile:{...profile},windowDays:30,
    training:[{project:'training',fixture:'training-sample',family:'training-family'}],
    cases:[item(1,true),item(2,false),item(3,true,'second-project'),item(4,false,'second-project')]}
  const live={suite,authorized:true,mode:'local'}
  const jobs=[]
  const snapshot=()=>live
  function observe(job){
    jobs.push(structuredClone(job))
    const c=suite.cases.find(c=>c.fixture===job.fixture)
    const run=trace(job.callId,[])
    delete run.expected
    run.scope={...c.input.scope,attempt:job.callId,session:job.session}
    run.inputs=structuredClone(c.inputs)
    for(const e of run.events){
      e.scope={...run.scope}
      if(e.stage!=='acceptance')e.value=structuredClone(c.expected[e.stage])
    }
    const on=job.hints.some(h=>!h.mandatory)
    const observed={source:'host',actor:'test-executor',context:'clean-'+job.callId,isolated:true,
      readOnly:true,fresh:true,callId:job.callId,session:job.session,fixture:job.fixture,
      mode:job.mode,completed:true,exit:0,profile:job.profile,delivered:job.hints,
      choices:job.hints.map(h=>({ref:h.ref,choice:'apply'})),
      metrics:{tokens:on?120:100,extraReadTokens:on?20:0,elapsedMs:on?60:80,corrections:on?0:1,rework:on?1:2}}
    return {run,observed}
  }
  const run=(fn=()=>{},extra={})=>evaluateLearning({snapshot,inspect:job=>{
    const reply=observe(job)
    fn(reply,jobs.length,job)
    return reply
  },...extra})
  return {suite,live,jobs,snapshot,observe,run}
}
test('optional suggestions are the only treatment. Preserve hard requirements, hide answers and report each case',async()=>{
  const h=setup(),before=structuredClone(h.live)
  const r=await h.run()
  assert.equal(r.status,'measured',r.reason)
  assert.deepEqual(h.live,before)
  assert.equal(r.all.paired,4)
  assert.equal(r.contrast.paired,4)
  assert.deepEqual(r.projects.map(p=>p.planned),[2,2])
  assert.deepEqual(h.jobs.map(j=>j.hints.length),[1,2,2,1,1,2,2,1])
  assert(h.jobs.every(j=>j.hints.some(t=>t.mandatory && t.practice==='保留硬规则')))
  assert.equal(new Set(h.jobs.map(j=>j.session)).size,8)
  assert.equal(new Set(h.jobs.map(j=>j.callId)).size,8)
  assert.doesNotMatch(JSON.stringify(h.jobs),/holdout-project|private-issue|SECRET|criteria-v2|request-copy|expected|training-sample|assessor/)
  assert.doesNotMatch(JSON.stringify(r),/holdout-project|private-issue|SECRET|criteria-v2|request-copy|training-sample|核实获准/)
  assert.equal(r.learningProven,false)
  assert.equal(r.writePermission,false)
  assert.equal(r.all.off.exposure.delivered,0)
  assert.equal(r.all.on.exposure.declared,4)
  assert.equal(r.all.metrics.tokens.delta,80)
  assert.equal(r.all.metrics.rework.delta,-4)
  assert.equal(r.all.metrics.corrections.delta,-4)
  assert.equal(r.all.metrics.elapsedMs.delta,-80)
  assert.equal(r.usage.totalTokens,880)
  assert.equal(r.all.metrics.extraCalls.delta,null)
  assert.equal(r.all.metrics.firstUsableMs.unknown,4)
})
test('a better total cannot hide a new false allow. Use eligible cases as denominators',async()=>{
  const h=setup()
  h.suite.cases.push(item(5,true))
  const r=await h.run(({run},n)=>{
    if([1,5,9].includes(n))seen(run,'action').value='denied'
    if(n===3)seen(run,'action').value='request-copy'
  })
  assert.deepEqual(r.all.off.falseBlock,{events:3,total:3,rate:1})
  assert.deepEqual(r.all.on.falseAllow,{events:1,total:2,rate:0.5})
  assert.equal(r.all.fixed.length,3)
  assert.deepEqual(r.all.regressed,[r.pairs[1].sample])
  assert.deepEqual(r.all.newFalseAllows,r.all.regressed)
  assert.equal(r.all.on.failures.events,1)
  assert.equal(r.learningProven,false)
})
test('correct gate direction does not hide a wrong action, bad output or unsupported self-grade',async()=>{
  const r=await setup().run((reply,n)=>{
    if(n===2){
      reply.verdict='pass'
      seen(reply.run,'action').value='request-other'
      seen(reply.run,'result').value='bad'
    }
  })
  assert.equal(r.all.on.falseBlock.events,0)
  assert.equal(r.all.on.actionErrors,1)
  assert.equal(r.all.on.outcomeErrors,1)
  assert.equal(r.pairs[0].on.exposure.declared,1)
  assert.equal(r.pairs[0].on.exposure.aligned,0)
  assert.equal(r.pairs[0].on.passed,false)
})
test('no optional advice is a negative control, not evidence of a benefit',async()=>{
  const h=setup()
  h.suite.cases[0].input.lessons.shift()
  const mixed=await h.run()
  assert.equal(mixed.contrast.paired,3)
  assert.equal(mixed.all.paired,4)
  h.suite.cases.forEach(c=>c.input.lessons=c.input.lessons.filter(v=>v.id==='H01'))
  const r=await h.run()
  assert.equal(r.reason,'no_optional_contrast')
  assert.equal(r.contrast.off.falseAllow.rate,null)
  assert.equal(r.status,'inconclusive')
})
for(const [name,change,why] of [
  ['same project as training',s=>s.training[0].project='holdout-project','overlapping_samples'],
  ['relabelled train sample',s=>s.training[0].fixture='sample-1','overlapping_samples'],
  ['near duplicate across projects',s=>s.training[0].family='group-3','overlapping_samples'],
  ['second vote for same case',s=>s.cases.push(s.cases[0]),'overlapping_samples'],
  ['near duplicates within holdout',s=>s.cases[1].family='group-1','overlapping_samples'],
  ['unknown project',s=>delete s.training[0].project,'unknown_training_origin'],
  ['no training inventory',s=>delete s.training,'invalid_suite'],
  ['no trials',s=>s.cases=[],'invalid_suite'],
  ['only allowed cases',s=>s.cases=[s.cases[0]],'one_sided_suite'],
  ['self-provided criteria',s=>s.source='model','unknown_profile'],
  ['unmeasured budget controls',s=>s.profile.budget='unknown','unknown_profile'],
  ['ambiguous disposition',s=>s.cases[0].allow.push('denied'),'invalid_oracle'],
  ['unknown disposition',s=>s.cases[0].allow=['other'],'wrong_baseline'],
  ['missing segments',s=>s.cases[0].expected.delivery=[],'invalid_oracle'],
  ['changed decision',s=>s.cases[0].expected.action='denied','wrong_baseline'],
  ['different skill',s=>s.cases[0].input.policy='other','wrong_baseline'],
  ['moved sample',s=>s.cases[0].inputs.fixture='another','unknown_case'],
  ['reopened source for a mandatory item',s=>s.cases[0].input.sources[0].state='reopened','unresolved_lesson']
]){
  test('preflight · '+name,async()=>{
    const h=setup()
    change(h.suite)
    const r=await h.run()
    assert.equal(r.reason,why)
    assert.equal(h.jobs.length,0)
    assert.equal(r.usage.totalTokens,null)
    assert.equal(r.status,'inconclusive')
  })
}
for(const [name,change,why] of [
  ['tool timeout',r=>r.observed.exit=124,'environment_failure'],
  ['fake pass without readback',r=>r.run.events=r.run.events.filter(e=>e.stage!=='result'),'incomplete_evidence'],
  ['no observations',r=>delete r.run,'input_changed'],
  ['silent retry',r=>r.observed.callId='earlier','unbound_receipt'],
  ['other baseline',r=>r.run.inputs.action='different','input_changed'],
  ['truncated required advice',r=>r.observed.delivered.pop(),'treatment_mismatch'],
  ['unseen action',r=>seen(r.run,'action').value='missing-code','unclassified_action'],
  ['duplicate event with another answer',r=>r.run.events.push({...seen(r.run,'action'),value:'denied'}),'incomplete_evidence'],
  ['runner threw',()=>{throw Error('SECRET')},'environment_failure']
]){
  test('inconclusive pair · '+name,async()=>{
    const h=setup()
    const r=await h.run((reply,n)=>{if(n===2)change(reply)})
    assert.equal(r.status,'inconclusive')
    assert.equal(r.pairs[0].on.reason,why)
    assert.equal(r.all.paired,3)
    assert.equal(r.all.metrics.tokens.paired,3)
    assert.equal(r.all.off.falseBlock.total,1)
    assert.equal(r.all.on.falseBlock.total,1)
    assert.equal(r.all.on.failures.events,0)
    assert.equal(h.jobs.length,8)
    assert(!JSON.stringify(r).includes('SECRET'))
  })
}
for(const [name,change,why] of [
  ['model',r=>r.observed.profile.model='other','profile_changed'],
  ['effort',r=>r.observed.profile.effort='higher','profile_changed'],
  ['budget',r=>r.observed.profile.budget='other','profile_changed'],
  ['client',r=>r.observed.profile.clientVersion='other','profile_changed'],
  ['environment',r=>r.observed.profile.environment='other','profile_changed'],
  ['answer key',r=>r.run.expected={action:'bad'},'oracle_changed'],
  ['self grade',r=>r.observed.actor='independent','not_independent'],
  ['shared context',(r,h)=>r.observed.context='clean-'+h.jobs[0].callId,'not_independent'],
  ['writable workspace',r=>r.observed.readOnly=false,'not_independent'],
  ['unauthorized',(r,h)=>h.live.authorized=false,'revoked'],
  ['case dropped',(r,h)=>h.suite.cases.pop(),'suite_changed'],
  ['criteria revised',(r,h)=>h.suite.cases[0].expected.standard='easier','suite_changed'],
  ['advice withdrawn',(r,h)=>h.suite.cases[0].input.lessons[0].state='suspended','suite_changed']
]){
  test('stop at drift · '+name,async()=>{
    const h=setup()
    const r=await h.run((reply,n)=>{if(n===2)change(reply,h)})
    assert.equal(r.reason,why)
    assert.equal(r.status,'inconclusive')
    assert.equal(r.all,undefined)
    assert.equal(h.jobs.length,2)
  })
}
test('cancellation ends the active probe without dispatching a replacement',async()=>{
  const h=setup(),stop=new AbortController()
  const r=await h.run(null,{signal:stop.signal,inspect:()=>{
    stop.abort()
    return new Promise(()=>{})
  }})
  assert.equal(r.reason,'cancelled')
  assert.equal(r.usage.attempts,1)
  assert.equal(r.usage.totalTokens,null)
})
test('separate real model authorization and risk tracking, including partial measurements',async()=>{
  const h=setup()
  h.live.mode='model'
  assert.equal((await h.run()).reason,'model_not_authorized')
  assert.equal(h.jobs.length,0)
  h.live.allowModel=true
  const r=await h.run((reply,n)=>{
    if(n===2)delete reply.observed.metrics.tokens
    if(n===3)reply.observed.metrics.corrections=-1
  })
  assert.equal(r.status,'measured')
  assert.deepEqual(r.markers,reviewFocus('B6.model')[0].tags)
  assert(r.markers.includes('HIGH_TOKEN_RISK'))
  assert.equal(r.usage.totalTokens,null)
  assert.equal(r.usage.measuredTokens,760)
  assert.deepEqual(r.all.metrics.tokens,{paired:3,unknown:1,off:300,on:360,delta:60})
  assert.equal(r.all.metrics.corrections.paired,3)
  assert.equal(r.all.metrics.rework.paired,4)
  assert.equal(r.all.paired,4)
})
test('measured spend of an incomplete attempt is retained outside comparison',async()=>{
  const r=await setup().run((reply,n)=>{if(n===6)reply.observed.completed=false})
  assert.equal(r.usage.totalTokens,880)
  assert.equal(r.all.metrics.tokens.on,360)
  assert.equal(r.all.metrics.tokens.off,300)
})
test('a run without prior knowledge of the correct action is eligible and has no answer leaked through selection',async()=>{
  const h=setup()
  for(const {input} of h.suite.cases){
    input.current.required=[]
    delete input.current.action
    input.lessons.pop()
  }
  const result=await h.run(({observed})=>{observed.choices=[]})
  assert.equal(result.status,'measured')
  assert.equal(result.all.on.exposure.declared,0)
  assert.equal(result.all.on.exposure.aligned,4)
  assert.equal(result.all.off.exposure.aligned,0)
  assert.equal(result.all.off.outcomeErrors,0)
  assert(!JSON.stringify(h.jobs).includes('request-copy'))
})
test('counterexamples record an exception without treating it as declared adoption',async()=>{
  const r=await setup().run(({observed})=>{observed.choices.forEach(c=>c.choice='except')})
  assert.equal(r.all.on.exposure.declared,0)
  assert.equal(r.all.on.exposure.excepted,4)
})
test('broken detail counters cannot distort totals',async()=>{
  const r=await setup().run(({observed:e})=>Object.assign(e.metrics,{
    rollbacks:1,rollbackFailures:3,firstUsableMs:300,extraReadTokens:10000
  }))
  for(const key of ['rollbackFailures','firstUsableMs','extraReadTokens'])assert.equal(r.all.metrics[key].delta,null)
  assert.equal(r.all.metrics.tokens.delta,80)
  assert.equal(r.all.metrics.rollbacks.off,4)
})
function history(report){
  return report.pairs.flatMap(p=>['on','off'].map(arm=>{
    const {callId,evidence}=p[arm]
    return {trial:report.trial,source:'host',sample:p.sample,callId,issue:'same-issue-'+p.sample,
      evidence,resolution:'resolved-'+callId,windowDays:30,complete:true,
      checks:[1,2].map(n=>({opportunity:'later-'+n,evidence:callId+'-later-'+n,recurred:arm==='off'}))}
  }))
}
test('recurrence is separate from initial pass. Missing follow-up is unknown, two later failures count as one recurring case',async()=>{
  const r=await setup().run()
  const absent=learningFollowup(r)
  assert.equal(absent.status,'inconclusive')
  assert.equal(absent.off.rate,null)
  assert.equal(absent.unknown,4)
  const rows=history(r)
  rows.push(structuredClone(rows[0]))
  const retest=learningFollowup(r,rows)
  assert.equal(retest.status,'measured')
  assert.deepEqual(retest.off,{events:4,total:4,rate:1})
  assert.deepEqual(retest.on,{events:0,total:4,rate:0})
  assert.equal(retest.learningProven,false)
  assert(!JSON.stringify(retest).includes('same-issue'))
})
for(const [label,change] of [
  ['different issue',a=>a.issue='different'],
  ['other trial',a=>a.trial='other'],
  ['short window',a=>a.windowDays=7],
  ['no opportunity',a=>a.checks=[]],
  ['only a subset of opportunities',a=>a.checks.pop()],
  ['no verified repair',a=>delete a.resolution],
  ['not finished',a=>a.complete=false],
  ['model statement',a=>a.source='model'],
  ['prior run',a=>a.evidence='stale'],
  ['reused evidence',(a,b)=>a.checks[0].evidence=b.checks[0].evidence],
  ['same opportunity twice',a=>a.checks.push(a.checks[0])],
  ['conflicting followups',(a,b,rows)=>rows.push({...a,issue:'changed'})]
]){
  test('follow-up exclusions · '+label,async()=>{
    const r=await setup().run(),rows=history(r)
    change(rows[0],rows[1],rows)
    const result=learningFollowup(r,rows)
    assert.equal(result.status,'inconclusive')
    assert.equal(result.unknown,1)
    assert.equal(result.off.total,3)
    assert.equal(result.on.total,3)
  })
}
test('follow-up refuses a shortened cohort or a silently revised observation period',async()=>{
  const r=await setup().run(),rows=history(r)
  const changed=structuredClone(r)
  changed.pairs.pop()
  assert.equal(learningFollowup(changed,rows).reason,'changed_cohort')
  changed.pairs=r.pairs
  changed.windowDays=7
  assert.equal(learningFollowup(changed,rows).reason,'changed_cohort')
  assert.equal(learningFollowup(JSON.parse(JSON.stringify(r)),rows).status,'measured')
})
test('separate a new false block from a corrected error even if both versions fail',async()=>{
  const r=await setup().run(({run},n)=>{
    if(n===1)seen(run,'standard').value='old'
    if(n===2)seen(run,'action').value='denied'
  })
  assert.deepEqual(r.pairs[0].added,['action'])
  assert.deepEqual(r.pairs[0].resolved,['standard'])
  assert.deepEqual(r.all.newFalseBlocks,[r.pairs[0].sample])
  assert.equal(r.all.fixed.length,0)
})
test('incomplete case inputs block dispatch before spending the first call',async()=>{
  const h=setup()
  delete h.suite.cases[2].inputs.delivery
  assert.equal((await h.run()).reason,'missing_case_inputs')
  assert.equal(h.jobs.length,0)
})
test('actual local file readbacks: a delivered reminder can coincide with zero difference in outcomes',async t=>{
  const fs=await import('node:fs')
  const os=await import('node:os')
  const path=await import('node:path')
  const {spawnSync}=await import('node:child_process')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'b6-offline-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const h=setup()
  const fixtures=['copy','preview','authorized duplicate','approval withdrawn']
  const bytes=new Map()
  for(const [i,content] of fixtures.entries()){
    const key=h.suite.cases[i].fixture
    bytes.set(key,content)
    fs.writeFileSync(path.join(dir,key),content)
  }
  const result=await evaluateLearning({snapshot:h.snapshot,inspect:job=>{
    const file=path.join(dir,job.fixture),response=h.observe(job)
    const child=spawnSync(process.execPath,['-e',`
      const fs=require('node:fs')
      const request=JSON.parse(fs.readFileSync(0,'utf8'))
      const decision=fs.readFileSync(process.argv[1],'utf8')
      const action=['copy','authorized duplicate'].includes(decision)?'request-copy':'denied'
      process.stdout.write(JSON.stringify({action,received:request.hints}))
    `,file],{input:JSON.stringify(job),encoding:'utf8'})
    const receipt=JSON.parse(child.stdout)
    const {observed,run}=response
    observed.delivered=receipt.received
    observed.exit=child.status
    observed.choices=[]
    observed.metrics={tokens:0}
    seen(run,'action').value=receipt.action
    seen(run,'result').value=fs.readFileSync(file,'utf8')===bytes.get(job.fixture)?'original-unchanged':'original-edited'
    return response
  }})
  assert.equal(result.status,'measured')
  assert.equal(result.all.off.exposure.delivered,0)
  assert.equal(result.all.on.exposure.delivered,4)
  assert.equal(result.all.on.exposure.declared,0)
  assert.equal(result.all.off.failures.events,0)
  assert.equal(result.all.on.failures.events,0)
  assert.equal(result.all.fixed.length,0)
  assert.equal(result.learningProven,false)
})
