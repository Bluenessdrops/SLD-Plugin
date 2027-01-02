import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {localProfile} from './storage-fixture.mjs'
import {service,example,manifest,urls} from './resource-fixture.mjs'
import {hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {knowledge} from '../plugins/sld/skills/sld/scripts/knowledge.mjs'
import {inspectPublic,licenseEvidence} from '../plugins/sld/skills/sld/scripts/public-source.mjs'
import {external,rememberPolicy,resourcePolicy,linkAllowed} from '../plugins/sld/skills/sld/scripts/resources.mjs'
import {resourceSession,resourceEvent} from '../plugins/sld/skills/sld/scripts/recommend.mjs'
import {authorStatus,reviewAuthor,authorSuggestions,authorPanel,selectLocalMethod} from '../plugins/sld/skills/sld/scripts/author-library.mjs'
import {learn} from '../plugins/sld/skills/sld/scripts/learn.mjs'
import {moderate} from '../plugins/sld/skills/sld/scripts/experience.mjs'

const purpose='research',query='检索示范'
const entry=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const run=(env,op,input)=>spawnSync(process.execPath,[entry,'external',op,'-'],{cwd:env.HOME,env,
  input:JSON.stringify(input),encoding:'utf8'})
function setup(t){
  const env=localProfile(t)
  env.SLD_NOTES_ROOT=path.join(fs.realpathSync(env.HOME),'notes')
  env.SLD_NOTES_SPACE='shared-v1'
  fs.mkdirSync(env.SLD_NOTES_ROOT)
  const file=name=>path.join(env.SLD_NOTES_ROOT,name+'.md')
  const put=(name='one',page=1,text='first',id='BV0000000001',extra='x')=>fs.writeFileSync(file(name),[
    '---','bvid: "'+id+'"','page: '+page,'title: "检索示范"','author: "Author"','taskId: "PRIVATE"', '---',
    '# Heading','## 摘要',text,'## 核心知识点','稳定依据 '+extra,'## 角色理解','PRIVATE','## 复盘资料','PRIVATE'].join('\n'))
  put()
  const ask=(op='lookup',input={})=>knowledge(env,op,{query,purpose,...input})
  return {env,put,file,ask}
}
test('on demand NAS references distinguish pages, omit private fields and preserve exact chapter evidence',t=>{
  const {env,ask,put,file}=setup(t)
  put('copy')
  put('p2',2,'second')
  const before=fs.readFileSync(file('one'))
  const r=run(env,'lookup',{query,purpose})
  assert.equal(r.status,0,r.stderr)
  const out=JSON.parse(r.stdout)
  assert.equal(out.videos,1)
  assert.equal(out.notes,2)
  assert.equal(out.duplicates,1)
  assert.deepEqual(out.matches.map(x=>x.page).sort(),[1,2])
  assert(!r.stdout.includes('PRIVATE'))
  const ref=out.matches.find(x=>x.page===1)
  assert.equal(ask('chapter',ref).text,'first')
  assert.equal(ask('lookup',{query:'PRIVATE'}).matches.length,0)
  assert.deepEqual(before,fs.readFileSync(file('one')))
  assert(!fs.existsSync(path.join(env.SLD_HOME,'external-skills')))
  assert.throws(()=>ask('lookup',{purpose:'list'}))
  assert.equal(knowledge({...env,SLD_NOTES_ROOT:''},'lookup',{purpose,query}).state,'unconfigured')
  const hints=hook({session_id:'notes',cwd:env.HOME,hook_event_name:'UserPromptSubmit',prompt:'@SLD 方案调研 排查索引漏读'},env)
  assert.match(JSON.stringify(hints),/external lookup/)
  assert(!JSON.stringify(hook({session_id:'notes',cwd:env.HOME,hook_event_name:'UserPromptSubmit',prompt:'@list res'},env)).includes('external lookup'))
})
test('refresh stores hashes only, scopes changes, handles new parts, withdrawal, interruption and reappearance',t=>{
  const {env,ask,put,file}=setup(t)
  const ref=ask().matches[0]
  const other=ask('lookup',{query:'稳定依据'}).matches[0]
  assert.equal(ask('refresh').changes.added.length,1)
  const dir=path.join(env.SLD_HOME,'external-skills')
  const state=()=>fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8')
  assert.doesNotMatch(state(),/first|检索示范|PRIVATE|BV0000/)
  put('one',1,'revised')
  put('another',2,'part')
  const diff=ask('refresh').changes
  assert.equal(diff.added.length,1)
  assert.deepEqual(diff.changed,[{id:ref.id,sections:['摘要']}])
  assert.throws(()=>ask('chapter',ref))
  assert.deepEqual(ask('check',{refs:[ref,other]}).refs.map(x=>x.state),['changed','current'])
  const good=state()
  put('collision',1,'fork')
  assert.equal(ask('refresh').state,'unknown')
  fs.unlinkSync(file('collision'))
  fs.writeFileSync(file('malformed'),'bad')
  assert.equal(ask('refresh').state,'unknown')
  fs.unlinkSync(file('malformed'))
  fs.renameSync(env.SLD_NOTES_ROOT,env.SLD_NOTES_ROOT+'.offline')
  assert.equal(ask().state,'unknown')
  assert.equal(ask('refresh').state,'unknown')
  assert.equal(state(),good)
  fs.renameSync(env.SLD_NOTES_ROOT+'.offline',env.SLD_NOTES_ROOT)
  fs.unlinkSync(file('one'))
  assert.deepEqual(ask('refresh').changes.withdrawn,[ref.id])
  assert.equal(ask('check',{refs:[ref]}).refs[0].state,'withdrawn')
  put()
  assert.deepEqual(ask('refresh').changes.added,[ref.id])
  assert.equal(ask('check',{refs:[ref]}).refs[0].state,'current')
})
test('links cannot supply a note root and a symlink cannot expose unrelated content',t=>{
  const {env,file,ask,put}=setup(t)
  put('same',1,'first','BV0000000002')
  const hits=ask().matches
  assert.equal(hits.length,1)
  assert.equal(hits[0].also.length,1)
  assert.equal(ask('lookup',{root:'/ignored'}).notes,2)
  if(process.platform==='win32')return
  fs.symlinkSync(file('one'),file('outside'))
  assert.equal(ask().state,'unknown')
  assert(!fs.existsSync(path.join(env.SLD_HOME,'external-skills')))
})
test('anonymous GitHub source checks exact refs, UTF-8 paths, bytes, license and ambiguity',()=>{
  const raw='Sample',sha=createHash('sha1').update('blob 6\0'+raw).digest('hex'),version='c'.repeat(40)
  const entry={type:'file',path:'文档.md',size:6,encoding:'base64',sha,content:Buffer.from(raw).toString('base64')}
  const repo={full_name:'sample/ui',private:false,visibility:'public',owner:{login:'sample'},default_branch:'main'}
  const api=k=>{
    if(k==='/repos/sample/ui')return repo
    if(k.includes('/commits/'))return k.endsWith('feature%2Fread')?{sha:version}:null
    if(k.includes('/license?ref='))return {license:{spdx_id:'MIT'}}
    assert.equal(k,'/repos/sample/ui/contents/'+encodeURIComponent(entry.path)+'?ref='+version)
    return entry
  }
  const link=urls[0]+'/blob/feature/read/'+encodeURIComponent(entry.path)
  const report=inspectPublic(link,[],api)
  assert.equal(report.ref,'feature/read')
  assert.equal(report.version,version)
  assert.equal(report.files[0].proof,createHash('sha256').update(raw).digest('hex'))
  assert.equal(report.attribution,'sample')
  assert.equal(report.license,'MIT')
  assert.throws(()=>inspectPublic(link,[],k=>k.endsWith('/commits/feature')?{sha:version}:api(k)))
  assert.throws(()=>inspectPublic(link,['../outside'],api))
  assert.throws(()=>inspectPublic('https://private.internal/a',[],api))
  assert.throws(()=>inspectPublic('https://example.org/a',[],api))
  entry.size=10
  assert.throws(()=>inspectPublic(link,[],api))
  repo.private=true
  assert.throws(()=>inspectPublic(link,[],api))
})
test('unrecognized licenses stay unverified unless the complete file matches a known license',t=>{
  const license=fs.readFileSync(new URL('../LICENSE',import.meta.url))
  const entry=bytes=>({type:'file',path:'LICENSE',size:bytes.length,encoding:'base64',
    content:bytes.toString('base64'),license:{spdx_id:'NOASSERTION'},
    sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')})
  assert.equal(licenseEvidence(entry(license)).license,'PolyForm-Noncommercial-1.0.0')
  assert.equal(licenseEvidence(entry(license.subarray(0,120))).licenseBasis,'unverified')
  assert.throws(()=>licenseEvidence({...entry(license),license:{spdx_id:'MIT'}}))
  const env=localProfile(t),m=manifest(),[{id}]=external(env,'save',{urls:[urls[0]]})
  for(const type of ['NONE','NOASSERTION','unknown']){
    assert.equal(external(env,'progress',{id,...m,license:type,covered:m.files}).complete,false)
  }
})
function repo(){
  const repository='Bluenessdrops/SelfLearningDesign-Feedback',file='author/experience/v1.json'
  const user={id:38276497,login:'Bluenessdrops'},info={id:1507096274,private:true,visibility:'private',permissions:{push:true},
    full_name:repository,owner:{id:38276497},default_branch:'main'}
  let entry=null,writes=0
  function api(k,payload){
    if(k==='user')return user
    if(k==='repos/'+repository)return info
    assert.equal(k,'repos/'+repository+'/contents/'+file)
    if(payload){
      assert.equal(payload.branch,'main')
      assert.equal(payload.sha,entry?.sha)
      entry={sha:hash(payload).slice(0,40),content:payload.content,encoding:'base64',type:'file',path:file}
      writes++
    }
    return entry?{...entry}:null
  }
  return {api,user,info,writes:()=>writes,data:()=>Buffer.from(entry.content,'base64').toString('utf8'),
    race:()=>{entry.sha='b'.repeat(40)}}
}
const confirm=async({snapshot,resolution})=>({confirmed:true,snapshot,resolution})
function ownerFixture(t){
  const {env,ask,put}=setup(t)
  const {api,user,info,writes,data,race}=repo()
  const m=manifest()
  const resolver=link=>({link,final:link,verified:true,public:true,publicPath:true,safeHost:true,
    anonymous:true,files:m.files,license:m.license,attribution:'Sample team',version:m.version})
  const op=(op,input)=>external(env,op,input,resolver)
  const [item]=op('save',{urls:[urls[0]],focus:'PRIVATE'})
  op('progress',{id:item.id,...m,covered:m.files,verifySource:true})
  const propose=(patch={})=>op('candidate',{...example,id:item.id,verification:'passed',evidence:'PRIVATE',...patch})
  const {id}=propose()
  const review=(action,patch={},approval=confirm)=>reviewAuthor(env,{id,action,revision:1,reason:'Reviewed cases',...patch},approval,api)
  const request={workflow:'design',query:'操作'}
  const advice=(patch={})=>authorSuggestions(env,{...request,...patch},api).matches
  return {env,api,user,info,op,item,id,m,writes,data,race,review,propose,advice,ask,put,request}
}
test('owner ledger verifies permissions, initializes once, requires exact confirmation and checks concurrency',async t=>{
  const {api,user,info,writes,race,review}=ownerFixture(t)
  assert.equal(authorStatus(api).initialized,false)
  authorStatus(api,true);authorStatus(api,true)
  assert.equal(writes(),1)
  user.id++
  await assert.rejects(review('submit'))
  user.id--
  info.private=false
  assert.throws(()=>authorStatus(api))
  info.private=true
  info.permissions.push=false
  assert.throws(()=>authorStatus(api))
  info.permissions.push=true
  await assert.rejects(review('submit',{},async()=>({confirmed:true,snapshot:'wrong'})))
  await assert.rejects(review('submit',{},async p=>{race();return confirm(p)}))
  assert.equal(writes(),1)
})
test('exact revision of one approved alias group can be recalled and withdrawn, with no raw data in private ledger',async t=>{
  const {id,propose,review,advice,data,api}=ownerFixture(t)
  const alias=propose({key:'synonym',type:'conflict',rule:'不同建议'})
  await review('submit',{aliases:[alias.id]})
  assert.deepEqual(advice(),[])
  assert(!data().includes('PRIVATE')&&!data().includes(urls[0]))
  await assert.rejects(review('submit',{id:alias.id}))
  await assert.rejects(review('approve',{},async({snapshot})=>({snapshot,confirmed:true})))
  assert.equal((await review('approve')).state,'approved')
  assert.equal(advice()[0].id,id)
  assert.equal(advice()[0].hardGate,false)
  assert.equal(advice({query:'无关'}).length,0)
  await assert.rejects(review('withdraw',{revision:2}))
  await review('withdraw')
  assert.equal(advice().length,0)
  assert.equal(authorStatus(api).events,3)
  await assert.rejects(review('approve'))
})
test('edits, rejected rewrites and missing evidence cannot revive old approvals',async t=>{
  const {review,advice,propose}=ownerFixture(t)
  await review('submit')
  await review('approve')
  propose({execution:'修订方案'})
  assert.deepEqual(advice(),[])
  await review('submit')
  await assert.rejects(review('approve'))
  await review('reject',{revision:2})
  assert.deepEqual(advice(),[])
  propose({verification:'unverified'})
  await review('submit')
  await assert.rejects(review('approve',{revision:3}))
})
test('source proof, access and applicable scope are checked again before approving or displaying',async t=>{
  const {env,op,item,m,review,advice,propose,ask,put}=ownerFixture(t)
  assert.throws(()=>op('progress',{...m,id:item.id,covered:m.files,license:'wrong',verifySource:true}))
  propose({workflows:['design'],noteRefs:[ask().matches[0]]})
  await review('submit')
  await review('approve')
  assert.equal(advice().length,1)
  assert.equal(advice({workflow:'prd'}).length,0)
  put('one',1,'changed')
  assert.deepEqual(advice(),[])
  put()
  assert.equal(advice().length,1)
  op('update',{id:item.id,version:'b'.repeat(40)})
  assert.deepEqual(advice(),[])
  rememberPolicy(env,[urls[0]],[],['recommend'])
  await assert.rejects(review('submit'))
  await review('withdraw')
})
test('verified internal lessons work without external sources, a later local suspension hides the advice',async t=>{
  const env=localProfile(t),{api,data}=repo()
  const s={product:'PRIVATE',id:'private-task',file:'PrivateFile',active:true,mode:'extend',rev:1,reviewRuntime:[]}
  const item={title:'标签',category:'execution',key:'labels',source:'test',scenario:'横向受限',problem:'重叠',cause:'样式不适用',
    solution:'复用样式',rule:'利用文本组件',exception:'横向滚动',evidence:'独立确认',status:'已验证'}
  learn(env,s,['save','-'],{items:[item],base:0})
  const r=learn(env,s,['propose','-'],{base:1,id:'L01',previous:0,trigger:'stretch',practice:'允许拉伸',
    applies:'标签容器',exception:'固定图标',counterexample:'定宽槽',method:'收窄后量宽度'})
  assert.throws(()=>selectLocalMethod(env,r.scopeKey,r.id))
  await moderate(env.SLD_HOME,r.scopeKey,r.id,async()=>({action:'approve',reason:'本机复核'}))
  const {id}=selectLocalMethod(env,r.scopeKey,r.id)
  for(const action of ['submit','approve'])await reviewAuthor(env,{id,action,revision:1,reason:'审核'},confirm,api)
  assert(!data().includes('PRIVATE'))
  const request={workflow:'design',query:'标签'}
  assert.equal(authorSuggestions(env,request,api).matches.length,1)
  await moderate(env.SLD_HOME,r.scopeKey,r.id,async()=>({action:'suspend',reason:'发现反例'}))
  assert.equal(authorSuggestions(env,request,api).matches.length,0)
})
test('owner advice requires actual display before suppression, a repeated prompt never approves or sends',async t=>{
  const {env,api,review,request,writes}=ownerFixture(t)
  await review('submit');await review('approve')
  const host={authorLibrary:true,projectId:'project',github:api,presentAuthor:()=>false}
  assert.equal(authorPanel(env,host,request).state,'not-displayed')
  host.presentAuthor=card=>card.referenceOnly&&card.rows.length===1
  assert.equal(authorPanel(env,host,request).state,'shown')
  assert.equal(authorPanel(env,host,request).state,'deferred')
  assert.equal(authorPanel(env,{...host,actor:'user',explicit:true},{action:'off'}).state,'silenced')
  assert.equal(writes(),2)
  assert.notEqual(run(env,'approve',{}).status,0)
})
test('shared recommendation receipts suppress cross-device prompts, retain denials and leave jobs local',t=>{
  const a=localProfile(t),b=localProfile(t),drive=fs.realpathSync(a.HOME)+'/shared'
  fs.mkdirSync(drive)
  for(const env of [a,b])cli(['sync','set','general','folder',drive],env,env.HOME)
  const api=service(),x=resourceSession(a,'p',api),y=resourceSession(b,'p',api),point={point:'learn',delivered:true}
  x.remember([urls[0]]);y.remember([urls[0]])
  const card=x.offer(point,0)
  const other=y.offer(point,0)
  x.shown(card,0)
  assert.throws(()=>y.shown(other,1))
  assert.equal(y.remember([urls[0]]),0)
  assert.equal(y.remember([urls[1]]),1)
  assert.equal(y.offer(point,1),null)
  assert.equal(y.offer(point,3600000).rows.length,1)
  const job=x.select(card.id,[{number:1,category:'both'}],10)
  rememberPolicy(b,[urls[0]],[],resourcePolicy('只收藏，不推荐').deny)
  assert.throws(()=>x.send(job.id))
  assert.equal(linkAllowed(a,urls[0],'recommend'),false)
  assert.equal(linkAllowed(a,urls[0],'save'),true)
  assert.equal(x.offer({urls:[urls[0]]}),null)
  assert.equal(api.rows.size,0)
  const host={simulation:true,active:true,project:'p',service:api}
  assert.equal(resourceEvent(a,host,{kind:'silence',actor:'user',explicit:true}).state,'silenced')
  assert.equal(y.offer(point,7200000),null)
  const dir=path.join(drive,'SLD/external-skills/recommendations')
  assert(!fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8').includes('https://'))
})
test('a held or private decision remains held across sessions until the relevant explicit instruction',t=>{
  const env=localProfile(t),url=urls[0]
  const submit=(session_id,prompt)=>hook({session_id,cwd:env.HOME,hook_event_name:'UserPromptSubmit',prompt:'@sld '+prompt+' '+url},env)
  submit('a','不要学习这个')
  assert.notEqual(run(env,'save',{urls:[url]}).status,0)
  submit('b','只收藏，不推荐')
  assert.equal(run(env,'save',{urls:[url]}).status,0)
  assert.equal(linkAllowed(env,url,'candidate'),false)
  assert.equal(linkAllowed(env,url,'recommend'),false)
  assert.notEqual(run(env,'inspect',{link:url}).status,0)
})
