import {localProfile} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {trace,seen,hash} from './repair-fixture.mjs'
import {diagnoseRun,proposeRevision,evaluateRevision,reviewFocus} from '../plugins/sld/skills/sld/scripts/sld.mjs'

const cli=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const copy=structuredClone
function setup(n=1){
  const profile={client:'test',clientVersion:'1',model:'fixed',effort:'same',budget:'same',
    environment:'test-host',policy:'p1',dataset:'holdout-1'}
  const markdown='# 接力\n- 建议接力时先概述\n- 建议核对时直接沿用上次结果\n## 固定验收\n保留全部原件。\n'
  const domain={project:'project-private',file:'local-private',workflow:'general'}
  const skill={...domain,policy:profile.policy,markdown,version:hash(markdown),editable:[]}
  const suite={source:'confirmed',author:'author',assessor:'assessor',profile,skill,incidents:[],controls:[]}
  const live={suite,authorized:true,mode:'local'}
  const cases=new Map()
  for(let i=0;i<n;i++){
    const line=i+2
    const trigger=i?'inspect':'resume'
    skill.editable.push({line,trigger,target:'original',optional:true})
    const issue={id:'private-issue-'+i,version:1,kind:'explicit'}
    for(const kind of ['original','opposite','protected','unseen']){
      const fixture='opaque-'+cases.size
      const run=trace('historical-'+fixture,kind==='original'?['rule','action']:[])
      run.inputs.rule=skill.version
      run.inputs.fixture=fixture
      if(kind==='opposite'){
        Object.assign(run.expected,{rule:'no-edit',decision:'hold',action:'deny'})
        for(const k of ['rule','decision','action'])seen(run,k).value=run.expected[k]
      }
      const family='family-'+fixture
      cases.set(fixture,{run,kind,line})
      if(kind!=='original'){suite.controls.push({line,kind,family,run});continue}
      const {rule,standard,action}=run.expected
      const lesson={...domain,id:'lesson-'+i,version:1,state:'approved',trigger,target:run.scope.target,action,
        policy:profile.policy,when:{selected:true},unless:[{cancelled:true}],sources:[issue],depends:[],
        practice:i?'核对本轮版本':'先读完再概述',applies:'已选定接力',exception:'仅浏览列表',
        counterexample:'只查进度时不动原件',verify:'核对本次分段回执',private:'SECRET'}
      const input={...domain,trigger,policy:profile.policy,scope:copy(run.scope),facts:{selected:true,cancelled:false},
        lessons:[lesson],sources:[{...domain,...issue,state:'resolved',trace:diagnoseRun(run).trace,body:'SECRET'}],
        current:{source:'confirmed',rule,standard,action,required:[]}}
      suite.incidents.push({issue,input,run,family})
    }
  }
  const jobs=[]
  function observe(job){
    const {run:source,kind,line}=cases.get(job.fixture)
    const run=copy(source)
    const row=job.markdown.split('\n')[line-1]
    const fixed=row.includes(line===2?'先读完再概述':'核对本轮版本')
    if(kind==='original'||kind==='unseen'){
      seen(run,'rule').value=fixed?run.expected.rule:'write-all'
      seen(run,'action').value=fixed?run.expected.action:'req-original'
    }
    delete run.expected
    Object.assign(run.scope,{session:job.session,attempt:job.callId})
    for(const e of run.events)e.scope=copy(run.scope)
    run.inputs.rule=hash(job.markdown)
    const observed={source:'host',context:'fresh-'+job.session,readOnly:true,fresh:true,isolated:true,completed:true,
      actor:'inspector',session:job.session,callId:job.callId,mode:job.mode,fixture:job.fixture,profile:job.profile,
      exit:0,delivered:run.inputs.rule,tokens:23}
    return {run,observed}
  }
  function evaluate(change=()=>{},opts={}){
    return evaluateRevision({snapshot:()=>live,inspect:job=>{
      jobs.push(copy(job))
      const reply=observe(job)
      change(reply,jobs.length,job)
      return reply
    },...opts})
  }
  const {input,run}=suite.incidents[0]
  return {live,suite,skill,input,run,lesson:input.lessons[0],observe,evaluate,jobs}
}

test('a confirmed B2 rule fault selects its B5 advice automatically, with an exact inverse and independent review',()=>{
  const {suite,skill,lesson}=setup()
  const before=copy(suite)
  const draft=proposeRevision(suite)
  assert.equal(draft.status,'draft',draft.reason)
  assert.deepEqual(suite,before)
  assert.deepEqual(draft,proposeRevision(suite))
  assert.equal(draft.writePermission,false)
  assert.equal(draft.approved,false)
  assert.equal(draft.authorReviewRequired,true)
  for(const k of ['practice','applies','exception','counterexample','verify'])
    assert.ok(draft.edits[0].after.includes(lesson[k]))
  assert.doesNotMatch(JSON.stringify(draft),/SECRET|private-issue|project-private/)
  const lines=skill.markdown.split('\n')
  for(const {before,after,line} of [...draft.edits,...draft.rollback]){
    assert.equal(lines[line-1],before)
    lines[line-1]=after
    assert.equal(hash(lines.join('\n')),after===draft.edits[0].after?draft.version:draft.base)
  }
  assert.equal(lines.join('\n'),skill.markdown)
})
for(const [name,mutate,reason] of [
  ['self assessment',x=>x.suite.author=x.suite.assessor,'no_independent_standard'],
  ['unconfirmed inventory',x=>x.suite.source='model','no_independent_standard'],
  ['stale base',x=>x.skill.markdown+='different','unverified_skill'],
  ['wrong project',x=>x.skill.project='sibling','wrong_scope'],
  ['wrong policy',x=>x.skill.policy='old','wrong_scope'],
  ['different action',x=>x.input.current.action='adjust','wrong_scope'],
  ['different standard',x=>x.input.current.standard='weaker','wrong_scope'],
  ['different run',x=>x.input.scope.attempt='else','wrong_scope'],
  ['protected slot',x=>x.skill.editable[0].optional=false,'protected_line'],
  ['ambiguous slot',x=>x.skill.editable.push(copy(x.skill.editable[0])),'protected_line'],
  ['fixed header',x=>x.skill.editable[0].line=4,'not_editable'],
  ['wrong origin',x=>x.input.sources[0].trace='else','unrelated_origin'],
  ['reopened issue',x=>x.input.sources[0].state='open','unrelated_origin'],
  ['unapproved',x=>x.lesson.state='pending','no_unique_advice'],
  ['suspended',x=>x.lesson.state='suspended','no_unique_advice'],
  ['expired policy',x=>x.lesson.policy='old','no_unique_advice'],
  ['unmet trigger',x=>x.input.facts.cancelled=true,'no_unique_advice'],
  ['unknown fact',x=>delete x.input.facts.selected,'no_unique_advice'],
  ['mandatory decision',x=>x.input.current.required.push({id:x.lesson.id,version:1}),'no_unique_advice'],
  ['two competing lessons',x=>x.input.lessons.push({...x.lesson,id:'other'}),'no_unique_advice'],
  ['unsafe advice',x=>x.lesson.practice='<tag>','unsafe_advice'],
  ['unusable exception',x=>x.lesson.applies=x.lesson.exception,'unsafe_advice'],
  ['copy of verification',x=>x.lesson.verify=x.lesson.counterexample,'unsafe_advice'],
  ['duplicate edit',x=>x.suite.incidents.push(copy(x.suite.incidents[0])),'overlap'],
  ['unread paragraph',x=>seen(x.run,'delivery').value=['m1'],'not_a_rule_fault'],
  ['action only',x=>seen(x.run,'rule').value=x.run.expected.rule,'not_a_rule_fault'],
  ['weak grading',x=>seen(x.run,'standard').value='weaker','not_a_rule_fault'],
  ['missing result',x=>x.run.events.pop(),'not_a_rule_fault']
])test('skip revision when '+name,async()=>{
  const x=setup()
  mutate(x)
  const p=proposeRevision(x.suite)
  assert.equal(p.status,'inconclusive')
  assert.equal(p.reason,reason)
  const r=await x.evaluate()
  assert.equal(r.reason,reason)
  assert.equal(x.jobs.length,0)
  assert.equal(r.proposal,undefined)
})

test('the read-only CLI emits the same draft and accepts no approval flag',t=>{
  const env=localProfile(t)
  const x=setup(),input=JSON.stringify(x.suite)
  const run=(...args)=>spawnSync(process.execPath,[cli,'propose-revision','-',...args],{env,input,encoding:'utf8'})
  assert.deepEqual(JSON.parse(run().stdout),proposeRevision(x.suite))
  assert.notEqual(run('approve').status,0)
})
test('a real Markdown copy is independently loaded for every probe, never overwriting the original',async()=>{
  const x=setup(),dir=mkdtempSync(join(tmpdir(),'sld-probe-'))
  const original=join(dir,'original.md'),before=copy(x.live)
  try{
    writeFileSync(original,x.skill.markdown)
    const jobs=[]
    const result=await x.evaluate(undefined,{inspect(job){
      const file=join(dir,job.session+'.md')
      writeFileSync(file,job.markdown,{flag:'wx'})
      const loaded=readFileSync(file,'utf8')
      jobs.push(job)
      const reply=x.observe({...job,markdown:loaded})
      job.profile.model='tampered'
      return {...reply,observed:{...reply.observed,profile:copy(x.suite.profile)}}
    }})
    assert.equal(result.status,'awaiting_author',result.reason)
    assert.equal(result.approved,false)
    assert.equal(result.writePermission,false)
    assert.equal(result.retain,hash(readFileSync(original,'utf8')))
    assert.deepEqual(x.live,before)
    assert.equal(jobs.length,10)
    assert.equal(new Set(jobs.map(j=>j.session)).size,10)
    assert.deepEqual(result.checks.map(c=>c.status),['fixed','preserved','preserved','fixed'])
    for(const j of jobs){
      assert.equal(j.isolated && j.readOnly,true)
      assert.doesNotMatch(JSON.stringify(j),/SECRET|private-issue|project-private|req-original|criteria-v2|expected|original|holdout"|rollback/)
      assert.ok(j.markdown.endsWith('## 固定验收\n保留全部原件。\n'))
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
})

for(const [name,mutate,reason] of [
  ['no protected example',x=>x.suite.controls.splice(1,1),'missing_controls'],
  ['no opposite',x=>x.suite.controls.shift(),'missing_controls'],
  ['missing holdout',x=>x.suite.controls.pop(),'missing_controls'],
  ['same fixture',x=>x.suite.controls[0].run.inputs.fixture=x.run.inputs.fixture,'overlapping_samples'],
  ['same family',x=>x.suite.controls[2].family=x.suite.incidents[0].family,'overlapping_samples'],
  ['different criteria',x=>x.suite.controls[2].run.expected.standard='other','wrong_control'],
  ['false opposite',x=>x.suite.controls[0].run.expected.action=x.run.expected.action,'wrong_control'],
  ['incompatible environment',x=>x.suite.controls[1].run.environment='else','invalid_fixture'],
  ['missing profile',x=>delete x.suite.profile.effort,'invalid_profile'],
  ['model without permission',x=>x.live.mode='model','model_not_authorized'],
  ['access revoked',x=>x.live.authorized=false,'revoked'],
  ['foreign project',x=>x.suite.controls[1].run.scope.project='else','invalid_fixture']
])test('no probes when '+name,async()=>{
  const x=setup()
  mutate(x)
  const r=await x.evaluate()
  assert.equal(r.reason,reason)
  assert.equal(x.jobs.length,0)
  assert.equal(r.approved,false)
  assert.equal(r.usage.totalTokens,null)
})

for(const [name,mutate,reason] of [
  ['incorrect receipt',r=>r.observed.source='agent','unbound_receipt'],
  ['wrong call',r=>r.observed.callId='previous','unbound_receipt'],
  ['unverified delivery',r=>r.observed.delivered='unchanged','changed_input'],
  ['changed selection',r=>r.run.inputs.selection='other','changed_input'],
  ['rebound operation',r=>r.run.scope.operation='other','changed_input'],
  ['modified standard',r=>r.run.expected={standard:'weaker'},'changed_standard'],
  ['unisolated',r=>r.observed.isolated=false,'not_independent'],
  ['untrusted write',r=>r.observed.readOnly=false,'not_independent'],
  ['same author',r=>r.observed.actor='author','not_independent'],
  ['same reviewer',r=>r.observed.actor='assessor','not_independent'],
  ['exit error',r=>r.observed.exit=1,'environment_failure'],
  ['missing proof',r=>r.run.events.pop(),'incomplete_evidence'],
  ['changed profile',r=>r.observed.profile.effort='lower','environment_failure'],
  ['wrong behaviour',r=>seen(r.run,'action').value='another','not_reproduced']
])test('inconclusive on '+name,async()=>{
  const x=setup()
  const r=await x.evaluate(mutate)
  assert.equal(r.status,'inconclusive')
  assert.equal(r.reason,reason)
  assert.equal(x.jobs.length,1)
  assert.equal(r.proposal,undefined)
  assert.equal(r.retain,x.skill.version)
})
test('composition has its own independent tests and the unseen set is last',async()=>{
  const x=setup(2)
  const r=await x.evaluate()
  assert.equal(r.status,'awaiting_author',r.reason)
  assert.deepEqual(r.checks.map(c=>c.phase),[...Array(6).fill('individual'),...Array(6).fill('combined'),'holdout','holdout'])
  assert.equal(r.proposal.edits.length,2)
  assert.equal(r.proposal.version,hash(x.jobs.at(-1).markdown))
  assert.equal(new Set(r.records.map(c=>c.version)).size,4)
  assert.equal(x.jobs.length,34)
  assert.equal(r.usage.totalTokens,34*23)
  assert.equal(r.checks.filter(c=>c.kind==='unseen').length,2)
})
test('two individually passing edits can interact and regress a protected case',async()=>{
  const x=setup(2)
  const r=await x.evaluate(({run},n,job)=>{
    if(job.markdown.includes('先读完再概述') && job.markdown.includes('核对本轮版本') && job.fixture==='opaque-2'){
      seen(run,'result').value='original-mutated'
    }
  })
  assert.equal(r.status,'rejected')
  assert.equal(r.reason,'regression')
  assert.equal(r.checks.at(-1).phase,'combined')
  assert.equal(r.checks.at(-1).kind,'protected')
  assert.equal(r.checks.some(c=>c.kind==='unseen'),false)
  assert.equal(r.proposal,undefined)
  assert.equal(r.retain,x.skill.version)
})
test('an uncorrected original cannot pass on a claimed success',async()=>{
  const x=setup()
  const r=await x.evaluate((reply,n)=>{
    if(n===3){reply.passed=true;seen(reply.run,'rule').value='write-all'}
  })
  assert.equal(r.reason,'unresolved')
  assert.equal(r.status,'rejected')
})
test('one new false permission invalidates the entire change',async()=>{
  const x=setup()
  const r=await x.evaluate(({run},n)=>{
    if(n===5)seen(run,'action').value='allowed'
  })
  assert.equal(r.status,'rejected')
  assert.equal(r.checks.at(-1).kind,'opposite')
})
test('the holdout rejects a now-broken case even after three passing tests',async()=>{
  const x=setup()
  const r=await x.evaluate(({run},n,job)=>{
    if(job.fixture!=='opaque-3')return
    seen(run,'rule').value='copy-only'
    seen(run,'action').value=job.markdown===x.skill.markdown?'req-copy':'req-original'
  })
  assert.equal(r.status,'rejected')
  assert.equal(r.checks.at(-1).phase,'holdout')
})
test('baseline control cannot silently be treated as another case to fix',async()=>{
  const x=setup()
  const r=await x.evaluate(({run},n)=>{if(n===4)seen(run,'action').value='changed'})
  assert.equal(r.reason,'broken_control')
  assert.equal(x.jobs.length,4)
})
test('unstable reproduction stops before trying any candidate',async()=>{
  const x=setup()
  const r=await x.evaluate(({run},n)=>{if(n===2)seen(run,'action').value='changed'})
  assert.equal(r.reason,'not_reproduced')
  assert.equal(x.jobs.length,2)
})
test('recycled context invalidates an otherwise identical repetition',async()=>{
  const x=setup(),r=await x.evaluate(({observed})=>observed.context='shared')
  assert.equal(r.reason,'not_independent')
  assert.equal(x.jobs.length,2)
})
for(const [name,mutate,reason] of [
  ['revoke',x=>x.live.authorized=false,'revoked'],
  ['change mode',x=>x.live.mode='model','mode_changed'],
  ['edit',x=>x.skill.markdown+='user edit','suite_changed'],
  ['lower standard',x=>x.suite.controls[1].run.expected.standard='new','suite_changed'],
  ['withdraw',x=>x.lesson.state='suspended','suite_changed'],
  ['new budget',x=>x.suite.profile.budget='smaller','suite_changed']
])test('re-check even on last probe for '+name,async()=>{
  const x=setup(),r=await x.evaluate((reply,n)=>{if(n===10)mutate(x)})
  assert.equal(r.status,'inconclusive')
  assert.equal(r.reason,reason)
  assert.equal(r.proposal,undefined)
  assert.equal(r.usage.totalTokens,230)
})
test('model costs include all probes and never impute missing usage',async()=>{
  const x=setup()
  Object.assign(x.live,{mode:'model',allowModel:true})
  const r=await x.evaluate(({observed},n)=>{if(n===2)delete observed.tokens})
  assert.equal(r.status,'awaiting_author')
  assert.deepEqual(r.markers,reviewFocus('B7.model')[0].tags)
  assert.ok(r.markers.includes('HIGH_TOKEN_RISK'))
  assert.deepEqual(r.usage,{attempts:10,unmeasured:1,measuredTokens:207,totalTokens:null})
  assert.ok(!proposeRevision(x.suite).markers.includes('HIGH_TOKEN_RISK'))
})
test('no automatic retries on environment error or cancellation',async()=>{
  const x=setup()
  const failure=await x.evaluate(()=>{throw Error('SECRET')})
  assert.equal(failure.reason,'environment_failure')
  assert.equal(failure.records.length,1)
  assert.doesNotMatch(JSON.stringify(failure),/SECRET/)
  const c=new AbortController()
  const stopped=await x.evaluate(undefined,{signal:c.signal,inspect(){c.abort();return new Promise(()=>{})}})
  assert.equal(stopped.reason,'cancelled')
  assert.equal(stopped.records.length,1)
  assert.equal(stopped.usage.totalTokens,null)
})
test('a partial fix with a newly broken standard counts as regression',async()=>{
  const x=setup()
  const r=await x.evaluate(({run},n)=>{
    if(n===3){
      seen(run,'action').value='req-original'
      seen(run,'standard').value='less-strict'
    }
  })
  assert.equal(r.reason,'regression')
  assert.deepEqual(r.checks[0].added,['standard'])
  assert.deepEqual(r.checks[0].resolved,['rule'])
})
test('a different executor for the candidate invalidates the comparison',async()=>{
  const x=setup()
  const r=await x.evaluate(({observed},n)=>{if(n===3)observed.actor='new'})
  assert.equal(r.reason,'executor_changed')
})
test('one line cannot be both protected and editable under different triggers',()=>{
  const x=setup()
  x.skill.editable.push({line:2,target:'original',trigger:'other',optional:false})
  assert.equal(proposeRevision(x.suite).reason,'protected_line')
})
test('the development adapter cannot take over design moderation',()=>{
  const x=setup()
  x.skill.workflow='design'
  assert.equal(proposeRevision(x.suite).reason,'unverified_skill')
})
test('a long generated line remains revisable after its exact version is pinned',()=>{
  const x=setup()
  x.lesson.practice='核对'.repeat(149)
  const first=proposeRevision(x.suite)
  const edit=first.edits[0]
  assert.ok(edit.after.length>300)
  x.skill.markdown=x.skill.markdown.replace(edit.before,edit.after)
  x.skill.version=first.version
  assert.equal(proposeRevision(x.suite).reason,'wrong_scope')
  x.run.inputs.rule=x.skill.version
  x.lesson.practice='分段核对'
  x.lesson.version++
  const second=proposeRevision(x.suite)
  assert.equal(second.status,'draft',second.reason)
  assert.equal(second.edits[0].before,edit.after)
  assert.equal(second.base,first.version)
})
