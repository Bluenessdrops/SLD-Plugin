import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {learn} from '../plugins/sld/skills/sld/scripts/learn.mjs'
import {hash,markdown} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {reviewCard} from '../plugins/sld/skills/sld/scripts/review-card.mjs'
import {feedback} from '../plugins/sld/skills/sld/scripts/review.mjs'
import {classify} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'

const example={title:'紧凑标签',category:'execution',key:'compact-labels',source:'case-a',
  scenario:'横向受限的标签组',problem:'标签挡住操作',cause:'没有复用已有样式',solution:'改用组件的短文案',
  rule:'空间有限时复用已有的短标签',exception:'横向滚动组无需压缩',evidence:'截图已确认不截断',status:'已验证'}
const proposal={category:'execution',basis:'retested',scenario:'固定宽度卡片',problem:'长标签遮挡操作',cause:'没有查找变体',
  solution:'改为已有短标签',rule:'优先核对组件短文本变体',exception:'横向滚动时无需压缩'}
const target='Bluenessdrops/SelfLearningDesign-Feedback'
const repo={id:1507096274,owner:{id:38276497},full_name:target,visibility:'public',private:false,has_issues:true}
const lookup=k=>k==='user'?{guest:true}:k==='learn-capability'?{learn:2}:repo
function setup(t,mode='extend'){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-learn-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={SLD_HOME:root}
  chooseLocal(env)
  const state={product:'PrivateBrand',id:'private-task',file:'PrivateFile',active:true,mode,rev:1,
    reviewRuntime:[{turn:1,phase:'draft',client:'codex',provider:'openai',model:'gpt-5.4'}]}
  const posts=[]
  const post=(url,body)=>{posts.push(body);return {id:body.id,queued:true}}
  const command=(op,input={},services={})=>learn(env,state,[op,'-'],input,{lookup,post,...services})
  const apply=(input={})=>command('save',{items:[example],base:0,...input})
  const card=(section='10:1')=>{
    const issues=['a','b','c'].map((key,i)=>({key,title:'测试'+i,status:'已解决',ref:'稿件 02',cause:'原因',action:'操作',verification:'复验'}))
    reviewCard(root,state.product,state.file,['apply',section,'req','-'],()=>JSON.stringify({base:0,observed:null,summary:'概览',issues}))
    reviewCard(root,state.product,state.file,['receipt',section,'req','-'],()=>JSON.stringify({base:1,node:section==='10:1'?'11:1':'21:1',rows:{'01':'11:2','02':'11:3','03':'11:4'}}))
  }
  return {root,env,state,posts,post,command,apply,card}
}
test('explicit learning bypasses production routing and help never starts extraction',t=>{
  const {root,env}=setup(t)
  for(const prompt of ['@sld learn','@sld learn 03 06 09','/sld:sld LEARN 把上次的案例整理一下','[@SLD · SelfLearningDesign](plugin://sld@selflearning-design) learn 03']){
    assert.equal(classify(prompt).action,'learn')
    const e=hook({hook_event_name:'UserPromptSubmit',session_id:'s',cwd:root,prompt},env)
    assert.match(e.hookSpecificOutput.additionalContext,/learn\.md/)
  }
  assert.match(hook({hook_event_name:'UserPromptSubmit',session_id:'s',cwd:root,prompt:'@sld help learn 03'},env).hookSpecificOutput.additionalContext,/command help only/)
  assert.deepEqual(fs.readdirSync(root),['portable'])
})
test('source numbers resolve against one card, preserve stable IDs and recover lost receipts',t=>{
  const {env,state,card,command,apply}=setup(t)
  card()
  const selection=learn(env,state,['03','01'])
  assert.equal(selection.candidates.length,3)
  assert.deepEqual(selection.issues.map(r=>r.id),['03','01'])
  assert.throws(()=>learn(env,state,['09']))
  const input={destination:'figma',observed:null,items:[{...example,issue:'03'}]}
  const first=apply(input)
  assert.equal(first.operation,'create')
  assert.equal(first.review.node,'11:1')
  assert.deepEqual(first.rows[0].issues,['03'])
  assert.doesNotMatch(JSON.stringify(first.rows),/gpt-5|PrivateFile|codex/)
  assert.equal(apply({...input,base:1}).operation,'locate')
  const receipt={destination:'figma',base:1,node:'12:1',rows:{L01:'12:2'}}
  assert.throws(()=>command('receipt',{...receipt,node:'11:1'}))
  assert.throws(()=>command('receipt',{...receipt,rows:{L01:'11:2'}}))
  command('receipt',receipt)
  const recheck={...input,base:1,observed:'12:1'}
  assert.equal(apply(recheck).operation,'none')
  const result=apply({...recheck,items:[{...example,issue:'01',scenario:'其他页面'}]})
  assert.equal(result.operation,'update')
  assert.equal(result.rows.length,1)
  assert.equal(result.rows[0].occurrences,2)
  assert.deepEqual(result.affected,['L01'])
  assert.deepEqual(result.rows[0].issues,['03','01'])
  assert.throws(()=>command('receipt',receipt))
  card('20:1')
  assert.equal(learn(env,state,['03']).status,'select-requirement')
  assert.equal(command('show',{section:'10:1',requirement:'req'}).version,2)
})
test('no platform writes Markdown before asking, remembers destination and protects manual edits',t=>{
  const {root,apply,command}=setup(t,'prd')
  const folder=fs.mkdtempSync(path.join(root,'export-'))
  const first=apply()
  assert.equal(first.copy.operation,'choose-folder')
  assert.match(fs.readFileSync(first.copy.draft,'utf8'),/横向滚动组无需压缩/)
  const saved=command('export',{base:1,folder})
  assert.equal(saved.operation,'saved')
  assert.equal(markdown(root,'review','same','复盘记录').operation,'saved')
  const next=apply({base:1,items:[{...example,evidence:'新的依据'}]})
  assert.equal(next.copy.file,saved.file)
  assert.equal(next.rows[0].occurrences,1)
  assert.match(fs.readFileSync(saved.file,'utf8'),/新的依据/)
  fs.appendFileSync(saved.file,'我的笔记')
  const newer=apply({base:2,items:[{...example,evidence:'再验证'}]})
  assert.equal(newer.copy.operation,'keep-manual-edits')
  assert.match(fs.readFileSync(saved.file,'utf8'),/我的笔记/)
  assert.match(fs.readFileSync(newer.copy.draft,'utf8'),/再验证/)
})
test('document reuses a single section, missing platform falls back to Markdown',t=>{
  const {command,apply}=setup(t)
  assert.equal(apply({destination:'document',observed:null}).operation,'create')
  command('receipt',{base:1,destination:'document',node:'block-1',rows:{L01:'anchor-a'}})
  assert.equal(apply({base:1,destination:'document',observed:'block-1'}).operation,'none')
  const other=apply({base:1,destination:'figma'})
  assert.equal(other.operation,'markdown')
  assert(fs.existsSync(other.copy.draft))
})
test('one joint preference in either order, only anonymized lessons can leave the device',t=>{
  const {env,state,posts,post,apply,command}=setup(t)
  const share=(lesson=proposal)=>command('share',{base:1,id:'L01',redacted:true,lesson})
  apply()
  assert.equal(share().consent,'unset')
  assert.equal(feedback(env,'ask',lookup).learnConsent,'ask-once')
  assert.equal(feedback(env,'ask',lookup).consent,'off')
  assert.equal(share().consent,'off')
  assert.equal(posts.length,0)
  feedback(env,'on',lookup)
  assert.equal(feedback(env,'ask',lookup).learnConsent,'on')
  assert.equal(feedback(env,'submit',lookup,state,post).state,'queued')
  assert.equal(share().state,'queued')
  assert.equal(share().state,'already-queued')
  for(const delta of [{problem:'PrivateBrand x'},{cause:'https://example.com'},{link:'extra'},{scenario:'name@example.com'}])
    assert.equal(share({...proposal,...delta}).state,'local')
  assert.equal(posts.length,2)
  assert.equal(posts[1].report.kind,'learn')
  assert.doesNotMatch(JSON.stringify(posts),/Private|private-task|截图已确认|其他页面|case-a/)
  feedback(env,'off',lookup)
  assert.equal(feedback(env,'ask',lookup).consent,'off')
  assert.equal(share().consent,'off')
  assert.equal(posts.length,2)
})
test('legacy consent stays review-only without prompting or silently expanding permission',t=>{
  const {root,env,apply,command,posts}=setup(t)
  const f=path.join(root,'feedback')
  fs.mkdirSync(f)
  const key=hash(['guest',repo.id,target,'public-environment-structure-v2','https://sld-feedback-intake.tastybush64.chatgpt.site/api/reviews'])
  fs.writeFileSync(path.join(f,key+'.json'),'{"consent":"on"}')
  apply()
  const old=feedback(env,'ask',lookup)
  assert.equal(old.consent,'on')
  assert.equal(old.learnConsent,'off')
  command('share',{base:1,id:'L01',lesson:proposal,redacted:true})
  assert.equal(posts.length,0)
  assert.equal(feedback(env,'on',lookup).learnConsent,'on')
})
test('private learning verifies owner and target, never retries a public write, reuses the same file',t=>{
  for(const mode of ['prd','extend']){
    const {root,env,apply,command,posts}=setup(t,mode)
    const prd=mode==='prd',workflow=prd?'prd':'design',name='TestOwner/'+workflow
    const privateTargets={[workflow]:hash([workflow,name.toLowerCase(),5])}
    const file=path.join(root,'memory',prd?'prd-target.json':'target.json')
    fs.mkdirSync(path.dirname(file))
    fs.writeFileSync(file,JSON.stringify({repository:name,id:5}))
    assert.equal(feedback(env,'ask',lookup).route,'private')
    const writes=[]
    let remote=null
    const api=(key,body)=>{
      if(key==='user')return {id:38276497}
      if(key==='repos/'+name)return {id:5,visibility:'private',private:true,full_name:name,owner:{id:38276497,type:'User'}}
      assert(key.startsWith('repos/'+name+'/contents/learn/'))
      if(body){
        writes.push(key)
        remote={sha:'a'.repeat(40),content:body.content}
      }
      return remote
    }
    apply()
    assert.throws(()=>command('push',{base:1},{api}),/绑定/)
    assert.equal(writes.length,0)
    assert.equal(command('push',{base:1},{api,privateTargets}).repository,name)
    command('push',{base:1},{api,privateTargets})
    assert.equal(writes.length,1)
    assert.throws(()=>command('push',{base:1},{api:()=>({id:99}),privateTargets}))
    assert.equal(posts.length,0)
  }
})
test('standalone CLI produces a Markdown draft and checks read-only boundaries',t=>{
  const {root,env,apply,state}=setup(t)
  const cli=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
  const child=spawnSync(process.execPath,[cli,'learn','save','-','--session=demo'],{cwd:root,env:{...process.env,...env},encoding:'utf8',
    input:JSON.stringify({workflow:'prd',product:'Testing',items:[example],base:0})})
  assert.equal(child.status,0,child.stderr)
  const result=JSON.parse(child.stdout)
  assert.equal(result.scope.workflow,'prd')
  assert(fs.existsSync(result.copy.draft))
  state.reviewOnly=true
  assert.throws(()=>apply())
})

test('generated Figma code creates a single card, edits in place and protects existing content',async t=>{
  const {apply,card,command}=setup(t)
  card()
  const page={id:'0:1',type:'PAGE',children:[]}
  const anchor={id:'10:1',type:'SECTION',parent:page,x:10,y:10,width:540,height:810}
  page.children.push(anchor)
  let n=0
  function add(type,name){
    const data=new Map()
    const node={id:'90:'+(++n),type,name,parent:page,children:[],width:12,height:20,x:0,y:0,
      resize(w,h){this.width=w;this.height=h},
      appendChild(c){
        c.parent.children.splice(c.parent.children.indexOf(c),1)
        c.parent=this;this.children.push(c)
      },
      getRangeAllFontNames(){return [this.fontName]},
      setPluginData(k,v){data.set(k,v)},getPluginData(k){return data.get(k)}}
    page.children.push(node)
    return node
  }
  const figma={fileKey:'PrivateFile',currentPage:page,
    getNodeByIdAsync:async id=>{assert.equal(id,anchor.id);return anchor},
    createAutoLayout:(dir,props)=>Object.assign(add('FRAME',props.name),{layoutMode:dir}),
    createText:()=>add('TEXT','Text'),loadFontAsync:async font=>assert.equal(font.family,'Test font')}
  const payload={base:1,observed:null,x:700,y:300,font:{family:'Test font',style:'Regular'}}
  const draw=async input=>{
    const {code}=command('canvas',input)
    assert.doesNotMatch(code,/gpt-5|case-a|PrivateBrand/)
    return new (Object.getPrototypeOf(async function(){}).constructor)('figma',code)(figma)
  }
  apply({destination:'figma',observed:null})
  const first=await draw(payload)
  assert.equal(first.createdNodeIds.length,7)
  await assert.rejects(draw(payload),/Locate/)
  command('receipt',first.receipt)
  const original=page.children[1]
  const second=apply({base:1,destination:'figma',observed:original.id,items:[{...example,solution:'改成短文案'}]})
  assert.equal(second.version,2)
  const patch={...payload,base:2,observed:original.id}
  const updated=await draw(patch)
  assert.equal(updated.createdNodeIds.length,0)
  assert.equal(updated.mutatedNodeIds.length,3)
  assert.equal(updated.receipt.rows.L01,first.receipt.rows.L01)
  assert.equal(page.children.length,2)
  assert.equal((await draw(patch)).mutatedNodeIds.length,0)
  const details=original.children[1].children.find(c=>c.name==='details')
  assert.match(details.characters,/改成短文案/)
  details.characters='手工修改'
  await assert.rejects(draw(patch),/manual edits/)
  assert.equal(details.characters,'手工修改')
})
test('an unavailable server, old server and refused sharing all preserve the user draft',t=>{
  const {env,command,apply,posts}=setup(t)
  const first=apply()
  const input={base:1,id:'L01',lesson:proposal,redacted:true}
  const share=lookup=>command('share',input,{lookup})
  feedback(env,'on',lookup)
  assert.equal(share(k=>k==='learn-capability'?{}:lookup(k)).state,'not-supported')
  assert.equal(share(()=>{throw Error('offline')}).route,'local')
  feedback(env,'off',lookup)
  assert.equal(share(lookup).learnConsent,'off')
  assert.equal(posts.length,0)
  assert(fs.existsSync(first.copy.draft))
})
test('replaying multiple sources keeps the same version and exact source count',t=>{
  const {apply}=setup(t)
  const items=[example,{...example,source:'case-b',scenario:'窄屏手机',evidence:'不同端已复测'}]
  const first=apply({items})
  const next=apply({base:1,items})
  assert.equal(first.rows[0].occurrences,2)
  assert.deepEqual(first.rows,next.rows)
  assert.equal(next.changed,false)
  assert.equal(next.version,1)
})
test('a user can decline before Learn or Review and sharing stays off for both',t=>{
  const {apply,command,env,posts,post,state}=setup(t)
  const draft=apply()
  assert.equal(feedback(env,'ask',lookup).consent,'ask-once')
  feedback(env,'off',lookup)
  assert.equal(feedback(env,'ask',lookup).learnConsent,'off')
  assert.equal(feedback(env,'submit',lookup,state,post).consent,'off')
  assert.equal(command('share',{base:1,id:'L01',redacted:true,lesson:proposal}).learnConsent,'off')
  assert.equal(posts.length,0)
  assert(fs.existsSync(draft.copy.draft))
})

import {moderate,recall,choose,usage,previewRules} from '../plugins/sld/skills/sld/scripts/experience.mjs'
const request={base:1,id:'L01',previous:0,trigger:'stretch',practice:'窄屏切换短标签并允许内层拉伸',applies:'非滚动标签行',exception:'保留图标规格',counterexample:'固定宽度图标槽',method:'拉宽再缩窄画板，测量同排可用宽度'}
function localRule(t,linked=false){
  const f=setup(t)
  if(linked)f.card()
  f.apply({items:[{...example,...(linked?{issue:'01'}:{})}]})
  const r=f.command('propose',request)
  const decide=(action='approve',reason='测试用人工意见')=>moderate(f.root,r.scopeKey,r.id,async()=>({action,reason}))
  const s={...f.state,mode:'extend',source:{id:'pin'},ui:{file:f.state.file,version:'pin',nonce:'n',
    targets:[{root:'1:1',behavior:{stretch:['1:2']}}]}}
  return {...f,r,decide,s,hint:()=>recall(f.env,s)}
}
test('repeat extraction ignores environment but preserves real revisions and resists rollback',t=>{
  const f=setup(t)
  f.apply()
  f.state.reviewRuntime=[]
  assert.equal(f.apply({base:1}).changed,false)
  const edit={...example,evidence:'复测第二版'}
  f.apply({base:1,items:[edit]})
  assert.throws(()=>f.apply({base:2}),/旧版/)
  assert.throws(()=>f.apply({base:2,items:[{...edit,source:'case-b',rule:'换一套规则'}]}),/改写/)
  assert.deepEqual(f.command('show',{since:2}).rows,[])
  const view=f.command('show',{since:1,id:'L01'})
  assert.equal(view.history.length,2)
  assert.equal(view.rows[0].occurrences,1)
  assert.equal(view.rows[0].revision,2)
  assert.throws(()=>f.command('show',{since:3}))
})
test('review delta returns the affected issue and re-opened source invalidates approval',async t=>{
  const f=localRule(t,true)
  await f.decide()
  assert.match(f.hint(),/短标签/)
  const review=(op,arg,input)=>reviewCard(f.root,f.state.product,f.state.file,[op,'10:1','req',arg],()=>JSON.stringify(input))
  review('apply','-',{base:1,issues:[{id:'02',status:'已重开',reason:'另一个问题'}]})
  assert.match(f.hint(),/短标签/)
  review('apply','-',{base:2,issues:[{id:'01',status:'已重开',reason:'再次出现'}]})
  const delta=review('show','since=2')
  assert.deepEqual(delta.issues.map(i=>i.id),['01'])
  assert.equal(delta.revisions[0].version,3)
  assert.deepEqual(review('show','since=3').issues,[])
  assert.throws(()=>review('show','since=-1'))
  assert.equal(f.hint(),'')
  assert.equal(f.command('show').decisions[0].stale,true)
  review('apply','-',{base:3,issues:[{id:'01',status:'已解决',verification:'复验'}]})
  assert.equal(f.hint(),'')
  assert.throws(()=>f.command('propose',request),/关联/)
})
test('agent input, adopted status and repeated proposals cannot authorize local reuse',t=>{
  const f=setup(t)
  f.apply({items:[{...example,status:'已采纳',reason:'用户认可'}]})
  for(let i=0;i<2;i++){
    const r=f.command('propose',{...request,approved:true,state:'approved',events:[{action:'approve'}]})
    assert.equal(r.state,'pending')
    assert.equal(r.version,1)
  }
  assert.throws(()=>f.command('approve',request))
  assert.equal(f.posts.length,0)
  const file=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/experience.mjs',import.meta.url))
  const child=spawnSync(process.execPath,[file,hash(f.command('show').scope),'L01'],{env:f.env,input:'approve\nreason\n',encoding:'utf8'})
  assert.notEqual(child.status,0)
  assert.match(child.stderr,/交互审核/)
  assert.equal(f.command('show').decisions[0].state,'pending')
})
test('unverified methods and project preferences are never eligible',t=>{
  const f=setup(t)
  f.apply({items:[{...example,status:'待验证',category:'preference'}]})
  assert.throws(()=>f.command('propose',request),/仅可/)
  assert.throws(()=>f.apply({base:1,items:[{...example,category:'project'}]}))
})
test('approvals bind scope, version, exceptions and actual scenario',async t=>{
  const f=localRule(t)
  assert.equal(f.hint(),'')
  await f.decide()
  assert.match(f.hint(),/短标签.*例外.*复验/)
  assert.doesNotMatch(f.hint(),/测试用人工意见|PrivateFile|截图已确认/)
  for(const change of [{mode:'prd'},{file:'Other'},{product:'Other'},{source:{id:'other'}},{ui:null}])
    assert.equal(recall(f.env,{...f.s,...change}),'')
  f.s.ui.targets[0].behavior={icons:['1:2']}
  assert.equal(f.hint(),'')
})
test('suspension, restoration, revision and rejection retain the decision trail',async t=>{
  const f=localRule(t)
  await f.decide()
  await f.decide('suspend')
  assert.equal(f.hint(),'')
  await f.decide('restore')
  assert.match(f.hint(),/v1/)
  f.apply({base:1,items:[{...example,evidence:'再次查证'}]})
  assert.equal(f.hint(),'')
  assert.throws(()=>f.command('propose',{...request,base:2}))
  f.command('propose',{...request,base:2,previous:1})
  await f.decide('reject')
  assert.equal(f.hint(),'')
  const [a,b]=f.command('show').decisions[0].versions
  assert.deepEqual(a.events.map(e=>e.action),['approve','suspend','restore'])
  assert.equal(b.events[0].state,'rejected')
  await assert.rejects(f.decide())
})
test('changed proposals while reading and invalid decisions fail closed',async t=>{
  const f=localRule(t)
  await assert.rejects(f.decide('approve',''))
  await assert.rejects(f.decide('restore'))
  await assert.rejects(moderate(f.root,f.r.scopeKey,'L01',async()=>{
    f.command('propose',{...request,previous:1,method:'修改测试方法'})
    return {action:'approve',reason:'旧版'}
  }),/审核期间/)
  assert.equal(f.hint(),'')
})
test('usage is pinned to the next write and cannot treat a skipped rule as applied',async t=>{
  const f=localRule(t)
  await f.decide()
  const ref=f.hint().split(' ')[1]
  choose(f.env,f.s,ref,'except','该处是固定图标')
  recall(f.env,f.s,true)
  assert.equal(usage(f.s)[0].outcome,'excepted')
  f.s.rev++
  recall(f.env,f.s,true)
  assert.equal(usage(f.s)[1].choice,'unconfirmed')
  assert.equal(usage(f.s)[1].outcome,'unverified')
  await f.decide('suspend')
  assert.throws(()=>choose(f.env,f.s,ref,'apply','理由'))
})
test('acceptance recurrence is surfaced first but remains outside reusable lessons',t=>{
  const f=setup(t)
  f.state.inspections=[1,3].map(level=>({id:'A00'+level,rule:'width',node:'1:2',level,repairs:1,failedRepairs:0,occurrences:level}))
  const r=f.command('show')
  assert.match(r.inspections[0].advice,/严重警示.*内层固定/)
  assert.deepEqual(r.rows,[])
  assert.deepEqual(r.decisions,[])
})
test('pending and rejected rewrites preserve the approved method and allow suspension',async t=>{
  const f=localRule(t)
  await f.decide()
  assert.match(previewRules(f.env,{...f.s,ui:null}),/stretch/)
  const next={...request,previous:1,practice:'替代方法'}
  const v=f.command('propose',next)
  assert.equal(v.activeVersion,1)
  assert.match(f.hint(),/短标签/)
  await f.decide('reject')
  assert.match(f.hint(),/短标签/)
  await moderate(f.root,v.scopeKey,'L01@1',async()=>({action:'suspend',reason:'有反例'}))
  assert.equal(f.hint(),'')
  assert.equal(f.command('show').decisions[0].activeVersion,null)
})
test('a proposal cannot simply copy raw case material or include a private link',t=>{
  const f=setup(t)
  f.apply()
  for(const practice of [example.rule,example.evidence,'https://example.org/private']){
    assert.throws(()=>f.command('propose',{...request,practice}),/改写/)
  }
  assert.deepEqual(f.command('show').decisions,[])
})
test('personal usage reasons, source material and decisions are excluded from the feedback report',async t=>{
  const f=localRule(t)
  const {publicReport}=await import('../plugins/sld/skills/sld/scripts/review.mjs')
  const before=publicReport(f.s)
  assert.ok(before)
  await f.decide()
  const ref=f.hint().split(' ')[1]
  choose(f.env,f.s,ref,'apply','PrivateChoice')
  recall(f.env,f.s,true)
  assert.equal(f.s.usageLog[0].reason,'PrivateChoice')
  assert.deepEqual(publicReport(f.s),before)
  assert.equal(f.posts.length,0)
})
