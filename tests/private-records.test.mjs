import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {configureMemory,material,memory,personalRoot,privateBinding,repository} from '../plugins/sld/skills/sld/scripts/memory.mjs'
import {stageRecord,syncRecord,inspectRecord,linkedArchives} from '../plugins/sld/skills/sld/scripts/private-records.mjs'
import {reviewCard,projectCards} from '../plugins/sld/skills/sld/scripts/review-card.mjs'
import {learn} from '../plugins/sld/skills/sld/scripts/learn.mjs'
import {feedback} from '../plugins/sld/skills/sld/scripts/review.mjs'
import {hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {cli} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {preview} from '../maintainer/partition-plan.mjs'
import {sync} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {checkResult,repair} from '../plugins/sld/skills/sld/scripts/acceptance.mjs'

const name='TestOwner/Library',owner=38276497
const meta='repos/'+name,base=meta+'/contents/'
const device=t=>{
  const SLD_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'sld-partitions-'))
  t.after(()=>fs.rmSync(SLD_HOME,{recursive:true,force:true}))
  return {SLD_HOME}
}
function blob(file,raw){
  const bytes=Buffer.from(raw)
  const sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
  return {type:'file',path:file,sha,encoding:'base64',content:bytes.toString('base64')}
}
function fake(t){
  const files=new Map(),writes=[],user={id:owner}
  const repo={id:35,owner:{id:owner,type:'User'},private:true,visibility:'private',full_name:name}
  const api=(endpoint,body)=>{
    if(endpoint==='user')return user
    if(endpoint===meta)return repo
    assert.ok(endpoint.startsWith(base))
    const file=decodeURIComponent(endpoint.slice(base.length))
    assert.match(file,/^(design|prd)\/(SLD-Memory|learn|projects)\//)
    const old=files.get(file)
    if(!body)return old?structuredClone(old):null
    assert.equal(body.sha,old?.sha)
    const value=blob(file,Buffer.from(body.content,'base64'))
    files.set(file,value)
    writes.push(file)
    return {content:{path:file,sha:value.sha}}
  }
  const add=()=>{
    const env=device(t)
    configureMemory(env,name,api,'shared')
    return env
  }
  return {env:add(),add,user,repo,files,writes,api}
}
const scope=(workflow='design',kind='reviews')=>({project:'proj-7',workflow,kind,key:'req-42'})
const stage=(env,s,prev=null,details={})=>stageRecord(env,s,prev,{...s,...details})
const push=(env,s,r,api)=>syncRecord(env,s,{action:'push',confirm:r.proof},api)
const pull=(env,s,api)=>syncRecord(env,s,{action:'pull'},api)
const config=env=>path.join(env.SLD_HOME,'memory','partitioned.json')
test('one explicit binding maps to two fixed prefixes without changing checkpoint or feedback routes',t=>{
  const f=fake(t)
  for(const mode of ['design','prd']){
    const b=privateBinding(f.env.SLD_HOME,mode)
    assert.equal(repository(b,f.api,mode),base+mode+'/SLD-Memory/')
    assert.throws(()=>repository(b,f.api))
    assert.throws(()=>repository(b,f.api,mode==='design'?'prd':'design'))
  }
  assert.equal(feedback(f.env,'ask',()=>{throw Error()}).route,'private')
  assert.equal(fs.existsSync(path.join(f.env.SLD_HOME,'portable')),false)
  assert.equal(f.writes.length,0)
})
test('existing separate clients and unsent memory never auto-switch',t=>{
  const f=fake(t),a=device(t),b=device(t)
  configureMemory(a,name,f.api,'design')
  const old=memory(b,'App')
  memory(b,'App','save',[old.stamp,'local'])
  for(const env of [a,b])assert.throws(()=>configureMemory(env,name,f.api,'shared'))
  assert.match(memory(b,'App').message,/local/)
  assert.throws(()=>configureMemory(f.env,name,f.api,'design'))
  assert.throws(()=>configureMemory(f.env,name,f.api,'shared'))
})
test('no default to design or free-form prefix with shared binding',t=>{
  const f=fake(t)
  chooseLocal(f.env)
  assert.throws(()=>memory(f.env,'Demo'))
  assert.throws(()=>cli(['memory','show','Demo'],f.env,f.env.SLD_HOME),/明确/)
  assert.throws(()=>privateBinding(f.env.SLD_HOME,'general'))
  const file=config(f.env)
  fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file)),prefix:'prd/'}))
  assert.throws(()=>privateBinding(f.env.SLD_HOME,'design'))
})
test('block Feedback by stable id or repository name even for owner',t=>{
  const f=fake(t)
  f.repo.id=1507096274
  assert.throws(()=>configureMemory(device(t),name,f.api,'shared'),/Feedback/)
  const reserved='Bluenessdrops/SelfLearningDesign-Feedback'
  assert.throws(()=>configureMemory(device(t),reserved,k=>k==='user'?f.user:{...f.repo,id:42,full_name:reserved},'design'),/Feedback/)
})
test('same named summaries and transfer records stay separate across devices',t=>{
  const f=fake(t),other=f.add()
  for(const ns of ['','prd','checkpoint-prd','checkpoint-design']){
    const run=(env,op,args=[])=>memory(env,'App',op,args,f.api,ns)
    const value=ns||'design'
    run(f.env,'save',[run(f.env,'show').stamp,value])
    run(f.env,'push')
    assert.equal(run(other,'pull').message.split('\n')[1],value)
    assert.ok(f.writes.at(-1).startsWith((ns.endsWith('prd')?'prd':'design')+'/SLD-Memory/'))
  }
  assert.equal(new Set(f.writes).size,4)
})
test('same named reference material has independent path, cache and verified content',t=>{
  const f=fake(t),file='projects/示例/note.md',found=[]
  for(const mode of ['design','prd']){
    const remote=mode+'/'+file
    f.files.set(remote,blob(remote,mode))
    const local=material(f.env,mode,file,f.api).split('\n').at(-1)
    found.push(local)
    assert.equal(fs.readFileSync(local,'utf8'),mode)
  }
  assert.notEqual(...found)
  f.files.set('design/'+file,f.files.get('prd/'+file))
  assert.throws(()=>material(f.env,'design',file,f.api))
  for(const bad of ['../prd/note.md','external-skills/note.md','projects/../x.md','projects\\prd\\x.md'])
    assert.throws(()=>material(f.env,'design',bad,f.api))
})
test('a wrong-path receipt cannot mark a handoff clean, retry reconciles without another PUT',t=>{
  const f=fake(t)
  const api=(k,b)=>{const r=f.api(k,b);if(b)r.content.path='prd/wrong';return r}
  const run=(op,args=[])=>memory(f.env,'App',op,args,api,'')
  run('save',[run('show').stamp,'A'])
  assert.throws(()=>run('push'))
  assert.match(run('show').message,/仅本地/)
  assert.match(run('push').message,/已同步/)
  assert.equal(f.writes.length,1)
})
test('review card on the same file and section stays unique per workflow',t=>{
  const f=fake(t)
  for(const mode of ['design','prd']){
    const root=personalRoot(f.env,mode)
    assert.equal(projectCards(root,'App','FILE').length,0)
    reviewCard(root,'App','FILE',['apply','1:1','req','-'],()=>JSON.stringify({base:0,observed:null,summary:mode,
      issues:[{key:'a',ref:'稿件 01',title:mode,cause:'原因',action:'修复',status:'处理中'}]}))
  }
  for(const mode of ['design','prd'])assert.equal(projectCards(personalRoot(f.env,mode),'App','FILE')[0].summary,mode)
})
test('private learn pins the shared author repository and retries without double writing',t=>{
  const f=fake(t),privateTargets={design:hash(['design',name.toLowerCase(),35])}
  const row={title:'方法',category:'method',key:'label',source:'case-a',scenario:'列表',problem:'内容',cause:'固定值',
    solution:'调整',rule:'验证',exception:'图标',evidence:'测试',status:'已验证'}
  for(const workflow of ['design','prd']){
    const state={active:true,mode:workflow==='prd'?'prd':'extend',id:'task',product:'App',file:'local'}
    const run=(op,input,api=f.api)=>learn(f.env,state,[op,'-'],input,{api,privateTargets})
    run('save',{items:[row],base:0})
    const lost=(k,b)=>{const r=f.api(k,b);if(b)throw Error('lost');return r}
    assert.throws(()=>run('push',{base:1},lost),/lost/)
    assert.equal(run('push',{base:1}).paths[0],workflow+'/learn/'+hash([workflow,'label'])+'.json')
  }
  assert.equal(f.writes.length,2)
})
for(const kind of ['reviews','checks','archives']){
  test(kind+' same identifiers across two partitions, restore missing device and append without overwriting',t=>{
    const f=fake(t),other=f.add()
    for(const workflow of ['design','prd']){
      const s=scope(workflow,kind),one=stage(f.env,s,null,{text:'initial'})
      assert.ok(one.file.startsWith(workflow+'/SLD-Memory/v2/projects/'+hash(s.project)+'/'+kind+'/'))
      assert.ok(one.pending)
      assert.equal(push(f.env,s,one,f.api).pending,false)
      const restored=pull(other,s,f.api)
      assert.equal(restored.proof,one.proof)
      const two=stage(other,s,one.proof,{text:'changed'})
      assert.equal(push(other,s,two,f.api).doc.versions.length,2)
      const end=pull(f.env,s,f.api)
      assert.equal(end.proof,two.proof)
      assert.equal(end.doc.versions[0].data.text,'initial')
    }
    assert.equal(f.files.size,2)
  })
  test(kind+' lost receipt, repeat delivery and concurrent incompatible devices',t=>{
    const f=fake(t),other=f.add(),s=scope('prd',kind),one=stage(f.env,s)
    const lost=(k,b)=>{const r=f.api(k,b);if(b)throw Error('lost');return r}
    assert.throws(()=>push(f.env,s,one,lost),/lost/)
    assert.equal(inspectRecord(f.env,s).pending,true)
    assert.equal(push(f.env,s,one,f.api).pending,false)
    assert.equal(f.writes.length,1)
    pull(other,s,f.api)
    const a=stage(f.env,s,one.proof,{text:'a'}),b=stage(other,s,one.proof,{text:'b'})
    push(f.env,s,a,f.api)
    assert.throws(()=>push(other,s,b,f.api),/分叉/)
    assert.throws(()=>pull(other,s,f.api),/分叉/)
    assert.equal(inspectRecord(other,s).proof,b.proof)
    assert.equal(f.writes.length,2)
  })
}
test('legacy personal books remain accessible and prevent a silent switch',t=>{
  const {api}=fake(t),env=device(t)
  const file=path.join(env.SLD_HOME,'learn','old.json')
  fs.mkdirSync(path.dirname(file))
  fs.writeFileSync(file,'{}')
  assert.throws(()=>configureMemory(env,name,api,'shared'),/旧资料/)
  assert.equal(fs.existsSync(config(env)),false)
  assert.equal(fs.readFileSync(file,'utf8'),'{}')
})
test('a partitioned profile never changes default portable sync',t=>{
  const {env,api}=fake(t)
  const before=sync(env,['status'],{},api)
  assert.throws(()=>sync(env,['set','design','github'],{},api),/断点配置/)
  assert.equal(before,sync(env,['status'],{},api))
})
test('owner, account, visibility and repository identity rechecked before pushing',t=>{
  for(const mutate of [f=>f.user.id++,f=>f.repo.id++,f=>f.repo.visibility='public',
    f=>f.repo.private=false,f=>{f.user.id++;f.repo.owner.id++}]){
    const f=fake(t),s=scope(),r=stage(f.env,s)
    mutate(f)
    assert.throws(()=>push(f.env,s,r,f.api))
    assert.ok(inspectRecord(f.env,s).pending)
    assert.equal(f.writes.length,0)
  }
})
test('credentials and snapshots for another project or workflow rejected at source',t=>{
  const {env}=fake(t),s=scope()
  for(const data of [{workflow:'prd'},{kind:'archives'},{project:'x'},{key:'wrong'},{url:'https://example.org/p?token=hidden'}])
    assert.throws(()=>stage(env,s,null,data))
  assert.throws(()=>stage(env,scope('general')))
  assert.equal(inspectRecord(env,s).proof,null)
})
test('edits invalidate stale confirmations and record scope cannot be reused for another partition',t=>{
  const {env,api,writes}=fake(t),s=scope(),one=stage(env,s)
  const two=stage(env,s,one.proof,{text:'second'})
  assert.throws(()=>stage(env,s,null,{text:'changed'}))
  assert.throws(()=>push(env,s,one,api))
  stage(env,scope('prd'))
  assert.throws(()=>push(env,scope('prd'),two,api))
  assert.equal(writes.length,0)
})
test('mismatched API path, altered content, spoofed receipt, and remote deletion preserve local evidence',t=>{
  const f=fake(t),s=scope(),r=stage(f.env,s)
  const put=(k,b)=>{const x=f.api(k,b);if(b)x.content.path='prd/incorrect';return x}
  assert.throws(()=>push(f.env,s,r,put))
  assert.ok(inspectRecord(f.env,s).pending)
  push(f.env,s,r,f.api)
  const correct=f.files.get(r.file)
  for(const row of [{...correct,path:'prd/wrong'},{...correct,sha:'1'.repeat(40)},blob(r.file,'{}'),null]){
    f.files.set(r.file,row)
    assert.throws(()=>pull(f.env,s,f.api))
    assert.equal(inspectRecord(f.env,s).proof,r.proof)
  }
  assert.equal(f.writes.length,1)
})
test('scope changes between read and write leave the queue pending',t=>{
  const f=fake(t),s=scope(),r=stage(f.env,s)
  const file=config(f.env),original=fs.readFileSync(file)
  const api=(k,b)=>{
    const result=f.api(k,b)
    if(k.startsWith(base))fs.writeFileSync(file,JSON.stringify({...JSON.parse(original),id:36}))
    return result
  }
  assert.throws(()=>push(f.env,s,r,api))
  fs.writeFileSync(file,original)
  assert.equal(f.writes.length,0)
  assert.equal(inspectRecord(f.env,s).pending,true)
})
test('archive links require the selected revisions and matching shared evidence, not equal names',t=>{
  const {env}=fake(t),refs=[]
  for(const mode of ['design','prd']){
    const s=scope(mode,'archives')
    const {proof}=stage(env,s,null,{events:[{id:'1',proof:hash('a'),linked:true},{id:'2',proof:hash('b')}]})
    refs.push({workflow:mode,key:s.key,proof})
  }
  const result=linkedArchives(env,'proj-7',refs)
  assert.equal(result.events,3)
  assert.equal(result.sources.length,2)
  assert.throws(()=>linkedArchives(env,'unrelated',refs))
  const {proof}=stage(env,scope('prd','archives'),refs[1].proof,{events:[{id:'1',proof:hash('c'),linked:true}]})
  assert.throws(()=>linkedArchives(env,'proj-7',[refs[0],{...refs[1],proof}]))
  assert.deepEqual(linkedArchives(env,'proj-7',refs),result)
})
const paths=list=>list.map((path,i)=>({path,mode:'100644',oid:hash([path,i]).slice(0,40)}))
test('synthetic 41 + 6 inventory preserves 47 blobs with three overlapping names',()=>{
  const repeated=['README.md','LICENSE','README.en.md']
  const design=paths([...repeated,...Array.from({length:38},(_,i)=>'设计案例/'+i+'.md')])
  const prd=paths([...repeated,'AGENTS.md','temp/test.md','notes.md'])
  const plan=preview({design,prd})
  assert.equal(plan.rows.length,47)
  assert.equal(plan.collisions,3)
  assert.equal(plan.manual.length,7)
  assert.deepEqual(plan.rows.map(r=>r.oid),[...design,...prd].map(r=>r.oid))
  assert.notEqual(plan.baseline,preview({design,prd:[...prd,...paths(['new.md'])]}).baseline)
  assert.throws(()=>preview({design,prd},paths(['DESIGN/README.md'])))
})
test('preflight stops on case, normalization, parent conflicts, links and nonportable paths',()=>{
  for(const invalid of [['a','A'],['a','A/b'],['a/b','a'],['É','e\u0301'],['a/B','A/C'],['../x'],['x/COM1.md'],['.git/config'],['foo.']])
    assert.throws(()=>preview({design:paths(invalid),prd:paths(['a'])}))
  assert.throws(()=>preview({design:paths(['x']),prd:[{...paths(['y'])[0],mode:'120000'}]}))
})
test('actual repair history survives a round trip with its cost, failure and recurrence intact',t=>{
  const f=fake(t),other=f.add(),state={rev:1},s=scope('design','checks')
  const probe=fail=>checkResult(state,'1:2','trial',fail?[{rule:'width',node:'1:3',message:'x'}]:[],[],200)
  probe(true)
  const first=stage(f.env,s,null,{issues:state.inspections})
  push(f.env,s,first,f.api)
  state.rev++
  repair(state,'A001','调整父级','检查嵌套',{start:'2027-01-01T01:00:00.000Z',through:'2027-01-01T01:00:10.000Z',seconds:10,total:380})
  probe(true)
  state.rev++
  repair(state,'A001','调整内层','母件与实例都测试')
  probe(false)
  state.rev++
  probe(true)
  push(f.env,s,stage(f.env,s,first.proof,{issues:state.inspections}),f.api)
  const {doc}=pull(other,s,f.api)
  const [r]=doc.versions.at(-1).data.issues
  assert.equal(doc.versions[0].data.issues[0].occurrences,1)
  assert.equal(r.occurrences,2)
  assert.equal(r.failedRepairs,1)
  assert.equal(r.events.find(v=>v.kind==='repair').cost.tokens,380)
  assert.equal(r.events.at(-1).kind,'recurred')
})
test('an ambiguous read in shared mode never becomes permission to create a new file',t=>{
  const f=fake(t)
  const missing=(k,b)=>k.includes('/contents/')&&!b?undefined:f.api(k,b)
  const run=(op,args=[])=>memory(f.env,'Example',op,args,missing,'prd')
  run('save',[run('show').stamp,'draft'])
  assert.throws(()=>run('push'),/状态不明/)
  const s=scope('prd')
  assert.throws(()=>push(f.env,s,stage(f.env,s),missing),/状态不明/)
  assert.equal(f.writes.length,0)
})
