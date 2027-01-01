import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {fixture,update} from './controlled-fixture.mjs'
import {writeCandidate} from '../plugins/sld/skills/sld/scripts/sld.mjs'
const read=(x,n='copy.md')=>fs.readFileSync(x.file(n),'utf8')
test('reject the entire mixed request, then accept one corrected write, never dispatch on post',async t=>{
 const x=await fixture(t)
 const mixed={...x.event,tool_input:{command:update('copy.md','original.md')}}
 assert.equal(x.before(mixed),'deny')
 assert.equal(x.before(mixed),'deny')
 assert.equal(x.logs().length,1)
 assert.equal(read(x),'old\n');assert.equal(read(x,'original.md'),'old\n')
 assert.equal(x.before(),'continue')
 assert.equal(x.before(),'deny')
 fs.writeFileSync(x.file('copy.md'),'new\n')
 assert.deepEqual(x.after(),{})
 assert.deepEqual(x.after(),{})
 assert.equal(x.before(),'deny')
 assert.equal(read(x),'new\n');assert.equal(read(x,'original.md'),'old\n')
})
for(const [name,mutate] of [
 ['withdraw before',x=>x.grant.cancelled=true],
 ['unknown authority',x=>x.grant.authorized=false],
 ['missing isolation',x=>x.grant.isolated=false],
 ['incomplete grant',x=>x.grant.items=[]],
 ['prior decision',x=>x.grant.items[0].decision.value='rewrite'],
 ['stale main',x=>x.grant.main='v0'],
 ['no required lesson',x=>x.grant.items[0].lesson.receipt=null],
 ['lesson wrong step',x=>x.grant.items[0].lesson.plan.action='delete'],
 ['different patch, same file',x=>x.event.tool_input.command=update('copy.md').replace('+new','+other')],
 ['edited after review',x=>fs.writeFileSync(x.file('copy.md'),'user change')],
 ['new turn',x=>x.invoke({...x.event,hook_event_name:'UserPromptSubmit',turn_id:'new',prompt:'先不用修改了'})],
 ['compressed',x=>x.invoke({...x.event,hook_event_name:'SessionStart',source:'compact'})],
 ['interrupted',x=>x.invoke({...x.event,hook_event_name:'Interrupt'})],
 ['late revocation',x=>{const review=x.host.continuation.review;x.host.continuation.review=q=>{x.grant.authorized=false;return review(q)}}],
 ['changed while checking',x=>{const review=x.host.continuation.review;x.host.continuation.review=q=>{fs.writeFileSync(x.file('copy.md'),'user');return review(q)}}],
 ['lost retention',x=>{const snap=x.host.continuation.snapshot;x.host.continuation.snapshot=q=>({...snap(q),retained:undefined})}],
 ['wrong review',x=>x.host.continuation.review=()=>null]
])test('block '+name,async t=>{
 const x=await fixture(t);mutate(x)
 assert.equal(x.before(),'deny')
 assert.equal(read(x,'original.md'),'old\n')
})
test('a missing post blocks only overlapping requests, actual result must match before release',async t=>{
 const x=await fixture(t)
 assert.equal(x.before(),'continue')
 assert.match(x.after().systemMessage,/尚未核实/)
 const next={...x.event,tool_use_id:'next'}
 x.approve(next);assert.equal(x.before(next),'deny')
 const second={...next,tool_use_id:'second',tool_input:{command:update('second.md')}}
 x.approve(second);assert.equal(x.before(second),'continue')
 fs.writeFileSync(x.file('copy.md'),'new\n')
 assert.deepEqual(x.after(),{})
 assert.deepEqual(x.logs().filter(e=>e.reason==='unverified_result').map(e=>e.state),['blocked','rechecked'])
})
test('do not certify an action based on a mismatched post or a bad trace',async t=>{
 const x=await fixture(t)
 assert.equal(x.before(),'continue')
 fs.writeFileSync(x.file('copy.md'),'new\n')
 assert.ok(x.after({...x.event,turn_id:'old'}).systemMessage)
 const receipt=x.host.writeReceipt
 x.host.writeReceipt=q=>{const r=receipt(q);r.traces[0].events.find(e=>e.stage==='action').value='delete';return r}
 assert.ok(x.after().systemMessage)
 assert.equal(x.logs().length,1)
 x.host.writeReceipt=receipt
 assert.deepEqual(x.after(),{})
})
test('after a short-lived retention loss require new delivery and a fresh check',async t=>{
 const x=await fixture(t),h=x.host.continuation,snap=h.snapshot,review=h.review
 let lost=false,answers=0
 h.review=q=>{answers++;if(answers===1)lost=true;return review(q)}
 h.snapshot=q=>{const s=snap(q);if(lost){s.retained=[];lost=false}return s}
 const before=x.host.chunks.length
 assert.equal(x.before(),'continue')
 assert.equal(answers,2);assert.ok(x.host.chunks.length>before)
})
import {commitCopy,reconcileWrite} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {digest} from './reading-fixture.mjs'
async function submission(t){
 const x=await fixture(t)
 const event={...x.event,tool_name:'sld_commit_copy',tool_input:{path:'copy.md',content:'new\n'},tool_use_id:'owned'}
 const grant=x.approve(event)
 let count=0,reported=false
 const proof=x.host.writeReceipt
 x.host.writeReceipt=q=>reported?proof(q):null
 x.host.commitIfUnchanged=op=>{
  assert.equal(op.target,'copy.md')
  assert.equal(op.baseline,digest(read(x)))
  assert.equal(op.expected,digest(op.content))
  count++
  fs.writeFileSync(x.file(op.target),op.content)
  reported=true
  throw Error('reply lost')
 }
 return {...x,event,grant,proof,count:()=>count,submit:()=>commitCopy(x.env,event,x.host)}
}
test('owned commit sees a lost response, verifies exact bytes and never writes twice',async t=>{
 const x=await submission(t)
 assert.equal(x.before(x.event),'deny')
 assert.equal(x.submit().status,'verified')
 assert.equal(x.submit().status,'blocked')
 assert.equal(x.count(),1);assert.equal(read(x),'new\n');assert.equal(read(x,'original.md'),'old\n')
})
test('after the write only the receipt was lost, recovery is read-only',async t=>{
 const x=await submission(t),receipt=x.host.writeReceipt
 x.host.writeReceipt=()=>null
 assert.equal(x.submit().status,'unknown')
 assert.equal(x.count(),1)
 x.host.writeReceipt=receipt
 assert.equal(x.submit().status,'verified')
 assert.equal(x.count(),1)
})
test('manual change during interrupted commit retains the hold',async t=>{
 const x=await submission(t)
 x.host.commitIfUnchanged=()=>{fs.writeFileSync(x.file('copy.md'),'owner')}
 assert.equal(x.submit().status,'unknown')
 x.host.writeReceipt=q=>({...x.proof(q),applied:false,final:true})
 assert.equal(x.submit().status,'partial')
 assert.equal(read(x),'owner')
})
test('explicitly unapplied proof releases the affected target only for fresh authorization',async t=>{
 const x=await submission(t)
 x.host.commitIfUnchanged=()=>{}
 assert.equal(x.submit().status,'unknown')
 x.host.writeReceipt=q=>({...x.proof(q),applied:false,final:true})
 assert.equal(reconcileWrite(x.env,x.event,x.host).status,'not_applied')
 assert.equal(x.before(),'continue')
 assert.equal(read(x),'old\n')
})
test('an authorization change inside the final check stops the independent writer',async t=>{
 const x=await submission(t)
 let counter=0
 x.host.writeSnapshot=()=>{if(++counter===3)x.grant.cancelled=true;return x.grant}
 assert.equal(x.submit().status,'blocked')
 assert.equal(x.count(),0)
 assert.equal(read(x),'old\n')
})
test('the approval cannot move to new bytes',async t=>{
 const x=await submission(t)
 x.event.tool_input.content='different'
 assert.equal(x.submit().status,'blocked')
 assert.equal(x.count(),0)
})
test('deny a real decision for a different object even if supplied as part of the grant',async t=>{
 const x=await fixture(t)
 const other={...x.event,tool_use_id:'second',tool_input:{command:update('second.md')}}
 const item=x.approve(other).items[0],first=x.grant.items[0]
 first.scope=item.scope;first.decision=item.decision
 first.lesson.input.current.rule=item.decision.basis
 assert.equal(x.before(),'deny')
})
test('two permitted independent edits can be paired and read back as one batch',async t=>{
 const x=await fixture(t)
 const multi={...x.event,tool_use_id:'multi',tool_input:{command:update('copy.md','second.md')}}
 x.approve(multi)
 assert.equal(x.before(multi),'continue')
 fs.writeFileSync(x.file('copy.md'),'new\n')
 assert.ok(x.after(multi).systemMessage)
 fs.writeFileSync(x.file('second.md'),'new\n')
 assert.deepEqual(x.after(multi),{})
 assert.equal(read(x,'original.md'),'old\n')
})
test('MCP exact file and content, review and actual readback',async t=>{
 const x=await fixture(t)
 const mcp={...x.event,tool_use_id:'file',tool_name:'mcp__filesystem__write_file',tool_input:{path:'copy.md',content:'new\n'}}
 x.approve(mcp)
 assert.equal(x.before({...mcp,tool_input:{...mcp.tool_input,path:'original.md'}}),'deny')
 assert.equal(x.before(mcp),'continue')
 fs.writeFileSync(x.file('copy.md'),mcp.tool_input.content)
 assert.deepEqual(x.after(mcp),{})
})

test('batch requires the correct first action, then recovers an interrupted receipt without a second command',async t=>{
 const {commitBatch}=await import('../plugins/sld/skills/sld/scripts/sld.mjs')
 const x=await fixture(t)
 const event={...x.event,tool_name:'sld_commit_batch',tool_use_id:'two',
  tool_input:{changes:['copy.md','second.md'].map(path=>({path,content:'new\n'}))}}
 const grant=x.approve(event)
 const h=x.host.continuation,snapshot=h.snapshot,review=h.review
 h.snapshot=q=>({...snapshot(q),firstAction:{question:'which action?',expected:'edit copies',targets:grant.request.targets}})
 const submit=()=>commitBatch(x.env,event,x.host)
 let count=0,receipt=false
 const proof=x.host.writeReceipt
 x.host.writeReceipt=q=>receipt?proof(q):null
 x.host.commitBatchIfUnchanged=({items})=>{
  count++
  if(!items.every(x1=>digest(read(x,x1.name))===x1.before))throw Error('changed')
  for(const item of items)fs.writeFileSync(x.file(item.name),item.content)
 }
 assert.equal(submit().status,'blocked')
 assert.equal(count,0)
 h.review=q=>{const res=review(q);res.answers.push('edit copies');return res}
 assert.equal(submit().status,'unknown')
 receipt=true
 assert.equal(submit().status,'verified')
 assert.equal(count,1)
 assert.equal(read(x,'original.md'),'old\n')
})
