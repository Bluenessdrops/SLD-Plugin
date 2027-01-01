import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import {listProjects,resolveProject,previewProject,applyProject,cli,reviewFocus} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {generalRelay,relay} from '../plugins/sld/skills/sld/scripts/sync.mjs'

const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const digest=r=>createHash('sha256').update(JSON.stringify(r)).digest('hex')
const yes=()=>true
function fixture(t){
  const root=fs.mkdtempSync(join(tmpdir(),'sld-project-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={HOME:root,SLD_HOME:join(root,'state'),SLD_NO_UPDATE_CHECK:'1'}
  const ledger=join(env.SLD_HOME,'project-bindings-v1','general')
  const run=(...args)=>cli(args,env,root)
  run('sync','set','general','local')
  const list=()=>listProjects(env)
  const resolve=q=>resolveProject(env,'general',q)
  const preview=x=>previewProject(env,'general',x)
  const apply=x=>applyProject(env,preview(x),yes)
  const create=(versions,extra={})=>apply({action:'create',name:'SLD',versions,...extra}).projectId
  function add(title='same',from){
    const raw=generalRelay(env,relay('standard',{goal:title,done:'keep-private',constraints:'hidden',refs:'secret-source',
      next:'- [ ] 🔴 verify all\n- [ ] follow up'}),from,()=>true)
    return raw.match(/版本 ([a-f0-9]{64})/)[1]
  }
  const files=()=>fs.readdirSync(join(env.SLD_HOME,'portable','general')).map(n=>join(env.SLD_HOME,'portable','general',n,'checkpoint.json'))
  function file(id){
    return files().find(f=>JSON.parse(fs.readFileSync(f)).id===id)
  }
  function branch(id,fields={}){
    const {id:original,...r}=JSON.parse(fs.readFileSync(file(id)))
    const body={...r,device:randomUUID(),...fields}
    const dir=join(env.SLD_HOME,'portable','general',randomUUID())
    fs.mkdirSync(dir)
    const head=digest(body)
    fs.writeFileSync(join(dir,'checkpoint.json'),JSON.stringify({...body,id:head}))
    return head
  }
  const command=(op,data)=>spawnSync(process.execPath,[script,'project',op,'general',...(data?['-']:[])],
    {env:{...process.env,...env},cwd:root,input:data?JSON.stringify(data):undefined,encoding:'utf8'})
  return {root,env,ledger,run,list,resolve,preview,apply,create,add,file,files,branch,command}
}

test('two tasks, two sessions and a renamed project keep one stable identity across restarts',t=>{
  const x=fixture(t),a=x.add(),b=x.add('different')
  const old=x.run('resume')
  const saved=x.files().map(f=>fs.readFileSync(f,'utf8'))
  const id=x.create([a,b],{sessions:['session-a','session-b'],aliases:['Design'],hints:{workspace:'/old'}})
  x.apply({action:'rename',projectId:id,name:'New name'})
  const listed=JSON.parse(x.command('list').stdout)
  assert.deepEqual(listed,x.list())
  assert.equal(listed.projects.length,1)
  assert.deepEqual(listed.projects[0].aliases,['Design','SLD'])
  assert.equal(listed.projects[0].name,'New name')
  assert.equal(listed.mainVersion,null)
  for(const q of [{version:b},{version:a},{session:'session-b'},{session:'session-a',workspace:'/new'},{projectId:id}]){
    const result=x.resolve(q)
    assert.equal(result.projectId,id)
    assert.equal(result.status,'identified')
    assert.equal(result.writePermission,false)
    assert.equal(result.heads.length,2)
    assert.ok(result.heads.every(h=>h.reminders.includes('verify all')))
  }
  assert.deepEqual(x.files().map(f=>fs.readFileSync(f,'utf8')),saved)
  assert.notEqual(x.run('resume'),old)
  assert.match(x.run('resume'),/New name/)
  assert.match(x.run('resume'),/verify all/)
  assert.ok(old.includes(a)&&old.includes(b))
  assert.equal(x.list().unbound.length,0)
  assert.doesNotMatch(JSON.stringify(listed),/keep-private|secret-source/)
  const log=fs.readdirSync(x.ledger).map(f=>fs.readFileSync(join(x.ledger,f),'utf8')).join('')
  assert.doesNotMatch(log,/session-a|\/old|verify all|keep-private/)
  assert.deepEqual(listed.markers,reviewFocus('C1')[0].tags)
})
test('a shared title and directory do not collapse independent projects',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),c=x.add()
  const shared={aliases:['alt'],hints:{workspace:'/path',repository:'org/repo',figma:'F'}}
  const first=x.create([a],shared),second=x.create([b],shared)
  assert.notEqual(first,second)
  for(const q of [{name:'SLD'},{name:'alt'},{workspace:'/path'},{repository:'org/repo'},{figma:'F'}]){
    const r=x.resolve(q)
    assert.equal(r.status,'candidate')
    assert.deepEqual(r.candidates,[first,second])
    assert.equal(r.projectId,undefined)
  }
  assert.equal(x.list().unbound[0].id,c)
  assert.equal(x.resolve({name:'SLD',version:c}).status,'unresolved')
  assert.equal(x.resolve({version:a,projectId:second}).status,'unresolved')
  assert.equal(x.resolve({}).status,'unbound')
})
test('even a unique name or workspace cannot bind a new session',t=>{
  const x=fixture(t),id=x.create([x.add()],{hints:{workspace:'dir'}})
  assert.deepEqual(x.resolve({name:'SLD'}).candidates,[id])
  assert.equal(x.resolve({session:'other',workspace:'dir'}).status,'candidate')
  assert.equal(x.resolve({session:'other'}).status,'unbound')
})
test('a descendant keeps its binding without reassigning an older revision or using the current title',t=>{
  const x=fixture(t),a=x.add('A'),id=x.create([a]),b=x.add('new title',a)
  assert.equal(x.resolve({version:b}).projectId,id)
  assert.equal(x.resolve({version:a}).status,'unresolved')
  assert.equal(x.resolve({version:'f'.repeat(64),projectId:id}).status,'unresolved')
  assert.deepEqual(x.list().projects[0].heads.map(h=>h.id),[b])
})
test('retain both fork heads and require the entire task when binding',t=>{
  const x=fixture(t),a=x.add(),b=x.add('B',a),c=x.branch(b)
  assert.throws(()=>x.create([b]),/全部分支/)
  const projectId=x.create([b,c])
  const r=x.resolve({projectId})
  assert.equal(r.status,'conflict')
  assert.equal(r.mainVersion,null)
  assert.deepEqual(r.heads.map(h=>h.id).sort(),[b,c].sort())
  assert.ok(r.heads.every(h=>h.reminders.includes('verify all')))
  assert.throws(()=>x.run('relay','standard','--from='+b,'{}'))
})
test('a newly discovered sibling never inherits identity solely by matching task ID',t=>{
  const x=fixture(t),a=x.add(),b=x.add('B',a),projectId=x.create([b]),c=x.branch(b)
  const p=x.list().projects[0]
  assert.equal(p.status,'incomplete')
  assert.deepEqual(p.unverified,[c])
  assert.equal(x.resolve({version:c}).status,'unresolved')
  x.apply({action:'attach',projectId,versions:[b,c]})
  assert.equal(x.resolve({version:c}).status,'conflict')
})
test('a newly arriving pair of descendants stays conflicted even if one is inactive',t=>{
  const x=fixture(t),a=x.add(),id=x.create([a]),b=x.add('new',a)
  x.branch(b,{active:false})
  assert.equal(x.resolve({projectId:id}).status,'conflict')
})
test('a re-used task ID in a different mode never grants cross-mode access',t=>{
  const x=fixture(t),id=x.create([x.add()],{sessions:['session']})
  for(const mode of ['design','prd']){
    assert.equal(resolveProject(x.env,mode,{session:'session'}).status,'unbound')
    assert.equal(resolveProject(x.env,mode,{projectId:id}).status,'unresolved')
  }
  assert.throws(()=>listProjects(x.env,'../general'))
})
test('a missing head remains visible as a gap rather than silently falling back',t=>{
  const x=fixture(t),a=x.add(),b=x.add('B',a),projectId=x.create([b])
  fs.rmSync(join(x.file(b),'..'),{recursive:true})
  const p=x.list().projects[0]
  assert.deepEqual(p.missing,[b])
  assert.equal(x.resolve({projectId}).status,'incomplete')
  assert.equal(x.resolve({version:a}).status,'unresolved')
})
test('pending and archived records are not actionable',t=>{
  const x=fixture(t),a=x.add(),b=x.branch(a,{parents:[a],pending:true}),id=x.create([b])
  assert.equal(x.resolve({projectId:id}).status,'pending')
  const dir=join(x.env.SLD_HOME,'archives')
  fs.mkdirSync(dir)
  fs.writeFileSync(join(dir,'index.json'),JSON.stringify({schema:1,entries:[{id:'c'.repeat(64),project:randomUUID(),covered:[a,b]}]}))
  assert.equal(x.list().projects[0].status,'incomplete')
  assert.equal(x.resolve({version:b}).status,'unresolved')
})
test('associate and undo by appending events, retaining versions and aliases',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),projectId=x.create([a])
  const before=x.list()
  const change=x.apply({action:'attach',projectId,versions:[b],sessions:['second'],aliases:['other']})
  assert.equal(x.resolve({session:'second'}).projectId,projectId)
  x.apply({action:'undo',target:change.id,projectId})
  assert.deepEqual(x.list(),before)
  assert.equal(fs.readdirSync(x.ledger).length,3)
  assert.equal(x.resolve({session:'second'}).status,'unbound')
  assert.throws(()=>x.apply({action:'undo',target:change.id,projectId}))
})
test('undo a first binding does not delete the source',t=>{
  const x=fixture(t),a=x.add(),before=x.list(),op=x.apply({action:'create',name:'A',versions:[a]})
  x.apply({action:'undo',target:op.id,projectId:op.projectId})
  assert.deepEqual(x.list(),before)
  assert.ok(fs.existsSync(x.file(a)))
})
test('cannot undo a rename over a later manual edit',t=>{
  const x=fixture(t),projectId=x.create([x.add()])
  const rename=name=>x.apply({action:'rename',projectId,name})
  const op=rename('second')
  rename('third')
  assert.throws(()=>x.apply({action:'undo',target:op.id,projectId}),/后续修改/)
  assert.equal(x.list().projects[0].name,'third')
})
test('a different project can change before confirmation',t=>{
  const x=fixture(t),a=x.add(),b=x.add()
  const ticket=x.preview({action:'create',name:'A',versions:[a]})
  x.create([b])
  applyProject(x.env,ticket,yes)
  assert.equal(x.list().projects.length,2)
})
test('an arriving descendant expires the preview even during the confirmation callback',t=>{
  const x=fixture(t),a=x.add()
  const ticket=x.preview({action:'create',name:'A',versions:[a]})
  assert.throws(()=>applyProject(x.env,ticket,()=>{x.add('late',a);return true}),/版本已变化/)
  assert.ok(!fs.existsSync(x.ledger))
})
test('an arriving fork expires a rename preview',t=>{
  const x=fixture(t),a=x.add(),projectId=x.create([a])
  const ticket=x.preview({action:'rename',projectId,name:'another'})
  x.branch(a)
  assert.throws(()=>applyProject(x.env,ticket,yes),/预览已失效/)
  assert.equal(x.list().projects[0].name,'SLD')
})
test('the same operation retried during confirmation is recorded exactly once',t=>{
  const x=fixture(t),ticket=x.preview({action:'create',name:'A',versions:[x.add()]})
  const r=applyProject(x.env,ticket,()=>{applyProject(x.env,ticket,yes);return true})
  assert.deepEqual(applyProject(x.env,ticket),r)
  assert.equal(fs.readdirSync(x.ledger).length,1)
  const other=structuredClone(ticket)
  other.change.name='edited'
  assert.throws(()=>applyProject(x.env,other,yes),/同一操作号/)
})
test('cannot steal a task or session even when the other project has the same title',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),c=x.add()
  const id=x.create([a],{sessions:['s']})
  const second=x.create([b])
  assert.throws(()=>x.create([a]),/其他项目/)
  assert.throws(()=>x.apply({action:'attach',versions:[a],projectId:second}),/其他项目/)
  assert.throws(()=>x.create([c],{sessions:['s']}),/其他项目/)
  assert.equal(x.resolve({session:'s',projectId:second}).status,'unresolved')
  assert.equal(x.resolve({session:'s',version:a}).projectId,id)
})

test('an inactive single head has no default entry and will not be rebound',t=>{
  const x=fixture(t),a=x.add(),inactive=x.branch(a,{parents:[a],active:false})
  assert.equal(x.list().unbound.length,0)
  assert.throws(()=>x.create([inactive]),/版本已变化/)
})
test('a known task with a closed descendant stays inactive in the identity record',t=>{
  const x=fixture(t),a=x.add(),projectId=x.create([a])
  x.branch(a,{parents:[a],active:false})
  assert.equal(x.resolve({projectId}).status,'inactive')
  assert.equal(x.list().unbound.length,0)
})
test('do not count unverified sibling as bound even when the original head has a matching title',t=>{
  const x=fixture(t),a=x.add(),projectId=x.create([a]),b=x.branch(a)
  assert.deepEqual(x.resolve({projectId}).heads.map(h=>h.id),[a])
  assert.deepEqual(x.list().unbound.map(h=>h.id),[b])
})
test('unknown or malformed user-provided association fields have no authority',t=>{
  const x=fixture(t),a=x.add()
  for(const extra of [{authorized:true},{name:'   '},{name:'a\nb'},{name:'x\u202ey'},
    {sessions:['']},{versions:['abc']},{versions:[a,a]},{versions:[]},{projectId:randomUUID()},
    {hints:{work:'x'}},{hints:{workspace:1}},{aliases:['']},{action:'merge'}]){
    assert.throws(()=>x.preview({action:'create',name:'A',versions:[a],...extra}))
  }
  assert.ok(!fs.existsSync(x.ledger))
})
test('the raw CLI can preview, list and resolve without authorizing a binding',t=>{
  const x=fixture(t),a=x.add()
  const p=x.command('preview',{action:'create',name:'A',versions:[a]})
  assert.equal(p.status,0,p.stderr)
  const ticket=JSON.parse(p.stdout)
  assert.equal(ticket.impact[0].id,a)
  assert.equal(x.command('apply',ticket).status,1)
  assert.equal(JSON.parse(x.command('resolve',{version:a}).stdout).status,'unresolved')
  assert.ok(!fs.existsSync(x.ledger))
  applyProject(x.env,ticket,yes)
  assert.equal(JSON.parse(x.command('resolve',{version:a}).stdout).projectId,ticket.change.projectId)
})
test('an untrusted field, promise or missing scope cannot approve, and approval never grants execution',t=>{
  const x=fixture(t),a=x.add()
  const ticket=x.preview({action:'create',name:'A',versions:[a]})
  for(const auth of [undefined,true,()=>false,()=>({ok:true}),async()=>true])
    assert.throws(()=>applyProject(x.env,ticket,auth),/宿主授权/)
  assert.ok(!fs.existsSync(x.ledger))
  const result=applyProject(x.env,ticket,request=>{
    request.after.name='ignored'
    return true
  })
  assert.equal(x.list().projects[0].name,'A')
  assert.equal(result.writePermission,false)
  assert.equal(result.mainVersion,null)
})
test('a changed version list, project name or impact never reaches the authorizer',t=>{
  const x=fixture(t),a=x.add(),b=x.add()
  const ticket=x.preview({action:'create',name:'A',versions:[a]})
  let calls=0
  for(const edit of [v=>v.change.versions=[b],v=>v.after.name='else',v=>v.impact=[],v=>v.basis='stale']){
    const v=structuredClone(ticket)
    edit(v)
    assert.throws(()=>applyProject(x.env,v,()=>{calls++;return true}),/预览已失效/)
  }
  assert.equal(calls,0)
})
test('a second approval cannot hijack a session while the first one is in flight',t=>{
  const x=fixture(t),a=x.add(),b=x.add()
  const ticket=x.preview({action:'create',name:'A',versions:[a],sessions:['s']})
  assert.throws(()=>applyProject(x.env,ticket,()=>{x.create([b],{sessions:['s']});return true}),/其他项目/)
  assert.equal(x.list().projects.length,1)
  assert.deepEqual(x.list().unbound.map(h=>h.id),[a])
})
test('a corrupt checkpoint yields a warning and prevents recording a partial preview',t=>{
  const x=fixture(t),a=x.add(),b=x.add()
  const ticket=x.preview({action:'create',name:'A',versions:[a]})
  const r=JSON.parse(fs.readFileSync(x.file(b)))
  r.product='other'
  fs.writeFileSync(x.file(b),JSON.stringify(r))
  assert.ok(x.list().warnings.length)
  assert.throws(()=>applyProject(x.env,ticket,yes),/不完整/)
  assert.ok(!fs.existsSync(x.ledger))
})
test('a missing history event is not a new project, and cannot be silently rebuilt by title',t=>{
  const x=fixture(t),projectId=x.create([x.add()])
  x.apply({action:'rename',projectId,name:'other'})
  fs.unlinkSync(join(x.ledger,'000000000001.json'))
  assert.throws(()=>x.list(),/缺失/)
  assert.throws(()=>x.resolve({name:'other'}),/缺失/)
  assert.match(x.run('resume'),/verify all/)
})
test('an edited event is rejected while the legacy record remains readable',t=>{
  const x=fixture(t),a=x.add()
  x.create([a])
  const f=join(x.ledger,'000000000001.json')
  const row=JSON.parse(fs.readFileSync(f))
  row.after.name='edited'
  fs.writeFileSync(f,JSON.stringify(row))
  assert.throws(()=>x.list(),/校验失败/)
  assert.match(x.run('resume'),new RegExp(a))
})
test('interrupted temporary metadata is not a committed change',t=>{
  const x=fixture(t),a=x.add(),projectId=x.create([a])
  fs.writeFileSync(join(x.ledger,'.tmp-'+randomUUID()),'{')
  assert.equal(x.resolve({version:a}).projectId,projectId)
  x.apply({action:'rename',projectId,name:'new'})
  assert.equal(x.list().projects[0].name,'new')
})
test('a symbolic link must not redirect a project log',t=>{
  const x=fixture(t)
  x.add()
  fs.symlinkSync(x.root,join(x.env.SLD_HOME,'project-bindings-v1'),'dir')
  assert.throws(()=>x.list(),/目录异常/)
})
test('a cross-task parent cannot be used as an identity proof',t=>{
  const x=fixture(t),a=x.add(),b=x.add()
  const bogus=x.branch(b,{parents:[a,b]})
  assert.ok(x.list().warnings.length)
  assert.throws(()=>x.create([bogus]),/不完整/)
})
test('a re-imported binding ledger preserves project IDs on a second isolated profile',t=>{
  const x=fixture(t),y=fixture(t),a=x.add(),id=x.create([a])
  fs.cpSync(x.env.SLD_HOME,y.env.SLD_HOME,{recursive:true})
  const next=y.add('after transfer',a)
  assert.equal(y.resolve({version:next}).projectId,id)
  assert.equal(x.resolve({version:next}).status,'unresolved')
})
test('a long pinned correction is never shortened, even with many unpinned items',t=>{
  const x=fixture(t)
  const correction='阅读'.repeat(130)+'末尾撤销此前决定'
  const next=['- [ ] 🔴 '+correction,...Array.from({length:8},(_,i)=>'- [ ] step '+i),'- [ ] 🔴 last pinned'].join('\n')
  const saved=generalRelay(x.env,relay('standard',{goal:'task',done:'done',constraints:'none',refs:'none',next}))
  const a=saved.match(/版本 ([a-f0-9]{64})/)[1]
  x.create([a])
  const {reminders}=x.list().projects[0].heads[0]
  assert.ok(reminders.includes(correction))
  assert.match(reminders,/last pinned/)
  assert.doesNotMatch(reminders,/step 7/)
})
test('neither imported binding paths nor remote credentials are used to inspect a reference',t=>{
  const x=fixture(t),a=x.add()
  const original=JSON.parse(fs.readFileSync(x.file(a)))
  const {relay}=original
  relay.files=[{role:'requirement',path:'spec.md',purpose:'private',sha256:'a'.repeat(64)}]
  const local={R1:{cwd:x.root,name:'nonexistent.md'}}
  x.branch(a,{parents:[a],relay,bindings:local})
  const row=x.list().unbound[0]
  assert.doesNotMatch(row.reminders,/R1|nonexistent|spec.md/)
})

import {compareBranches} from '../plugins/sld/skills/sld/scripts/sld.mjs'
test('C4 merge has one journal entry, survives retry and can be reversed',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),p=x.create([a]),q=x.create([b])
  const ticket=x.preview({action:'merge',projectId:p,target:q})
  assert.equal(x.list().projects.length,2)
  const receipt=applyProject(x.env,ticket,yes)
  assert.deepEqual(applyProject(x.env,ticket,yes),receipt)
  assert.equal(x.list().projects.length,1)
  assert.equal(x.resolve({version:b}).projectId,p)
  x.apply({action:'undo',projectId:p,target:receipt.id})
  assert.equal(x.resolve({version:b}).projectId,q)
  assert.equal(x.list().projects.length,2)
})
test('C4 split clears uncertain session bindings and respects later manual renames',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),p=x.create([a,b],{sessions:['old']})
  const r=x.apply({action:'split',name:'second',projectId:p,versions:[b]})
  assert.equal(x.resolve({session:'old'}).status,'unbound')
  const q=x.resolve({version:b}).projectId
  assert.notEqual(q,p)
  x.apply({action:'rename',projectId:q,name:'edited'})
  assert.throws(()=>x.apply({action:'undo',projectId:p,target:r.id}),/新修改/)
})
test('C4 stale merge and partial task split cannot move anything',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),p=x.create([a]),q=x.create([b])
  const ticket=x.preview({action:'merge',projectId:p,target:q})
  const c=x.branch(b)
  assert.throws(()=>applyProject(x.env,ticket,yes))
  assert.throws(()=>x.preview({action:'split',name:'second',projectId:q,versions:[c]}))
  assert.equal(x.list().projects.length,2)
})
test('C4 preferred version is tied to the reviewed set and cannot hide siblings',t=>{
  const x=fixture(t),a=x.add(),b=x.add(),p=x.create([a,b])
  x.apply({action:'prefer',projectId:p,target:a})
  assert.equal(x.list().projects[0].preferred,a)
  assert.equal(x.list().projects[0].heads.length,2)
  x.add('later',b)
  assert.ok(!x.list().projects[0].preferred)
})
test('C4 compare common base combines independent fields and retains both conflicts',t=>{
  const x=fixture(t),base=x.add(),r=JSON.parse(fs.readFileSync(x.file(base)))
  const branch=changes=>x.branch(base,{parents:[base],relay:{...r.relay,data:{...r.relay.data,...changes}}})
  const left=branch({done:'work',goal:'left'}),right=branch({constraints:'stop',goal:'right'})
  const projectId=x.create([left,right])
  const result=compareBranches(x.env,'general',{projectId,left,right})
  assert.deepEqual(result.bases,[base])
  assert.equal(result.status,'conflict')
  assert.deepEqual(result.merged.map(x=>x.value),['stop','work'])
  assert.deepEqual(result.conflicts,[{key:'body/goal',original:'same',left:'left',right:'right'}])
  assert.equal(result.items[0].origins.length,2)
  assert.equal(x.list().projects[0].status,'conflict')
})
test('C4 no shared baseline or different tasks never leads to automatic choice',t=>{
  const x=fixture(t),left=x.add(),right=x.branch(left),a=x.add()
  const projectId=x.create([left,right,a])
  assert.equal(compareBranches(x.env,'general',{projectId,left,right}).status,'unresolved_base')
  assert.throws(()=>compareBranches(x.env,'general',{projectId,left,right:a}),/different_tasks/)
})
test('C5 project menu groups confirmed projects only and prints reminders',t=>{
  const x=fixture(t),p=x.create([x.add(),x.add()])
  x.add()
  const m=x.run('resume','projects')
  assert.equal(m.split(p).length,2)
  assert.match(m,/verify all/)
  assert.match(m,/未归属/)
})
test('index separates identical names and uses the same project ID across modes',async t=>{
 const x=fixture(t),a=x.create([x.add('first')])
 x.create([x.add('second')])
 const index=()=>x.run('resume','index').split('\n').filter(l=>l.includes('| SLD |'))
 assert.equal(index().length,2)
 x.run('sync','set','prd','local')
 const {snapshot}=await import('../plugins/sld/skills/sld/scripts/sync.mjs')
 const task={id:randomUUID(),mode:'prd',source:{id:'b'.repeat(40)},stage:'draft',product:'PRD',file:'F',rev:2,active:true}
 const folder=snapshot(x.env,task)
 fs.writeFileSync(join(folder,'continued'),'')
 const bind=input=>applyProject(x.env,previewProject(x.env,'prd',input),yes)
 const orig=bind({action:'create',name:'SLD',versions:[task.portable.id]}).projectId
 assert.equal(index().length,3)
 const ticket=bind({action:'align',projectId:orig,target:a})
 assert.equal(resolveProject(x.env,'prd',{version:task.portable.id}).projectId,a)
 assert.equal(index().length,2)
 assert(index().some(line=>line.endsWith('| 2 |')))
 bind({action:'undo',projectId:orig,target:ticket.id})
 assert.equal(index().length,3)
})
