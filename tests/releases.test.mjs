import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {updater,formatVersion,queryVersion} from '../plugins/sld/skills/sld/scripts/releases.mjs'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {setup,release} from './release-fixture.mjs'
const hour=3600000,done={delivered:true,saved:true}
test('automatic checks coalesce across sessions and skip unused time',async t=>{
  const {env,host,cfg,u}=setup(t)
  const other=updater(env,host)
  assert.equal((await u.check()).state,'checked')
  cfg.now+=59*60000
  assert.equal((await other.check()).state,'cached')
  cfg.now+=60000
  const outcomes=await Promise.all([u.check(),other.check(),u.check()])
  assert.equal(outcomes.filter(r=>r.state==='checked').length,1)
  cfg.now+=72*hour
  await u.check()
  assert.deepEqual(cfg.calls,['lookup','lookup','lookup'])
})
test('manual check ignores interval and refreshes successful checks without activating',async t=>{
  const {cfg,u,live}=setup(t)
  const first=await u.check({manual:true})
  assert.equal(first.view.lines.length,3)
  assert.match(first.view.lines[1],/暂无记录/)
  assert.equal(first.view.offer.defaultChoice,null)
  assert.equal((await u.choose('later')).state,'unchanged')
  assert.equal((await u.apply()).state,'idle')
  cfg.now+=hour-1000
  assert.equal((await u.check({manual:true,only:true})).view.offer,null)
  cfg.now+=2000
  assert.equal((await u.check()).state,'cached')
  assert.equal(live.installed.version,'0.7.1')
  assert.deepEqual(cfg.calls,['lookup','lookup'])
})
test('offline does not erase local history or imply that the version is current',async t=>{
  const {cfg,u,install}=setup(t)
  await install()
  cfg.now+=hour;cfg.offline=true
  const r=await u.check()
  assert.equal(r.state,'offline')
  assert.match(r.view.lines[0],/远端版本/)
  assert.match(r.view.lines[1],/0\.7\.2/)
  assert.match(r.view.lines[2],/保存进度/)
  assert.equal(r.view.offer,null)
  assert.equal((await u.check()).state,'cached')
})
test('standalone CLI supports a three-line report, optional offer and offline fallback',t=>{
  const {env,root}=setup(t)
  chooseLocal(env)
  const host={lookupRelease:()=>({...release(2),version:'2.0.1'})}
  const call=(...args)=>cli(args,env,root,undefined,undefined,host)
  assert.equal(call('upd','--only').split('\n').length,3)
  assert.match(call('UPDATE','--locale=zh-CN'),/现在更新.*稍后再说/)
  assert.match(queryVersion('en',false,'0.7.1',()=>{throw Error()}),/Remote version unavailable/)
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
})
test('new user work between preparation and activation defers a switch and reuses the prepared package',async t=>{
  const {u,live,host,cfg}=setup(t)
  const original=host.prepare
  host.prepare=async r=>{live.newWork=true;return original(r)}
  await u.check()
  assert.equal((await u.apply()).state,'deferred')
  assert.equal(live.installed.version,'0.7.1')
  live.newWork=false
  assert.equal((await u.apply()).state,'installed')
  assert.equal(cfg.calls.filter(k=>k==='prepare').length,1)
})
test('manual/automatic race and duplicate clicks use one installation lock',async t=>{
  const {u,live,cfg}=setup(t)
  const {offer}=(await u.check({manual:true})).view
  await u.check()
  assert.equal((await u.choose('now',offer)).state,'queued')
  assert.equal((await u.check({manual:true})).view.offer,null)
  live.idle=false
  assert.equal((await u.apply()).state,'deferred')
  live.idle=true
  await Promise.all([u.apply(),u.apply(),u.choose('now',offer)])
  assert.equal(cfg.calls.filter(k=>k==='activate').length,1)
  assert.equal((await u.choose('now',offer)).state,'stale')
  assert.equal((await u.apply()).state,'idle')
})
test('blocked permissions, modified files, active writes and uncertain isolation prevent activation',async t=>{
  const {live,cfg,u}=setup(t)
  for(const key of ['permission','rollback','official','noPrompt','isolated','modified']){
    const v=live[key]
    live[key]=!v
    const r=await u.check({manual:true})
    assert.equal(r.view.offer,null)
    assert.equal((await u.choose('now')).state,'unsupported')
    live[key]=v
  }
  await u.check()
  for(const key of ['idle','stable','pendingWrite','newWork']){
    const v=live[key]
    live[key]=!v
    assert.equal((await u.apply()).state,'deferred')
    live[key]=v
  }
  assert(!cfg.calls.includes('prepare'))
})
test('changed official revision, unrelated repository and unsupported host never install',async t=>{
  const {cfg,u,host,env}=setup(t)
  const {offer}=(await u.check({manual:true})).view
  await u.choose('now',offer)
  cfg.latest=release(3)
  assert.equal((await u.apply()).state,'stale')
  cfg.latest.source='untrusted'
  assert.equal((await u.check({manual:true})).state,'offline')
  cfg.latest=release(3)
  const other=updater(env,{...host,client:'agy'})
  assert.equal((await other.check({manual:true})).view.offer,null)
  assert.equal((await other.choose('now',offer)).state,'unsupported')
  assert(!cfg.calls.includes('activate'))
})
test('checksum failure does not activate a candidate',async t=>{
  const {host,u,live}=setup(t)
  host.prepare=async r=>({...r,integrity:false})
  await u.check()
  assert.equal((await u.apply()).state,'invalid')
  assert.equal(live.installed.version,'0.7.1')
})
test('failed launch restores last good version and pauses the failed build until explicit retry',async t=>{
  const {u,live,cfg,install}=setup(t)
  cfg.fail='0.7.2'
  assert.equal((await install()).state,'retained')
  assert.equal(live.installed.version,'0.7.1')
  assert.equal(cfg.calls.filter(k=>k==='restore').length,1)
  await u.check()
  assert.equal((await u.apply()).state,'idle')
  const {offer}=(await u.check({manual:true})).view
  assert.match(offer.labels[0],/重试/)
  assert.equal((await u.choose('now',offer)).state,'paused')
  cfg.fail=null
  await u.choose('retry',offer)
  assert.equal((await u.apply()).state,'installed')
})
test('failure to verify restore is reported honestly',async t=>{
  const {cfg,host,install}=setup(t)
  cfg.fail='0.7.2'
  host.restore=()=>{throw Error()}
  assert.equal((await install()).state,'recovery-unverified')
})
test('user rollback is deferred while busy and a corrected version remains eligible',async t=>{
  const {live,cfg,u,install}=setup(t)
  await install()
  cfg.now+=hour
  live.pendingWrite=true
  assert.equal((await u.choose('rollback')).state,'queued')
  assert.equal((await u.apply()).state,'deferred')
  live.pendingWrite=false
  assert.equal((await u.apply()).state,'rolled-back')
  assert.equal(live.installed.version,'0.7.1')
  const r=await u.check()
  assert.match(formatVersion(r.view),/已回退/)
  assert.equal((await u.apply()).state,'idle')
  cfg.latest=release(3);cfg.now+=hour
  await u.check()
  assert.equal((await u.apply()).state,'installed')
})
test('a minor patch is silent, unknown hook status never prompts and approval is never automatic',async t=>{
  const {u,install,live,cfg}=setup(t)
  await install()
  assert.equal((await u.notify(done)).state,'silent')
  live.hooks='approval-required'
  assert.equal((await u.notify({...done,saved:false})).state,'deferred')
  assert.match((await u.notify(done)).text,/hooks/)
  assert.equal(live.hooks,'approval-required')
  assert.equal((await u.notify(done)).state,'silent')
  assert.equal(cfg.messages.length,1)
})
test('important release, explicit session change and hook approval share a single delayed message',async t=>{
  const {cfg,u,host,live,install}=setup(t)
  cfg.latest=release(2,true)
  await install()
  live.needsSession=true;live.hooks='approval-required'
  for(const x of [{busy:true},{delivered:false},{invitation:true},{important:true}])
    assert.equal((await u.notify({...done,...x})).state,'deferred')
  const fn=host.present
  host.present=()=>false
  assert.equal((await u.notify(done)).state,'deferred')
  host.present=fn
  assert.match((await u.notify(done)).text,/新开会话.*hooks.*分组/)
  assert.equal((await u.notify(done)).state,'silent')
  assert.equal(cfg.messages.length,1)
  assert.equal(live.loaded,'0.7.1')
})
test('requirements already resolved before delivery are not announced',async t=>{
  const {u,live,install}=setup(t)
  await install()
  live.hooks='approval-required';live.needsSession=true
  await u.notify({saved:false})
  live.hooks='trusted';live.loaded='0.7.2'
  assert.equal((await u.notify(done)).state,'silent')
})
test('a help request never schedules work and a new task returns before lookup',async t=>{
  const {root,env,host,cfg,live}=setup(t)
  chooseLocal(env)
  const ask=prompt=>hook({session_id:'S',cwd:root,hook_event_name:'UserPromptSubmit',prompt},env,{updates:host})
  ask('@sld help')
  assert.equal(cfg.work.length,0)
  ask('@sld design')
  assert.deepEqual(cfg.calls,[])
  assert.equal(cfg.work.length,1)
  live.idle=false
  await cfg.work.shift()()
  assert.equal(live.installed.version,'0.7.1')
  assert(!cfg.calls.includes('activate'))
})
test('a stale button has no effect on another installation or after a newer release appears',async t=>{
  const {u,live,host,env,cfg}=setup(t)
  const old=(await u.check({manual:true})).view.offer
  const b=updater(env,{...host,installation:'fake-B'})
  await b.check({manual:true})
  assert.equal((await b.choose('now',old)).state,'stale')
  cfg.latest=release(3)
  await u.check({manual:true})
  assert.equal((await u.choose('now',old)).state,'stale')
  assert.equal(live.installed.version,'0.7.1')
  assert.equal((await u.apply()).state,'idle')
})
test('prepared content is verified again under the exclusive lease',async t=>{
  const {u,host,live,cfg}=setup(t)
  host.verifyPrepared=async()=>false
  await u.check()
  assert.equal((await u.apply()).state,'invalid')
  host.verifyPrepared=async()=>{live.modified=true;return true}
  await u.check()
  assert.equal((await u.apply()).state,'stale')
  assert(!cfg.calls.includes('activate'))
})
test('repeated entry on an idle device performs only one lookup and one switch',async t=>{
  const {u,cfg,live}=setup(t)
  u.schedule()
  u.schedule()
  for(const work of cfg.work)await work()
  assert.equal(live.installed.version,'0.7.2')
  assert.equal(cfg.calls.filter(k=>k==='lookup').length,1)
  assert.equal(cfg.calls.filter(k=>k==='activate').length,1)
})
test('if restore cannot be verified, another upgrade requires recovery first',async t=>{
  const {u,host,cfg,install}=setup(t)
  host.restore=async()=>{throw Error()}
  cfg.fail='0.7.2'
  assert.equal((await install()).state,'recovery-unverified')
  cfg.latest=release(3)
  cfg.now+=hour
  const r=await u.check()
  assert.match(r.view.lines[0],/恢复结果未核实/)
  assert.equal(r.view.offer,null)
  assert.equal((await u.apply()).state,'recovery-unverified')
})
test('manual command on an integrated host refreshes automatic check time and immediately honors explicit choice',async t=>{
  const {env,root,host,cfg,u}=setup(t)
  chooseLocal(env)
  const r=await cli(['upd'],env,root,undefined,undefined,{updates:host})
  assert.equal(r.state,'installed')
  assert.equal(r.hooks,'unverified')
  assert(cfg.calls.includes('lookup')&&cfg.calls.includes('activate'))
  assert.equal((await u.check()).state,'cached')
  assert.equal((await u.request('rollback')).state,'rolled-back')
})
test('manual request stays queued while editing; a subsequent activation never overwrites a different live build',async t=>{
  const {u,host,live,cfg}=setup(t)
  const r=await u.check({manual:true})
  live.idle=false
  assert.equal((await u.request('now',r.view.offer)).state,'queued')
  assert(!cfg.calls.includes('activate'))
  live.idle=true
  host.activate=async()=>{live.installed=release(4)}
  assert.equal((await u.apply()).state,'recovery-unverified')
  assert.equal(live.installed.version,'0.7.4')
  assert(!cfg.calls.includes('restore'))
})

test('official marketplace discovery is detached, does not receive project or auth data, and respects 60 minutes',async t=>{
  const {backgroundCheck,discoverPublic,noteManualCheck}=await import('../plugins/sld/skills/sld/scripts/update.mjs')
  const {env,root}=setup(t)
  const info={name:'sld',repository:'https://github.com/Bluenessdrops/SLD-Plugin',version:'0.18.0'}
  const install={root,key:'codex',info}
  const calls=[],start=(bin,args,options)=>{calls.push({args,options});return {on(){},unref(){}}}
  const run=at=>backgroundCheck({...env,MY_PRIVATE_SETTING:'do-not-pass'},install,start,at)
  run(1000);run(1000+59*60000)
  assert.equal(calls.length,1)
  assert.equal(calls[0].options.stdio,'ignore')
  assert.equal(calls[0].options.detached,true)
  assert(!JSON.stringify(calls).includes('do-not-pass'))
  discoverPublic(env,1000,install,(cmd,args)=>{
    assert.equal(cmd,'curl')
    assert.equal(args.at(-1),'https://raw.githubusercontent.com/Bluenessdrops/SLD-Plugin/main/plugins/sld/plugin.json')
    return JSON.stringify(info)
  })
  run(1000+hour)
  assert.equal(calls.length,2)
  noteManualCheck(env,info,install)
  run(Date.now())
  assert.equal(calls.length,2)
  backgroundCheck({...env,SLD_NO_UPDATE_CHECK:'1'},install,start,Date.now()+hour)
  assert.equal(calls.length,2)
})
test('installation time comes only from the verified matching package, never first use or another source',async t=>{
  const path=await import('node:path')
  const {codexInstall,receiptFor,recordInstall}=await import('../plugins/sld/skills/sld/scripts/update.mjs')
  const {env,root}=setup(t)
  const place=path.join(root,'.tmp/marketplaces/selflearning-design')
  const pkg=path.join(root,'plugins/cache/selflearning-design/sld/0.18.0')
  const info={name:'sld',version:'0.18.0',repository:'https://github.com/Bluenessdrops/SLD-Plugin'}
  for(const name of [pkg,path.join(place,'plugins/sld')]){
    fs.mkdirSync(name,{recursive:true})
    fs.writeFileSync(path.join(name,'plugin.json'),JSON.stringify(info))
  }
  const revision='e'.repeat(40)
  const meta=path.join(place,'.codex-marketplace-install.json')
  fs.writeFileSync(meta,JSON.stringify({source:'unknown',revision}))
  assert(!codexInstall(pkg,root))
  fs.writeFileSync(meta,JSON.stringify({source:info.repository+'.git',revision}))
  const install=codexInstall(pkg,root)
  assert.equal(receiptFor(env,install),undefined)
  assert.throws(()=>recordInstall(env,'f'.repeat(40),install))
  recordInstall(env,revision,install)
  assert.equal(receiptFor(env,install).version,info.version)
  assert(!receiptFor(env,{...install,revision:'a'.repeat(40)}))
})

test('Git-only Codex marketplace supports main, packed refs and pinned HEAD, rejects an unrelated origin',async t=>{
  const {codexInstall}=await import('../plugins/sld/skills/sld/scripts/update.mjs')
  const {root}=setup(t)
  const dir=root+'/.tmp/marketplaces/selflearning-design',git=dir+'/.git'
  const pkg=root+'/plugins/cache/selflearning-design/sld/0.18.1'
  const info={name:'sld',version:'0.18.1',repository:'https://github.com/Bluenessdrops/SLD-Plugin'}
  for(const d of [dir+'/plugins/sld',pkg]){
    fs.mkdirSync(d,{recursive:true});fs.writeFileSync(d+'/plugin.json',JSON.stringify(info))
  }
  fs.mkdirSync(git+'/refs/heads',{recursive:true})
  const sha='d'.repeat(40)
  fs.writeFileSync(git+'/config','[remote "origin"]\n\turl = '+info.repository+'.git\n[branch "main"]\n')
  fs.writeFileSync(git+'/HEAD','ref: refs/heads/main\n')
  fs.writeFileSync(git+'/refs/heads/main',sha+'\n')
  assert.equal(codexInstall(pkg,root).revision,sha)
  fs.unlinkSync(git+'/refs/heads/main')
  fs.writeFileSync(git+'/packed-refs',sha+' refs/heads/main\n')
  assert.equal(codexInstall(pkg,root).revision,sha)
  fs.writeFileSync(git+'/HEAD',sha)
  assert.equal(codexInstall(pkg,root).revision,sha)
  fs.writeFileSync(git+'/config','[remote "other"]\n url = '+info.repository+'.git\n[remote "origin"]\n url = wrong\n')
  assert.equal(codexInstall(pkg,root),undefined)
})

test('a stale lock is never reclaimed by elapsed time and recovery never activates a new build',async t=>{
 const path=await import('node:path')
 const {u,cfg,env}=setup(t)
 const offer=(await u.check({manual:true})).view.offer
 await u.choose('now',offer)
 const file=path.join(env.SLD_HOME,'updates',offer.installation,'lock')
 fs.writeFileSync(file,JSON.stringify({installation:offer.installation,pid:process.pid,at:0}))
 assert.equal((await u.recover()).state,'busy')
 assert.equal((await u.apply()).state,'busy')
 fs.writeFileSync(file,JSON.stringify({installation:offer.installation,pid:2147483647,at:0}))
 assert.equal((await u.recover()).state,'recovered')
 assert.equal((await u.apply()).state,'idle')
 assert(!cfg.calls.includes('activate'))
})
