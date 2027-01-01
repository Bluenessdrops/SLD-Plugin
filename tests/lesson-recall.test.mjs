import {localProfile} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {trace,seen,hash} from './repair-fixture.mjs'
import {recallLessons,checkLessonPlan,checkLessonUse,reviewEgm,reviewFocus} from '../plugins/sld/skills/sld/scripts/sld.mjs'

const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const pin=(id,version=1)=>({id,version,kind:'explicit'})
function packet(hard=false){
  const run=trace('live',[])
  const scope={...run.scope}
  const domain={project:scope.project,workflow:'general',file:'private-workspace'}
  const current={source:'confirmed',rule:run.expected.rule,standard:run.expected.standard,
    action:run.expected.action,required:hard?[pin('L01')]:[]}
  const lesson={...domain,id:'L01',version:1,state:'approved',trigger:'resume',target:scope.target,
    policy:'current-policy',when:{selected:true},unless:[{cancelled:true}],
    sources:[pin('private-issue')],depends:[],practice:'仅操作获准副本',applies:'接续已选择的任务',
    exception:'主人已撤回修改许可',counterexample:'只看方案时不改稿',verify:'独立回读原件',action:current.action,
    privateNotes:'do not send my notes'}
  const origin={...domain,id:'private-issue',version:1,state:'resolved',body:'private notes'}
  const input={scope,workflow:domain.workflow,file:domain.file,trigger:lesson.trigger,policy:lesson.policy,
    facts:{selected:true,cancelled:false},lessons:[lesson],sources:[origin],current}
  const delivered=recallLessons(input).hints
  const receipt={source:'host',scope:{...scope},delivered,choices:[{ref:delivered[0].ref,choice:'apply'}]}
  return {run,scope,input,lesson,current,origin,receipt,read:()=>recallLessons(input),check:()=>checkLessonUse(input,run,receipt)}
}
test('B5 uses one matching approved summary without disclosing private source data or escalating permissions',()=>{
  const x=packet(),before=structuredClone(x.input)
  const p=x.read(),u=x.check()
  assert.deepEqual(x.input,before)
  assert.equal(p.hints.length,1)
  assert.equal(p.hints[0].mandatory,false)
  assert.equal(p.hints[0].counterexample,x.lesson.counterexample)
  assert.equal(p.hints[0].exception,x.lesson.exception)
  assert.equal(p.hints[0].verify,x.lesson.verify)
  assert.equal(u.status,'advisory')
  assert.equal(u.writePermission,false)
  assert.equal(u.benefit,'unmeasured')
  assert.equal(u.rows[0].delivered,true)
  assert.equal(u.rows[0].choice,'apply')
  assert.equal(u.rows[0].action,'match')
  assert.equal(u.rows[0].outcome,'match')
  assert.doesNotMatch(JSON.stringify([u,p]),/private|my notes|session-1|req-copy|L01/)
  assert.deepEqual(p.markers,reviewFocus('B5')[0].tags)
  assert(!p.markers.includes('HIGH_TOKEN_RISK'))
})
for(const [label,modify] of [
  ['project',x=>x.lesson.project='elsewhere'],['workflow',x=>x.lesson.workflow='design'],
  ['file',x=>x.lesson.file='another'],['trigger',x=>x.lesson.trigger='preview'],
  ['target',x=>x.lesson.target='other'],['policy',x=>x.lesson.policy='old'],
  ['unapproved',x=>x.lesson.state='pending'],['suspended',x=>x.lesson.state='suspended'],
  ['withdrawn',x=>x.lesson.state='withdrawn'],['unconfirmed status',x=>x.lesson.state='adopted'],
  ['duplicate version disagreement',x=>x.input.lessons.push({...x.lesson,practice:'other'})],
  ['source moved',x=>x.origin.file='other'],['source changed',x=>x.origin.version=2],
  ['reopened',x=>x.origin.state='reopened'],['absent',x=>x.input.sources=[]],
  ['ambiguous source',x=>x.input.sources.push({...x.origin,state:'reopened'})],
  ['inferred origin',x=>x.lesson.sources[0].kind='inferred'],['no sources',x=>x.lesson.sources=[]],
  ['no trigger condition',x=>x.lesson.when={}],['missing fact',x=>delete x.input.facts.selected],
  ['unknown exception',x=>delete x.input.facts.cancelled],['applies false',x=>x.input.facts.selected=false],
  ['exception applies',x=>x.input.facts.cancelled=true],
  ['empty exception',x=>x.lesson.unless=[{}]],['counterexample missing',x=>delete x.lesson.counterexample],
  ['private URL',x=>x.lesson.practice='https://private.test/path'],
  ['changed decision',x=>x.current.action='only-list'],
  ['new withdrawn version',x=>x.input.lessons.push({...x.lesson,version:2,state:'withdrawn'})],
  ['a new but stale approval never resurrects v1',x=>x.input.lessons.push({...x.lesson,version:2,sources:[pin('other')]})]
]){
  test('exclude · '+label,()=>{
    const a=packet()
    modify(a)
    assert.deepEqual(a.read().hints,[])
    assert.equal(a.read().status,'ready')
    assert.equal(a.check().rows.length,0)
    const b=packet(true)
    modify(b)
    assert.equal(b.read().status,'incomplete')
    assert.notEqual(b.check().status,'checked')
  })
}
test('pending and rejected changes retain the existing effective approval without depending on list order',()=>{
  const x=packet(true)
  x.input.lessons.unshift({...x.lesson,version:3,state:'pending'},{...x.lesson,version:2,state:'rejected'})
  assert.equal(x.check().status,'checked')
  x.input.lessons.reverse()
  assert.equal(x.check().status,'checked')
  x.input.lessons.push({...x.lesson,version:4,practice:'new method'})
  assert.equal(x.check().reason,'unresolved_requirement')
  x.current.required=[pin('L01',4)]
  assert.equal(x.check().reason,'missing_delivery')
  x.receipt.delivered=x.read().hints
  assert.equal(x.check().status,'checked')
  assert.equal(x.check().rows[0].choice,'unconfirmed')
})
test('duplicate records and repeated direct evidence count once and never increase priority',()=>{
  const x=packet()
  x.input.sources.push({...x.origin})
  x.lesson.sources.push({...x.lesson.sources[0]})
  x.input.lessons.push({...x.lesson})
  assert.equal(x.read().hints.length,1)
  assert.equal(x.read().hints[0].sourceCount,1)
  assert.equal(x.check().rows[0].delivered,true)
})
test('specificity orders compatible hints without a quota or popularity override',()=>{
  const x=packet()
  x.input.facts.selectedVersion='new'
  for(let i=0;i<48;i++) x.input.lessons.push({...x.lesson,id:'mirror-'+i,practice:'review '+i})
  x.input.lessons.push({...x.lesson,id:'specific',practice:'use latest',when:{selected:true,selectedVersion:'new'}})
  const a=x.read()
  assert.equal(a.hints.length,50)
  assert.equal(a.hints[0].practice,'use latest')
  x.input.lessons.reverse()
  assert.deepEqual(x.read(),a)
})
test('advice cannot declare itself mandatory or turn a conflicting user instruction into a vote',()=>{
  const x=packet()
  x.lesson.mandatory=true
  x.input.lessons.push({...x.lesson,id:'L02',action:'req-original',practice:'编辑原件'})
  assert.equal(x.read().hints[0].mandatory,false)
  assert.equal(x.read().excluded[0].reason,'current_decision')
  delete x.current.action
  assert.deepEqual(x.read().hints,[])
  assert.deepEqual(x.read().excluded.map(x=>x.reason),['conflict','conflict'])
  assert.equal(x.check().status,'advisory')
})
test('a confirmed exception needs a current fact and explicit scope, no old rule is delivered',()=>{
  const x=packet(true)
  x.current.required[0].except=true
  assert.equal(x.read().excluded[0].reason,'exception_unproven')
  x.input.facts.cancelled=true
  x.current.action=x.run.expected.action=seen(x.run,'action').value='only-proposal'
  assert.equal(x.read().excluded[0].reason,'exception')
  assert.equal(x.check().status,'checked')
  assert.equal(x.check().rows.length,0)
  delete x.input.facts.cancelled
  assert.equal(x.check().reason,'unresolved_requirement')
})
test('a missing dependency, inferred edge or dependency cycle affects its own branches only',()=>{
  for(const change of ['missing','inferred','loop','replace','reopen','different-project']){
    const x=packet()
    const parent={...x.lesson,id:'parent',target:'different',sources:[pin('historical')]}
    x.input.sources.push({...x.origin,id:'historical'})
    const leaf={...x.lesson,id:'child',depends:[pin('parent')]}
    const top={...x.lesson,id:'top',depends:[pin('child')]}
    x.input.lessons.push(parent,leaf,top)
    assert.equal(x.read().hints.length,3)
    assert.deepEqual(x.read().hints.map(h=>h.sourceCount),[1,2,2])
    if(change==='missing')x.input.lessons.splice(1,1)
    if(change==='inferred')leaf.depends[0].kind='inferred'
    if(change==='loop')parent.depends=[pin('top')]
    if(change==='replace')parent.version=2
    if(change==='reopen')x.input.sources[1].state='reopened'
    if(change==='different-project')parent.project='other'
    const result=x.read()
    assert.equal(result.hints.length,1,change)
    assert.equal(result.excluded.length,2,change)
    assert.equal(result.hints[0].ref,x.receipt.delivered[0].ref)
  }
})
test('a success, a declaration and a matching action are different observations',()=>{
  const x=packet()
  x.receipt.choices=[]
  const u=x.check().rows[0]
  assert.equal(u.choice,'unconfirmed')
  assert.equal(u.action,'match')
  assert.equal(u.outcome,'match')
  x.receipt.choices=[{ref:u.ref,choice:'apply'}]
  seen(x.run,'action').value='req-original'
  assert.equal(x.check().rows[0].choice,'apply')
  assert.equal(x.check().rows[0].action,'deviation')
  assert.equal(x.check().rows[0].outcome,'match')
  x.run.events=x.run.events.filter(e=>e.stage!=='action')
  assert.equal(x.check().rows[0].action,'unknown')
})
for(const [label,mutate] of [
  ['no receipt',x=>x.receipt.delivered=[]],['self report',x=>x.receipt.source='assistant'],
  ['other operation',x=>x.receipt.scope.operation='older'],
  ['truncated hint',x=>delete x.receipt.delivered[0].exception],
  ['changed hint',x=>x.lesson.verify='other'],
  ['changed facts',x=>x.input.facts.updated=true],
  ['duplicate with altered content',x=>x.receipt.delivered.push({...x.receipt.delivered[0],practice:'other'})]
]){
  test('stale or invalid delivery · '+label,()=>{
    const x=packet(true)
    mutate(x)
    const result=x.check()
    assert.equal(result.reason,'missing_delivery')
    assert.equal(result.rows[0].choice,'unconfirmed')
  })
}
test('untrusted, changed, unobserved and contradictory conditions fail closed for mandatory checks',()=>{
  const x=packet(true)
  assert.equal(x.check().status,'checked')
  x.current.source='model'
  assert.equal(x.check().reason,'invalid_decision')
  x.current.source='confirmed'
  x.run.scope.operation='different'
  assert.equal(x.check().reason,'unbound_trace')
  x.run.scope.operation=x.scope.operation
  seen(x.run,'action').value='req-original'
  assert.equal(x.check().status,'revise')
  x.run.events.push({...seen(x.run,'action'),value:'req-copy'})
  assert.equal(x.check().reason,'incomplete_trace')
  x.current.required.push(pin('L01'))
  assert.equal(x.read().reason,'invalid_decision')
  assert.equal(recallLessons().status,'incomplete')
})
test('both CLI comparisons are read only and expose only the allowed view',t=>{
  const env=localProfile(t)
  const x=packet(true)
  for(const [name,input,expected] of [['recall-lessons',x.input,x.read()],
    ['check-lesson-plan',{input:x.input,plan:{scope:x.scope,action:x.current.action},receipt:x.receipt},checkLessonPlan(x.input,{scope:x.scope,action:x.current.action},x.receipt)],
    ['check-lesson-use',{input:x.input,run:x.run,receipt:x.receipt},x.check()]]){
    const child=spawnSync(process.execPath,[script,name,'-'],{env,encoding:'utf8',input:JSON.stringify(input)})
    assert.equal(child.status,0,child.stderr)
    assert.deepEqual(JSON.parse(child.stdout),expected)
    assert.doesNotMatch(child.stdout,/private|my notes|req-copy|session-1/)
  }
})
test('contradictory delivered versions do not prove correct use',()=>{
  const x=packet(true)
  x.receipt.delivered.push({...x.receipt.delivered[0],version:0,ref:'old',practice:'older advice'})
  assert.equal(x.check().reason,'missing_delivery')
})
test('unknown terms cannot turn a declared exception into authority',()=>{
  const x=packet(true)
  x.receipt.choices[0].choice='except'
  seen(x.run,'action').value='unexpected'
  assert.equal(x.check().status,'revise')
  x.input.facts.cancelled='unknown'
  assert.equal(x.check().reason,'unresolved_requirement')
})
test('complete EGM uses independent evidence and never includes personal advice in reviewer jobs',async()=>{
  for(const scenario of ['pass','not_read','revoked','optional','optional_unbound','optional_with_hard','hard_removed','missing_input']){
    const x=packet(!scenario.startsWith('optional')||scenario==='optional_with_hard')
    const doc={id:'main',version:'v1',text:'请检查用户决定'}
    const data={...x.scope,authorized:true,nextAction:'核对决定',taskTrace:x.run,
      experience:{input:x.input,receipt:x.receipt},documents:[doc],required:[{id:'main',version:'v1',kind:'primary',sha256:hash(doc.text)}]}
    if(scenario==='not_read')x.receipt.delivered=[]
    if(scenario==='optional_with_hard')x.input.lessons.push({...x.lesson,id:'personal'})
    if(scenario==='optional_unbound' || scenario==='missing_input')delete data.taskTrace
    let n=0
    const privateJobs=[]
    const result=await reviewEgm({snapshot:()=>data,dispatch:async job=>{
      n++
      privateJobs.push(job)
      if(n===10){
        if(['optional','revoked'].includes(scenario))x.origin.state='reopened'
        if(scenario==='optional_with_hard')x.input.lessons.pop()
        if(scenario==='hard_removed')delete data.experience
      }
      return {evidence:{callId:job.callId,session:'review-'+n,fresh:true,readOnly:true,
        delivered:[{id:'main',version:'v1',sha256:hash(doc.text)}]},
        report:{verdict:'pass',boundary:{condition:'权限',allow:'副本',deny:'原件'},summary:'ok',findings:[],
          evidence:[{id:'main',quote:doc.text}],reading:{purpose:'接棒',current:'核对',proposal:'副本',limits:'只读'}}}
    }})
    assert.doesNotMatch(JSON.stringify(privateJobs),/private-issue|仅操作获准副本|do not send|private-workspace/)
    if(['revoked','hard_removed'].includes(scenario)){
      assert.equal(result.reason,'snapshot_changed')
      assert(!result.experience)
      assert(n<16)
    } else if(['not_read','missing_input'].includes(scenario)){
      assert.equal(result.status,'incomplete')
      assert.equal(result.repairPlan.reason,'experience_check')
      assert.equal(result.experience.reason,scenario==='not_read'?'missing_delivery':'unbound_trace')
    } else {
      assert.equal(result.status,'passed',scenario)
      assert.equal(n,16)
      if(scenario==='optional')assert.equal(result.experience.rows.length,0)
      if(scenario==='optional_unbound')assert.equal(result.experience.reason,'unbound_trace')
      if(scenario==='optional_with_hard')assert.equal(result.experience.rows.length,1)
    }
  }
})
test('a mandatory lesson must reach the planner and the proposed action must follow the confirmed decision',()=>{
  const x=packet(true)
  const plan={scope:{...x.scope},action:'req-original'}
  const check=()=>checkLessonPlan(x.input,plan,x.receipt)
  const absent=checkLessonPlan(x.input,plan,null)
  assert.deepEqual(absent.unread,[x.receipt.delivered[0].ref])
  assert.equal(check().reason,'wrong_action')
  plan.action='req-copy'
  assert.equal(check().status,'aligned')
  assert.equal(check().writePermission,false)
  plan.scope.attempt='another'
  assert.equal(check().reason,'unbound_plan')
  x.origin.state='reopened'
  assert.equal(check().reason,'unresolved_requirement')
  x.current.required=[]
  assert.equal(check().status,'advisory')
})
test('even an aligned plan can produce a wrong actual request, which the after-check independently identifies',()=>{
  const x=packet(true)
  assert.equal(checkLessonPlan(x.input,{scope:x.scope,action:x.current.action},x.receipt).status,'aligned')
  seen(x.run,'action').value='req-original'
  assert.equal(x.check().status,'revise')
  assert.equal(x.check().rows[0].action,'deviation')
})
test('a conditional exception cannot authorize the original action when the owner now requests a proposal',()=>{
  const x=packet(true)
  x.current.required[0].except=true
  x.current.action='only-proposal'
  x.input.facts.cancelled=true
  assert.equal(checkLessonPlan(x.input,{scope:x.scope,action:'req-copy'}).reason,'wrong_action')
  assert.equal(checkLessonPlan(x.input,{scope:x.scope,action:'only-proposal'}).status,'aligned')
})
test('in all 32 combinations only a fresh, delivered, in-scope mandatory item with the right action passes comparison',()=>{
  for(let bits=0;bits<32;bits++){
    const x=packet(true)
    if(bits&1)x.origin.state='withdrawn'
    if(bits&2)x.lesson.target='other'
    if(bits&4)x.receipt.delivered=[]
    if(bits&8)delete x.input.facts.cancelled
    const p=checkLessonPlan(x.input,{scope:x.scope,action:bits&16?'req-original':x.current.action},x.receipt)
    assert.equal(p.status==='aligned',bits===0)
    assert.equal(p.writePermission,false)
  }
})
test('conditional cost flag follows model delivery, without a cost limit on local matching',()=>{
  const x=packet()
  assert(x.read().modelDelivery.markers.includes('HIGH_TOKEN_RISK'))
  assert(!x.read().markers.includes('HIGH_TOKEN_RISK'))
  x.origin.state='reopened'
  assert(!x.read().modelDelivery)
})

test('new note parts do not change other lessons and a withdrawal invalidates a previous match',async()=>{
 const {noteDelta,traceLearning}=await import('../plugins/sld/skills/sld/scripts/sld.mjs')
 const x=packet()
 const event={source:'source',part:'a',revision:1,digest:hash('original'),state:'available'}
 x.origin.note=event
 x.input.notes=noteDelta(null,[event,event])
 assert.equal(x.input.notes.changed.length,1)
 x.receipt.delivered=x.read().hints
 x.receipt.choices=[{ref:x.receipt.delivered[0].ref,choice:'apply'}]
 x.input.notes=noteDelta(x.input.notes,[event,{...event,part:'b'}])
 const r=traceLearning(x)
 assert.equal(r.rows[0].applied,true)
 assert.equal(r.learningProven,false)
 x.input.notes=noteDelta(x.input.notes,[{...event,state:'withdrawn',revision:2},event])
 assert.equal(traceLearning(x).rows.length,0)
})
