import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fixture,uid,put,profile} from './index-fixture.mjs'
import {listProjects,resolveProject,previewProject,applyProject,cli,hook,indexProjection,
  historyPreview,compareBranches,lastAudit} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {showIndex,verifyIndex} from '../plugins/sld/skills/sld/scripts/project-index.mjs'
import {generalRelay,relay,flush} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {loadSnapshot} from '../plugins/sld/skills/sld/scripts/vault.mjs'
import {archive,browse} from '../plugins/sld/skills/sld/scripts/archive.mjs'
import {publishBundle,restoreBundle} from '../plugins/sld/skills/sld/scripts/recovery.mjs'
const view=a=>indexProjection(a.env,a.cwd)
const change=(a,input,mode='general')=>applyProject(a.env,previewProject(a.env,mode,input),()=>true)
const list=a=>a.run('list','res')
const memory=(a,n)=>JSON.parse(a.run('mem',n))
const pack=goal=>relay('standard',{goal,done:'done',next:'- [ ] follow',constraints:'keep',refs:'doc'})
const add=(a,goal,from)=>{
 const result=generalRelay(a.env,pack(goal),from,()=>true)
 assert.equal(flush(a.env),'')
 return result.match(/版本 ([a-f0-9]{64})/)[1]
}

test('N01–N04 hybrid layout, normalized names, old sources, archived and consolidated versions',t=>{
 const x=fixture(t),{a,b}=x
 const old=x.add(1,1),next=x.add(1,2,{parent:old,project:80,name:'Cafe\u0301 | 任务'})
 x.add(2,4,{mode:'prd',project:80,name:'Cafe\u0301 | 任务'})
 x.add(3,3,{mode:'design',project:80,name:'Cafe\u0301 | 任务'})
 x.add(4,5,{product:'Café | 任务'})
 const merged=x.add(5,6),target=x.add(6,7,{extra:{consolidation:{sources:[merged.id]}}})
 x.add(7,8,{extra:{active:false}})
 put(path.join(a.env.SLD_HOME,'checkpoint-names.json'),{[uid(4)]:'private alias'})
 const original=fs.readFileSync(x.file(old))
 const index=view(a),history=historyPreview(a.env,index)
 assert.deepEqual(index.errors,[])
 assert.deepEqual(index.map,view(b).map)
 assert.equal(index.snapshot,view(b).snapshot)
 assert.deepEqual(index.map.map(p=>p.count),[1,1,3])
 assert.equal(index.map[0].target,target.id)
 assert.deepEqual(history.projects[0].children[0].merged,[merged.id])
 assert.equal(history.projects[2].id,uid(80))
 assert.equal(history.projects[2].children.at(-1).versions[0],next.id)
 assert.match(index.text,/Café \\\| 任务/)
 assert.match(index.text,/不完整/)
 assert(!index.text.includes('private alias'))
 assert.deepEqual(fs.readFileSync(x.file(old)),original)
 assert(!fs.existsSync(path.join(x.drive,'SLD','project-index-v1')))
})

test('N02/N04/N05 explicit shared migration, rename, merge, prefer, split, undo and continuation',t=>{
 const x=fixture(t),{a,b}=x
 const one=x.add(1,1),two=x.add(2,3,{mode:'prd'}),three=x.add(3,4,{mode:'design'})
 const input={action:'create',name:'First',versions:[one.id,two.id]}
 assert.throws(()=>previewProject(a.env,'general',{...input,sessions:['private']}),/私人/)
 const ticket=previewProject(a.env,'general',input)
 assert.throws(()=>applyProject(a.env,ticket,()=>false),/宿主授权/)
 const first=applyProject(a.env,ticket,()=>true)
 assert.deepEqual(applyProject(a.env,ticket),first)
 const projectId=first.projectId
 assert.equal(resolveProject(b.env,'prd',{version:two.id}).projectId,projectId)
 const other=change(b,{action:'create',name:'Third',versions:[three.id]},'design')
 change(a,{action:'rename',projectId,name:'Revised'})
 assert.deepEqual(resolveProject(b.env,'general',{name:'First'}).candidates,[projectId])
 const joined=change(b,{action:'merge',projectId,target:other.projectId})
 assert.equal(view(a).map[0].count,3)
 change(a,{action:'undo',projectId,target:joined.id})
 assert.equal(view(b).map.length,2)
 change(a,{action:'merge',projectId,target:other.projectId})
 change(a,{action:'prefer',projectId,target:one.id})
 assert.equal(view(b).map[0].target,one.id)
 const split=change(b,{action:'split',projectId,name:'Separate',versions:[three.id]})
 assert.equal(view(a).map.length,2)
 change(a,{action:'undo',projectId,target:split.id})
 const continued=add(b,'Title changed',one.id)
 assert.equal(loadSnapshot(a.env,'general',continued).project,projectId)
 assert.equal(view(a).map[0].target,continued)
 assert.equal(view(a).map[0].name,'Revised')
 assert.equal(view(a).map[0].preferred,null)
 assert.deepEqual(view(x.peer('fresh')).map,view(a).map)
 assert.equal(listProjects(b.env,'design').projects[0].projectId,projectId)
 const changes=path.join(x.drive,'SLD','project-index-v1','events')
 for(const f of fs.readdirSync(changes)){
   const raw=fs.readFileSync(path.join(changes,f),'utf8')
   assert(!raw.includes(a.cwd)&&!raw.includes('verify')&&!raw.includes('progress'))
 }
})

test('N05 shared branches stay distinct and preserve evidence, conflicts and todo IDs',t=>{
 const x=fixture(t),base=x.add(1,1)
 const left=x.add(1,3,{parent:base,product:'L',extra:{todos:[{id:1,text:'check',resolution:'reviewed'}]}})
 const right=x.add(1,4,{parent:base,product:'R',extra:{todos:[{id:1,text:'check'}]}})
 const {projectId}=change(x.a,{action:'create',name:'Fork',versions:[right.id,left.id]})
 const diff=compareBranches(x.b.env,'general',{projectId,left:left.id,right:right.id})
 assert.equal(diff.status,'conflict')
 assert.deepEqual(diff.bases,[base.id])
 assert.match(list(x.b),/分支冲突/)
 const m=memory(x.b,'01.01')
 assert.equal(m.versions.length,2)
 assert(m.versions.every(v=>v.conflict))
 assert.equal(m.versions[0].todos[0].id,m.versions[1].todos[0].id)
 assert.equal(m.versions[1].todos[0].evidence,'reviewed')
 assert.equal(m.next,null)
 assert.equal(view(x.a).map[0].count,1)
 assert.equal(JSON.parse(x.b.run('res','01')).next,null)
 assert.throws(()=>change(x.b,{action:'split',name:'bad',projectId,versions:[left.id]}),/分支/)
})

test('N06–N08 memory never changes selection and resume pins numbering and the exact child',t=>{
 const x=fixture(t),{a,b}=x
 const first=x.add(1,1,{project:21}),second=x.add(2,3,{project:21})
 const files=()=>fs.readdirSync(a.env.SLD_HOME,{recursive:true}).sort()
 const before=files()
 assert.equal(memory(a,'01.02').versions[0].id,first.id)
 assert.deepEqual(files(),before)
 assert.match(a.run('res','01'),/刷新/)
 assert.match(list(a),/\| 01 \| Example \| 2 \|/)
 const old=memory(a,'01').next
 assert.equal(memory(a,'01').command,'resume '+second.id)
 assert.match(a.run('res','01.02'),/Example/)
 assert.equal(JSON.parse(a.run('memory')).versions.length,2)
 const get=prompt=>hook({hook_event_name:'UserPromptSubmit',cwd:b.cwd,session_id:'fresh',prompt},b.env).hookSpecificOutput.additionalContext
 assert.match(get('@sld list res'),/Example/)
 assert.match(get('@sld mem 01.01'),/只读/)
 assert.match(get('@sld res 01.02'),/resume 01.02 --snapshot=/)
 change(b,{action:'rename',projectId:uid(21),name:'Changed'})
 assert.match(a.run('res','01'),/过期/)
 assert.match(a.run('mem','01'),/过期/)
 list(a)
 assert.match(a.run(...old.split(' ')),/过期/)
 assert.equal(memory(a,'01').project,'Changed')
 assert.match(a.run('mem','01.99'),/未定位/)
})

test('N09/N10 directory switch, offline timestamp, corrupt cache, relocation and recovery copy',t=>{
 const x=fixture(t),{a,b}=x
 const h=x.add(1,1)
 const {projectId}=change(a,{action:'create',name:'Persistent',versions:[h.id]})
 const baseline=list(b)
 const cache=path.join(b.env.SLD_HOME,'project-list-v1')
 const moved=x.drive+'-renamed'
 fs.renameSync(x.drive,moved)
 assert.match(list(b),/离线快照 \d{4}-.*Persistent/s)
 assert.match(b.run('res','01'),/暂停/)
 assert(!fs.existsSync(x.drive))
 const fresh=profile(x.base,'relocated',moved)
 assert.equal(list(fresh),baseline)
 const empty=path.join(x.base,'empty')
 fs.mkdirSync(empty)
 for(const mode of ['general','prd','design'])b.run('sync','set',mode,'folder',empty)
 assert.match(b.run('res','01'),/过期/)
 assert.equal(list(b),'暂无断点。')
 for(const mode of ['general','prd','design'])b.run('sync','set',mode,'folder',moved)
 list(b)
 fs.writeFileSync(path.join(cache,fs.readdirSync(cache).find(n=>n.startsWith('list-'))),'broken')
 assert.match(b.run('res','01'),/过期/)
 assert.equal(b.run('project','rebuild','general'),baseline)
 fs.rmSync(cache,{recursive:true})
 assert.equal(list(b),baseline)
 const dir=path.join(moved,'SLD','project-index-v1','events')
 const name=fs.readdirSync(dir)[0]
 fs.writeFileSync(path.join(dir,name),'broken')
 assert.match(list(b),/副本/)
 assert.equal(memory(b,'01').projectId,projectId)
 fs.writeFileSync(path.join(dir,'..','recovery',name),'also broken')
 assert.match(list(b),/不可读/)
 assert.doesNotMatch(list(b),/Persistent/)
})

test('N09 concurrent disconnected writers keep both proposals and refuse blind selection',t=>{
 const x=fixture(t),v=x.add(1,1)
 const {projectId}=change(x.a,{action:'create',name:'Initial',versions:[v.id]})
 const peerRoot=path.join(x.base,'independent')
 fs.cpSync(x.drive,peerRoot,{recursive:true})
 const other=profile(x.base,'offline',peerRoot)
 const rename=name=>({action:'rename',projectId,name})
 const ticket=previewProject(x.a.env,'general',rename('Obsolete'))
 assert.throws(()=>applyProject(x.a.env,ticket,()=>{change(x.b,rename('Left'));return true}),/变化|失效/)
 change(other,rename('Right'))
 fs.cpSync(peerRoot,x.drive,{recursive:true,force:false})
 const dir=path.join(x.drive,'SLD','project-index-v1','events')
 assert.equal(fs.readdirSync(dir).length,3)
 assert.match(list(x.a),/并发冲突/)
 assert.match(x.a.run('res','01'),/未定位|冲突/)
 assert.throws(()=>previewProject(x.a.env,'general',rename('Stop')),/冲突/)
})

test('N11/N12 independent diagnostics cover omissions, changed counts, target swaps and missing display evidence',t=>{
 const x=fixture(t)
 x.add(1,2,{project:9});x.add(2,1,{project:10})
 const a=x.a,v=view(a),wrong=structuredClone(v.map)
 wrong[0].target=wrong[1].target
 assert(verifyIndex(v.data,wrong,v.text,v.warnings).length)
 assert(verifyIndex(v.data,v.map,v.text.replace('1 |','9 |'),v.warnings).length)
 assert(verifyIndex(v.data,v.map,v.text.split('\n').slice(0,-1).join('\n'),v.warnings).length)
 list(a)
 const log=()=>lastAudit(a.env,'manual')
 assert.equal(log().status,'unverified')
 assert.equal(log().phases.result.program,'verified')
 showIndex(a.env,'manual',v,{indexReadback:q=>({...q,text:'incorrect'})})
 assert.equal(log().status,'mismatch')
 assert.match(a.run('res','01'),/偏差/)
 showIndex(a.env,'manual',v,{indexReadback:q=>({...q,scope:'wrong'})})
 assert.equal(log().status,'mismatch')
 showIndex(a.env,'manual',v,{indexReadback:q=>q})
 assert.equal(log().retest,'verified')
 assert.equal(log().phases.rule.delivered,'verified')
 assert.deepEqual(Object.keys(log().phases),['rule','plan','action','result'])
 assert.equal(cli(['list','res'],a.env,a.cwd,undefined,undefined,{readOnly:true}),v.text)
})

test('V12 all linked tasks are archived together, peer sees undo and a verified independent attachment',t=>{
 const x=fixture(t),{a,b}=x
 const first=add(a,'One'),second=add(a,'Two')
 const projects=view(a).map
 const id=h=>projects.find(p=>p.target===h).id
 change(a,{action:'merge',projectId:id(first),target:id(second)})
 const file=path.join(a.cwd,'only.txt')
 fs.writeFileSync(file,'unique')
 const input={head:first,files:[{path:'only.txt',purpose:'source'}]}
 const draft=archive(a.env,a.cwd,{},input)
 assert.equal(draft.versions,2)
 const saved=archive(a.env,a.cwd,{},{...input,confirm:draft.confirm})
 fs.unlinkSync(file)
 assert.equal(list(b),'暂无断点。')
 const copy=browse(b.env,{action:'restore',id:saved.id},b.cwd)
 assert.equal(fs.readFileSync(path.join(copy.output,'attachments','only.txt'),'utf8'),'unique')
 browse(a.env,{id:saved.id,action:'undo'},a.cwd)
 assert.equal(view(b).map[0].count,2)
})

test('V11 the sender process dies after the first block, leaving the previous head readable',t=>{
 const x=fixture(t),source=x.a.cwd,store=x.drive,destination=x.b.cwd
 const scope={kind:'handoff',account:'synthetic',project:'sample',mode:'general'}
 const request={...scope,base:null,files:[{path:'guide.md',role:'brief'},{path:'work.bin',role:'project'}]}
 const input={request,source,store}
 const snap={snapshot:()=>({...input,reuseRoot:null,authorized:true,complete:true,sensitiveChecked:true})}
 fs.writeFileSync(path.join(source,'guide.md'),'latest')
 fs.writeFileSync(path.join(source,'work.bin'),'before')
 const v=publishBundle(input,snap)
 request.base=v.version
 fs.writeFileSync(path.join(source,'work.bin'),Buffer.alloc(2*1024*1024,22))
 const module=new URL('../plugins/sld/skills/sld/scripts/recovery.mjs',import.meta.url)
 const script="import {publishBundle} from "+JSON.stringify(module.href)+";const x=JSON.parse(process.argv[1]);publishBundle(x,{snapshot:()=>({...x,reuseRoot:null,authorized:true,complete:true,sensitiveChecked:true}),progress:()=>process.exit(77)})"
 const r=spawnSync(process.execPath,['--input-type=module','-e',script,JSON.stringify(input)],{encoding:'utf8'})
 assert.equal(r.status,77,r.stderr)
 const read={store,destination,request:scope,version:v.version}
 const out=restoreBundle(read,{snapshot:()=>({store,destination,scope,version:v.version,reuseRoot:null,authorized:true})})
 assert.equal(fs.readFileSync(path.join(out.output,'work.bin'),'utf8'),'before')
 assert.equal(publishBundle(input,snap).reused,2*1024*1024+6)
})
