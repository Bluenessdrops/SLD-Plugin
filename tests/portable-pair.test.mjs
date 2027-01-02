import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {projectMaterials,bundlePreview,cli,exportProjectPair,publishConfigured,restoreConfigured} from '../plugins/sld/skills/sld/scripts/sld.mjs'

const native={skip:!fs.existsSync('/usr/bin/bsdtar')}
function setup(t,kind='handoff'){
 const tmp=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-pair-case-')))
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
 const dir=p=>{const d=path.join(tmp,p);fs.mkdirSync(d);return d}
 const source=dir('project'),main=dir('main'),second=dir('second'),destination=dir('new-machine')
 const env={HOME:tmp,SLD_HOME:path.join(tmp,'state'),SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const scope={account:'local',mode:'general',project:'canvas',kind}
 const job={id:'job-12',state:'pending',requires:['cache/progress.dat']}
 const request={...scope,base:null,files:[],operations:[job]}
 const args={request,source},host={}
 const run=(...a)=>cli(a,env,source,undefined,undefined,host)
 const add=(name,retention,role='project')=>{
   const target=path.join(source,name)
   fs.mkdirSync(path.dirname(target),{recursive:true})
   fs.writeFileSync(target,'bytes for '+name)
   request.files.push({path:name,role,retention})
 }
 add('guide.md',undefined,'brief')
 add('tests/样例.test.mjs')
 add('fixtures/cache.json')
 add('cache/progress.dat','temporary')
 add('cache/spare.dat','rebuildable')
 add('test-results/last.log')
 add('test-results/failure.log','failure')
 add('coverage/tmp.html')
 add('.cache/compiler.bin')
 add('assets/scene.bake','costly','asset')
 add('temp/唯一草稿.tmp','unique')
 add('app.lock',undefined,'lock')
 const approve=(input=args,action='export')=>{
   const snap={...bundlePreview(env,input,action),authorized:true,...(action==='restore'?{}:{complete:true,sensitiveChecked:true})}
   host.snapshot=()=>structuredClone(snap)
   host.bundle=input
 }
 const pair=()=>{approve();return JSON.parse(run('bundle','export',kind))}
 const contents=p=>fs.readdirSync(p,{recursive:true}).filter(x=>fs.statSync(path.join(p,x)).isFile()).sort()
 const unpack=p=>{
   const d=fs.mkdtempSync(path.join(destination,'extract-'))
   execFileSync('/usr/bin/bsdtar',['-xf',p,'-C',d])
   return contents(d)
 }
 run('sync','set','general','folder',main)
 return {tmp,args,request,add,host,scope,env,run,main,second,destination,source,job,pair,contents,unpack,approve}
}
const expected=['tests/样例.test.mjs','fixtures/cache.json','test-results/failure.log','assets/scene.bake','temp/唯一草稿.tmp','app.lock'].sort()
for(const kind of ['handoff','archive'])test(kind+' exports only a readable brief and a zip. Interrupted data expires with its consumer',native,t=>{
 const x=setup(t,kind)
 const first=x.pair()
 assert.equal(first.omitted,4)
 const dir=path.dirname(first.guide)
 assert(dir.startsWith(path.join(x.main,'SLD','delivery')+path.sep))
 assert(!fs.existsSync(path.join(x.main,'SLD-delivery')))
 assert.deepEqual(x.contents(dir),['guide.md','project.zip'])
 assert.deepEqual(x.unpack(first.project),[...expected,'cache/progress.dat'].sort())
 const guide=fs.readFileSync(first.guide,'utf8')
 assert(guide.startsWith('bytes for guide.md'))
 assert(guide.includes(createHash('sha256').update(fs.readFileSync(first.project)).digest('hex')))
 assert(guide.includes('cache/progress.dat'))
 assert(!guide.includes('cache/spare.dat'))
 assert.equal(x.pair().version,first.version)
 x.job.state='confirmed'
 const next=x.pair()
 assert.deepEqual(x.unpack(next.project),expected)
 assert.notEqual(first.version,next.version)
 assert(x.unpack(first.project).includes('cache/progress.dat'))
 assert(x.contents(x.source).includes('cache/spare.dat'))
})
test('a required cache is included even with reuse enabled, missing progress never yields a new brief',t=>{
 const x=setup(t)
 const f=x.request.files.find(f=>f.path==='cache/progress.dat')
 f.reuse=true
 assert.equal(projectMaterials(x.request).files.find(v=>v.path===f.path).reuse,false)
 x.job.requires.push('unknown.data')
 assert.throws(()=>x.pair(),/missing_resume_material/)
 x.job.requires.pop()
 fs.unlinkSync(path.join(x.source,f.path))
 assert.throws(()=>x.pair(),/missing_file/)
 assert.equal(x.contents(x.main).filter(n=>n.endsWith('.md')).length,0)
})
test('archive approval, unique files and active jobs never bypass credential exclusions',t=>{
 const x=setup(t)
 x.approve(x.args,'publish')
 assert.throws(()=>exportProjectPair(x.env,x.args,x.host),/export_unconfirmed/)
 x.add('cache/private.key','unique')
 x.job.requires.push('cache/private.key')
 assert.throws(()=>x.pair(),/unsafe_name/)
 assert.deepEqual(x.contents(x.main),[])
})
test('second location receives the project alone, one-shot changes do not persist',native,t=>{
 const x=setup(t)
 x.run('sync','files','set','folder',x.second)
 const r=x.pair()
 assert(r.guide.startsWith(x.main+'/'))
 assert(r.project.startsWith(x.second+'/'))
 assert.equal(x.contents(path.dirname(r.guide)).length,1)
 assert.equal(x.contents(path.dirname(r.project)).length,1)
 x.args.once='primary'
 const single=x.pair()
 assert.equal(path.dirname(single.guide),path.dirname(single.project))
 delete x.args.once
 assert.equal(x.pair().project,r.project)
})
test('incremental recovery preserves exactly the pinned progress with its unresolved operation',t=>{
 const x=setup(t)
 x.approve(x.args,'publish')
 const v=publishConfigured(x.env,x.args,x.host)
 const input={request:x.scope,version:v.version,destination:x.destination}
 x.approve(input,'restore')
 const out=restoreConfigured(x.env,input,x.host)
 assert.equal(out.status,'inspect')
 assert.deepEqual(out.resume,[{path:'cache/progress.dat',operations:['job-12']}])
 assert.deepEqual(x.contents(out.output),[...expected,'guide.md','cache/progress.dat'].sort())
})
test('plain text alone does not create an empty project archive',t=>{
 const x=setup(t)
 x.request.files=x.request.files.filter(f=>f.role==='brief')
 x.request.operations=[]
 const out=x.pair()
 assert.equal(out.project,null)
 assert.deepEqual(x.contents(path.dirname(out.guide)),['guide.md'])
})
test('only released data can drop out. A confirmation for a different action does not release shared progress',t=>{
 const x=setup(t)
 x.job.state='confirmed'
 x.request.operations.push({id:'other',state:'unknown',requires:['cache/progress.dat']})
 assert.deepEqual(projectMaterials(x.request).pendingFiles,[{path:'cache/progress.dat',operations:['other']}])
 x.request.files.find(f=>f.role==='lock').retention='temporary'
 assert.throws(()=>projectMaterials(x.request),/required_material/)
})
test('hard shortage in second location leaves no misleading main brief',native,t=>{
 const x=setup(t)
 x.run('sync','files','set','folder',x.second)
 x.host.availableBytes=k=>k==='secondary'?0:1e7
 assert.equal(x.pair().status,'insufficient_space')
 assert(!x.contents(x.main).some(f=>f.endsWith('guide.md')))
})

test('unknown progress dependencies require inventory reconciliation before excluding generated data',t=>{
 const x=setup(t)
 delete x.job.requires
 assert.throws(()=>projectMaterials(x.request),/resume_dependencies_unchecked/)
 assert.deepEqual(x.contents(x.main),[])
})
test('same inputs still yield the same project when exported after the clock changes',native,async t=>{
 const x=setup(t)
 const first=x.pair()
 await new Promise(r=>setTimeout(r,1100))
 assert.equal(x.pair().version,first.version)
 assert.deepEqual(x.contents(path.dirname(first.guide)),['guide.md','project.zip'])
})

test('fast caches drop, genuine source under a temp directory is preserved, no global folder removal',t=>{
 const x=setup(t)
 x.add('tmp/junk.bin')
 x.add('cache/compiler.dat')
 x.add('src/temp/actual.mjs','source')
 const plan=projectMaterials(x.request)
 assert.equal(plan.omitted,6)
 assert(plan.files.some(f=>f.path==='src/temp/actual.mjs'))
 assert(x.contents(x.source).includes('tmp/junk.bin'))
})
test('a host-approved ordinary handoff can directly emit just the compact pair',native,t=>{
 const x=setup(t)
 let saved
 x.host.onBundle=r=>saved=r
 x.host.bundleFor=({checkpoint,file,briefHash})=>{
   fs.copyFileSync(file,path.join(x.source,'guide.md'))
   Object.assign(x.request,{checkpoint,briefHash})
   x.approve()
   return x.args
 }
 x.run('handoff','standard',JSON.stringify({goal:'demo',done:'tested',next:'check',constraints:'local',refs:'code'}))
 assert.equal(saved.status,'published')
 assert.deepEqual(x.contents(path.dirname(saved.guide)),['guide.md','project.zip'])
 assert(x.unpack(saved.project).includes('cache/progress.dat'))
 const peer=recipient(x)
 peer.run('sync','set','general','folder',x.main)
 const listing=peer.run('list','res')
 assert.equal(listing.split('\n').filter(l=>/^\| \d+ /.test(l)).length,1)
 const selected=JSON.parse(peer.run('mem','01'))
 assert.equal(selected.command,'resume pair '+saved.version)
 assert.match(peer.run('res','01'),/已还原到/)
 assert.equal(peer.copies().length,1)
})
test('packaging uses the host cache and removes only this run’s scratch directory',native,t=>{
 const x=setup(t)
 const dir=path.join(x.env.HOME,'application-cache')
 const owned=path.join(dir,'SelfLearningDesign')
 fs.mkdirSync(owned,{recursive:true,mode:0o700})
 fs.writeFileSync(path.join(owned,'keep'),'untouched')
 x.host.clientCacheDir=dir
 let hit=false
 x.host.availableBytes=()=>{
   hit=hit||fs.readdirSync(owned).some(n=>n.startsWith('sld-pair-'))
   return 0
 }
 assert.equal(x.pair().status,'insufficient_space')
 assert(hit)
 assert.deepEqual(fs.readdirSync(owned),['keep'])
 delete x.host.availableBytes
 assert.equal(x.pair().status,'published')
 assert.deepEqual(fs.readdirSync(owned),['keep'])
})

// Fresh recipient: no publisher state, no legacy index and no editor open.
function recipient(x,copy){
 const cwd=x.destination,env={HOME:x.tmp,SLD_HOME:path.join(x.tmp,'receiver'),SLD_NO_UPDATE_CHECK:'1'},host={}
 chooseLocal(env)
 if(copy){
   fs.copyFileSync(copy.guide,path.join(cwd,'guide.md'))
   if(copy.project)fs.copyFileSync(copy.project,path.join(cwd,'project.zip'))
 }
 const run=(...args)=>cli(args,env,cwd,undefined,undefined,host)
 const copies=()=>fs.readdirSync(cwd).filter(n=>n.startsWith('recovered-'))
 const select=v=>run('resume','pair',v)
 const verify=(v,...args)=>run('verify','--from='+v,...args)
 const status=v=>JSON.parse(verify(v,'--status-json'))
 return {env,cwd,host,run,copies,select,verify,status}
}
const nextToken=text=>text.match(/【尾码】.* read ([a-f0-9]{10})。/u)?.[1]
const receipt=text=>createHash('sha256').update(text).digest('hex')
const form=x=>path.join(x.destination,'guide.md')
function legacyGuide(x,version,change={}){
 const file=form(x)
 const text=fs.readFileSync(file,'utf8')
 const mark=text.lastIndexOf('\n\n<!-- SLD-pair-')
 const {location,project,sha256,files,operations,resume,dependencies}=JSON.parse(text.slice(mark).match(/SLD-pair-v. (.+) -->/)[1])
 fs.writeFileSync(file,text.slice(0,mark)+'\n\n<!-- SLD-pair-v1 '+JSON.stringify({version,location,project,sha256,files,operations,resume,dependencies,...change})+' -->\n')
}
test('fresh copy in an empty workspace starts reading the selected brief and every required document',native,t=>{
 const x=setup(t)
 x.add('需求/中间决定.md',undefined,'requirement')
 const brief='# 项目甲\n'+'中段以新决定为准。'.repeat(840)+'结尾核对'
 fs.writeFileSync(path.join(x.source,'guide.md'),brief)
 const r=x.pair(),y=recipient(x,r)
 const list=y.run('resume')
 assert.match(list,/交接包 · canvas/)
 assert(list.includes('resume pair '+r.version))
 assert(!list.includes('当前目录没有进行中的任务')&&!list.includes('中间决定'))
 assert.deepEqual(fs.readdirSync(y.cwd).sort(),['guide.md','project.zip'])
 assert.deepEqual(fs.readdirSync(y.env.SLD_HOME),['portable'])
 const open=y.select(r.version)
 assert.throws(()=>y.run('continue'),/先完成阅读/)
 assert.match(open,/项目甲/)
 assert.match(open,/job-12/)
 const project=path.join(y.cwd,y.copies()[0],'project')
 assert.equal(fs.readFileSync(path.join(project,'tests/样例.test.mjs'),'utf8'),'bytes for tests/样例.test.mjs')
 assert(!fs.existsSync(path.join(project,'coverage/tmp.html')))
 assert.equal(y.status(r.version).covered,false)
 assert.throws(()=>y.verify(r.version,'read','0000000000'))
 let page=open,text=open
 for(let i=0;i<20;i++){
   const token=nextToken(page)
   if(!token)break
   page=y.verify(r.version,'read',token)
   text+=page
 }
 assert(text.includes('结尾核对'))
 assert(text.indexOf('结尾核对')<text.indexOf('bytes for 需求/中间决定.md'))
 assert.equal(y.status(r.version).covered,true)
 assert(!('writePermission' in y.status(r.version)))
 assert.match(y.run('continue'),/可以续做/)
 const saved=y.run('relay','standard',JSON.stringify({goal:'项目甲',done:'已核实',next:'复查',constraints:'按最新决定',refs:'guide.md'}))
 assert.match(saved,/另存本机独立断点/)
 assert.equal(fs.readFileSync(form(x),'utf8'),fs.readFileSync(r.guide,'utf8'))
 fs.writeFileSync(path.join(project,'需求/中间决定.md'),'changed')
 assert.throws(()=>y.run('continue'),/先完成阅读/)
 assert.equal(y.status(r.version).covered,false)
 assert.throws(()=>y.verify(r.version,'--check=write','-'))
})
test('original v1 handoff in the current directory, no registry or repackaging required',native,t=>{
 const x=setup(t),r=x.pair(),y=recipient(x,r)
 legacyGuide(x,r.version)
 assert(y.run('resume').includes(r.version))
 const first=y.select(r.version)
 assert.match(first,/旧版交接/)
 assert.match(first,/bytes for guide.md/)
 assert.equal(y.copies().length,1)
 const userFile=path.join(y.cwd,y.copies()[0],'project','app.lock')
 fs.writeFileSync(userFile,'local changes')
 assert.match(y.select(r.version),/继续使用/)
 assert.equal(y.copies().length,1)
 assert.equal(fs.readFileSync(userFile,'utf8'),'local changes')
})
test('a trusted continuation receives all pages and still cannot obtain write permission from a bundle',native,t=>{
 const x=setup(t)
 const guide='start\n'+'part of body '.repeat(820)+'end'
 fs.writeFileSync(path.join(x.source,'guide.md'),guide)
 const r=x.pair(),y=recipient(x,r),seen=[]
 const checks=['purpose','limits','next'].map(topic=>({topic,question:topic,expected:topic}))
 y.host.continuation={
   snapshot:({session,version})=>({session,version,source:'host',complete:true,context:'doc',state:'available',
     retained:seen.map(p=>p.token),files:[],checks,readOnly:true}),
   deliver(p){seen.push(p);return {source:'host',context:p.context,call:p.call,complete:true,bytes:Buffer.byteLength(p.text),sha256:receipt(p.text)}},
   review:({context,questions})=>({source:'host',context,answers:questions})
 }
 assert.match(y.select(r.version),/已核对 \d+ 段/)
 assert(seen.length>2&&seen.map(p=>p.text).join('').endsWith(guide))
 assert(y.status(r.version).covered)
 assert(!('writePermission' in y.status(r.version)))
})
test('a text-only archive is discoverable from the configured primary, listing never copies the project',t=>{
 const x=setup(t,'archive')
 x.request.operations=[]
 x.request.files=x.request.files.slice(0,1)
 const a=x.pair(),y=recipient(x)
 fs.writeFileSync(path.join(x.source,'guide.md'),'different text')
 const b=x.pair()
 y.run('sync','set','general','folder',x.main)
 const menu=y.run('resume','projects')
 assert.equal(menu.match(/交接包 · canvas/g).length,1)
 assert(menu.includes(a.version)&&menu.includes(b.version))
 assert.deepEqual(y.copies(),[])
 const first=y.select(a.version)
 assert.match(first,/纯文字交接/)
 assert.match(first,/bytes for guide.md/)
 assert(!first.includes('different text'))
 assert.deepEqual(fs.readdirSync(path.join(y.cwd,y.copies()[0])),['guide.md'])
 assert.match(y.select(b.version),/different text/)
 assert.equal(y.copies().length,2)
})
test('second folder follows its original verified location even after changing the current default',native,t=>{
 const x=setup(t)
 x.run('sync','files','set','folder',x.second)
 const r=x.pair(),y=recipient(x)
 y.run('sync','set','general','folder',x.main)
 assert.throws(()=>y.select(r.version),/绑定原工程位置/)
 assert.deepEqual(y.copies(),[])
 y.run('sync','files','link','folder',x.second)
 y.run('sync','files','set','primary')
 assert.match(y.select(r.version),/bytes for guide.md/)
 assert.equal(JSON.parse(y.run('sync','files','status')).default,'primary')
})
test('a missing project waits only for confirmed transfer and damaged input never becomes a workspace',native,t=>{
 const x=setup(t),r=x.pair(),y=recipient(x,r)
 const zip=path.join(y.cwd,'project.zip')
 fs.unlinkSync(zip)
 y.host.transferState=()=>'in_transit'
 assert.equal(y.select(r.version),'同步中')
 delete y.host.transferState
 assert.throws(()=>y.select(r.version),/缺少 project.zip/)
 fs.writeFileSync(zip,'corrupt')
 assert.throws(()=>y.select(r.version),/校验值不符/)
 fs.copyFileSync(r.project,zip)
 y.host.availableBytes=()=>1
 assert.throws(()=>y.select(r.version),/空间不足/)
 delete y.host.availableBytes
 fs.writeFileSync(form(x),fs.readFileSync(form(x),'utf8').replace('bytes for','altered'))
 assert.throws(()=>y.select(r.version),/正文已变化/)
 fs.unlinkSync(form(x))
 assert.match(y.run('resume'),/缺少 guide.md/)
 assert.deepEqual(y.copies(),[])
})
test('wrong selection, replacement, symlinks and read-only requests leave the current files untouched',native,t=>{
 const x=setup(t),r=x.pair(),y=recipient(x,r)
 fs.writeFileSync(path.join(y.cwd,'keep'),'original')
 assert.throws(()=>y.select('a'.repeat(64)),/未找到/)
 y.host.readOnly=true
 assert.throws(()=>y.select(r.version),/只读/)
 delete y.host.readOnly
 const zip=path.join(y.cwd,'project.zip')
 fs.unlinkSync(zip)
 fs.symlinkSync(r.project,zip)
 assert.throws(()=>y.select(r.version))
 fs.unlinkSync(zip)
 fs.writeFileSync(path.join(x.source,'app.lock'),'other')
 const second=x.pair()
 fs.copyFileSync(second.project,zip)
 assert.throws(()=>y.select(r.version),/校验值/)
 assert.deepEqual(y.copies(),[])
 assert.equal(fs.readFileSync(path.join(y.cwd,'keep'),'utf8'),'original')
})
test('untrusted archive paths, links and duplicate aliases are rejected before any final files are written',native,t=>{
 const x=setup(t),r=x.pair(),y=recipient(x,r)
 const zip=path.join(y.cwd,'project.zip')
 for(const names of [['../unsafe'],['/absolute'],['link'],['A','a'],['a','a/b'],['C:\\x'],['.env']]){
   execFileSync('/usr/bin/python3',['-I','-S','-c',[
     'import sys,zipfile,json',
     'with zipfile.ZipFile(sys.argv[1],"w") as z:',
     ' for name in json.loads(sys.argv[2]):',
     '  info=zipfile.ZipInfo(name)',
     '  if name=="link": info.external_attr=0o120777 << 16',
     '  z.writestr(info,"bad")'
   ].join('\n'),zip,JSON.stringify(names)])
   legacyGuide(x,r.version,{files:names.length,sha256:receipt(fs.readFileSync(zip)),resume:[]})
   assert.throws(()=>y.select(r.version))
   assert.deepEqual(y.copies(),[])
   assert(!fs.existsSync(path.join(y.cwd,'unsafe')))
 }
})
test('ordinary guide.md files do not create phantom projects and legacy handoff menus remain available',t=>{
 const x=setup(t)
 const y=recipient(x)
 fs.writeFileSync(form(x),'# Reference manual')
 const r=y.run('relay','standard',JSON.stringify({goal:'Old record',done:'done',next:'next',constraints:'c',refs:'r'}))
 const old=r.match(/版本 ([a-f0-9]{64})/)[1]
 const menu=y.run('resume')
 assert(menu.includes(old)&&!menu.includes('交接包'))
 assert.match(y.run('resume',old),/Old record/)
})

test('portable recovery keeps task-specific references across an archive, with independent size accounting',native,async t=>{
 const {resumeProgress,inventory,projectFootprint}=await import('../plugins/sld/skills/sld/scripts/sld.mjs')
 const x=setup(t,'archive')
 x.request.operations.push({id:'lost',state:'unknown',requires:['cache/progress.dat']})
 const a=x.pair(),y=recipient(x,a)
 const {manifest}=inventory(x.source,x.request)
 const blocks=manifest.files.flatMap(f=>f.parts.map(p=>p.hash))
 const estimate=projectFootprint(manifest,{stored:blocks})
 assert.equal(estimate.send,0)
 assert(estimate.receive>0&&estimate.temporaryEstimate>0)
 assert.match(y.select(a.version),/仅回查/)
 const progress=JSON.parse(y.verify(a.version,'progress'))
 assert.deepEqual(progress.jobs.map(j=>j.next),['resume_after_review','inspect'])
 const file=progress.jobs[0].files[0].file
 assert.equal(progress.jobs[1].files[0].file,file)
 fs.writeFileSync(file,'manual change')
 assert.throws(()=>y.verify(a.version,'progress'),/progress_changed/)
 x.approve(x.args,'publish')
 const b=publishConfigured(x.env,x.args,x.host)
 const other=path.join(x.tmp,'new-store');fs.mkdirSync(other)
 x.run('sync','set','general','folder',other)
 const input={request:x.scope,version:b.version,destination:x.destination,originalStore:x.main}
 x.approve(input,'restore')
 const restored=restoreConfigured(x.env,input,x.host)
 assert.equal(resumeProgress(restored).jobs.length,2)
 assert.equal(x.run('sync','status').includes(other),true)
})

test('NAS without hard links writes the checked zip and brief once',native,t=>{
  const x=setup(t),link=fs.linkSync
  try{
    fs.linkSync=()=>{throw Object.assign(Error('SMB'),{code:'EOPNOTSUPP'})}
    const first=x.pair()
    assert.deepEqual(x.unpack(first.project),[...expected,'cache/progress.dat'].sort())
    const before=fs.readFileSync(first.guide)
    assert.equal(x.pair().guide,first.guide)
    assert.deepEqual(fs.readFileSync(first.guide),before)
  }finally{fs.linkSync=link}
})
