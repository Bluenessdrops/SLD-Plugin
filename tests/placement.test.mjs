import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {cli,hook,transferPlan,bundlePreview,publishConfigured,restoreConfigured} from '../plugins/sld/skills/sld/scripts/sld.mjs'
const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const advice={total:2e9,receive:2e9,unpack:2e9,send:80e6,network:true,free:1e9,reserve:1e6,
  share:0.01,speed:5e6,wait:60,capacity:5e9,persistent:true}
function setup(t,kind='handoff'){
 const temp=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-storage-')))
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
 const dir=name=>{const p=path.join(temp,name);fs.mkdirSync(p,{recursive:true});return p}
 const env={SLD_HOME:path.join(temp,'home'),HOME:temp,SLD_NO_UPDATE_CHECK:'1'}
 const [primary,second,src,dest]=['iCloudDrive','OneDrive','src','dest'].map(dir)
 const scope={mode:'general',account:'A',kind,project:'P'}
 const files=['brief','project','asset','lock','report','requirement'].map(role=>({role,path:role+'.txt'}))
 const args={request:{...scope,files,base:null},source:src}
 for(const f of files)fs.writeFileSync(path.join(src,f.path),f.role)
 const run=(...opts)=>cli(opts,env,src,undefined,undefined,host)
 const host={}
 const settings=(...opts)=>JSON.parse(run('sync','files',...opts))
 const set=()=>settings('set','folder',second)
 const approve=(input,action='publish')=>{
   const snap={...bundlePreview(env,input,action),authorized:true,...(action==='publish'?{complete:true,sensitiveChecked:true}:{})}
   host.snapshot=()=>structuredClone(snap)
   host.bundle=input
 }
 const put=(extra={})=>{
   const input={...args,...extra}
   approve(input)
   const r=JSON.parse(run('bundle','publish',kind))
   if(r.status==='published')args.request.base=r.version
   return r
 }
 const get=(version=args.request.base)=>{
   const p={request:scope,version,destination:dest}
   approve(p,'restore')
   return JSON.parse(run('bundle','restore',kind))
 }
 const all=(base,type)=>fs.readdirSync(base,{recursive:true}).filter(p=>p.includes('/'+type+'/')).map(p=>path.join(base,p))
 const content=root=>all(root,'blocks').map(p=>fs.readFileSync(p,'utf8')).sort()
 const read=(r,key='project')=>fs.readFileSync(path.join(r.output,key+'.txt'),'utf8')
 const start=()=>run('sync','set','general','icloud',primary)
 const proc=(opts,input)=>spawnSync(process.execPath,[script,...opts],{env,cwd:temp,input:JSON.stringify(input),encoding:'utf8'})
 return {temp,env,dir,scope,args,primary,second,src,dest,host,run,settings,set,approve,put,get,all,content,read,start,proc}
}
test('advice uses quota, delta and network independently and has no action or write authority',t=>{
 const x=setup(t)
 const small=transferPlan(advice)
 assert.equal(small.status,'advice')
 assert.equal(small.recommendation,'consider_secondary')
 assert.equal(small.canChangeSettings,false)
 assert.equal(transferPlan({...advice,persistent:false}).recommendation,'consider_secondary')
 assert.equal(transferPlan({...advice,capacity:50e9}).recommendation,'keep_current')
 assert.equal(transferPlan({...advice,send:1e6}).recommendation,'keep_current')
 assert.deepEqual(transferPlan({...advice,capacity:50e9,speed:5}).reasons,['speed'])
 assert.equal(transferPlan({...advice,speed:5,network:false}).timed,null)
 assert.equal(transferPlan({...advice,capacity:null,free:null,speed:null}).recommendation,'unknown')
 assert.deepEqual(JSON.parse(x.proc(['sync','advice','-'],advice).stdout),small)
 assert.equal(fs.existsSync(x.env.SLD_HOME),false)
})
test('first-use panel recommends based on verified observations, leaves the selection to the user',t=>{
 const x=setup(t)
 const ask=verified=>hook({hook_event_name:'UserPromptSubmit',cwd:x.temp,prompt:'SLD 配置同步',ui_locale:'zh-CN',session_id:'one'},x.env,
   {storageObservations:{icloud:{verified,...advice},onedrive:{verified,...advice,capacity:50e9}}}).hookSpecificOutput.additionalContext
 assert.doesNotMatch(ask(false),/GB|建议把工程/)
 const limited=hook({hook_event_name:'UserPromptSubmit',cwd:x.temp,prompt:'SLD 配置同步',ui_locale:'zh-CN',session_id:'one'},x.env,
   {storageObservations:{icloud:{verified:true,capacity:5e9}}}).hookSpecificOutput.additionalContext
 assert.match(limited,/5 GB · 可同存，若工程文件占用较多可另存/)
 assert.match(ask(true),/iCloud Drive · 5 GB · 建议把工程/)
 assert.match(ask(true),/OneDrive · 50 GB · 可放在一起/)
 assert.match(x.run('sync','status'),/general · 未设置主存储位置/)
 assert.deepEqual(fs.readdirSync(x.primary),[])
})
test('one location needs no second setup, no automatic change even with adverse advice',t=>{
 const x=setup(t);x.start()
 assert.equal(x.settings().default,'primary')
 assert.equal(transferPlan({...advice,free:0}).recommendation,'consider_secondary')
 const saved=x.put()
 assert.equal(saved.filesTarget,'primary')
 assert.equal(x.read(x.get()),'project')
 assert.deepEqual(x.content(x.primary),['asset','brief','lock','project','report','requirement'])
 assert.deepEqual(fs.readdirSync(x.second),[])
 assert.throws(()=>x.put({once:'secondary'}),/未配置/)
 assert.equal(x.settings().selected,null)
})
for(const kind of ['handoff','archive'])test(kind+' tiny project respects saved choice across restarts, one override is not sticky',t=>{
 const x=setup(t,kind);x.start()
 const initial=x.set()
 const reread=JSON.parse(x.proc(['sync','files','status']).stdout)
 assert.equal(reread.selected,initial.id)
 assert.equal(transferPlan({...advice,send:10}).recommendation,'keep_current')
 const v=x.put()
 assert.deepEqual(x.content(x.primary),['brief','report','requirement'])
 assert.deepEqual(x.content(x.second),['asset','lock','project'])
 assert.equal(fs.readFileSync(x.all(x.primary,'versions')[0],'utf8').includes(x.temp),false)
 assert.equal(x.read(x.get()),'project')
 fs.writeFileSync(path.join(x.src,'project.txt'),'once')
 assert.equal(x.put({once:'primary'}).filesTarget,'primary')
 fs.writeFileSync(path.join(x.src,'project.txt'),'next')
 assert.equal(x.put().filesTarget,'secondary')
 assert.equal(x.read(x.get(v.version)),kind==='archive'?'project':'next')
 assert.equal(x.settings().selected,initial.id)
 x.settings('set','primary')
 assert.equal(x.read(x.get()),'next')
 assert.equal(x.put({once:initial.id}).filesTarget,'secondary')
 assert.equal(x.put().filesTarget,'primary')
})
test('companion device restores original folder from location token under different roots',t=>{
 const x=setup(t,'archive');x.start();x.set()
 const {version}=x.put()
 const y=setup(t,'archive');y.start()
 fs.cpSync(x.primary,y.primary,{recursive:true})
 fs.cpSync(x.second,y.second,{recursive:true})
 assert.throws(()=>y.get(version),/未找到/)
 y.settings('link','folder',y.second)
 assert.equal(y.settings().default,'primary')
 assert.equal(y.read(y.get(version)),'project')
})
test('hard shortage only stops this save and preserves a fully recoverable previous version',t=>{
 const x=setup(t);x.start();x.set()
 const before=x.put()
 x.host.availableBytes=where=>where==='secondary'?0:1e6
 fs.writeFileSync(path.join(x.src,'project.txt'),'new')
 const fail=x.put()
 assert.equal(fail.status,'insufficient_space')
 assert.equal(fail.where,'secondary')
 assert.equal(x.settings().default,'secondary')
 assert.equal(x.get(before.version).version,before.version)
 assert.equal(x.read(x.get()),'project')
 assert(!x.content(x.primary).includes('new'))
 x.host.availableBytes=()=>1e6
 assert.equal(x.put().filesTarget,'secondary')
 assert.equal(x.read(x.get()),'new')
})
test('missing second folder waits only for confirmed sync, never switches or publishes a partial output',t=>{
 const x=setup(t);x.start();x.set()
 const {version}=x.put()
 const args={request:x.scope,version,destination:x.dest}
 x.approve(args,'restore')
 fs.renameSync(x.second,x.second+'-offline')
 assert.equal(restoreConfigured(x.env,args,x.host).status,'needs_review')
 x.host.transferState=()=>'in_transit'
 assert.equal(restoreConfigured(x.env,args,x.host).status,'syncing')
 assert.deepEqual(fs.readdirSync(x.dest),[])
 assert.throws(()=>x.put())
 assert.equal(x.settings().default,'secondary')
 fs.renameSync(x.second+'-offline',x.second)
 assert.equal(x.read(x.get()),'project')
})
test('authorization is for the exact location, does not survive a settings change',t=>{
 const x=setup(t);x.start()
 x.approve(x.args);x.set()
 assert.throws(()=>publishConfigured(x.env,x.args,x.host),/target_unconfirmed/)
 x.host.progress=()=>x.settings('set','primary')
 assert.throws(()=>x.put(),/changed/)
 assert.deepEqual(x.all(x.primary,'heads'),[])
 x.host.readOnly=true
 assert.throws(()=>x.set(),/只读/)
 assert.equal(x.settings().default,'primary')
})
test('private GitHub uses only verified immutable existing bytes, without push or a local fallback',t=>{
 const x=setup(t,'archive');x.start()
 const commit='5'.repeat(40)
 let hidden=true
 x.host.github=(endpoint,payload)=>{
   assert.equal(payload,undefined)
   if(endpoint==='user')return {id:77}
   if(endpoint==='repos/O/P')return {owner:{id:77,type:'User'},private:hidden,visibility:'private',id:88,full_name:'O/P'}
   const file=endpoint.split('/contents/')[1].split('?')[0]
   assert.equal(endpoint,'repos/O/P/contents/'+file+'?ref='+commit)
   const b=Buffer.from(file.split('.')[0])
   return {path:file,type:'file',encoding:'base64',content:b.toString('base64'),sha:createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')}
 }
 x.settings('set','github','O/P')
 assert.throws(()=>x.put(),/pinned_commit/)
 x.put({commit})
 assert.deepEqual(x.content(x.primary),['brief','report','requirement'])
 assert.equal(x.read(x.get()),'project')
 fs.writeFileSync(path.join(x.src,'project.txt'),'unpublished')
 assert.throws(()=>x.put({commit}),/unpublished_changes/)
 assert.equal(x.read(x.get()),'project')
 hidden=false
 assert.equal(x.get().status,'needs_review')
 assert.throws(()=>x.put({commit}),/私有/)
 assert.equal(x.settings().default,'secondary')
})
test('relay and confirmed archive bind the exact saved brief, never a draft or a mismatched copy',t=>{
 const x=setup(t);x.start();x.set()
 const receipts=[]
 x.host.onBundle=r=>receipts.push(r)
 const packet=JSON.stringify({goal:'demo',done:'complete',next:'verify',constraints:'none',refs:'local'})
 x.host.bundleFor=({kind,checkpoint,file,briefHash})=>{
   fs.copyFileSync(file,path.join(x.src,'brief.txt'))
   const input={source:x.src,request:{...x.args.request,kind,checkpoint,briefHash}}
   x.approve(input)
   return input
 }
 const output=x.run('handoff','standard',packet)
 assert.equal(receipts[0].filesTarget,'secondary')
 const head=output.match(/版本 ([a-f0-9]{64})/)[1]
 const getInput=(input)=>{
   const old=fs.readFileSync
   fs.readFileSync=(file,...args)=>file===0?JSON.stringify(input):old(file,...args)
   try{return JSON.parse(x.run('archive','-'))}finally{fs.readFileSync=old}
 }
 const preview=getInput({head})
 assert.equal(receipts.length,1)
 const saved=getInput({head,confirm:preview.confirm})
 assert.equal(receipts[1].filesTarget,'secondary')
 assert.equal(saved.bundle.version,receipts[1].version)
 assert.deepEqual(x.all(x.primary,'versions').map(file=>JSON.parse(fs.readFileSync(file)).checkpoint).sort(),[head,saved.id].sort())
 const stale=x.host.bundleFor
 x.host.bundleFor=event=>{const input=stale(event);fs.writeFileSync(path.join(x.src,'brief.txt'),'stale');return input}
 assert.match(x.run('relay','standard',packet),/工程材料未核实/)
 assert.equal(receipts[2].status,'needs_review')
 assert.equal(x.all(x.primary,'heads').length,2)
})
test('temporary extra location can be used once without changing either default',t=>{
 const x=setup(t);x.start();x.set()
 const spare=x.dir('spare')
 const before=x.settings().selected
 const {id}=x.settings('add','folder',spare)
 assert.equal(x.settings().selected,before)
 x.put({once:id})
 assert.deepEqual(x.content(spare),['asset','lock','project'])
 assert.equal(x.read(x.get()),'project')
 x.put()
 assert.deepEqual(x.content(x.second),['asset','lock','project'])
 assert.equal(x.settings().selected,before)
})

test('V10 large private files require a pinned path and a matching Git object, with no fallback upload',t=>{
 const x=setup(t,'archive');x.start()
 const commit='3'.repeat(40),big=Buffer.alloc(1048577,42)
 const sha=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')
 let changed=false
 fs.writeFileSync(path.join(x.src,'project.txt'),big)
 x.host.github=(endpoint,body)=>{
   assert.equal(body,undefined)
   if(endpoint==='user')return {id:77}
   if(endpoint==='repos/O/P')return {owner:{id:77,type:'User'},private:true,visibility:'private',id:88,full_name:'O/P'}
   if(endpoint==='repos/O/P/git/blobs/'+sha(big))return {sha:sha(big),size:big.length,encoding:'base64',
     content:(changed?Buffer.alloc(big.length):big).toString('base64')}
   const file=endpoint.split('/contents/')[1].split('?')[0]
   assert.equal(endpoint,'repos/O/P/contents/'+file+'?ref='+commit)
   if(file==='project.txt')return {path:file,type:'file',size:big.length,sha:sha(big),encoding:'none'}
   const b=Buffer.from(file.split('.')[0])
   return {path:file,type:'file',encoding:'base64',content:b.toString('base64'),sha:sha(b)}
 }
 x.settings('set','github','O/P')
 assert.equal(x.put({commit}).status,'published')
 const out=x.get()
 assert.deepEqual(fs.readFileSync(path.join(out.output,'project.txt')),big)
 changed=true
 assert.equal(x.get().status,'needs_review')
 assert.throws(()=>x.put({commit}),/wrong_git_blob/)
 assert.deepEqual(x.content(x.primary),['brief','report','requirement'])
})
