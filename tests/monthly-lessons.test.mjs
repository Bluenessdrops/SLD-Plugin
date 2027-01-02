import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {issue,repaired,lesson,project} from '../maintainer/simulation.mjs'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {localProfile} from './storage-fixture.mjs'
import {example,manifest,urls,summary,service} from './resource-fixture.mjs'
import {hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {cli,hook,lessonSubmission,authorMonthly} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {lessonScope,lessonBody} from '../plugins/sld/skills/sld/scripts/lesson-body.mjs'
import {external,rememberPolicy} from '../plugins/sld/skills/sld/scripts/resources.mjs'
import {privateFeedback,destination} from '../plugins/sld/skills/sld/scripts/sharing.mjs'

function writer(t){
  const env=localProfile(t),m=manifest(),source=service()
  const reader=link=>({...source.publicSource(link),files:m.files,license:m.license,attribution:'Team'})
  const [{id}]=external(env,'save',{urls:[urls[0]],focus:'PRIVATE'},reader)
  external(env,'progress',{...m,id,covered:m.files,verifySource:true},reader)
  const proposal=external(env,'candidate',{...example,id},reader)
  const posts=[],receipts=new Map(),revoked=[]
  const serviceAPI={
    capability:()=>({...source.config,scope:lessonScope}),
    enqueue(p){
      posts.push(p)
      const r={id:p.id,proof:hash({scope:lessonScope,...p.body}),state:'queued'}
      receipts.set(p.id,r)
      return r
    },
    status:id=>receipts.get(id)??{id,state:'absent',authoritative:true},
    withdraw(id,key){
      assert.equal(createHash('sha256').update(key).digest('hex'),posts.at(-1).verifier)
      revoked.push(id)
      return {...receipts.get(id),state:'withdrawing'}
    }}
  const host={authenticatedAccount:'guest',projectId:'PRIVATE2',lessonIntake:serviceAPI,publicSource:reader,delivered:true}
  const call=(op,p,changes)=>lessonSubmission(env,op,p,{...host,...changes})
  const preview=(patch={},changes)=>call('preview',{...proposal,lesson:{...summary,...patch}},changes)
  return {preview,host,call,env,posts,receipts,revoked,source,serviceAPI}
}
const yes={confirmLesson:()=>true}
test('sharing a method needs current public evidence and dedicated consent for this exact projection',t=>{
  const {preview,call,env,posts,source}=writer(t)
  for(const s of ['PRIVATE','PRIVATE2','https://example.org','foo@sample.org','Token','一二三\u200b','/a/b'])
    assert.throws(()=>preview({rule:s}))
  assert.throws(()=>preview({basis:'retested'}))
  assert.throws(()=>preview({extra:'raw'}))
  assert.throws(()=>preview({},{delivered:false}))
  const draft=preview()
  assert.throws(()=>call('show',draft,{authenticatedAccount:'someone'}))
  assert.equal(call('send',{...draft,confirm:true}).state,'not_confirmed')
  assert.equal(call('send',draft,{confirmLesson:()=>false}).state,'not_confirmed')
  source.allow.delete(urls[0])
  assert.throws(()=>call('send',draft,yes))
  assert.equal(posts.length,0)
  source.allow.add(urls[0])
  assert.equal(call('send',draft,{confirmLesson(p){
    assert.deepEqual(p.preview,draft.preview)
    p.preview.lesson.scenario='untrusted'
    return true
  }}).state,'queued')
  assert.deepEqual(posts[0].body,draft.preview)
  assert.deepEqual(Object.keys(posts[0]).sort(),['body','id','verifier'])
  assert.doesNotMatch(JSON.stringify(posts),/PRIVATE|github\.com|layout\.md/)
  assert.equal(call('send',draft,yes).state,'queued')
  const next=preview()
  assert.equal(call('cancel',next).state,'cancelled')
  assert.equal(call('send',next,yes).preview,undefined)
  assert.equal(posts.length,1)
  assert.equal(privateFeedback(env,'status').route,'local')
})
test('a missing or lost reply reuses one receipt and needs fresh consent only for retransmission',t=>{
  const {serviceAPI,preview,call,posts,receipts}=writer(t)
  const d=preview(),submit=serviceAPI.enqueue
  let first
  serviceAPI.enqueue=p=>{first=p;throw Error('offline')}
  assert.equal(call('send',d,yes).state,'uncertain')
  assert.equal(call('retry',d).state,'not_confirmed')
  serviceAPI.enqueue=p=>{submit(p);throw Error('lost ack')}
  assert.equal(call('retry',d,yes).state,'uncertain')
  assert.deepEqual(first,posts[0])
  assert.equal(call('retry',d).state,'queued')
  receipts.get(d.id).state='archived'
  assert.equal(call('poll',d).preview,undefined)
  assert.equal(call('withdraw',d).state,'not_confirmed')
  assert.equal(call('withdraw',d,{confirmWithdrawal:()=>true}).state,'withdrawing')
  receipts.get(d.id).state='withdrawn'
  serviceAPI.withdraw=serviceAPI.status
  assert.equal(call('poll',d).state,'withdrawn')
  assert.equal(call('retry',d,yes).state,'withdrawn')
  assert.equal(posts.length,1)
})
test('pre-send revocation blocks posting, in-flight revocation requests withdrawal',t=>{
  const {serviceAPI,preview,call,env,revoked,posts}=writer(t)
  const d=preview()
  assert.throws(()=>call('send',d,{confirmLesson(){privateFeedback(env,'off');return true}}))
  assert.equal(posts.length,0)
  const after=preview(),submit=serviceAPI.enqueue
  serviceAPI.enqueue=p=>{submit(p);privateFeedback(env,'off');throw Error('timeout')}
  assert.equal(call('send',after,yes).state,'withdrawing')
  assert.deepEqual(revoked,[after.id])
  const pending=preview()
  rememberPolicy(env,[urls[0]],[],['recommend'])
  assert.throws(()=>call('send',pending,yes))
  assert.equal(posts.length,1)
})

const indexPath='author/monthly/index.json',draftPath='author/monthly/review.json'
function ownerRepo(t){
  const env=localProfile(t)
  const user={id:38276497,login:'Bluenessdrops'},files=new Map(),reads=[]
  const repo={id:1507096274,private:true,visibility:'private',permissions:{push:true},
    full_name:destination,owner:{id:user.id},default_branch:'main'}
  function put(path,value){
    const data=Buffer.from(JSON.stringify(value)+'\n')
    const sha=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')
    files.set(path,{sha,type:'file',path,encoding:'base64',content:data.toString('base64')})
    return sha
  }
  function api(k,payload){
    const base='repos/'+destination
    if(k==='user')return user
    if(k===base)return repo
    assert.ok(k.startsWith(base+'/contents/'))
    const path=k.slice((base+'/contents/').length)
    reads.push(path)
    if(payload){
      assert.equal(path,draftPath)
      assert.equal(payload.sha,files.get(path)?.sha)
      put(path,JSON.parse(Buffer.from(payload.content,'base64')))
    }
    return files.get(path)??null
  }
  const index={schema:1,cursor:0,rows:{}}
  put(indexPath,index)
  const at='2026-01-31T00:00:00.000Z',now='2026-03-01T00:00:00.000Z'
  const author=(action,options={})=>authorMonthly(env,action,{session:'session',point:'startup',now,...options},api)
  function add(report,id=randomUUID(),summary=null,time){
    const old=index.rows[id]
    const sha=put('community/v4/'+id+'.json',{id,report})
    const changed=++index.cursor
    index.rows[id]={sha,at:old?.at??time??at,updated:time??(old?now:at),active:!!report,first:old?.first??changed,changed,
      revision:(old?.revision??0)+1,kind:report?.scope||report?.kind||old.kind,summary}
    put(indexPath,index)
    return id
  }
  const method=()=>add({scope:lessonScope,body:lessonBody({lesson:summary,verification:'unverified',version:example.version})},
    undefined,{category:'method',key:hash(summary.rule),verification:'unverified'})
  return {user,repo,author,add,api,files,now,method,env,reads}
}
const okay={confirm:()=>true}
const sample={schema:4,kind:'review',workflow:'design',mode:'extend',targets:1,environments:[],
  checks:[],tools:[],toolUnionMs:null,turns:[],experience:[],lessons:[],project:null}
test('owner-only reminder uses a calendar month, honors snooze, no busy or duplicate prompts',t=>{
  const {author,method,user,repo,env,api}=ownerRepo(t)
  assert.equal(author('reminder'),null)
  assert.equal(author('generate',okay).state,'empty')
  method()
  const due=author('status').dueAfter
  assert.equal(due,'2026-02-28T00:00:00.000Z')
  assert.equal(author('reminder',{now:due}),null)
  assert.equal(author('reminder',{busy:true}),null)
  const reminder=author('reminder')
  assert.equal(reminder.choices.length,2)
  assert.equal(author('reminder'),null)
  assert.equal(author('skip',okay).snooze,'2026-03-08T00:00:00.000Z')
  assert.equal(author('reminder',{session:'other'}),null)
  assert.ok(author('reminder',{session:'other',now:'2026-03-08T00:00:00.000Z'}))
  const args=['feedback','monthly','status']
  assert.throws(()=>cli(args,env,env.HOME,undefined,undefined,{github:api}))
  env.SLD_AUTHOR_LIBRARY='1'
  assert.equal(JSON.parse(cli(args,env,env.HOME,undefined,undefined,{github:api})).active,1)
  assert.match(JSON.stringify(hook({session_id:'foo',cwd:env.HOME,hook_event_name:'SessionStart'},env)),/monthly reminder/)
  repo.private=false
  assert.throws(()=>author('show'))
  repo.private=true
  user.id++
  assert.throws(()=>author('status'))
})
test('draft review binds exact evidence, withdrawals remove text and invalidate approval and old totals',t=>{
  const {author,add,method,files}=ownerRepo(t)
  const id=method()
  assert.throws(()=>author('generate'))
  assert.equal(author('inspect',{receipt:id}).requiresIndependentReview,true)
  const d=author('generate',okay)
  assert.equal(d.state,'draft')
  assert.equal(d.summaries,1)
  assert.match(d.report.body,/当前有效学习摘要 1 份/)
  assert.doesNotMatch(d.report.body,/设置列表|尾部操作/)
  assert.equal(author('sources').receipts[0].inLatest,true)
  assert.equal(author('generate',okay).state,'empty')
  assert.throws(()=>author('approve',{...okay,version:'stale'}))
  assert.equal(author('approve',{confirm:({report})=>report.proof===d.report.proof}).approved.proof,d.report.proof)
  add(null,id)
  assert.throws(()=>author('inspect',{receipt:id}))
  assert.equal(author('show').report,null)
  assert.throws(()=>author('approve',okay))
  const revised=author('generate',okay)
  assert.equal(revised.approved,null)
  assert.match(revised.report.body,/当前有效学习摘要 0 份/)
  assert.match(revised.report.body,/其中撤回 1 份/)
  assert.equal(author('withdraw',okay).state,'withdrawn')
  assert.equal(author('show').report,null)
  files.get(indexPath).sha='a'.repeat(40)
  assert.throws(()=>author('status'))
})
test('conflicting edits stop the write and resume statistics from verified unchanged records',t=>{
  const {author,add,files,reads}=ownerRepo(t)
  const first=add(sample),second=add(sample),p=id=>'community/v4/'+id+'.json'
  const original=files.get(p(second))
  files.delete(p(second))
  assert.throws(()=>author('generate',okay))
  files.set(p(second),original)
  assert.throws(()=>author('generate',{confirm(){add(sample);return true}}))
  assert.equal(files.has(draftPath),false)
  assert.equal(author('generate',okay).active,3)
  assert.equal(reads.filter(x=>x===p(first)).length,1)
  add({...sample,targets:2},first)
  const changed=author('generate',okay)
  assert.equal(changed.active,3)
  assert.match(changed.report.body,/修订或撤回 1 份/)
  assert.equal(author('status').additions,0)
})

const monthEntry=id=>'community/v4/'+id+'.json'
const onVersion=sld=>({client:'codex',clientVersion:'0.180.0',phase:'review',provider:null,model:null,effort:null,sld})
const firstMonth='2028-01-31T23:59:59.000Z',secondMonth='2028-02-29T23:59:59.000Z',thirdMonth='2028-03-31T23:59:59.000Z'
test('V24 amended and fully withdrawn months are restated without inflating new events or claiming a pass rate',t=>{
  const {add,author,reads,files}=ownerRepo(t)
  const old={...sample,checks:issue([...repaired,'recurred']),environments:[onVersion('0.24.1')]}
  const latest={...sample,kind:'acceptance',checks:issue(['found','repair','repair-failed']),environments:[onVersion('0.25.2')]}
  const one=add(old,undefined,null,firstMonth)
  const two=add(latest,undefined,null,secondMonth)
  add(project,undefined,null,secondMonth)
  add(lesson,undefined,null,secondMonth)
  const options={...okay,now:secondMonth}
  const initial=author('generate',options)
  const body=initial.report.body
  assert.match(body,/记录 2 条问题。首次发现 2 条，复发 1 次，修复尝试 2 次，修复失败 1 次/)
  assert.match(body,/0\.24\.1　报告 1 份，复发 1 次，修复失败 0 次/)
  assert.match(body,/0\.25\.2　报告 1 份，复发 0 次，修复失败 1 次/)
  assert.match(body,/逐稿首检及最终通过率未知/)
  assert.equal(author('approve',options).state,'approved')
  add({...latest,checks:issue(repaired)},two,null,thirdMonth)
  add(null,one,null,thirdMonth)
  files.delete(monthEntry(one))
  add({...sample,checks:issue(['found'],{rule:'clip'})},undefined,null,thirdMonth)
  const now={...okay,now:thirdMonth}
  assert.equal(author('show',now).report,null)
  assert.equal(author('show',now).approved,null)
  const rev=author('generate',now)
  assert.deepEqual([rev.active,rev.approved,rev.through],[4,null,7])
  assert.match(rev.report.body,/本次新增 1 份，修订或撤回 2 份，其中撤回 1 份/)
  for(const row of ['2028-01 | 0 | 1 | 0 | 0 | 0 | 0','2028-02 | 0 | 1 | 0 | 0 | 1 | 0','2028-03 | 1 | 0 | 1 | 0 | 1 | 0'])
    assert.ok(rev.report.body.includes('| '+row+' |'),row)
  assert.doesNotMatch(rev.report.body,/0\.24\.1/)
  assert.match(rev.report.body,/0\.25\.2　报告 1 份，复发 0 次，修复失败 0 次/)
  assert.equal(reads.filter(p=>p===monthEntry(one)).length,1)
  assert.equal(reads.filter(p=>p===monthEntry(two)).length,2)
  assert.equal(author('generate',now).state,'empty')
  const verified=author('sources',now).receipts
  assert.equal(verified.filter(r=>r.inLatest).length,4)
  assert.equal(verified.find(r=>r.id===two).at,secondMonth)
  assert.equal(verified.find(r=>r.id===one).active,false)
})
test('V24 a force-stopped process resumes only intact facts, a cold second client sees the same committed report',t=>{
  const {env,add,author,api,files,reads,repo,user,now}=ownerRepo(t)
  const other=localProfile(t)
  const ids=Array.from({length:4},(_,i)=>add({...sample,targets:i+1,checks:issue(repaired)}))
  // The subprocess has only an in-memory fixture and its own temporary profile.
  // Stop as the third receipt is requested, before any report can be committed.
  const entry=new URL('../plugins/sld/skills/sld/scripts/author-monthly.mjs',import.meta.url)
  const code=[
    'import fs from "node:fs"',
    'import {authorMonthly} from '+JSON.stringify(entry.href),
    'const {user,repo,files,stop,now}=JSON.parse(fs.readFileSync(0,"utf8"))',
    'const base="repos/"+repo.full_name',
    'authorMonthly(process.env,"generate",{confirm:()=>true,now},(key,payload)=>{',
    ' if(payload)throw Error("Unexpected write")',
    ' if(key==="user")return user',
    ' if(key===base)return repo',
    ' if(key===base+"/contents/"+stop){fs.writeSync(1,"interrupt");process.kill(process.pid,"SIGKILL")}',
    ' return files[key.slice((base+"/contents/").length)]??null',
    '})'
  ].join('\n')
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],{
    cwd:env.HOME,env:{...env,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})},encoding:'utf8',timeout:15000,
    input:JSON.stringify({repo,user,stop:monthEntry(ids[2]),now,files:Object.fromEntries(files)})})
  assert.equal(child.stdout,'interrupt',child.stderr)
  if(process.platform!=='win32')assert.equal(child.signal,'SIGKILL')
  assert.notEqual(child.status,0)
  const cache=path.join(env.SLD_HOME,'monthly','resume')
  assert.equal(fs.readdirSync(cache).length,2)
  const first=path.join(cache,hash([ids[0],files.get(monthEntry(ids[0])).sha,'v1'])+'.json')
  fs.writeFileSync(first,'{"facts":')
  assert.equal(authorMonthly(other,'show',{now},api).report,null)
  assert.equal(files.has(draftPath),false)
  const result=author('generate',okay)
  assert.equal(result.active,4)
  assert.match(result.report.body,/首次发现 4 条/)
  assert.deepEqual(ids.map(id=>reads.filter(p=>p===monthEntry(id)).length),[1,0,1,1])
  assert.equal(fs.readdirSync(cache).length,4)
  assert.equal(authorMonthly(other,'show',{now},api).report.proof,result.report.proof)
  assert.equal(authorMonthly(other,'generate',{...okay,now},api).state,'empty')
  assert.equal(fs.existsSync(path.join(other.SLD_HOME,'monthly','resume')),false)
})
test('V24 two devices handle lost replies, competing draft writes, approval and source changes',t=>{
  const {env,add,author,api,files,now}=ownerRepo(t)
  const b=localProfile(t)
  const call=(client,op,port=api,opt={})=>authorMonthly(client,op,{...okay,now,...opt},port)
  const id=add(sample)
  const before=author('status').version
  let winner,writes=0
  assert.throws(()=>call(env,'generate',api,{confirm(){
    winner=call(b,'generate')
    return true
  }}),/处理期间发生变化/)
  assert.equal(author('show').report.proof,winner.report.proof)
  assert.throws(()=>call(env,'approve',api,{version:before}),/版本已改变/)
  assert.throws(()=>call(env,'approve',api,{confirm(){add({...sample,targets:4},id);return true}}),/处理期间发生变化/)
  assert.equal(author('show').report,null)
  const saved=files.get(draftPath)
  const offline=(key,payload)=>{
    if(payload)throw Error('connection lost before save')
    return api(key)
  }
  assert.throws(()=>call(b,'generate',offline),/未核实保存/)
  assert.equal(files.get(draftPath),saved)
  const lost=(key,payload)=>{
    const response=api(key,payload)
    if(payload){writes++;throw Error('lost reply after save')}
    return response
  }
  const reply=call(env,'generate',lost)
  assert.equal(reply.state,'draft')
  assert.equal(call(b,'generate').state,'empty')
  assert.equal(call(b,'approve',lost).approved.proof,reply.report.proof)
  assert.equal(writes,2)
  assert.equal(author('show').approved.proof,reply.report.proof)
  assert.throws(()=>call(env,'approve'),/不可核准/)
  add(null,id)
  assert.equal(call(b,'show').approved,null)
  assert.equal(call(b,'show').report,null)
  assert.equal(call(b,'generate').active,0)
  assert.equal(author('status').through,3)
})
test('V24 the leap-month boundary, seven-day snooze and no-change rule survive a client switch',t=>{
  const {env,add,api}=ownerRepo(t)
  const second=localProfile(t)
  add(sample,undefined,null,firstMonth)
  const ask=(client,now,op='reminder',opts={})=>authorMonthly(client,op,{...okay,now,session:'test',point:'startup',...opts},api)
  assert.equal(ask(env,secondMonth,'status').dueAfter,secondMonth)
  assert.equal(ask(env,secondMonth),null)
  const due='2028-03-01T00:00:00.000Z'
  assert.equal(ask(env,due,'reminder',{busy:true}),null)
  assert.ok(ask(env,due))
  assert.equal(ask(env,due),null)
  assert.equal(ask(env,due,'skip').snooze,'2028-03-08T00:00:00.000Z')
  assert.equal(ask(second,'2028-03-07T23:59:59.999Z'),null)
  assert.ok(ask(second,'2028-03-08T00:00:00.000Z'))
  assert.equal(ask(second,thirdMonth,'generate').active,1)
  assert.equal(ask(env,'2028-06-01T00:00:00.000Z','reminder',{session:'after'}),null)
})
