import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {singleFeedback,cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {singleScope,issueProof} from '../plugins/sld/skills/sld/scripts/single-feedback.mjs'
import {classify} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {authorInbox,privateInbox} from '../maintainer/issue-inbox.mjs'
import {intake} from './intake-fixture.mjs'
const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const body={category:'handoff',problem:'未核对附件',steps:'打开断点',expected:'读到末尾',actual:'只读摘要',sld:'0.18.2'}
function setup(t){
 const temp=fs.mkdtempSync(path.join(tmpdir(),'sld-draft-'))
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
 const env={HOME:temp,SLD_HOME:path.join(temp,'private'),SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const root=path.join(temp,'service');fs.mkdirSync(root)
 const opt={root,account:'guest'}
 const host={issueIntake:privateInbox(opt),confirmIssue:()=>true}
 const open=(op,p={})=>singleFeedback(env,op,p,host)
 const draft=()=>open('draft',{body})
 const send=(r,op='send')=>open(op,{id:r.id,revision:r.revision})
 const poll=r=>open('poll',{id:r.id})
 const run=(...args)=>cli(args,env,temp)
 return {open,draft,send,poll,run,env,temp,opt,host,author:authorInbox(opt,()=>38276497)}
}
test('feedback opens a standalone flow without changing delivery or subscriptions',t=>{
 const x=setup(t)
 for(const q of ['@sld feedback','我想给 SLD 反馈一个问题','@sld 反馈建议','report an issue to SLD']){
  assert.equal(classify(q).action,'feedback')
  assert.match(JSON.stringify(hook({cwd:x.temp,session_id:'test',hook_event_name:'UserPromptSubmit',prompt:q},x.env)),/单次问题反馈/)
 }
 assert.notEqual(classify('不要向 SLD 反馈问题').action,'feedback')
 assert.equal(classify('@sld feedback off').action,'feedback off')
 const initial=x.run('feedback','status')
 assert.equal(JSON.parse(x.run('feedback')).state,'local')
 const draft=x.draft()
 assert.equal(x.send(draft,'cancel').state,'cancelled')
 assert.equal(x.send(draft).state,'cancelled')
 assert.deepEqual(x.author.list(),[])
 assert.equal(initial,x.run('feedback','status'))
})
test('real terminal preserves offline draft and never accepts caller-provided authorization',t=>{
 const x=setup(t)
 const entry=(op,data)=>spawnSync(process.execPath,[script,'feedback',op,'-'],{cwd:x.temp,env:x.env,input:JSON.stringify(data),encoding:'utf8'})
 const v=JSON.parse(entry('draft',{body}).stdout)
 const ref={id:v.id,revision:v.revision}
 assert.equal(JSON.parse(entry('send',ref).stdout).state,'unavailable')
 assert.equal(JSON.parse(entry('preview',{id:v.id}).stdout).preview.problem,body.problem)
 assert.notEqual(entry('send',{...ref,authorized:true}).status,0)
 assert.deepEqual(x.author.list(),[])
})
test('changed preview requires a fresh selection, same issue can be independently resubmitted',t=>{
 const x=setup(t),a=x.draft()
 const b=x.open('edit',{id:a.id,revision:a.revision,body:{actual:'漏看末行'}})
 assert.throws(()=>x.send(a),/预览/)
 x.host.confirmIssue=()=>false
 assert.equal(x.send(b).state,'not_confirmed')
 assert.deepEqual(x.author.list(),[])
 x.host.confirmIssue=p=>p.preview.actual==='漏看末行'&&p.proof===issueProof(p.preview)&&p.retention==='permanent'&&p.deletion==='manual-owner'&&p.readAccess==='owner-only'
 const q=x.send(b)
 assert.equal(q.state,'queued')
 assert.throws(()=>x.send(b))
 assert.throws(()=>x.open('edit',{id:b.id,revision:b.revision,body:{actual:'修改'}}))
 assert.equal(x.send(b,'retry').submission,q.submission)
 assert.equal(x.author.archive(q.submission).proof,q.proof)
 assert.equal(x.poll(b).preview,null)
 assert.equal(x.poll(b).state,'archived')
 x.host.confirmIssue=()=>true
 assert.notEqual(x.send(x.draft()).submission,x.send(x.draft()).submission)
})
test('old statistics permission cannot send one issue, stale or public receivers do not send',t=>{
 const x=setup(t),a=x.draft(),base=x.host.issueIntake
 for(const invalid of [{scope:'v4'},{private:false},{owner:1},{id:2},{account:''},{ready:false},{retentionDays:null},{retentionDays:7},{retention:'limited'},{readAccess:'anyone'},{deletion:'auto'}]){
  x.host.issueIntake={...base,capability:()=>({...base.capability(),...invalid})}
  assert.equal(x.send(a).state,'unavailable')
 }
 x.host.issueIntake=intake()
 assert.equal(x.send(a).state,'unavailable')
 x.host.issueIntake=base
 delete x.host.confirmIssue
 assert.equal(x.send(a).state,'not_confirmed')
 assert.deepEqual(x.author.list(),[])
})
test('same id and body survive process loss after author persistence, no duplicate',t=>{
 const x=setup(t),a=x.draft(),old=x.host.issueIntake.enqueue
 let calls=0
 x.host.issueIntake.enqueue=q=>{calls++;old(q);throw Error('timeout')}
 const unknown=x.send(a)
 assert.equal(unknown.state,'uncertain')
 assert.equal(x.send(a,'retry').state,'queued')
 assert.equal(calls,1)
 const id=unknown.submission
 const code="import {authorInbox} from './maintainer/issue-inbox.mjs';authorInbox("+JSON.stringify(x.opt)+",()=>38276497).archive('"+id+"',()=>process.exit(77))"
 const p=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:fileURLToPath(new URL('..',import.meta.url)),env:x.env})
 assert.equal(p.status,77)
 const other=authorInbox(x.opt,()=>38276497)
 assert.equal(other.lookup(id).proof,unknown.proof)
 assert.equal(other.archive(id).state,'archived')
 assert.deepEqual(other.list(),[])
 assert.equal(x.poll(unknown).state,'archived')
 assert.equal(calls,1)
 assert.throws(()=>old({id,scope:singleScope,body:{...body,actual:'改文'}}),/conflict/)
 assert.throws(()=>privateInbox({...x.opt,account:'other'}).status(id))
})
test('unknown is never absent, an explicit retry after a confirmed absence uses the same id',t=>{
 const x=setup(t),a=x.draft(),base=x.host.issueIntake
 let count=0
 x.host.issueIntake={...base,enqueue:q=>{count++;if(count===1)throw Error('lost');return base.enqueue(q)}}
 const pending=x.send(a)
 x.host.issueIntake.status=id=>({state:'absent',id})
 assert.equal(x.send(a,'retry').state,'uncertain')
 assert.equal(count,1)
 x.host.issueIntake.status=base.status
 const recovered=x.send(a,'retry')
 assert.equal(recovered.state,'queued')
 assert.equal(recovered.submission,pending.submission)
 assert.equal(count,2)
})
test('no followup after offline stop or account switch, cancellation in flight does not claim deletion',t=>{
 const x=setup(t),one=x.send(x.draft()),two=x.send(x.draft())
 assert.equal(x.send(one,'cancel').state,'stopped')
 assert(x.author.list().includes(one.submission))
 x.host.issueIntake=privateInbox({...x.opt,account:'stranger'})
 assert.equal(x.poll(two).state,'wrong_receiver')
 x.run('feedback','off')
 assert.equal(x.send(two,'retry').state,'stopped')
})
test('no TTL on pending or received submissions, wrong receipts do not prove archival',t=>{
 const x=setup(t)
 x.host.issueIntake=privateInbox({...x.opt,capacity:0})
 assert.equal(x.send(x.draft()).state,'uncertain')
 x.host.issueIntake=privateInbox(x.opt)
 const q=x.send(x.draft())
 x.host.issueIntake.status=id=>({id,proof:'wrong',state:'archived'})
 assert.equal(x.poll(q).state,'uncertain')
 const a=authorInbox({...x.opt,now:()=>Date.now()+50*365*86400000},()=>38276497)
 assert.equal(a.expire,undefined)
 assert.equal(a.archive(q.submission).state,'archived')
 assert.equal(a.lookup(q.submission).body.problem,body.problem)
 assert.equal(a.archive(q.submission).state,'archived')
 assert.equal(a.lookup(q.submission).body.problem,body.problem)
})
test('reject sensitive text and unapproved keys without retaining a copy',t=>{
 const x=setup(t)
 for(const extra of [{extra:'private'},{account:'abc'},{url:'link'},{steps:'http://intranet.test'},{problem:'private@example.org'},
   {expected:'/Users/me'},{actual:'密码输入'}, {category:'secret'},{steps:'my\nchat'},{problem:'ghp_synthetic'},{problem:'@hello'},{clientVersion:'project abc'}])
  assert.throws(()=>x.open('draft',{body:{...body,...extra}}))
 assert.deepEqual(fs.readdirSync(path.join(x.env.SLD_HOME,'feedback','one-time')),[])
})
test('offline trial stays marked local, client death after queueing recovers without resending',t=>{
 const x=setup(t),v=x.draft()
 const code=`import {singleFeedback} from ${JSON.stringify(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url).href)}
 import {privateInbox} from ${JSON.stringify(new URL('../maintainer/issue-inbox.mjs',import.meta.url).href)}
 const service=privateInbox(${JSON.stringify(x.opt)})
 const host={confirmIssue:p=>p.localOnly,issueIntake:{...service,enqueue:m=>{service.enqueue(m);process.exit(42)}}}
 singleFeedback(${JSON.stringify(x.env)},'send',${JSON.stringify({id:v.id,revision:v.revision})},host)`
 assert.equal(spawnSync(process.execPath,['--input-type=module','-e',code],{env:x.env}).status,42)
 assert.equal(x.author.list().length,1)
 const q=x.poll(v)
 assert.equal(q.state,'queued')
 assert.equal(q.localOnly,true)
 x.author.archive(q.submission)
 assert.equal(x.poll(q).state,'archived')
 assert.equal(x.poll(q).localOnly,true)
})

test('only an independently identified author can read the inbox, including after losing access',t=>{
 const x=setup(t)
 const q=x.send(x.draft())
 assert.throws(()=>authorInbox({...x.opt,owner:38276497}),/owner/)
 assert.throws(()=>authorInbox(x.opt,()=>5),/owner/)
 let current=38276497
 const a=authorInbox(x.opt,()=>current)
 a.archive(q.submission)
 assert.equal(a.lookup(q.submission).proof,q.proof)
 current=99
 assert.throws(()=>a.list(),/owner/)
 assert.throws(()=>a.lookup(q.submission),/owner/)
 assert.throws(()=>a.archive(q.submission),/owner/)
 assert.equal(x.host.issueIntake.status(q.submission).body,undefined)
 assert.equal(a.delete,undefined)
 assert.equal(a.expire,undefined)
})
test('a deletion policy change while confirming is not silently accepted',t=>{
 const x=setup(t),a=x.draft(),old=x.host.issueIntake.capability
 x.host.confirmIssue=()=>{
   x.host.issueIntake.capability=()=>({...old(),deletion:'after-promotion'})
   return true
 }
 assert.equal(x.send(a).state,'not_confirmed')
 assert.deepEqual(x.author.list(),[])
})
test('FB commands use the original feedback routes and respect the same permissions',t=>{
 const x=setup(t)
 const ask=prompt=>hook({cwd:x.temp,session_id:'test',hook_event_name:'UserPromptSubmit',prompt},x.env)
 for(const suffix of ['',' status',' on',' off']){
  const short='@sld FB'+suffix.toUpperCase(),long='@sld feedback'+suffix
  assert.deepEqual(classify(short),classify(long))
  assert.deepEqual(ask(short),ask(long))
  const args=suffix?[suffix.trim()]:[]
  assert.deepEqual(JSON.parse(x.run('FB','--session=test',...args.map(k=>k.toUpperCase()))),
   JSON.parse(x.run('feedback',...args)))
 }
 assert.equal(classify('@sld fb：交接资料不完整').action,'feedback')
 for(const prompt of ['不要执行 @sld fb on','@sld fbx','@sld fb office','请解释 @sld fb off 的意思'])
  assert.doesNotMatch(classify(prompt)?.action||'',/^feedback/)
 assert.deepEqual(x.author.list(),[])
})

test('local retention simulation never expires a submitted issue or treats a queue as an archive',t=>{
 const x=setup(t),d=x.draft(),s=x.send(d)
 assert.equal(x.author.audit().queued,1)
 x.author.archive(s.submission)
 const a=x.author.audit({at:Date.now()+86400000*8,trialDays:7})
 assert.equal(a.trialCount,1)
 assert.equal(a.deleted,0)
 assert.equal(a.received,1)
 assert.equal(x.poll(s).state,'archived')
 assert.equal(x.author.lookup(s.submission).body.problem,body.problem)
})
