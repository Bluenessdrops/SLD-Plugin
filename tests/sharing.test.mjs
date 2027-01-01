import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {intake} from './intake-fixture.mjs'
import {privateFeedback,afterDelivery} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {validateReport,projectFeedback} from '../plugins/sld/skills/sld/scripts/feedback-report.mjs'
import {archive} from '../plugins/sld/skills/sld/scripts/archive.mjs'
import {checkResult,repair} from '../plugins/sld/skills/sld/scripts/acceptance.mjs'
import {record,sampleRuntime,feedback} from '../plugins/sld/skills/sld/scripts/review.mjs'
import {cli} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {learn} from '../plugins/sld/skills/sld/scripts/learn.mjs'

const day=86400000
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-intake-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  let now=Date.parse('2026-01-01T00:00:00Z')
  t.mock.method(Date,'now',()=>now)
  const env={SLD_HOME:path.join(root,'home')},service=intake()
  const op=(action,data={})=>privateFeedback(env,action,data,service)
  const event=(kind='review',extra={})=>({id:randomUUID(),project:'PrivateName',kind,round:randomUUID(),
    delivered:true,requested:true,started:now-1000,completed:now,locale:'zh-CN',state:{mode:'extend'},
    ...(kind==='archive'?{record:{head:{kind:'extend'},history:[{at:now}],cards:[]}}:{}),...extra})
  const show=({ticket})=>op('shown',{ticket})
  const answer=(offer,choice='no')=>{
    assert.equal(show(offer).state,'shown')
    return op('answer',{ticket:offer.ticket,choice})
  }
  const give=(kind,extra)=>op('deliver',event(kind,extra))
  const begin=()=>answer(op('on'),'yes')
  return {root,env,service,op,event,show,give,answer,begin,now:()=>now,advance:(ms=2000)=>{now+=ms}}
}
test('default CLI and unconfigured hosts never contact GitHub, ask, or import old consent',t=>{
  const f=setup(t)
  chooseLocal(f.env)
  for(const action of ['ask','status','submit','on']){
    const value=JSON.parse(cli(['feedback',action],f.env,f.root))
    assert.equal(value.state,'unavailable')
    assert(!value.question)
  }
  assert.equal(feedback(f.env,'submit').state,'unavailable')
  assert.deepEqual(fs.readdirSync(f.env.SLD_HOME),['portable'])
  const dir=path.join(f.env.SLD_HOME,'feedback')
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'old.json'),JSON.stringify({consent:'on'}))
  assert.equal(f.op('status').consent,'unset')
  assert.equal(f.give('acceptance').state,'local')
  assert.equal(f.service.queue.size,0)
})
test('unavailable, public, owner, wrong scope or mismatched endpoints never consume a prompt',t=>{
  const f=setup(t),base={...f.service.config}
  for(const bad of [{ready:false},{private:false},{id:42},{scope:'old'},{account:null},{audience:'owner'},{owner:42},{retentionDays:0}]){
    Object.assign(f.service.config,base,bad)
    assert.equal(f.give('review').state,'unavailable')
  }
  assert(!fs.existsSync(f.env.SLD_HOME))
  delete f.service.config.retentionDays
  Object.assign(f.service.config,base)
  assert.equal(f.op('status').shown,0)
  const memory=path.join(f.env.SLD_HOME,'memory')
  fs.mkdirSync(memory,{recursive:true})
  fs.writeFileSync(path.join(memory,'target.json'),'{}')
  assert.equal(f.give('review').state,'unavailable')
})
test('a private card, a command, a failed result or automatic inspection is not a successful invitation',t=>{
  const f=setup(t)
  for(const kind of ['help','list archives','resource','install','acceptance']){
    assert(!f.give(kind).ticket)
  }
  for(const flags of [{delivered:false},{retry:true},{cancelled:true},{readOnly:true},{requested:false},{state:{pending:true}}]){
    assert(!f.give('review',flags).ticket)
  }
  const d=f.event(),offer=f.op('deliver',d)
  assert.equal(f.op('status').shown,0)
  assert.equal(f.op('answer',{ticket:offer.ticket,choice:'yes'}).state,'stale')
  assert.equal(f.op('dismiss',offer).state,'not-displayed')
  assert(f.op('deliver',d).ticket)
  assert.equal(f.service.queue.size,0)
})
test('review and learn share the first prompt, first archive unlocks 3/4/30/90/90 days',t=>{
  const f=setup(t)
  const offer=f.give('learn')
  f.answer(offer)
  f.advance(100*day)
  assert.equal(f.give('review').state,'later')
  const second=f.give('archive')
  assert.deepEqual(second.question,offer.question)
  f.answer(second,'skip')
  for(const days of [3,4,30,90,90]){
    f.advance(days*day-1)
    assert.equal(f.give('archive').state,'later')
    f.advance(1)
    const next=f.give('review')
    assert.deepEqual(next.question,offer.question)
    f.answer(next)
  }
  assert.equal(f.op('status').declines,6)
  assert.equal(f.op('status').shown,7)
})
test('archive-first, same round, timeout and no response do not result in extra questions',t=>{
  const f=setup(t)
  const first=f.give('archive',{round:'t1'})
  f.show(first)
  assert.equal(f.op('status').next,f.now()+3*day)
  assert(!f.give('learn',{round:'t1'}).ticket)
  f.advance(3*day)
  assert(f.give('learn').ticket)
  assert.equal(f.op('status').declines,0)
  assert.equal(f.op('answer',{ticket:first.ticket,choice:'yes'}).state,'stale')
})
test('first review plus first archive delivered together consume one invitation',t=>{
  const f=setup(t)
  f.answer(f.give('review',{round:'once'}))
  assert.equal(f.give('archive',{round:'once'}).state,'same-round')
  assert.equal(f.op('status').next,f.now()+3*day)
  assert.equal(f.op('status').shown,1)
})
test('one deliberate opt-in covers all four paths, consent keys isolate identities and scope',t=>{
  const f=setup(t)
  const first=f.give('review'),result=f.answer(first,'yes')
  assert.deepEqual(result.preview,first.preview)
  for(const kind of ['learn','archive','review','acceptance']){
    f.advance()
    const result=f.give(kind)
    assert.equal(result.state,'pending')
    assert(!result.ticket)
    assert.equal(f.op('send',result).state,'queued')
  }
  assert.equal(f.service.queue.size,4)
  f.service.config.account='different'
  assert.equal(f.op('status').consent,'unset')
  assert.equal(f.op('send',result).state,'blocked')
  f.service.config.account='synthetic-guest'
  f.service.config.retentionDays=14
  assert.equal(f.op('status').state,'unavailable')
  delete f.service.config.retentionDays
  f.service.config.readAccess='team'
  assert.equal(f.op('status').state,'unavailable')
})
test('an offline stop invalidates pending data, stale answers and further prompts across clients',t=>{
  const f=setup(t),first=f.give('review')
  const pending=f.answer(first,'yes')
  const profile={SLD_HOME:path.join(f.root,'other'),SLD_FEEDBACK_HOME:f.env.SLD_HOME}
  assert.equal(privateFeedback(profile,'status',{},f.service).consent,'on')
  assert.equal(privateFeedback(profile,'off').state,'disabled')
  assert.equal(f.op('status').consent,'off')
  assert.equal(f.op('send',pending).state,'blocked')
  f.advance(365*day)
  assert(!f.give('review').ticket)
  assert.equal(f.op('answer',{ticket:first.ticket,choice:'yes'}).state,'stale')
  f.begin()
  assert.equal(f.op('send',pending).state,'blocked')
  assert.equal(f.service.queue.size,0)
})
test('no replay after earlier delivery or a duplicate from another session',t=>{
  const f=setup(t)
  const first=f.event()
  f.answer(f.op('deliver',first))
  f.advance()
  f.begin()
  f.advance()
  assert.equal(f.op('deliver',first).state,'duplicate')
  assert.equal(f.give('review',{completed:first.completed}).state,'prior')
  const d=f.event()
  const result=f.op('deliver',d)
  assert.equal(f.op('deliver',d).id,result.id)
  assert.equal(f.op('poll',result).state,'pending')
  assert.equal(f.service.queue.size,0)
})
test('ambiguous delivery polls the same receipt and never posts twice on a lost response',t=>{
  const f=setup(t)
  f.begin();f.advance()
  const r=f.give('review')
  const enqueue=f.service.enqueue
  let attempts=0
  f.service.enqueue=b=>{attempts++;enqueue(b);throw Error('lost response')}
  assert.equal(f.op('send',r).state,'uncertain')
  assert.equal(f.op('send',r).state,'queued')
  assert.equal(attempts,1)
  assert.deepEqual(f.service.queue.get(r.id),r.preview)
  f.service.store(r.id)
  assert.equal(f.op('poll',r).state,'archived')
  assert.equal(f.op('send',r).state,'archived')
  assert.equal(f.op('preview',r).preview,null)
  assert.equal(f.service.queue.size,0)
  assert.deepEqual(f.service.archive.get(r.id),r.preview)
})
test('retry only on definite absence, same receipt, wrong proof remains unverified',t=>{
  const f=setup(t)
  f.begin();f.advance()
  const r=f.give('review')
  const enqueue=f.service.enqueue
  f.service.enqueue=()=>{throw Error('offline')}
  assert.equal(f.op('send',r).state,'uncertain')
  f.service.enqueue=b=>({...enqueue(b),proof:'wrong'})
  assert.equal(f.op('send',r).state,'uncertain')
  assert.equal(f.op('send',r).state,'queued')
  assert.equal(f.service.queue.size,1)
  assert.throws(()=>enqueue({id:r.id,report:{...r.preview,targets:87}}))
})
test('revocation during an uncertain lookup prevents a retry',t=>{
  const f=setup(t)
  f.begin();f.advance()
  const r=f.give('review')
  f.service.enqueue=()=>{throw Error('offline')}
  f.op('send',r)
  f.service.status=id=>{privateFeedback(f.env,'off');return {id,state:'absent'}}
  f.service.enqueue=assert.fail
  assert.equal(f.op('send',r).state,'blocked')
  assert.equal(f.op('status').consent,'off')
})

test('report projects measured phases and filters private labels, raw messages, source material and identifiers',t=>{
  const f=setup(t),now=f.now()
  const s={mode:'extend',rev:1,product:'SecretName',file:'PrivateFigmaKey',ui:{targets:[{root:'1:2'}]}}
  const a=now-500
  s.feedbackTiming={environment:[{at:a,phase:'draft',client:'codex',model:'gpt-5.4',provider:'openai',effort:'high',sld:'0.17.2'},
    {at:a+1,phase:'verification',model:'gpt-internal-team-78',provider:'custom',effort:'secret',clientVersion:'tunnel://localhost'}],
    tools:[{type:'trial',start:a,end:a+200,failed:1,gaps:0},{type:'structure',start:a+100,end:a+400,failed:0,gaps:1}],
    turns:[{start:a,through:a+400,phase:'verification',cached:20,uncached:50,output:30,total:100,seconds:1}]}
  const events=['found','repair','verified','recurred','repair','repair-failed'].map((kind,i)=>({
    kind,at:a+i,message:'private report',cost:kind==='repair'?{from:a,through:a+400,tokens:100,seconds:1}:null}))
  s.inspections=[{root:'1:2',node:'1:3',rule:'width',part:'trial',events},{root:'1:2',rule:'customer-rule',events:[events[1]]}]
  s.usageLog=[{at:a,choice:'apply',outcome:'scenario-passed',reason:'secret'}]
  const r=projectFeedback(f.event('review',{state:s}),{since:a-1,previous:a-1,until:now})
  assert.equal(r.environments[0].model,'gpt-5.4')
  assert.equal(r.environments[1].model,null)
  assert.equal(r.environments[1].effort,null)
  assert.equal(r.toolUnionMs,400)
  assert.deepEqual(r.turns,[{phase:null,seconds:1,input:70,cached:20,output:30,total:100}])
  assert.deepEqual(r.checks.slice(0,6).map(x=>x.action),events.map(x=>x.kind))
  assert.equal(r.checks.at(-1).rule,null)
  assert.equal(r.checks.at(-1).target,1)
  assert.equal(r.checks.at(-1).turn,1)
  assert.doesNotMatch(JSON.stringify(r),/secret|internal|custom|customer|private|tunnel|1:2|1:3|1767225/i)
  assert.deepEqual(r.experience,[{choice:'apply',result:'scenario-passed'}])
})
test('unknown or inconsistent counts remain null, clock reset and partial samples are never imputed',t=>{
  const f=setup(t),now=f.now()
  const state={mode:'extend',feedbackTiming:{turns:[{start:now-10,through:now,phase:'draft',cached:70,uncached:50,output:10,total:100}],
    tools:[{type:'structure',start:null,end:now,failed:0,gaps:1}]}}
  const r=projectFeedback(f.event('review',{state}),{since:0,previous:0,until:now})
  assert.equal(r.turns[0].total,null)
  assert.equal(r.turns[0].input,null)
  assert.equal(r.tools[0].elapsedMs,null)
  assert.equal(r.toolUnionMs,null)
})
test('runtime observations feed the measurement ledger while ordinary reports stay private',t=>{
  const f=setup(t),s={id:'task',active:true,mode:'extend',rev:1}
  const now=f.now()
  record(s,{client:'codex',model:'gpt-5.4'},'draft')
  const sample={start:new Date(now-500).toISOString(),through:new Date(now).toISOString(),
    total:18,uncached:8,cached:4,output:6,seconds:1,environment:{models:[{model:'gpt-5.4'}]}}
  sampleRuntime(s,sample,'draft')
  sampleRuntime(s,sample,'verification')
  checkResult(s,'1:2','trial',[{rule:'width',node:'1:3',message:'x'}],[],200)
  s.rev++
  repair(s,'A001','private method','private prevention',sample)
  const r=projectFeedback(f.event('review',{state:s}),{since:0,previous:0,until:Date.now()+3650*day})
  assert.equal(r.turns.length,1)
  assert.equal(r.turns[0].total,18)
  assert.equal(r.toolUnionMs,200)
  assert.deepEqual(r.checks.map(x=>x.action),['found','repair'])
  assert.doesNotMatch(JSON.stringify(r),/private|1:3/)
})
test('client and receiver reject unknown fields, free text, unbounded integers and mismatched totals',t=>{
  const f=setup(t),r=f.give('review').preview
  for(const bad of [{...r,extra:'leak'},{...r,targets:Date.now()},{...r,kind:'archive'},
    {...r,lessons:[{category:'method',verified:true}]},
    {...r,turns:[{phase:'draft',seconds:null,total:10,input:10,cached:9,output:9}]},
    {...r,environments:[{client:'codex',clientVersion:null,sld:null,phase:'review',model:'gpt-internal',provider:null,effort:null}]}]){
    assert.throws(()=>validateReport(bad))
    assert.throws(()=>f.service.enqueue({id:randomUUID(),report:bad}))
  }
  assert.throws(()=>f.service.enqueue({id:randomUUID(),report:r,account:'private'}))
  assert.equal(f.service.queue.size,0)
})
test('project snapshots include only consented observations and separate new incidents from prior totals',t=>{
  const f=setup(t)
  f.begin()
  const at=f.now(),record={head:{kind:'extend'},history:[{at:at-10},{at:at+1}],cards:[
    {revisions:[-10,1,2,3,5].map((n,i)=>({version:i+1,at:at+n})),issues:[
      {history:['处理中','处理中','已解决','已重开','已解决'].map((status,i)=>({version:i+1,status}))}]}]}
  f.advance(4)
  const first=f.give('archive',{record}).preview.project
  assert.deepEqual(first.snapshot,{versions:1,incidents:1,recurrences:1,fixes:1})
  f.advance(4)
  record.history.push({at:at+6})
  const next=f.give('archive',{record}).preview
  assert.deepEqual(next.project.added,{versions:1,incidents:0,recurrences:0,fixes:1})
  assert.deepEqual(next.project.snapshot,{versions:2,incidents:1,recurrences:1,fixes:2})
  assert.deepEqual(next.turns,[])
  assert.deepEqual(next.checks,[])
})
test('only an actual delivered project report qualifies, repeat and list are silent',t=>{
  const f=setup(t)
  chooseLocal(f.env)
  fs.mkdirSync(f.env.SLD_HOME,{recursive:true})
  const cwd=path.join(f.root,'work')
  fs.mkdirSync(cwd)
  const head=cli(['relay','standard',JSON.stringify({goal:'private project',done:'完成',next:'待定',constraints:'约束',refs:'private'})],
    f.env,cwd).match(/版本 ([a-f0-9]{64})/)[1]
  const preview=archive(f.env,cwd,{},{head})
  const host={delivered:true,requested:true,completed:f.now(),started:f.now()-1,round:'t1',intake:f.service}
  const run=r=>afterDelivery(f.env,host,'archive',r)
  assert(!run(preview).ticket)
  const result=archive(f.env,cwd,{},{head,confirm:preview.confirm})
  const offer=run(result)
  assert(offer.ticket)
  assert.equal(offer.preview.project.snapshot.versions,1)
  assert.doesNotMatch(JSON.stringify(offer.preview),/private|[a-f0-9]{64}/)
  assert.equal(run(archive(f.env,cwd,{},{head})).state,'ignored')
  assert.equal(f.service.queue.size,0)
})
test('only new lessons are summarized and raw rules never leave the project',t=>{
  const f=setup(t)
  f.begin();f.advance()
  const state={id:'task',file:'F',product:'Private',mode:'prd',active:true}
  const item={category:'method',source:'example',key:'labels',title:'Private',rule:'secret label',evidence:'secret',
    cause:'secret',problem:'secret',scenario:'secret',solution:'secret',exception:'secret',status:'已验证'}
  const run=base=>learn(f.env,state,['save','-'],{base,items:[item]})
  const host={round:'R',intake:f.service,requested:true,completed:f.now(),started:f.now()-1000}
  const result=run(0)
  assert.equal(afterDelivery(f.env,host,'learn',result,state).state,'ignored')
  const got=afterDelivery(f.env,{...host,delivered:true},'learn',result,state)
  assert.equal(got.state,'pending')
  assert.deepEqual(got.preview.lessons,[{category:'method',verified:true}])
  assert.doesNotMatch(JSON.stringify(got.preview),/secret|private/i)
  assert.equal(afterDelivery(f.env,{...host,delivered:true},'learn',run(1),state).state,'ignored')
})
test('review callback only runs after the host confirms delivery, rejects repeats, leaves the personal output intact',t=>{
  const f=setup(t),calls=[]
  chooseLocal(f.env)
  const read=fs.readFileSync
  t.mock.method(fs,'readFileSync',(file,...rest)=>file===0?
    JSON.stringify({body:'my private card',product:'My product',requirement:'section'}):read(file,...rest))
  const started=f.now()-400
  const host={round:'example',requested:true,started,intake:f.service,
    present:result=>{assert(fs.existsSync(result.draft));calls.push('present');return true},
    receive:r=>calls.push(r.state)}
  const args=['review','markdown','-','--session=personal']
  const pin='a'.repeat(40),cwd=path.join(f.root,'project')
  fs.mkdirSync(cwd)
  fs.writeFileSync(path.join(cwd,'entry.md'),'rules')
  fs.writeFileSync(path.join(cwd,'.plan.json'),JSON.stringify({base:['entry.md'],products:'products',records:[],notes:'notes',extras:{},packs:{board:[],review:[]}}))
  cli(['start','prd','My product','F','board','--pin=prd:'+pin,'--session=personal'],f.env,cwd,()=>({root:cwd,id:pin,prd:true}))
  const run=adapter=>JSON.parse(cli(args,f.env,cwd,undefined,undefined,adapter))
  const one=run({...host,present:()=>false})
  assert.equal(f.op('status').shown,0)
  assert.deepEqual(calls,[])
  run(host)
  run(host)
  assert.deepEqual(calls,['present','offer','present','duplicate'])
  const two=run({...host,present:()=>{throw Error('client unavailable')}})
  assert.equal(one.draft,two.draft)
  assert.match(read(two.draft,'utf8'),/my private card/)
  assert.equal(f.service.queue.size,0)
})
test('a queued body cannot be changed or promoted to archived without matching readback',t=>{
  const f=setup(t)
  f.begin();f.advance()
  const r=f.give('review')
  assert.equal(f.op('send',r).state,'queued')
  f.service.queue.get(r.id).targets=3
  assert.throws(()=>f.service.store(r.id))
  assert.equal(f.service.status(r.id).state,'queued')
  assert.equal(f.service.archive.size,0)
})
test('automatic checks are silent and produce a typed report only for a consented delivered receipt',t=>{
  const f=setup(t)
  const state={id:'a',mode:'extend',rev:1}
  const host=()=>({delivered:true,completed:f.now(),started:f.now()-1000,intake:f.service,round:randomUUID()})
  assert.equal(afterDelivery(f.env,host(),'acceptance',{verifiedReceipt:'before'},state).state,'local')
  f.begin()
  f.advance()
  assert.equal(afterDelivery(f.env,host(),'acceptance',{},state).state,'ignored')
  state.inspections=[{root:'private',node:'1:2',rule:'clip',part:'trial',events:[{kind:'found',at:f.now()}]}]
  const r=afterDelivery(f.env,host(),'acceptance',{verifiedReceipt:'test'},state)
  assert.equal(r.preview.checks.length,1)
  assert.equal(r.ticket,undefined)
  assert.equal(f.op('status').shown,0)
  assert.equal(afterDelivery(f.env,host(),'acceptance',{verifiedReceipt:'test'},state).state,'duplicate')
})
test('a crashed dialog cannot block later offers, a stale ticket cannot grant consent',t=>{
  const f=setup(t),old=f.give('review')
  assert.equal(f.give('learn').state,'busy')
  f.advance(day)
  const next=f.give('archive')
  assert(next.ticket)
  assert.equal(f.show(old).state,'stale')
  assert.equal(f.op('status').shown,0)
  f.answer(next,'skip')
  assert.equal(f.op('status').declines,0)
})
test('client receipt previews cannot be altered in transit or resent after an offline stop',t=>{
  const f=setup(t)
  f.begin();f.advance()
  const r=f.give('review')
  r.preview.targets=123
  assert.equal(f.op('preview',r).preview.targets,null)
  const dir=path.join(f.env.SLD_HOME,'feedback')
  const file=path.join(dir,fs.readdirSync(dir).find(n=>n.endsWith('.json')))
  const body=JSON.parse(fs.readFileSync(file))
  Object.values(body.receipts)[0].report.targets=23
  fs.writeFileSync(file,JSON.stringify(body))
  assert.equal(f.op('send',r).state,'local')
  assert.equal(f.service.queue.size,0)
  privateFeedback(f.env,'off')
  assert(!fs.readFileSync(file,'utf8').includes(r.id))
})
