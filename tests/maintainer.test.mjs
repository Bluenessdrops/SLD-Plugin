import test from 'node:test'
import assert from 'node:assert/strict'
import {sample,fixture,event,turn,issue,january,march,lesson,project,repaired} from '../maintainer/simulation.mjs'
import {advance,analyze,empty} from '../maintainer/aggregate.mjs'
import {adviceBatch,cards,explain,decide,proposalProof} from '../maintainer/review.mjs'
import {authorSession,nextMonth} from '../maintainer/monthly.mjs'

const report=sample({checks:issue([...repaired,'recurred'],{turn:1}),turns:[turn]})
const ready=()=>{
  const f=fixture()
  f.receive(report)
  f.refresh()
  return {...f,...authorSession(f.port)}
}
const direct={kind:'direct'}
const initial=r=>advance(empty(),[event(1,r)])

test('archived v4 proof only, queued, refused and wrong scope contribute nothing',()=>{
  const f=ready()
  assert.equal(f.service.status(f.journal[0].id).state,'archived')
  f.journal.push(event(2,report,{authorized:false}),event(3,report,{scope:'old'}),event(4,report,{state:'queued'}))
  const a=analyze(f.refresh())
  assert.equal(a.through,4)
  assert.equal(a.current.count,1)
  assert.equal(a.current.occurrences,2)
  assert.equal(f.port.metadata().changed,1)
})
test('proof, unexpected fields, event sequence and report kind checked before commit',()=>{
  for(const ev of [event(2,report,{proof:'bad'}),event(2,{...report,raw:'unwanted'}),event(3),event(2,{...lesson,checks:issue()}),
    event(2,sample({checks:issue(['found','recurred'])})),event(2,sample({checks:issue(['found','repair-failed'])}))]){
    const f=ready()
    f.journal.push(ev)
    assert.throws(f.refresh)
    assert.equal(f.port.metadata().cursor,1)
  }
})
test('replayed receipt and old revision do not count twice, conflicts rejected',()=>{
  const a=event(1,report),b=advance(empty(),[a,{...a,seq:2}])
  assert.equal(analyze(b,1).current.count,0)
  assert.equal(analyze(b,1).revisions,0)
  assert.throws(()=>advance(b,[event(3,sample(),{id:a.id})]))
  assert.throws(()=>advance(b,[event(3,project,{id:a.id,revision:2})]))
  const next=advance(b,[event(3,sample(),{id:a.id,revision:2}),{...a,seq:4}])
  assert.equal(analyze(next).current.occurrences,0)
})
test('March amendment of January replaces January amounts and stays out of March new cases',()=>{
  const f=ready()
  f.journal.push(event(2,sample({checks:issue(repaired)}),{at:march,id:f.journal[0].id,revision:2}))
  const a=analyze(f.refresh(),1)
  assert.equal(a.current.issues,0)
  assert.equal(a.revisions,1)
  assert.equal(a.months[0].month,'2027-01')
  assert.equal(a.months[0].restated.recurrences,0)
  assert.equal(a.months[0].restated.verified,1)
})
test('cursor remains authoritative across corrupt staging, failed commit and lost response',()=>{
  const f=fixture()
  f.receive(report)
  const {read,commit}=f.store
  f.store.read=()=>({})
  assert.throws(f.refresh)
  assert.equal(f.store.current().cursor,0)
  f.store.read=read
  f.store.commit=()=>{throw Error()}
  assert.throws(f.refresh)
  assert.equal(f.store.current().cursor,0)
  f.store.commit=(...args)=>{commit(...args);throw Error()}
  assert.equal(f.refresh().cursor,1)
  assert.equal(analyze(f.refresh()).current.count,1)
})
test('open observations, failed retries and proven recurrences are different',()=>{
  const x=sample({checks:[...issue(['found','still-open','repair','repair-failed']),
    ...issue([...repaired,'recurred'],{issue:2,rule:'clip'})]})
  const a=analyze(initial(x))
  assert.equal(a.current.occurrences,3)
  assert.equal(a.current.failedRepairs,1)
  assert.equal(a.current.recurrences,1)
  assert.deepEqual(a.groups.map(g=>g.level),['critical','critical'])
  assert.equal(a.groups.find(g=>g.failed).recurred,0)
})
test('prior class raises a warning without claiming recurrence, unknown classes stay separate',()=>{
  const f=fixture()
  for(let i=0;i<2;i++)f.receive(sample({checks:issue(repaired)}))
  for(let i=0;i<2;i++)f.receive(sample({checks:issue(repaired,{rule:null})}))
  const a=analyze(f.refresh(),1)
  assert.equal(a.groups.length,3)
  assert.equal(a.groups[0].level,'repeat')
  assert.equal(a.groups[0].prior,1)
  assert.equal(a.groups[0].recurred,0)
})
test('partial increments do not infer prior events from a later verification',()=>{
  const a=analyze(initial(sample({checks:issue(['verified'])})))
  assert.equal(a.current.verified,1)
  assert.equal(a.current.occurrences,0)
  assert.equal(a.current.turns.tokens.total,null)
})
test('repair links count a shared turn once, missing measurements remain missing',()=>{
  const t={phase:'draft',seconds:0,total:null,input:null,cached:null,output:null}
  const x=sample({checks:[...issue(repaired,{turn:1}),...issue(repaired,{issue:2,turn:1})],turns:[turn,t]})
  const a=analyze(initial(x)).current
  assert.equal(a.repairEvents,2)
  assert.equal(a.repairTurns.tokens.total,1600)
  assert.equal(a.turns.tokens.missing,1)
  assert.equal(a.turns.seconds.known,2)
  assert.equal(a.turns.seconds.total,9)
})
test('parallel tools use union timing and invalid unions are rejected',()=>{
  const tools=[2500,3000].map(elapsedMs=>({type:'trial',elapsedMs,failed:1,gaps:0}))
  const a=analyze(initial(sample({tools,toolUnionMs:4000}))).current
  assert.equal(a.toolUnionMs.total,4000)
  assert.equal(a.toolsByType[0].elapsedMs.total,5500)
  assert.throws(()=>initial(sample({tools,toolUnionMs:1000})))
})
test('archive snapshot is excluded from stage totals and lessons require human judgment',()=>{
  const f=ready()
  f.receive(lesson);f.receive(project)
  const index=f.refresh(),a=analyze(index).current
  assert.equal(a.stages,1)
  assert.equal(a.added.incidents,1)
  assert.equal(a.occurrences,2)
  assert.equal(cards(index).find(r=>r.part==='lesson').requiresJudgment,true)
})
test('model batch contains only the approved open groups and no account, text or project fields',()=>{
  const f=ready()
  f.receive(lesson);f.receive(sample({checks:issue(repaired,{rule:'icon'})}))
  const groups=cards(f.refresh())
  assert.deepEqual(adviceBatch(groups).input,[])
  const versions=groups.map(g=>g.version)
  const b=adviceBatch(groups,versions)
  assert.equal(b.input.length,1)
  assert.deepEqual(Object.keys(b.input[0]),['ref','rule','part','level','cases','occurrences','recurred','failed','unverified'])
  assert.equal(adviceBatch(groups,versions,versions).input.length,0)
})
test('bad, duplicate, missing and off-topic model responses never modify severity or lose evidence',()=>{
  const groups=cards(initial(report)),batch=adviceBatch(groups,[groups[0].version])
  const good={ref:'E1',check:'source',hypothesis:'reuse'}
  for(const rows of [null,[{...good,level:'sample'}],[good,good],[{...good,ref:'E2'}],[{...good,check:'execute'}]]){
    const r=explain(groups,batch,batch.binding,rows)
    assert.equal(r.valid,false)
    assert.equal(r.items[0].suggestion,null)
    assert.equal(r.items[0].level,'critical')
  }
  assert.equal(explain(groups,batch,batch.binding,[]).items.length,1)
  assert.equal(explain(groups,batch,batch.binding,[good]).items[0].level,'critical')
  assert.equal(explain(groups,batch,'stale',[good]).valid,false)
  batch.input[0].cases=80
  assert.equal(explain(groups,batch,batch.binding,[good]).valid,false)
})
test('verified visual findings stay visible, author decision bound to changing evidence',()=>{
  const f=fixture(),r=sample({checks:issue(repaired,{rule:'visual',part:'visual'})})
  f.receive(r)
  const [g]=cards(f.refresh())
  assert.ok(!g.folded&&g.requiresJudgment)
  const row={key:g.key,version:g.version,reason:'需要原稿',action:'observe',proposal:null}
  assert.throws(()=>decide(f.port,row))
  f.allowDecision(row)
  decide(f.port,row);decide(f.port,row)
  assert.equal(f.decisions.length,1)
  assert.ok(cards(f.refresh(),f.decisions)[0].folded)
  f.receive(r)
  assert.ok(!cards(f.refresh(),f.decisions)[0].folded)
  assert.throws(()=>decide(f.port,row))
})
test('adoption requires explicit exact wording, risk, counterexample, test and author confirmation',()=>{
  const f=ready(),[{key,version}]=cards(f.refresh())
  const proposal={before:'宽度固定',after:'随父容器',range:'列表',counterexample:'图标',risk:'挤压文本',ruleVersion:'v1',test:'两种宽度'}
  const row={key,version,action:'adopt',reason:'复测',proposal}
  f.allowDecision(row)
  assert.throws(()=>decide(f.port,row))
  const confirm=proposalProof(row)
  assert.throws(()=>decide(f.port,{...row,proposal:{...proposal,test:'其他宽度'},confirm}))
  assert.deepEqual(decide(f.port,{...row,confirm}),row)
  assert.equal(f.decisions.length,1)
})
test('calendar boundary is strictly after the same time next month, including leap years',()=>{
  const feb='2027-02-28T12:00:00.000Z'
  assert.equal(nextMonth(january),feb)
  assert.equal(nextMonth(january.replace('2027','2028')),'2028-02-29T12:00:00.000Z')
  const f=ready()
  assert.equal(f.reminder('startup',feb),null)
  assert.ok(f.reminder('task-ended','2027-02-28T12:00:00.001Z'))
  assert.equal(f.reminder('startup',march),null)
})
test('empty history, busy session, offline state and invalid metadata produce no prompt',()=>{
  assert.equal(authorSession(fixture().port).reminder('startup',march),null)
  const f=ready(),m=f.port.metadata()
  assert.equal(f.reminder('busy',march),null)
  for(const metadata of [()=>{throw Error()},()=>({...m,verified:false}),()=>({...m,latest:{}})]){
    f.port.metadata=metadata
    assert.equal(f.reminder('startup',march),null)
  }
})
test('ordinary user, collaborator, background worker and public or incorrect repository denied',()=>{
  for(const change of [{actor:1},{role:'collaborator'},{interactive:false},{private:false},{id:0},{verified:false},{simulation:false}]){
    const f=ready()
    f.allowMonthly()
    Object.assign(f.identity,change)
    assert.equal(f.reminder('startup',march),null)
    assert.throws(()=>f.generate(direct,march))
    assert.equal(f.reports.size,0)
  }
})
test('no analysis on reminder or decline, no replay or implicit author consent',()=>{
  const f=ready()
  let reads=0
  f.port.statistics=()=>{reads++;throw Error()}
  const {id}=f.reminder('task-ended',march)
  assert.equal(f.generate({kind:'decline',id},march).state,'skipped')
  assert.equal(f.generate({kind:'accept',id},march).state,'skipped')
  assert.throws(()=>f.generate(direct,march))
  assert.equal(reads,0)
  assert.equal(f.reports.size,0)
})
test('direct request allowed early, stored and verified, retries never duplicate',()=>{
  const f=ready()
  f.allowMonthly()
  const result=f.generate(direct,january)
  assert.equal(result.state,'verified')
  assert.equal(result.draft.through,1)
  assert.equal(f.generate(direct,january).state,'empty')
  assert.equal(f.reminder('startup',march),null)
  assert.equal(f.reports.size,1)
})
test('calendar baseline follows last verified report, never incremental processing time',()=>{
  const f=ready()
  f.allowMonthly()
  f.generate(direct,'2027-02-10T01:00:00.000Z')
  f.receive(lesson,march);f.refresh()
  assert.equal(f.reminder('startup',march),null)
  assert.ok(f.reminder('task-ended','2027-03-10T01:00:00.001Z'))
})
test('cross-month clusters create one report and old confirmations cannot supersede it',()=>{
  const f=ready(),other=authorSession(f.port)
  f.receive(lesson,march);f.refresh()
  const a=f.reminder('startup',march),b=other.reminder('startup',march)
  f.allowMonthly()
  const result=f.generate({kind:'accept',id:a.id},march)
  assert.equal(result.state,'verified')
  assert.match(result.draft.body,/2027-01 .*2027-03 /s)
  assert.match(result.draft.body,/通过率未知/)
  assert.throws(()=>other.generate({kind:'accept',id:b.id},march))
  assert.equal(f.reports.size,1)
})
test('changed source or identity after request blocks draft writes',()=>{
  for(const mutate of [f=>{f.identity.actor=2},f=>{f.receive(lesson);f.refresh()}]){
    const f=ready()
    f.allowMonthly()
    f.port.statistics=()=>{const copy=f.store.current();mutate(f);return copy}
    assert.throws(()=>f.generate(direct,march))
    assert.equal(f.reports.size,0)
  }
})
test('staging failure leaves previous report in force, does not advance through cursor',()=>{
  const f=ready()
  f.allowMonthly();f.generate(direct,january)
  const before=f.port.metadata().latest
  f.receive(lesson,march);f.refresh();f.allowMonthly()
  f.port.readReport=()=>({})
  assert.equal(f.generate(direct,march).state,'unverified')
  assert.deepEqual(f.port.metadata().latest,before)
})
test('lost response reconciles verified content while altered post-commit read stays uncertain',()=>{
  for(const corrupt of [false,true]){
    const f=ready(),write=f.port.compareAndWrite
    f.allowMonthly()
    f.port.compareAndWrite=(...args)=>{
      write(...args)
      if(corrupt)f.port.readReport=()=>({})
      throw Error('lost')
    }
    assert.equal(f.generate(direct,march).state,corrupt?'unverified':'verified')
    assert.equal(f.generate(direct,march).state,'empty')
    assert.equal(f.reports.size,1)
  }
})
test('concurrent decision mutation rejected, no background approval by model',()=>{
  const f=ready(),[{key,version}]=cards(f.refresh())
  const row={key,version,reason:'核查',action:'test',proposal:null}
  f.allowDecision(row)
  const append=f.port.appendDecision
  f.port.appendDecision=(...args)=>{f.receive(report);f.refresh();return append(...args)}
  assert.throws(()=>decide(f.port,row))
  assert.equal(f.decisions.length,0)
})

test('V24 labeled cases keep independent events, unknowns and folded groups even when suggestions omit findings',()=>{
  const f=fixture()
  const cases=[
    sample({checks:issue(repaired)}),sample({kind:'acceptance',checks:issue(repaired)}),
    sample({workflow:'prd',mode:'prd',checks:issue(repaired)}),
    sample({checks:issue(['found'],{rule:null})}),sample({checks:issue(['found'],{rule:null})}),
    sample({checks:issue(['found','repair','repair-failed'],{rule:'clip'})}),
    sample({checks:issue([...repaired,'recurred'],{rule:'icon'})}),
    sample({checks:issue(repaired,{rule:'visual',part:'visual'})}),lesson,project
  ]
  for(const row of cases)f.receive(row)
  const index=f.refresh(),a=analyze(index),groups=cards(index)
  const x=a.current
  assert.deepEqual([x.count,x.stages,x.issues,x.occurrences,x.recurrences,x.failedRepairs,x.verified],[10,8,8,9,1,1,4])
  const labels=groups.map(g=>[g.workflow,g.rule,g.level,g.cases,g.folded].join('/')).sort()
  assert.deepEqual(labels,[
    'design/width/repeat/2/false','prd/width/sample/1/true',
    'design//verify/1/false','design//verify/1/false',
    'design/clip/critical/1/false','design/icon/critical/1/false',
    'design/visual/author/1/false','design/method/author/1/false'
  ].sort())
  const batch=adviceBatch(groups,groups.map(g=>g.version))
  assert.equal(batch.input.length,6)
  const expected=groups.map(g=>[g.version,g.level,g.cases,g.folded])
  const response={ref:batch.input[0].ref,check:'replay',hypothesis:'coverage'}
  for(const results of [[],[response],[response,response],[{...response,ref:'unknown'}]]){
    const visible=explain(groups,batch,batch.binding,results).items
    assert.deepEqual(visible.map(g=>[g.version,g.level,g.cases,g.folded]),expected)
  }
  const eventId=f.journal[6].id
  f.journal.push(event(11,sample({checks:issue(repaired,{rule:'icon'})}),{at:march,id:eventId,revision:2}))
  const corrected=cards(f.refresh())
  assert.equal(explain(corrected,batch,batch.binding,[response]).valid,false)
  assert.equal(corrected.find(g=>g.rule==='icon').folded,true)
  assert.equal(corrected.filter(g=>g.level==='critical').length,1)
})
