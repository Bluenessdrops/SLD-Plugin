import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {sourceLink,resourceIntent,external,library,candidates} from '../plugins/sld/skills/sld/scripts/resources.mjs'
import {lessonScope,resourceSession,validateResourcePayload} from '../plugins/sld/skills/sld/scripts/recommend.mjs'
import {privateFeedback,destination} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {commandTable} from '../plugins/sld/skills/sld/scripts/commands.mjs'
import {approvalKey,resourceGroups,reviewResource,syncPersonal} from '../maintainer/resources.mjs'
import {service,urls,version,manifest,example,summary} from './resource-fixture.mjs'
const [url,second,third,fourth]=urls
const hour=3600000
const point={point:'handoff',delivered:true,locale:'zh-CN'}
const choose=[{number:1,category:'design'}]
function setup(t){
  const env={SLD_HOME:fs.mkdtempSync(path.join(os.tmpdir(),'sld-resource-'))}
  t.after(()=>fs.rmSync(env.SLD_HOME,{force:true,recursive:true}))
  const api=service(),op=(key,value)=>external(env,key,value,api.publicSource)
  const project='ProjectPrivate'
  const session=()=>resourceSession(env,project,api)
  const client=session()
  const card=(input={urls:[url]},now=0)=>{
    const preview=client.offer(input,now)
    client.shown(preview,now)
    return preview.id
  }
  const grant=()=>{
    const {ticket}=feedback('on')
    feedback('shown',{ticket})
    feedback('answer',{ticket,choice:'yes'})
  }
  const feedback=(action,input={})=>privateFeedback(env,action,input,api)
  const study=()=>{
    const [{id}]=op('save',{urls:[url]})
    const m=manifest()
    op('progress',{id,...m,covered:m.files})
    return op('candidate',{id,...example})
  }
  return {env,api,op,client,card,session,feedback,grant,study}
}
test('Chinese and English requests distinguish collection, study, reference and recommendation',()=>{
  for(const [text,action] of [['帮我收下这个 Skill','save'],['收录并学习这个','study'],['拿这个作本次参考','reference'],
    ['do not recommend to SLD','reference'],['save to my library','save'],['推荐给 SLD','recommend'],['study','study'],
    ['只收藏，不推荐','save'],['recommend to SLD','recommend']])assert.equal(resourceIntent(text+' '+url).action,action)
  assert.equal(resourceIntent(url).action,'clarify')
  assert.equal(resourceIntent(url,true).action,'save')
  assert.equal(resourceIntent('现在学一下',true).action,'continue')
})
test('help and hooks use fixed copy and never touch a project or echo a pasted token',t=>{
  const {env}=setup(t)
  chooseLocal(env)
  assert.match(commandTable('','en'),/recommend to SLD/)
  assert.match(commandTable('learn','zh-CN'),/推荐给 SLD/)
  const event=prompt=>hook({session_id:'s',cwd:env.SLD_HOME,hook_event_name:'UserPromptSubmit',prompt},env)
  const out=event('@sld 收录并学习这个 '+url+'?token=hidden').hookSpecificOutput.additionalContext
  assert.match(out,/按范围学习/)
  assert.doesNotMatch(out,/hidden/)
  assert.match(event('@sld 推荐给 SLD '+url).hookSpecificOutput.additionalContext,/本次推荐/)
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
})
test('CLI stores only a local unverified link without an injected source reader',t=>{
  const {env}=setup(t)
  chooseLocal(env)
  const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
  const r=spawnSync(process.execPath,[script,'external','save','-'],{env:{...process.env,...env},input:JSON.stringify({urls:[url]}),encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  assert.equal(JSON.parse(r.stdout)[0].status,'来源待核实')
  assert.deepEqual(fs.readdirSync(env.SLD_HOME).sort(),['external-skills','portable'])
})
test('canonical sources merge the verified default branch but retain pinned refs and different subfolders',t=>{
  const {op,env}=setup(t)
  const rows=op('save',{urls:[url+'.git',url+'/tree/main',url+'?utm_source=test#part',url+'/tree/v2',url+'/tree/main/A',url+'/tree/main/B'],focus:'检查换行'})
  assert.equal(rows.length,4)
  assert.equal(op('save',{urls:[url],focus:'检查图标'})[0].existing,true)
  const item=op('show',{id:rows[0].id})
  assert.deepEqual(item.focus,['检查换行','检查图标'])
  const dir=path.join(env.SLD_HOME,'external-skills',item.id)
  assert.equal(fs.readdirSync(dir).length,3)
  assert.equal(op('list').length,4)
  assert.equal(sourceLink(url+'/tree/dev').ref,'dev')
})
test('private addresses, access parameters and working files cannot enter a recommendation',t=>{
  const {client,api}=setup(t)
  const bad=['http://example.org/test','https://localhost/a','https://[::1]/a','https://127.0.0.1/a','https://0x7f000001/a',
    url+'?token=a',url+'?access_token=abc',url+'%3Fsecret',url+'/../secret','https://secret@github.com/test/demo',
    'https://drive.google.com/x','https://www.figma.com/file/key','https://server.internal/a','https://foo.local/link','https://github.com/dev/private']
  for(const raw of bad)assert.throws(()=>validateResourcePayload([{link:raw,category:'both'}],api.publicSource))
  assert.equal(client.remember(bad),0)
  assert.equal(client.offer(point),null)
})
test('failed read, malformed storage and duplicate retry are explicit',t=>{
  const {env,op}=setup(t)
  const [r]=external(env,'save',{urls:[url]},()=>{throw Error()})
  assert.equal(r.status,'来源待核实')
  assert.equal(op('save',{urls:[url]})[0].status,'待学习')
  fs.writeFileSync(path.join(env.SLD_HOME,'external-skills','library.json'),'{}')
  assert.throws(()=>op('save',{urls:[url]}))
})
test('partial coverage resumes unchanged version and invalidates a changed dependency and its parent',t=>{
  const {op}=setup(t),[{id}]=op('save',{urls:[url]}),m=manifest()
  const a=op('progress',{id,...m,covered:[m.files[0]]})
  assert.equal(a.complete,false)
  assert.equal(op('show',{id}).learned,null)
  assert.throws(()=>op('candidate',{id,...example}))
  assert.equal(op('progress',{id,...m,covered:m.files.slice(1)}).complete,true)
  const next=manifest('b'.repeat(40));next.files[1].proof=hash('change')
  const b=op('progress',{id,...next})
  assert.deepEqual(b.missing,['SKILL.md','layout.md'])
  assert.equal(op('show',{id}).learned,version)
  assert.equal(op('progress',{id,...next,covered:next.files.slice(0,2)}).complete,true)
})
test('pinned version notices cannot replace the chosen revision',t=>{
  const {op}=setup(t),[{id}]=op('save',{urls:[url+'/tree/'+version]}),m=manifest()
  op('progress',{id,...m,covered:m.files,ref:version})
  assert.ok(op('update',{id,version:'next'}).pinned)
  assert.throws(()=>op('progress',{id,...manifest('next'),ref:version}))
  assert.equal(op('show',{id}).learned,version)
})
test('mismatched proof, missing dependency, incomplete inventory and scripts never prove full coverage',t=>{
  const {op,env}=setup(t),[{id}]=op('save',{urls:[url]}),m=manifest()
  assert.throws(()=>op('progress',{id,...m,covered:[{file:'SKILL.md',proof:hash('wrong')}]}))
  assert.throws(()=>op('progress',{id,...m,files:[m.files[0]]}))
  m.files.push({file:'run.sh',proof:hash('not executed'),role:'other'})
  assert.equal(op('progress',{id,...m,covered:m.files,completeInventory:false}).complete,false)
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['external-skills'])
})
test('a cross-workflow rule uses one ID, merges evidence, retains conflicts and never becomes a hard gate',t=>{
  const {op,study,env}=setup(t),a=study(),first=op('list')[0]
  assert.deepEqual(op('candidate',{id:first.id,...example}),a)
  const [{id}]=op('save',{urls:[second]}),m=manifest()
  op('progress',{id,...m,covered:m.files})
  const b=op('candidate',{id,...example,type:'conflict',rule:'另一观点'})
  assert.equal(a.id,b.id)
  assert.equal(b.evidence,2)
  assert.notEqual(a.proof,b.proof)
  const [r]=candidates(library(env))
  assert.ok(r.priority&&!r.stale&&!r.hardGate)
  assert.throws(()=>op('candidate',{id,...example,verification:'passed'}))
  assert.throws(()=>op('candidate',{id,...example,exception:''}))
  assert.equal(op('candidate',{id,...example,type:'visual',key:'style'}).evidence,1)
})
test('new content expires the prior candidate until that section is studied and documented again',t=>{
  const {op,study}=setup(t),a=study(),[{id}]=op('list'),m=manifest('b'.repeat(40))
  m.files[1].proof=hash('changed')
  op('progress',{id,...m})
  assert.ok(op('candidates')[0].stale)
  op('progress',{id,...m,covered:m.files})
  const next=op('candidate',{...example,id,version:m.version})
  assert.notEqual(a.proof,next.proof)
  assert.equal(op('candidates')[0].stale,false)
})
test('one project batches over 60 minutes and only prompts after delivery at a natural pause',t=>{
  const {client,env,api,session}=setup(t)
  client.remember([url,url+'?utm_source=ad']);client.remember([second,third])
  for(const opts of [{...point,busy:true},{...point,point:'compact'},{...point,delivered:false}])
    assert.equal(client.offer(opts,0),null)
  const preview=client.offer(point,0)
  assert.equal(preview.rows.length,3)
  assert.ok(preview.rows.every(r=>!r.selected))
  client.shown(preview,0)
  assert.equal(session().remember([url,fourth]),1)
  assert.equal(session().offer({...point,point:'archive'},hour-1),null)
  const other=resourceSession(env,'other',api)
  assert.equal(other.offer(point,1),null)
  other.remember([second])
  assert.equal(other.offer(point,1).rows.length,1)
  assert.equal(client.offer({...point,point:'pause'},hour).rows[0].link,fourth)
})
test('only explicit selection of shown rows can queue links and categories',t=>{
  const {client,api,card,env}=setup(t)
  client.remember([fourth])
  const offer=client.offer({urls:[url,second,third]},0)
  assert.equal(client.select(offer.id,choose,0).state,'stale')
  const id=card({urls:[url,second,third]})
  const r=client.select(id,[...choose,{number:3,category:'both'}],1)
  assert.equal(client.select(id,choose,1).state,'stale')
  assert.equal(api.rows.size,0)
  assert.equal(client.send(r.id).state,'queued')
  assert.deepEqual(api.rows.get(r.id).payload,[{link:url,category:'design'},{link:third,category:'both'}])
  assert.deepEqual(library(env).items,{})
  assert.equal(client.send(r.id).state,'queued')
  api.store(r.id)
  assert.equal(client.send(r.id).state,'archived')
  assert.equal(api.rows.size,1)
})
test('dropped, stale, amended or empty panels and unrelated replies do not send',t=>{
  const {client,api,card}=setup(t)
  const changed=client.offer({urls:[url]},0)
  changed.rows[0].link=second
  assert.throws(()=>client.shown(changed,0))
  for(const answer of [null,'好',[],undefined])assert.equal(client.select(card(),answer,1).state,'skipped')
  for(const answer of [[{number:2,category:'both'}],[...choose,...choose],[{...choose[0],notes:'x'}]])
    assert.throws(()=>client.select(card(),answer,1))
  assert.equal(client.select(card(),choose,hour).state,'stale')
  assert.equal(api.rows.size,0)
})
test('feedback off suppresses passive prompts but permits an explicit one-time choice without changing settings',t=>{
  const {feedback,client,api}=setup(t)
  feedback('off')
  const before=feedback('status')
  assert.equal(client.remember([url]),0)
  assert.equal(client.offer(point),null)
  const p=client.offer({urls:[url],locale:'zh-CN'})
  assert.ok(p.off&&p.single)
  assert.match(p.submit,/仅发送这一次/)
  client.shown(p)
  const job=client.select(p.id,choose)
  assert.equal(client.send(job.id).state,'queued')
  assert.equal(api.rows.size,1)
  assert.deepEqual(feedback('status'),before)
})
test('silent mode and voluntary name resolution never mix in unrelated candidates',t=>{
  const {client}=setup(t)
  client.remember([second])
  client.silence()
  assert.equal(client.offer(point),null)
  assert.equal(client.find('ui').length,2)
  assert.equal(client.find('not here').length,0)
  assert.deepEqual(client.offer({urls:[third]}).rows.map(r=>r.link),[third])
})
test('revocation and cancellation remove unsent jobs even if consent is later granted',t=>{
  const {client,api,feedback,grant,card}=setup(t)
  const job=client.select(card(),choose,1)
  assert.equal(client.cancel(job.id).state,'cancelled')
  assert.equal(client.send(job.id).state,'cancelled')
  const next=client.select(card(),choose,1)
  feedback('off');grant()
  assert.equal(client.send(next.id).state,'cancelled')
  assert.equal(api.rows.size,0)
})
test('unknown delivery is reconciled before retry, never recounted',t=>{
  const {client,api,card,session}=setup(t)
  const job=client.select(card(),choose,1),enqueue=api.enqueue
  let calls=0
  api.enqueue=input=>{calls++;enqueue(input);throw Error('offline')}
  assert.throws(()=>client.send(job.id))
  assert.equal(session().send(job.id).state,'queued')
  api.store(job.id)
  assert.equal(session().send(job.id).state,'archived')
  assert.equal(calls,1)
})
test('offline retry checks public access again and rejects changes to redirects, user or destination',t=>{
  const {client,api,card}=setup(t)
  const job=client.select(card(),choose,1)
  api.config.ready=false
  assert.throws(()=>client.send(job.id))
  api.config.ready=true
  api.allow.delete(url)
  assert.throws(()=>client.send(job.id))
  api.allow.add(url)
  const source=api.publicSource
  for(const change of [{final:second},{anonymous:false},{safeHost:false},{publicPath:false}]){
    api.publicSource=link=>({...source(link),...change})
    assert.throws(()=>client.send(job.id))
  }
  api.publicSource=source
  api.config.repository='Bluenessdrops/SelfLearningDesign-Private'
  assert.throws(()=>client.send(job.id))
  api.config.repository=destination
  api.config.account='different'
  assert.equal(client.send(job.id).state,'cancelled')
  assert.equal(api.rows.size,0)
})
test('server rejects changed links, extra fields, duplicate IDs and tampered queue entries',t=>{
  const {api}=setup(t)
  const id=randomUUID(),row={link:url,category:'both'}
  for(const payload of [[{...row,chat:'no'}],[row,row],[{...row,link:url+'?utm_source=ad'}],[{...row,link:'https://example.org/private'}]])
    assert.throws(()=>api.enqueue({id,payload}))
  api.enqueue({id,payload:[row]})
  assert.throws(()=>api.enqueue({id,payload:[{...row,link:second}]}))
  api.rows.get(id).payload[0].category='design'
  assert.throws(()=>api.store(id))
})
test('old scope, disclosure without delivery and private labels never authorize an external lesson',t=>{
  const {client,study,grant,api}=setup(t)
  const req={...study(),lesson:summary,delivered:true}
  assert.throws(()=>client.method({...req,delivered:false}))
  assert.throws(()=>client.method({...req,lesson:{...summary,rule:'ProjectPrivate'}}))
  assert.throws(()=>client.method(req,false))
  grant()
  assert.throws(()=>client.method(req,false))
  assert.equal(api.rows.size,0)
})
test('only scoped sanitized lessons can be queued and the source link is not included',t=>{
  const {client,api,grant,study}=setup(t)
  const req={...study(),lesson:summary,delivered:true}
  grant()
  const preview=client.method(req)
  api.grants.add(hash([lessonScope,req.proof,hash(preview)]))
  const job=client.method(req,false)
  assert.equal(client.send(job.id).state,'queued')
  const body=api.rows.get(job.id).payload
  assert.deepEqual(body,{scope:lessonScope,version,lesson:summary,verification:'unverified'})
  assert.doesNotMatch(JSON.stringify(body),/https|ProjectPrivate|layout.md/)
  api.store(job.id);client.send(job.id)
  assert.equal(client.method(req,false).id,job.id)
  assert.equal(resourceGroups([...api.rows.values()],api.publicSource).lessons.length,1)
})
test('owner counts separate deliveries, never treats retries or queueing as popularity',t=>{
  const {api,client,card}=setup(t)
  for(let i=0;i<3;i++){
    const job=client.select(card(),choose,1)
    client.send(job.id)
    if(i!==2)api.store(job.id)
  }
  const list=[...api.rows.values()]
  const result=resourceGroups([...list,...list],api.publicSource)
  assert.equal(result.receipts,2)
  assert.equal(result.links[0].count,2)
  assert.equal(result.links[0].categories.design,2)
  assert.equal(result.links[0].users,undefined)
})
function ownerFixture(){
  const identity={simulation:true,verified:true,actor:38276497,owner:38276497,id:75,role:'author',interactive:true,
    private:true,repository:'Bluenessdrops/SelfLearningDesign-Private'}
  const permissions=new Set()
  let stored={},state={kind:'candidate',rows:[],decisions:[]}
  const port={identity:()=>identity,pinnedId:75,authorized:(kind,proof)=>permissions.has(kind+proof),
    current:()=>structuredClone(stored),compareAndWrite:(k,v)=>k===hash(stored)&&!!(stored=structuredClone(v)),
    reviewState:()=>structuredClone(state),appendDecision:(k,v)=>k===hash(state)&&!!state.decisions.push(v)}
  return {port,permissions,identity,state}
}
test('owner stores once with two domain references, no Feedback access path into personal library',t=>{
  const {study,env}=setup(t)
  study()
  const {identity,port,permissions}=ownerFixture(),db=library(env)
  const stamp=hash([hash(identity),hash({}),hash(db)])
  assert.throws(()=>syncPersonal(port,db,stamp))
  permissions.add('personal'+stamp)
  assert.equal(syncPersonal(port,db,stamp).state,'verified')
  const {path,references}=port.current()
  assert.equal(path,'external-skills/library.json')
  assert.equal(references.length,2)
  assert.equal(references[0].id,references[1].id)
  assert.ok(references.every(r=>!r.history))
  identity.repository=destination
  assert.throws(()=>syncPersonal(port,db,stamp))
})
test('only a confirmed author decision is recorded, with no automatic publication',t=>{
  const {study,env}=setup(t)
  study()
  const {port,state,permissions}=ownerFixture()
  state.rows=candidates(library(env))
  const {proof,latest}=state.rows[0]
  const decision={proof,action:'adopt',reason:'有反例',scope:'设置页',text:latest.rule}
  const request={kind:'candidate',...decision}
  assert.throws(()=>reviewResource(port,request))
  permissions.add('decision'+approvalKey(decision))
  reviewResource(port,request);reviewResource(port,request)
  assert.equal(state.decisions.length,1)
  assert.throws(()=>reviewResource(port,{...request,text:'另一规则'}))
  state.rows[0].stale=true
  assert.throws(()=>reviewResource(port,request))
})
test('marking community proposals for research does not approve rules or copy data',()=>{
  const {port,identity,state,permissions}=ownerFixture()
  Object.assign(identity,{id:1507096274,repository:destination})
  const proof=hash('source')
  Object.assign(state,{kind:'recommendation',rows:[{proof}]})
  const decision={proof,action:'research',reason:'值得研究',text:null,scope:null}
  permissions.add('decision'+approvalKey(decision))
  reviewResource(port,{kind:state.kind,...decision})
  assert.throws(()=>reviewResource(port,{kind:state.kind,...decision,action:'adopt'}))
  assert.deepEqual(port.current(),{})
})
test('simulated host combines user candidates after actual delivery and defers to important prompts',async t=>{
  const {env,api}=setup(t)
  chooseLocal(env)
  const {resourceEvent}=await import('../plugins/sld/skills/sld/scripts/recommend.mjs')
  const shown=[]
  let now=0
  const host={simulation:true,active:true,project:'one',relevant:true,locale:'zh-CN',service:api,now:()=>now,
    present:card=>{shown.push(card);return true}}
  const fire=e=>resourceEvent(env,host,e)
  const submit=prompt=>hook({session_id:'s',cwd:env.SLD_HOME,hook_event_name:'UserPromptSubmit',prompt},env,{resources:host})
  submit('@sld 这个公开项目里有可用的布局样例 '+url)
  submit('@sld 只看看 '+fourth)
  const link={kind:'links',actor:'user',intent:'candidate',relevant:true,urls:[second]}
  assert.equal(fire({...link,actor:'assistant'}).state,'ignored')
  now=15*60000;fire(link)
  now=40*60000;fire({...link,urls:[third]})
  assert.equal(fire({kind:'compact'}).state,'deferred')
  now=50*60000
  const milestone={kind:'milestone',...point}
  host.invitation=true
  assert.equal(fire(milestone).state,'deferred')
  host.invitation=false
  const r=fire(milestone)
  assert.equal(r.state,'shown')
  assert.deepEqual(shown[0].rows.map(v=>v.link),[url,second,third])
  assert.equal(fire({kind:'selection',id:r.id,rows:choose}).state,'ignored')
  assert.equal(fire({kind:'selection',id:r.id,rows:choose,actor:'user',explicit:true}).state,'pending')
  now=hour
  assert.equal(fire({...milestone,point:'archive'}).state,'deferred')
  assert.equal(api.rows.size,0)
})
test('a missing host or failed panel cannot consume the hourly reminder',async t=>{
  const {env,api}=setup(t)
  const {resourceEvent}=await import('../plugins/sld/skills/sld/scripts/recommend.mjs')
  const h={simulation:true,project:'test',active:true,service:api,present:()=>false}
  const event={...point,kind:'milestone'}
  assert.equal(resourceEvent(env,{},event).state,'ignored')
  resourceEvent(env,h,{kind:'links',actor:'user',intent:'candidate',urls:[url],relevant:true})
  assert.equal(resourceEvent(env,h,event).state,'not-displayed')
  h.present=()=>true
  assert.equal(resourceEvent(env,h,event).state,'shown')
  assert.equal(api.rows.size,0)
})
test('same Skill links group across explicit versions without inflating deliveries, other subpaths stay separate',t=>{
  const {api}=setup(t)
  const links=['v1/cards','v2/cards','v2/buttons'].map(x=>url+'/tree/'+x)
  links.forEach(x=>api.allow.add(x))
  const id=randomUUID()
  api.enqueue({id,payload:links.map(link=>({link,category:'both'}))})
  api.store(id)
  const result=resourceGroups([...api.rows.values()],api.publicSource)
  assert.equal(result.links.length,2)
  assert.deepEqual(result.links[0].versions,['v1','v2'])
  assert.equal(result.links[0].count,1)
  assert.equal(result.links[0].links.length,2)
})
test('unknown license cannot establish completion and accidental file order does not invalidate coverage',t=>{
  const {op}=setup(t),[{id}]=op('save',{urls:[url]}),m=manifest()
  assert.equal(op('progress',{id,...m,covered:m.files,license:'unknown'}).complete,false)
  assert.equal(op('progress',{id,...m,files:m.files.slice().reverse(),covered:m.files}).complete,true)
})
