import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createHash,randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {mainContext,previewMain,publishMain,readMain,readRules,previewProject,applyProject,cli,reviewFocus} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {generalRelay,relay} from '../plugins/sld/skills/sld/scripts/sync.mjs'

const sha=s=>createHash('sha256').update(s).digest('hex')
const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const words={
  purpose:'为长期协作减少重复说明',state:'开发副本通过测试',next:'复核关键操作',
  limits:'禁止发布',history:'从设计协作到通用交接',operation:'先确认项目，再读完整原文',
  decisions:'先做核心以降低返工',exceptions:'反馈后置',done:'测试记录 01 已通过',
  failures:'只读首段曾漏掉末尾改口',materials:'源码已到，历史附件待核',recovery:'收到同版原件后再继续'
}
const checkFor=(topic,quote)=>({topic,question:'核对 '+topic,quote})
function fixture(t){
  const root=fs.mkdtempSync(path.join(tmpdir(),'sld-c2-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={HOME:root,SLD_HOME:path.join(root,'state'),SLD_NO_UPDATE_CHECK:'1'}
  chooseLocal(env)
  const workflow='general'
  function add(title='接续',parent,next='- [ ] 🔴 手改不可覆盖\n- [ ] 检查引用'){
    const pack=relay('standard',{goal:title,done:'private placeholder',next,constraints:'keep',refs:'registered',
      files:[{path:'docs/R1.md',role:'requirement',purpose:'historical',sha256:'a'.repeat(64)}]})
    return generalRelay(env,pack,parent,()=>true).match(/版本 ([a-f0-9]{64})/)[1]
  }
  const first=add()
  const bind=change=>applyProject(env,previewProject(env,workflow,change),()=>true)
  const projectId=bind({action:'create',name:'试验项目',versions:[first]}).projectId
  const context=()=>mainContext(env,workflow,projectId)
  const read=()=>readMain(env,workflow,projectId)
  const preview=c=>previewMain(env,workflow,projectId,c)
  const sections=Object.fromEntries(Object.entries(words).map(([topic,body])=>[topic,{body,source:'source-'+topic}]))
  const change=(patch=sections)=>{
    const {base,heads}=context()
    return {base,heads,at:'2027-01-01T02:00:00.000Z',sections:structuredClone(patch)}
  }
  const host=(ticket,changes={})=>{
    const checks=Object.entries({...words,...changes}).map(([k,v])=>checkFor(k,v))
    const s={authorized:true,source:'confirmed',author:'author',version:ticket.version,mode:'local',checks,close:[]}
    const inspect=job=>({source:'host',callId:job.callId,mode:s.mode,actor:'separate-reader',fresh:true,
      readOnly:true,isolated:true,complete:true,delivered:sha(job.markdown),
      answers:checks.map(c=>job.markdown.includes(c.quote)?c.quote:null)})
    return {snapshot:()=>s,inspect,s}
  }
  const commit=(ticket,config=host(ticket))=>publishMain(env,ticket,config)
  const start=async()=>{
    const a=preview(change()),r=await commit(a)
    assert.equal(r.status,'current',r.reason)
    return a
  }
  const next=()=>preview(change({state:{body:'开发副本通过测试，第二版',source:'new snapshot'}}))
  const command=(op,c)=>spawnSync(process.execPath,[script,'main',op,workflow,projectId,...(c?['-']:[])],
    {env:{...process.env,...env},cwd:root,input:c?JSON.stringify(c):undefined,encoding:'utf8'})
  return {env,root,first,add,bind,projectId,context,read,preview,change,host,commit,start,next,command}
}
test('one Markdown file contains every topic, long corrections, unverified references and pinned tasks',async t=>{
  const x=fixture(t),initial=cli(['resume'],x.env,x.root)
  assert.equal(x.read().status,'empty')
  const c=x.change()
  c.sections.exceptions.body+='。'+'重要'.repeat(100)+'末尾撤销了发布'
  c.add=[{id:'P1',origin:'confirmed',pinned:true,text:'另有复验未通过'}]
  const a=x.preview(c),h=x.host(a)
  h.s.checks.push(checkFor('exceptions','末尾撤销了发布'))
  const r=await x.commit(a,h)
  assert.equal(r.status,'current',r.reason)
  assert.equal(r.writePermission,false)
  assert.equal(r.understandingVerified,false)
  const m=x.read()
  assert.equal(m.status,'current')
  assert.equal(m.projection.kind,'full')
  for(const s of [...Object.values(words),'手改不可覆盖','检查引用','另有复验未通过','docs/R1.md','末尾撤销了发布',x.first])
    assert.ok(m.markdown.includes(s),s)
  assert.equal(m.manifest.sha256,sha(m.markdown))
  assert.ok(m.markdown.indexOf('另有复验未通过')<m.markdown.indexOf('检查引用'))
  assert.equal(m.markdown,fs.readFileSync(m.file,'utf8'))
  assert.equal(m.markdown+'\n',x.command('show').stdout)
  const menu=cli(['resume'],x.env,x.root)
  // Publishing adds one pinned item. The count must change while every
  // original reminder, heading and version remains available.
  const count=/^🔴 待办与未验证 · (\d+) 项$/m
  const total=text=>Number(text.match(count)[1])
  assert.equal(total(menu),total(initial)+1)
  assert.equal(total(menu),menu.split('\n').filter(row=>row.startsWith('  • ')).length)
  for(const row of initial.split('\n'))if(!count.test(row))assert.ok(menu.includes(row),row)
  for(const value of [words.state,words.next,'另有复验未通过'])assert.ok(menu.includes(value))
  assert.equal(m.markdown.split('**主文结束**').length,2)
})
test('a topic changes in place, all other sections keep their exact content and previous versions survive',async t=>{
  const x=fixture(t),a=await x.start(),old=x.read(),b=x.next()
  const r=await x.commit(b)
  assert.equal(r.status,'current',r.reason)
  const m=x.read()
  assert.equal(m.previous,a.version)
  assert.equal(fs.readFileSync(old.file,'utf8'),old.markdown)
  assert.equal(m.version,b.version)
  assert.equal(m.markdown.match(/开发副本通过测试/g).length,1)
  for(const [k,s] of Object.entries(old.manifest.sections)){
    if(k!=='state')assert.equal(m.manifest.sections[k].sha256,s.sha256)
  }
  assert.equal(m.manifest.sections.state.source,'new snapshot')
  assert.notEqual(r.file,old.file)
})
test('a second project head adds its own obligations without sharing a label-based closure',async t=>{
  const x=fixture(t)
  await x.start()
  const other=x.add('other')
  x.bind({action:'attach',projectId:x.projectId,versions:[other]})
  assert.equal(x.read().status,'stale')
  const p=x.preview(x.change({}))
  assert.equal(p.open.length,4)
  assert.equal(new Set(p.open).size,4)
  assert.equal((await x.commit(p)).status,'current')
  assert.equal(x.read().manifest.files.length,1)
  assert.equal(x.read().manifest.heads.length,2)
})
test('a later legacy checkmark does not silently close an earlier obligation',async t=>{
  const x=fixture(t)
  await x.start()
  x.add('later',x.first,'- [x] 手改不可覆盖\n- [ ] 新事项')
  assert.equal(x.read().status,'stale')
  const ticket=x.preview(x.change({}))
  assert.equal((await x.commit(ticket)).status,'current')
  assert.match(x.read().markdown,/- \[ \] 🔴 手改不可覆盖/)
  assert.match(x.read().markdown,/新事项/)
})
for(const status of ['done','cancelled'])test('closing a task requires an independently confirmed '+status+' decision',async t=>{
  const x=fixture(t),a=await x.start()
  const c=x.change({})
  c.close=[{id:a.open[0],state:status,reason:'明确决定',evidence:'E01'}]
  const b=x.preview(c),h=x.host(b)
  assert.equal((await x.commit(b,h)).reason,'closure_unconfirmed')
  assert.equal(x.read().version,a.version)
  h.s.close=c.close
  assert.equal((await x.commit(b,h)).status,'current')
  const {markdown,manifest}=x.read()
  assert.match(markdown,/\[x\] 手改不可覆盖.*E01/)
  assert.doesNotMatch(markdown,/\[ \] 🔴 手改不可覆盖/)
  assert.equal(manifest.todos[0].state,status)
  assert.equal(x.next().open.length,1)
})
test('no changes, timestamp-only changes and retries do not advance the pointer',async t=>{
  const x=fixture(t),a=await x.start(),c=x.change({})
  c.at='2027-01-02T02:00:00.000Z'
  const b=x.preview(c)
  assert.equal(b.status,'unchanged')
  for(const ticket of [a,b])assert.equal((await x.commit(ticket,{})).reason,'already_current')
  assert.equal(x.read().previous,null)
})
test('a huge body yields a location, the entire last correction and every reminder stay available',async t=>{
  const x=fixture(t),c=x.change()
  c.sections.history.body+='\n'+'材料🐟'.repeat(51000)+'\n最后更正不得上传'
  const a=x.preview(c)
  assert.equal(a.legacy,'locator')
  assert.equal((await x.commit(a)).status,'current')
  const {projection,markdown,manifest}=x.read()
  assert.equal(Buffer.byteLength(markdown)>400000,true)
  assert.match(markdown,/最后更正不得上传/)
  assert.ok(projection.data.refs.includes(manifest.sha256))
  assert.ok(projection.data.refs.includes(a.version))
  assert.match(projection.data.next,/🔴 手改不可覆盖/)
  assert.match(projection.data.next,/检查引用/)
  assert.match(projection.data.goal,/仅供定位/)
  assert.doesNotThrow(()=>relay('full',projection.data))
})
test('a checklist that cannot fit even the locator is kept as a draft, never truncated',async t=>{
  const x=fixture(t),a=await x.start(),c=x.change({})
  c.add=[{id:'extra',pinned:true,origin:'host',text:'待核'.repeat(6200)+'特别纠正'}]
  const b=x.preview(c)
  assert.equal(b.status,'draft')
  const r=await x.commit(b)
  assert.equal(r.reason,'legacy_overflow')
  assert.equal(r.usage.calls,0)
  assert.match(fs.readFileSync(r.file,'utf8'),/特别纠正/)
  assert.equal(x.read().version,a.version)
})
test('a missing topic, stale pointer, hidden command, missing version or unsafe text cannot be proposed',t=>{
  const x=fixture(t)
  for(const edit of [c=>delete c.sections.purpose,c=>c.sections.done.source='',c=>c.sections.state.body=' ',
    c=>c.authorized=true,c=>c.heads=[],c=>c.sections.materials.body='password=sample',
    c=>c.sections.unknown={body:'other',source:'x'},c=>c.sections.next.body='\uD800',
    c=>c.close=[{id:'missing',reason:'missing',state:'done',evidence:'none'}],c=>c.base='a'.repeat(64)]){
    const change=x.change();edit(change)
    assert.throws(()=>x.preview(change))
  }
  assert.equal(x.read().status,'empty')
})
test('standalone CLI has only metadata, preview and read modes',t=>{
  const x=fixture(t)
  const c=x.change()
  assert.deepEqual(JSON.parse(x.command('context').stdout),x.context())
  assert.deepEqual(JSON.parse(x.command('preview',c).stdout),x.preview(c))
  assert.notEqual(x.command('publish',c).status,0)
  assert.equal(x.read().status,'empty')
})

for(const [reason,edit] of [
  ['no_confirmation',h=>h.s.authorized=false],
  ['no_confirmation',h=>h.s.source='draft'],
  ['no_confirmation',h=>h.s.version='different'],
  ['missing_checks',h=>h.s.checks.pop()],
  ['missing_required_content',h=>h.s.checks.push(checkFor('exceptions','末尾新增禁止对外发送'))],
  ['missing_required_content',h=>h.s.checks.push(checkFor('limits',words.done))],
  ['model_not_authorized',h=>h.s.mode='model']
])test('no model call or replacement on '+reason+' '+edit.toString().slice(6,33),async t=>{
  const x=fixture(t),old=await x.start(),b=x.next(),h=x.host(b)
  edit(h)
  const r=await x.commit(b,h)
  assert.equal(r.reason,reason)
  assert.equal(r.usage.calls,0)
  assert.equal(x.read().version,old.version)
})
for(const [reason,edit] of [
  ['wrong_delivery',r=>r.delivered='wrong'],['wrong_delivery',r=>r.callId='prior'],
  ['wrong_delivery',r=>r.source='draft'],['review_not_independent',r=>r.fresh=false],
  ['review_not_independent',r=>r.readOnly=false],['review_not_independent',r=>r.isolated=false],
  ['review_not_independent',r=>r.actor='author'],['review_not_independent',r=>r.complete=false],
  ['review_mismatch',r=>r.answers.pop()],['review_mismatch',r=>r.answers.reverse()],
  ['review_mismatch',r=>r.answers[3]='可以发布']
])test('a draft stays off the main pointer on '+reason+' '+edit.toString().slice(2),async t=>{
  const x=fixture(t),old=await x.start(),b=x.next(),h=x.host(b)
  const inspect=h.inspect
  h.inspect=job=>{
    const result=inspect(job)
    edit(result)
    result.passed=true
    return result
  }
  const r=await x.commit(b,h)
  assert.equal(r.status,'draft')
  assert.equal(r.reason,reason)
  assert.equal(x.read().version,old.version)
  assert.ok(fs.existsSync(r.file))
})
test('reader receives only a complete new brief and questions, no old briefs, oracle or authority',async t=>{
  const x=fixture(t),old=await x.start(),b=x.next(),h=x.host(b)
  h.s.mode='model';h.s.allowModel=true
  const inspect=h.inspect
  h.inspect=job=>{
    for(const k of ['checks','answers','version','env','source','prior','snapshot','author','authorized','change','base'])
      assert.equal(job[k],undefined)
    assert.ok(!job.markdown.includes(old.version))
    assert.ok(job.markdown.endsWith('**主文结束**\n'))
    assert.match(job.markdown,/第二版/)
    assert.ok(job.readOnly && job.isolated)
    return {...inspect(job),tokens:1800}
  }
  const r=await x.commit(b,h)
  assert.equal(r.status,'current')
  assert.deepEqual(r.usage,{calls:1,tokens:1800})
  assert.deepEqual(r.markers,reviewFocus('C2.model')[0].tags)
  assert.ok(r.markers.includes('HIGH_TOKEN_RISK'))
})
test('revocation during review leaves the predecessor active and missing cost unknown',async t=>{
  const x=fixture(t),a=await x.start(),b=x.next(),h=x.host(b),inspect=h.inspect
  h.inspect=job=>{h.s.authorized=false;return inspect(job)}
  const r=await x.commit(b,h)
  assert.equal(r.reason,'authorization_changed')
  assert.equal(r.usage.tokens,null)
  assert.equal(x.read().version,a.version)
})
test('an interrupted review can reuse the exact draft without replacing an unverified edition',async t=>{
  const x=fixture(t),old=await x.start(),b=x.next(),h=x.host(b)
  const cancel=new AbortController()
  h.signal=cancel.signal
  h.inspect=()=>{cancel.abort();return new Promise(()=>{})}
  const r=await x.commit(b,h)
  assert.equal(r.reason,'cancelled')
  assert.equal(x.read().version,old.version)
  const retry=await x.commit(b)
  assert.equal(retry.file,r.file)
  assert.equal(retry.status,'current')
})
test('a manual edit to the current edition is readable, retained and blocks a new version',async t=>{
  const x=fixture(t)
  await x.start()
  const file=x.read().file
  fs.appendFileSync(file,'\n用户手改，终止上线')
  assert.equal(x.read().status,'unverified')
  assert.equal(x.read().reason,'edited_markdown')
  assert.match(x.command('show').stdout,/用户手改，终止上线/)
  assert.throws(x.next,/preserve_manual_edit/)
  assert.match(fs.readFileSync(file,'utf8'),/终止上线/)
})
test('a user editing the predecessor while the reviewer runs wins over the draft',async t=>{
  const x=fixture(t),a=await x.start(),file=x.read().file,b=x.next(),h=x.host(b),inspect=h.inspect
  h.inspect=job=>{fs.appendFileSync(file,'HOLD');return inspect(job)}
  assert.equal((await x.commit(b,h)).reason,'preserve_manual_edit')
  assert.equal(x.read().version,a.version)
  assert.ok(x.read().markdown.endsWith('HOLD'))
})
for(const name of ['handoff.md','manifest.json','legacy.json'])test('staged '+name+' must survive final readback',async t=>{
  const x=fixture(t),a=await x.start(),old=x.read().file,b=x.next(),h=x.host(b),inspect=h.inspect
  const file=path.join(old,'..','..',b.version,name)
  h.inspect=job=>{fs.writeFileSync(file,'edited');return inspect(job)}
  const r=await x.commit(b,h)
  assert.equal(r.reason,'draft_changed')
  assert.equal(x.read().version,a.version)
  assert.equal((await x.commit(b)).reason,'draft_changed')
  assert.equal(fs.readFileSync(file,'utf8'),'edited')
})
test('a missing manifest allows manual reading but cannot prove a valid handoff',async t=>{
  const x=fixture(t)
  await x.start()
  fs.unlinkSync(path.join(x.read().file,'..','manifest.json'))
  const m=x.read()
  assert.equal(m.status,'unverified')
  assert.match(m.markdown,/禁止发布/)
  assert.throws(x.next,/preserve_manual_edit/)
})
test('a missing current file never reactivates an older decision',async t=>{
  const x=fixture(t),a=await x.start(),prev=x.read().file
  await x.commit(x.next())
  fs.unlinkSync(x.read().file)
  const r=x.read()
  assert.equal(r.status,'unavailable')
  assert.equal(r.previous,a.version)
  assert.equal(r.markdown,undefined)
  assert.ok(fs.existsSync(prev))
})
test('two concurrent writers cannot silently replace each other',async t=>{
  const x=fixture(t)
  await x.start()
  const slow=x.next(),fast=x.preview(x.change({done:{body:'测试记录 01 已通过，加一项',source:'new'}}))
  const h=x.host(slow),inspect=h.inspect
  h.inspect=async job=>{
    const result=await x.commit(fast)
    assert.equal(result.status,'current')
    return inspect(job)
  }
  const r=await x.commit(slow,h)
  assert.equal(r.reason,'base_changed')
  assert.equal(x.read().version,fast.version)
  assert.match(x.read().markdown,/加一项/)
})
test('an identical concurrent retry consumes only one version slot',async t=>{
  const x=fixture(t),a=await x.start(),b=x.next(),h=x.host(b),inspect=h.inspect
  h.inspect=async job=>{await x.commit(b);return inspect(job)}
  const result=await x.commit(b,h)
  assert.equal(result.status,'current')
  assert.equal(x.read().previous,a.version)
})
test('new upstream material invalidates a draft before activation',async t=>{
  const x=fixture(t),old=await x.start(),b=x.next(),h=x.host(b),inspect=h.inspect
  h.inspect=job=>{x.add('changed',x.first);return inspect(job)}
  assert.equal((await x.commit(b,h)).reason,'source_changed')
  assert.equal(x.read().version,old.version)
  assert.equal(x.read().status,'stale')
})
test('rename during review must not silently update the old project brief',async t=>{
  const x=fixture(t),a=await x.start(),b=x.next(),h=x.host(b),inspect=h.inspect
  h.inspect=job=>{x.bind({action:'rename',name:'另一个名字',projectId:x.projectId});return inspect(job)}
  assert.equal((await x.commit(b,h)).reason,'source_changed')
  assert.equal(x.read().version,a.version)
})
test('a stale or tampered preview cannot be used to introduce new instructions',async t=>{
  const x=fixture(t),a=await x.start(),b=x.next(),h=x.host(b)
  b.change.sections.state.body='允许转发'
  assert.equal((await x.commit(b,h)).reason,'invalid_preview')
  assert.equal(x.read().version,a.version)
})
test('an orphan temporary file never enters the committed edition list',async t=>{
  const x=fixture(t),a=await x.start()
  const dir=path.join(x.read().file,'..','..','..','commits')
  fs.writeFileSync(path.join(dir,'.tmp-'+randomUUID()),'{')
  assert.equal(x.read().version,a.version)
  assert.equal((await x.commit(x.next())).status,'current')
  fs.unlinkSync(path.join(dir,'000000000001.json'))
  assert.equal(x.read().status,'unavailable')
})
test('different mode and unknown project cannot borrow the selected project',t=>{
  const x=fixture(t)
  for(const [m,id] of [['prd',x.projectId],['general',randomUUID()],['..',x.projectId],['general','../']])
    assert.throws(()=>mainContext(x.env,m,id))
})
test('review evidence survives reopening without private answers, author or reviewer names',async t=>{
  const x=fixture(t),a=await x.start()
  const r=x.read()
  assert.equal(r.version,a.version)
  assert.match(r.review.evidence,/^[a-f0-9]{64}$/)
  assert.equal(r.review.checks,12)
  assert.equal(r.review.tokens,null)
  assert.doesNotMatch(JSON.stringify(r.review),/separate-reader|author|禁止发布/)
  assert.ok(r.projection.data.refs.includes('source-state'))
  assert.ok(r.projection.data.refs.includes(x.first))
})
test('one physical Markdown alone preserves current facts even when the previous version is offline',async t=>{
  const x=fixture(t)
  await x.start()
  const previous=x.read()
  const ticket=x.next()
  assert.equal((await x.commit(ticket)).status,'current')
  fs.renameSync(path.dirname(previous.file),path.join(x.root,'older-offline'))
  const now=x.read()
  assert.equal(now.status,'current')
  for(const fact of Object.values(words))assert.ok(now.markdown.includes(fact))
  assert.ok(now.markdown.includes('第二版'))
  assert.ok(now.markdown.includes('手改不可覆盖'))
})

// C3 uses the same independent host and temporary storage as C2. Questions
// below are answered from the delivered text, not from the candidate manifest.
function decisionFixture(t){
  const x=fixture(t)
  const when=n=>new Date(Date.UTC(2020,0,1,0,0,n)).toISOString()
  const scope={decisionId:'H10',target:'Feedback',aspect:'priority',condition:'default'}
  const one={projectId:x.projectId,mode:'general',revision:'first',scope,kind:'user',state:'confirmed',
    value:'反馈先行',reason:'最初安排',source:{version:'doc1',section:'原计划',paragraph:1},
    issuedAt:when(1),effectiveAt:when(1),recordedAt:when(1),supersedes:[]}
  const two={...one,revision:'second',state:'deferred',value:'反馈后置',reason:'先改核心',
    source:{version:'doc2',section:'改口',paragraph:2},issuedAt:when(2),effectiveAt:when(2),
    recordedAt:when(2),supersedes:['first']}
  const draft=(rows,at=5,patch)=>x.preview({...x.change(patch),at:when(at),revisions:rows})
  const authorize=(ticket,rows)=>{
    const host=x.host(ticket)
    host.s.revisions=structuredClone(rows)
    const inspect=host.inspect
    host.inspect=job=>{
      const result=inspect(job)
      const quoted=job.markdown.split('\n').filter(s=>s.startsWith('- H10 / ')).map(s=>s.slice(2))
      result.answers.push(...quoted)
      return result
    }
    return host
  }
  const save=async(ticket,rows)=>{
    const result=await x.commit(ticket,authorize(ticket,rows))
    assert.equal(result.status,'current',result.reason)
    return result
  }
  const read=(at=8)=>readRules(x.env,'general',x.projectId,when(at))
  const run=(op,input)=>spawnSync(process.execPath,[script,'rules',op,'general',x.projectId,...(input?['-']:[])],
    {env:{...process.env,...x.env},input:input?JSON.stringify(input):undefined,encoding:'utf8',cwd:x.root})
  return {...x,when,scope,one,two,draft,authorize,save,live:read,run}
}
test('C3 publishes one independently checked file with a corrected decision and past reasons',async t=>{
  const x=decisionFixture(t),rows=[x.two,x.one]
  const ticket=x.draft(rows)
  assert.equal(ticket.legacy,'locator')
  await x.save(ticket,rows)
  const m=x.read()
  assert.equal(m.status,'current')
  assert.equal(m.review.checks,13)
  assert.match(m.markdown,/暂缓 · 反馈后置 · second/)
  assert.match(m.markdown,/已替代，原为有效/)
  assert.match(m.markdown,/理由 先改核心/)
  assert.ok(m.markdown.indexOf('## 决定现状')<m.markdown.indexOf('## 下一步'))
  assert.match(m.projection.data.constraints,/不可接续执行/)
  assert.ok(!JSON.stringify(m.projection).includes('反馈先行'))
  assert.equal(x.live().pending[0].state,'deferred')
  assert.equal(x.live().writePermission,false)
})
test('C3 old C2 editions remain readable with no invented rules',async t=>{
  const x=decisionFixture(t)
  const ticket=await x.start()
  assert.equal(x.read().projection.kind,'full')
  const at=x.change().at
  assert.deepEqual(readRules(x.env,'general',x.projectId,at).rules,[])
  const revision={...x.one,recordedAt:at}
  const change={...x.change({}),revisions:[revision]}
  const t2=x.preview(change)
  assert.notEqual(t2.version,ticket.version)
  await x.save(t2,[revision])
  assert.equal(x.read().previous,ticket.version)
})
test('C3 corrections alone create a new edition, exact duplicates do not',async t=>{
  const x=decisionFixture(t),first=x.draft([x.one],1)
  await x.save(first,[x.one])
  const before=x.read()
  const second=x.draft([x.two],2,{})
  assert.equal(second.status,'preview')
  await x.save(second,[x.one,x.two])
  assert.equal(x.read().previous,first.version)
  assert.equal(fs.readFileSync(before.file,'utf8'),before.markdown)
  assert.equal(x.draft([x.one,x.two],4,{}).status,'unchanged')
  assert.equal(x.draft([],4,{}).status,'unchanged')
  assert.equal(x.live().history.length,2)
})
test('C3 a later text update carries the authority history forward unchanged',async t=>{
  const x=decisionFixture(t),rows=[x.one,x.two]
  await x.save(x.draft(rows),rows)
  const patch={state:{body:words.state+'，复查',source:'new'}}
  const p=x.draft([],6,patch)
  await x.save(p,rows)
  assert.equal(x.live().rules[0].state,'deferred')
  assert.ok(x.read().markdown.includes(patch.state.body))
})
test('C3 a withheld amendment or a changed host decision blocks publication',async t=>{
  const x=decisionFixture(t),p=x.draft([x.one,x.two])
  for(const rows of [undefined,[x.one],[x.one,{...x.two,state:'confirmed'}]]){
    const r=await x.commit(p,x.authorize(p,rows))
    assert.equal(r.reason,'decisions_unconfirmed')
  }
  const omitted=x.draft([])
  assert.equal((await x.commit(omitted,x.authorize(omitted,[x.one]))).reason,'decisions_unconfirmed')
  assert.equal(x.read().status,'empty')
})
test('C3 ignoring the decision in the review keeps the previous edition',async t=>{
  const x=decisionFixture(t)
  await x.save(x.draft([x.one],1),[x.one])
  const p=x.draft([x.two],3,{})
  const host=x.authorize(p,[x.one,x.two])
  host.inspect=x.host(p).inspect
  assert.equal((await x.commit(p,host)).reason,'review_mismatch')
  assert.equal(x.live().rules[0].state,'confirmed')
})
test('C3 a changed host snapshot during review cannot win the pointer',async t=>{
  const x=decisionFixture(t),p=x.draft([x.one])
  const host=x.authorize(p,[x.one]),review=host.inspect
  host.inspect=job=>{host.s.revisions.push(x.two);return review(job)}
  assert.equal((await x.commit(p,host)).reason,'authorization_changed')
  assert.equal(x.read().status,'empty')
})
test('C3 an incomplete withdrawal prevents use and a delayed predecessor stays withdrawn',async t=>{
  const x=decisionFixture(t)
  const withdrawal={...x.two,state:'revoked',value:'撤回'}
  await x.save(x.draft([withdrawal],2),[withdrawal])
  assert.equal(x.live().rules[0].state,'incomplete')
  const late={...x.one,recordedAt:x.when(3)}
  await x.save(x.draft([late],3,{}),[withdrawal,late])
  assert.equal(x.live().rules[0].state,'revoked')
})
test('C3 rejects backdating first knowledge or including future observations',async t=>{
  const x=decisionFixture(t)
  assert.throws(()=>x.draft([x.two],1),/invalid_arrival/)
  await x.save(x.draft([x.one],5),[x.one])
  assert.throws(()=>x.draft([x.two],6,{}),/invalid_arrival/)
  assert.throws(()=>x.draft([],4,{}),/clock_behind/)
  assert.throws(()=>x.live(3),/clock_behind/)
})
test('C3 a scheduled change is recomputed even when no new message arrives',async t=>{
  const x=decisionFixture(t),rows=[x.one,{...x.two,effectiveAt:x.when(7)}]
  await x.save(x.draft(rows),rows)
  assert.equal(x.read().review.checks,14)
  assert.equal(x.live(6).rules[0].state,'confirmed')
  assert.equal(x.live(7).rules[0].state,'deferred')
  assert.match(x.command('show').stdout,/有变更已到生效时间/)
  assert.equal(x.draft([],6,{}).status,'unchanged')
  const p=x.draft([],7,{})
  assert.equal(p.status,'preview')
  await x.save(p,rows)
  assert.equal(x.read().manifest.nextChange,null)
  assert.match(x.read().markdown,/暂缓 · 反馈后置/)
})
test('C3 stale history or a manually edited brief cannot be used as current authority',async t=>{
  const x=decisionFixture(t)
  await x.save(x.draft([x.one]),[x.one])
  const m=x.read()
  fs.appendFileSync(m.file,'有人手改了原文')
  assert.throws(()=>x.live(),/current_unverified/)
  fs.writeFileSync(m.file,m.markdown)
  x.add('新资料',x.first)
  assert.throws(()=>x.live(),/current_unverified/)
})
test('C3 read-only CLI uses the verified ledger even when stdin claims a different decision',async t=>{
  const x=decisionFixture(t)
  await x.save(x.draft([x.one],1),[x.one])
  const old=JSON.parse(x.run('show').stdout)
  const actions=[{scope:x.scope,value:x.one.value,basis:old.rules[0].basis}]
  const input={required:[x.scope],actions,revisions:[x.one]}
  assert.equal(JSON.parse(x.run('compare',input).stdout).status,'consistent')
  await x.save(x.draft([x.two],3),[x.one,x.two])
  const result=JSON.parse(x.run('compare',input).stdout)
  assert.equal(result.differences[0].reason,'deferred')
  assert.equal(result.writePermission,false)
  assert.notEqual(x.run('publish',input).status,0)
  assert.equal(x.live().history.length,2)
})

import {workItems,impactOf} from '../plugins/sld/skills/sld/scripts/sld.mjs'
const item={itemId:'H49',event:'e1',state:'fix',previous:null,text:'阅读缺段',pinned:true,source:'report',reason:'lost',needs:[]}
const closedItem={...item,event:'e2',state:'done',previous:'e1',evidence:'run-2'}
const nodes=['file','rule','object','evidence','decision'].map((type,i)=>({
  id:type,type,source:'s1',version:'v1',needs:i&&i<4?[['file','rule','object'][i-1]]:[]}))
test('C5 no dedup by text, explicit evidence for closure, reminder and recurrence under same number',()=>{
  const a={...item,itemId:'H02',event:'a',state:'implement',needs:['H49']}
  assert.deepEqual(workItems([item,a]).ready,['H49'])
  assert.deepEqual(workItems([item,a,closedItem]).ready,['H02'])
  const back={...item,event:'e3',previous:'e2',reopenedBy:'run3'}
  const r=workItems([item,a,closedItem,back,back])
  assert.equal(r.list.length,2)
  assert.equal(r.list.find(x=>x.id==='H49').round,2)
  assert.deepEqual(r.ready,['H49'])
  assert.equal(r.reminders.length,2)
})
for(const [name,patch] of Object.entries({evidence:{evidence:''},pin:{state:'verify',pinned:false},
  missing:{needs:['none']},cycle:{needs:['H49']},stale:{previous:'wrong'},collision:{event:'e1'}}))
  test('C5 rejected invalid item '+name,()=>assert.throws(()=>workItems([item,{...closedItem,...patch}])))
test('C5 deferred and cancelled dependencies do not unblock dependent work',()=>{
  for(const state of ['deferred','cancelled','conflict','decide'])
    assert.deepEqual(workItems([{...item,state,evidence:'why'},{...item,itemId:'p',event:'other',needs:['H49']}]).ready,[])
})
test('C6 changed files invalidate transitive evidence only',()=>{
  const changes=nodes.map(n=>({...n}))
  changes[0].version='v2'
  assert.deepEqual(impactOf(nodes,changes).affected,['file','rule','object','evidence'])
  assert.deepEqual(impactOf(nodes,nodes).affected,[])
  assert.deepEqual(impactOf(nodes,nodes.slice(1)).affected,['file','rule','object','evidence'])
  assert.throws(()=>impactOf(nodes,[...nodes,nodes[1]]))
  assert.throws(()=>impactOf(nodes.slice(1),[]))
})
test('C5 C6 stable items and dependencies survive C2 independently authorized publication',async t=>{
  const x=fixture(t)
  const p=x.preview({...x.change(),events:[item],dependencies:nodes})
  const host=x.host(p)
  assert.equal((await x.commit(p,host)).reason,'memory_unconfirmed')
  Object.assign(host.s,{events:[item],dependencies:nodes})
  assert.equal((await x.commit(p,host)).status,'current')
  assert.match(x.read().markdown,/H49 · 待修复/)
  const second=x.preview({...x.change({}),events:[closedItem]})
  const ok=x.host(second)
  Object.assign(ok.s,{events:[item,closedItem],dependencies:nodes})
  assert.equal((await x.commit(second,ok)).status,'current')
  assert.match(x.read().markdown,/H49 · 已完成/)
  assert.match(x.read().markdown,/依赖 object/)
})
