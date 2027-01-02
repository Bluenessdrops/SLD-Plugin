import {versionFile} from './index-fixture.mjs'
import {chooseLocal} from './storage-fixture.mjs'
import {testHost} from './reading-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {archive,browse} from '../plugins/sld/skills/sld/scripts/archive.mjs'
import {hook,cli,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {reviewCard} from '../plugins/sld/skills/sld/scripts/review-card.mjs'
import {learn} from '../plugins/sld/skills/sld/scripts/learn.mjs'
import {archiveIndex,lookup,snapshot,discover} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {commandTable} from '../plugins/sld/skills/sld/scripts/commands.mjs'
import {classify} from '../plugins/sld/skills/sld/scripts/router.mjs'
const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-archive-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const cwd=path.join(root,'project')
  fs.mkdirSync(cwd)
  const env={HOME:root,SLD_HOME:path.join(root,'local')}
  chooseLocal(env)
  const pin='a'.repeat(40)
  const run=(...args)=>cli(args,env,cwd,()=>({root:cwd,id:pin,prd:true}),undefined,['relay','hf'].includes(args[0])&&args.some(v=>v.startsWith('--from='))?testHost(env):undefined)
  const task=(goal='Demo',from,files)=>{
    const result=run('relay','standard',JSON.stringify({goal,done:'完成',next:'核对交付',constraints:'约束',refs:'资料',files}),...(from?['--from='+from]:[]))
    return result.match(/版本 ([a-f0-9]{64})/)[1]
  }
  const get=(input={})=>browse(env,input,root)
  const state=()=>JSON.parse(fs.readFileSync(pathsFor(cwd,'manual',env).file))
  const start=()=>{
    fs.writeFileSync(path.join(cwd,'entry.md'),'rules')
    fs.writeFileSync(path.join(cwd,'.plan.json'),JSON.stringify({base:['entry.md'],products:'products',records:[],notes:'notes',extras:{},packs:{board:[],review:[]}}))
    run('start','prd','Example','F','board','--pin=prd:'+pin)
    return state()
  }
  const preview=(input,s={})=>archive(env,cwd,s,input)
  const seal=(input,s={})=>preview({...input,confirm:preview(input,s).confirm},s)
  return {env,root,cwd,run,task,get,start,state,preview,seal}
}
test('list and short aliases use read-only routing with no existing archives',t=>{
  const f=setup(t)
  for(const cmd of ['list arc','list archives','LIST ARC','查看归档列表']){
    const prompt='@sld '+cmd
    assert.equal(classify(prompt).action,'list archives')
    const msg=hook({hook_event_name:'UserPromptSubmit',prompt,session_id:'example',cwd:f.cwd},f.env)
    assert.match(msg.hookSpecificOutput.additionalContext,/只读执行/)
  }
  assert.equal(classify('@sld arc').action,'archive')
  assert.match(commandTable('list arc','en'),/Browse archives/)
  assert.match(commandTable('arc','zh-CN'),/总复盘/)
  assert.deepEqual(JSON.parse(f.run('list','arc')).items,[])
  assert.deepEqual(JSON.parse(f.run('list','archive')).items,[])
  assert.deepEqual(fs.readdirSync(f.env.SLD_HOME),['portable'])
})
test('CLI requires a matching preview, preserves other projects and retries without a duplicate receipt',t=>{
  const f=setup(t),head=f.task(),other=f.task()
  const invoke=input=>{
    const res=spawnSync(process.execPath,[script,'arc','-'],{cwd:f.cwd,env:{...process.env,...f.env},input:JSON.stringify(input),encoding:'utf8'})
    assert.equal(res.status,0,res.stderr)
    return JSON.parse(res.stdout)
  }
  const preview=invoke({head})
  assert.equal(f.get().total,0)
  const e=invoke({head,confirm:preview.confirm})
  assert.equal(invoke({head,confirm:preview.confirm}).receipt,e.receipt)
  assert.equal(f.get().total,1)
  const list=f.run('res')
  assert(!list.includes(head))
  assert(list.includes(other))
  assert.throws(()=>f.run('res',head))
  assert.throws(()=>f.task('stale',head))
})
test('local report, catalogue and safe links survive deletion of originals and attachments',t=>{
  const f=setup(t),head=f.task()
  fs.writeFileSync(path.join(f.cwd,'draft.bin'),Buffer.from([0,1,255]))
  const e=f.seal({head,files:[{path:'draft.bin',purpose:'可编辑源件'}],
    links:['https://example.org/demo?sig=private#secret','https://example.org/demo'].map(url=>({url,purpose:'预览'}))})
  assert.equal(e.links.length,1)
  assert.equal(e.links[0].url,'https://example.org/demo')
  const {id}=e
  fs.rmSync(f.cwd,{recursive:true})
  assert.match(f.get().items[0].originals,/已保存工程清单/)
  assert.deepEqual(fs.readFileSync(e.attachments[0].copy),Buffer.from([0,1,255]))
  fs.unlinkSync(e.attachments[0].copy)
  const row=f.get({id})
  assert(row.available)
  assert.deepEqual(fs.readFileSync(path.join(f.get({id,action:'restore'}).output,'attachments/draft.bin')),Buffer.from([0,1,255]))
  assert.equal(row.links.length,1)
  assert.match(fs.readFileSync(row.report,'utf8'),/项目归档记录/)
  assert(f.get({id,action:'continue',checked:'核实'}).reactivated)
})
test('attachment mutation, path escape, credentials and symlinks cannot seal a project',t=>{
  const f=setup(t),head=f.task(),file=path.join(f.cwd,'file')
  fs.writeFileSync(file,'v1')
  const input={head,files:[{path:'file',purpose:'稿件'}]}
  const {confirm}=f.preview(input)
  fs.writeFileSync(file,'v2')
  assert.throws(()=>f.preview({...input,confirm}),/重新预览/)
  assert.throws(()=>f.seal({head,links:[{url:'https://user:pw@host.io',purpose:'test'}]}))
  assert.throws(()=>f.seal({head,files:[{path:'../demo',purpose:'test'}]}))
  fs.symlinkSync(file,file+'2')
  assert.throws(()=>f.seal({head,files:[{path:'file2',purpose:'test'}]}))
  assert(f.run('resume').includes(head))
  assert.equal(f.get().total,0)
})
test('undo restores visibility without destroying the archived report or creating duplicate versions',t=>{
  const f=setup(t),head=f.task(),e=f.seal({head})
  const undo=()=>f.get({action:'undo',id:e.id})
  assert(Date.parse(e.undoUntil)-Date.parse(e.at)>=72*3600000)
  assert.throws(()=>f.get({action:'cleanup',id:e.id}),/72/)
  assert(undo().undo)
  assert(f.run('res').includes(head))
  assert.throws(undo)
  assert(fs.existsSync(e.report))
})
test('expiry checks the current copies and cleans only an exact covered set',t=>{
  const f=setup(t),a=f.task(),b=f.task('renamed',a),other=f.task()
  const e=f.seal({head:b})
  const clock=Date.now
  t.mock.method(Date,'now',()=>clock()+73*3600000)
  assert.throws(()=>f.get({id:e.id,action:'undo'}))
  assert.equal(f.get({id:e.id,action:'cleanup'}).removed,2)
  assert(fs.existsSync(e.report))
  assert(f.run('res').includes(other))
  assert(!f.run('res').includes(a))
  assert.equal(f.preview({head:b,confirm:e.id}).receipt,e.receipt)
})
test('large release requires a separate preview and exact ticket, changed note is protected',t=>{
  const f=setup(t),e=f.seal({head:f.task()})
  const input={id:e.id,action:'cleanup',budgetBytes:1}
  const {ticket,count}=f.get(input)
  assert(ticket&&count===1)
  assert.equal(f.get({...input,deleteNow:'other'}).ticket,ticket)
  const pair=archiveIndex(f.env).entries[0].pairs[0]
  const file=path.join(f.env.SLD_HOME,'portable','general',pair.name,'handoff.md')
  fs.appendFileSync(file,'独有笔记')
  assert.throws(()=>f.get({...input,deleteNow:ticket}),/清单/)
  assert(fs.existsSync(file))
})
test('explicit cleanup retains archived deliverables and original files',t=>{
  const f=setup(t)
  fs.writeFileSync(path.join(f.cwd,'demo.md'),'demo')
  const e=f.seal({head:f.task(),files:[{path:'demo.md',purpose:'document'}]})
  const input={id:e.id,action:'cleanup',budgetBytes:1}
  const {ticket}=f.get(input)
  assert.equal(f.get({...input,deleteNow:ticket}).removed,1)
  for(const file of [e.record,e.report,e.attachments[0].copy,path.join(f.cwd,'demo.md')])assert(fs.existsSync(file))
  assert.throws(()=>f.get({id:e.id,action:'undo'}))
})
test('continue reactivates the original project, preserves the old report, and repeated archives include history and delta',t=>{
  const f=setup(t),head=f.task('Old'),e=f.seal({head})
  const before=fs.readFileSync(e.report)
  assert.throws(()=>f.get({id:e.id,action:'continue'}))
  const next=f.get({id:e.id,action:'continue',checked:'checked source'})
  assert.equal(next.project,e.project)
  assert(next.reactivated)
  assert(f.run('res').includes(head))
  const edit=f.task('New',head)
  const latest=f.seal({head:edit})
  assert.equal(latest.version,2)
  assert.equal(latest.project,e.project)
  assert.deepEqual(before,fs.readFileSync(e.report))
  assert.match(fs.readFileSync(latest.report,'utf8'),/较上次归档新增 1 个版本/)
  assert.equal(f.get({search:'old'}).items[0].versions.length,2)
  assert.equal(f.get({search:'missing'}).total,0)
  assert.equal(f.get({page:2}).items.length,0)
})
test('snapshotted references are independently recoverable',t=>{
  const f=setup(t)
  fs.writeFileSync(path.join(f.cwd,'draft.md'),'only')
  const head=f.task('one',undefined,[{path:'draft.md',purpose:'独有资料',role:'artifact'}])
  const e=f.seal({head})
  assert.equal(e.cleanup,'retained')
  assert(!f.run('res').includes(head))
  fs.unlinkSync(path.join(f.cwd,'draft.md'))
  const restored=f.get({id:e.id,action:'restore'})
  assert.equal(fs.readFileSync(path.join(restored.output,'general',e.project,head,'files/draft.md'),'utf8'),'only')
  assert(f.get({id:e.id,action:'cleanup',budgetBytes:1}).ticket)
  assert(fs.existsSync(restored.output))
})
test('PRD lifecycle merges linked cards by requirement, not issue number, and reports only verified recurrence',t=>{
  const f=setup(t),s=f.start()
  const delta=(requirement,base,issues,lineage=s.id)=>reviewCard(f.env.SLD_HOME,'Example','F',
    ['apply','10:1',requirement,'-'],()=>JSON.stringify({base,...(!base?{observed:null}:{}),summary:'第'+(base+1)+'轮',issues}),{lineage})
  const issue={key:'width',title:'固定宽度',status:'处理中',ref:'稿件 01',cause:'内层宽度',action:'查父级'}
  delta('A',0,[issue])
  delta('A',1,[{id:'01',action:'调整父级'}])
  delta('A',2,[{id:'01',status:'已解决',verification:'320px'}])
  delta('A',3,[{id:'01',status:'已重开',reason:'源组件未改'}])
  delta('B',0,[issue])
  delta('other',0,[{...issue,title:'UnrelatedPrivateTitle'}],'unrelated')
  learn(f.env,s,['save','-'],{base:0,section:'10:1',requirement:'A',items:[{key:'rule',title:'检查',
    category:'method',issue:'01',scenario:'设置',problem:'标签',cause:'宽度',solution:'改动',rule:'复测组件实例',exception:'图标',evidence:'待复测'}]})
  const preview=f.preview({},s)
  assert.equal(preview.candidates.length,1)
  assert.deepEqual(preview.issues,{cards:2,issues:2,incidents:3,recurrences:1,open:2,fixes:1})
  const e=f.seal({},s),report=fs.readFileSync(e.report,'utf8')
  assert.match(report,/修复后复发/)
  assert.match(report,/复测组件实例/)
  assert.doesNotMatch(report,/UnrelatedPrivateTitle/)
  assert(!f.run('res').includes(s.id))
  assert.throws(()=>f.run('change','stale session'))
  f.get({id:e.id,action:'undo'})
  assert(f.run('res').includes(s.id))
})
test('changes during confirmation, pending writes and damaged copies cannot retire a task',t=>{
  const f=setup(t),s=f.start()
  const preview=f.preview({},s)
  assert.throws(()=>f.seal({},{...s,pending:'call'}))
  f.run('decision','Q01','open','new decision')
  assert.throws(()=>f.preview({confirm:preview.confirm},s))
  const e=f.seal({},f.state())
  fs.appendFileSync(e.report,'damage')
  const fallback=f.get({id:e.id})
  assert.notEqual(fallback.report,e.report)
  assert(!fs.readFileSync(fallback.report,'utf8').endsWith('damage'))
  fs.appendFileSync(fallback.report,'damage')
  assert.throws(()=>f.get({id:e.id,action:'cleanup',budgetBytes:1}))
  assert.throws(()=>f.get({id:e.id,action:'continue',checked:'ok'}))
})
test('unsynced, conflicting or newly queued branches cannot be silently discarded',t=>{
  const f=setup(t),dir=path.join(f.root,'cloud')
  fs.mkdirSync(dir)
  f.run('sync','set','prd','folder',dir)
  const s=f.start()
  s.rev++
  snapshot(f.env,s)
  assert.throws(()=>f.preview({},s),/同步/)
})
test('a prior checkpoint ID never hides a later write by an offline client',t=>{
  const f=setup(t),s=f.start(),e=f.seal({},s)
  s.rev++
  snapshot(f.env,s)
  assert.throws(()=>f.get({id:e.id,action:'cleanup',budgetBytes:1}))
  assert(f.preview({},s).confirm)
})
test('a new local relay still loads after the preceding project was cleaned up',t=>{
  const f=setup(t),e=f.seal({head:f.task()})
  const input={id:e.id,action:'cleanup',budgetBytes:1}
  f.get({...input,deleteNow:f.get(input).ticket})
  const next=f.task('Other')
  assert(f.task('Other 2',next))
  assert.doesNotMatch(f.run('res'),/损坏/)
})
test('overdue local maintenance runs on a later archive, never a listing or retry',t=>{
  const f=setup(t),head=f.task(),e=f.seal({head})
  const start=Date.now()
  t.mock.method(Date,'now',()=>start+72*3600000+1)
  assert.equal(f.get({id:e.id}).cleanup,'retained')
  assert.equal(f.preview({head,confirm:e.id}).cleanup,'retained')
  const e2=f.seal({head:f.task('new')})
  assert.equal(e2.maintenance[0].removed,1)
  assert.equal(f.get({id:e.id}).cleanup,'cleaned')
  assert.equal(f.get({id:e2.id}).cleanup,'retained')
})
test('explicit repack retains the independent first version',t=>{
  const f=setup(t),asset={path:'draft.md',purpose:'source',role:'artifact'}
  fs.writeFileSync(path.join(f.cwd,'draft.md'),'draft')
  const head=f.task('unique',undefined,[asset])
  const first=f.seal({head}),second=f.seal({head,repack:true,files:[asset]})
  assert.notEqual(first.id,second.id)
  assert.equal(second.version,2)
  assert(!f.run('res').includes(head))
  assert.equal(f.get({id:first.id}).cleanup,'retained')
})
test('archive continues through normal recovery and cannot bypass source and reading checks',t=>{
  const f=setup(t),s=f.start(),e=f.seal({},s)
  const next=f.get({id:e.id,action:'continue',checked:'实物已核对'})
  assert(next.reactivated)
  assert(f.run('res').includes(s.portable.id))
  f.run('cancel','stop restored original before takeover')
  assert.throws(()=>f.run('start','prd','wrong','F','board','--pin=prd:'+s.source.id,'--from='+s.portable.id))
  const msg=f.run('start','prd','Example','F','board','--pin=prd:'+s.source.id,'--from='+s.portable.id)
  assert.match(msg,/接管/)
  assert.equal(f.state().recovering,true)
  assert.throws(()=>f.run('change','skip'))
  assert.equal(f.state().recovering,true)
  assert.equal(f.get({id:e.id}).undo,true)
})
test('conflict detection ignores titles and checks divergent ancestry',t=>{
  const f=setup(t),head=f.task('test')
  const original=lookup(f.env,'general',head)
  const branch=label=>{
    const s={id:crypto.randomUUID(),lineage:original.task,mode:'general',product:label,file:'',source:{id:''},
      stage:'handoff',rev:0,active:true,relay:original.relay,portable:{id:original.id,parents:[]}}
    snapshot(f.env,s)
    return s.portable.id
  }
  const one=branch('v1'),two=branch('v2')
  assert.throws(()=>f.preview({head:one}),/分支/)
  assert.throws(()=>f.preview({head:two}),/分支/)
  assert.equal(f.get().total,0)
})
test('an acknowledged folder copy is hidden locally but never offered as disposable storage',t=>{
  const f=setup(t),cloud=path.join(f.root,'drive')
  fs.mkdirSync(cloud)
  f.run('sync','set','general','folder',cloud)
  const head=f.task('folder')
  const md=versionFile(cloud,head)
  const before=fs.readFileSync(md)
  const preview=f.preview({head})
  assert.equal(preview.cleanupBytes,0)
  const e=f.seal({head})
  assert(!f.run('res').includes(head))
  assert.throws(()=>f.get({id:e.id,action:'cleanup',budgetBytes:1}))
  assert.deepEqual(fs.readFileSync(md),before)
  f.get({id:e.id,action:'undo'})
  assert(f.run('res').includes(head))
})
test('several tickets for one repair turn never multiply the observed cost',t=>{
  const f=setup(t),s=f.start()
  const ev={kind:'repair',rev:1,method:'fix',prevention:'verify',cost:{basis:'turn',from:100,through:110,tokens:765,seconds:10}}
  s.inspections=[{events:[ev]},{events:[ev]}]
  const e=f.seal({},s)
  const report=fs.readFileSync(e.report,'utf8')
  assert.match(report,/1 轮 · 765 Token · 10 秒/)
  assert.doesNotMatch(report,/1530 Token/)
})
test('a new snapshot may be sealed after undo without rewriting the prior version',t=>{
  const f=setup(t),head=f.task(),first=f.seal({head})
  f.get({id:first.id,action:'undo'})
  const second=f.seal({head,release:'revised'})
  assert.notEqual(first.id,second.id)
  assert.equal(second.version,2)
  assert.equal(f.get({id:first.id}).cleanup,'cancelled')
  assert(!f.run('res').includes(head))
})

test('shared private profile scopes actual PRD reviews, survives project deletion and keeps source visible',async t=>{
  const {configureMemory,personalRoot}=await import('../plugins/sld/skills/sld/scripts/memory.mjs')
  const f=setup(t)
  const name='Test/Private'
  configureMemory(f.env,name,k=>k==='user'?{id:23}:{id:8,full_name:name,private:true,visibility:'private',owner:{id:23,type:'User'}},'shared')
  const s=f.start()
  for(const mode of ['design','prd']){
    const issue={key:'width',title:mode+' only',status:'处理中',ref:'稿件 01',cause:'内层宽度',action:'查父级'}
    reviewCard(personalRoot(f.env,mode),'Example','F',['apply','10:1','A','-'],
      ()=>JSON.stringify({base:0,observed:null,summary:mode,issues:[issue]}),{lineage:s.id})
  }
  const card=JSON.parse(f.run('review','show','10:1','A'))
  assert.equal(card.summary,'prd')
  const e=f.seal({},s)
  assert.equal(e.workflow,'prd')
  fs.rmSync(f.cwd,{recursive:true})
  assert.equal(f.get().items[0].versions[0].workflow,'prd')
  const body=fs.readFileSync(f.get({id:e.id}).report,'utf8')
  assert.match(body,/prd only/)
  assert.doesNotMatch(body,/design only/)
})

for(const tree of [false,true])test('shared archive survives reinstall, isolates siblings and propagates undo, project tree='+tree,t=>{
  const f=setup(t),cloud=path.join(f.root,'drive')
  fs.mkdirSync(cloud)
  if(tree){
    const root=path.join(cloud,'SLD','项目')
    fs.mkdirSync(root,{recursive:true})
    fs.writeFileSync(path.join(root,'layout.json'),'{"schema":1}')
  }
  f.run('sync','set','general','folder',cloud)
  const parent=f.task('same name'),head=f.task('same name',parent),other=f.task('same name')
  const e=f.seal({head,summary:'private review'})
  const peer=setup(t)
  peer.run('sync','set','general','folder',cloud)
  const listing=discover(peer.env)
  assert.equal(peer.run('resume','index').split('same name').length,2)
  assert(!listing.includes(head)&&!listing.includes(parent)&&listing.includes(other))
  assert.equal(peer.get().items[0].versions[0].id,e.id)
  assert.equal(peer.get({id:e.id}).sharedOnly,true)
  assert(!fs.existsSync(path.join(peer.env.SLD_HOME,'archives')))
  assert.throws(()=>peer.get({id:e.id,action:'cleanup'}))
  const record=archiveIndex(f.env).entries[0]
  const marker=path.join(cloud,'SLD','资料库','归档',e.id,'index.json')
  const bytes=fs.readFileSync(marker,'utf8')
  assert(!bytes.includes(f.root))
  const restored=peer.get({id:e.id,action:'restore'})
  assert.equal(restored.versions,2)
  assert(fs.readFileSync(path.join(restored.output,'report.md'),'utf8').includes('private review'))
  fs.writeFileSync(marker,JSON.stringify({...JSON.parse(bytes),covered:[head,other]}))
  assert(discover(peer.env).includes(other))
  assert(peer.get().warnings.length)
  fs.unlinkSync(marker)
  assert(discover(peer.env).includes(head))
  const sync={id:e.id,action:'sync'}
  assert(f.get({...sync,confirm:f.get(sync).confirm}).synced)
  assert(!discover(peer.env).includes(head))
  f.get({id:e.id,action:'undo'})
  assert(discover(peer.env).includes(head))
  assert(peer.get({id:e.id}).undo)
})
