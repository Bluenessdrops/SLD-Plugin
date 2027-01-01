import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {cli,hook,applyProject,previewProject} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {guide,storageControl,promptPanel,choosePanel} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {storageState,sync,projectSettings} from '../plugins/sld/skills/sld/scripts/sync.mjs'

const start=Date.parse('2028-01-31T10:00:00Z'),month=Date.parse('2028-02-29T10:00:00Z'),day=86400000
function fixture(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sld-opt-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={HOME:root,SLD_HOME:path.join(root,'state'),SLD_NO_UPDATE_CHECK:'1'}
  const mkdir=name=>{const loc=path.join(root,name);fs.mkdirSync(loc,{recursive:true});return loc}
  const primary=mkdir('iCloudDrive')
  sync(env,['set','general','icloud'])
  const data=(loc,accountId,c=50e9)=>({accountId,path:loc,verified:true,signedIn:true,available:true,writable:true,
    syncEnabled:true,observedAt:start,validUntil:start+210*day,total:2e9,receive:2e9,unpack:2e9,send:80e6,
    network:true,free:1e9,reserve:1e6,share:0.01,speed:5e6,wait:60,capacity:c,persistent:true})
  const storageObservations={icloud:data(primary,'account-A',5e9)}
  const add=(key='onedrive',name='OneDrive')=>storageObservations[key]=data(mkdir(name),'account-'+key)
  const settings=(...args)=>storageControl(env,args,{locale:'zh-CN',storageObservations,now:month})
  let i=0
  const work=(id,now=start,rest={},present)=>guide(env,'session'+i,{projectId:'business-'+id,project:'session'+i,
    point:'handoff',locale:'zh-CN',resultId:'result-'+(++i),mode:'general',delivered:true,work:true,storageObservations,...rest},present,now)
  const five=()=>{for(let i=1;i<=5;i++)assert.equal(work(i),null)}
  const ask=(prompt,options={})=>hook({hook_event_name:'UserPromptSubmit',prompt,ui_locale:'zh-CN',cwd:root,session_id:'test'},
    env,{storageObservations,...options}).hookSpecificOutput?.additionalContext
  const run=(...args)=>cli(args,env,root)
  return {root,env,primary,data,add,storageObservations,settings,work,five,ask,run,mkdir}
}
test('no minimum active days, no handoff threshold and no substitution of elapsed time for five projects',t=>{
  const x=fixture(t)
  x.add()
  for(let i=0;i<30;i++)assert.equal(x.work(1),null)
  for(let i=1;i<=4;i++)assert.equal(x.work(i,start+6*day),null)
  assert.equal(x.work(4,month+31*day),null)
  assert.match(x.settings('check'),/项目数 · 4/)
  assert.equal(x.work(5,month+31*day).key,'storage')
})
test('calendar month clamps at leap month end, both criteria required even for five projects and 30 handoffs',t=>{
  const x=fixture(t)
  x.add()
  x.five()
  for(let i=0;i<25;i++)assert.equal(x.work(1+i%5,start+6*day),null)
  assert.equal(x.work(5,month-1),null)
  assert.match(x.work(5,month).text,/OneDrive/)
  assert.equal(x.work(5,month+1),null)
})
test('new drive is considered on next check, no probe writes, stale samples and unavailable drives excluded',t=>{
  const x=fixture(t)
  const before=storageState(x.env).stamp
  x.five()
  assert.equal(x.work(1,month),null)
  const drive=x.add('gdrive','Library/CloudStorage/GoogleDrive-user/My Drive')
  for(const change of [{verified:false},{signedIn:false},{syncEnabled:false},{available:false},{writable:false},
    {accountId:''},{currentAccountId:'new-account'},{accountId:'account-A'},{validUntil:month},{observedAt:month+1},{capacity:undefined},
    {speed:undefined},{send:1},{wait:61},{free:1},{path:x.primary}]){
    x.storageObservations.gdrive={...drive,...change}
    assert.equal(x.work(1,month),null)
  }
  x.storageObservations.gdrive=drive
  assert.deepEqual(fs.readdirSync(drive.path),[])
  fs.rmdirSync(drive.path)
  assert.equal(x.work(1,month),null)
  x.add('dropbox','Dropbox')
  assert.match(x.work(1,month).text,/Dropbox/)
  assert.equal(storageState(x.env).stamp,before)
  assert.equal(projectSettings(x.env).default,'primary')
  assert.deepEqual(fs.readdirSync(x.storageObservations.dropbox.path),[])
})
test('transient slowness and missing evidence stay silent, current config is re-read, notice never rearmed by new provider',t=>{
  const x=fixture(t)
  x.five()
  const dest=x.add()
  x.storageObservations.icloud.persistent=false
  assert.equal(x.work(2,month),null)
  x.storageObservations.icloud.persistent=true
  sync(x.env,['set','general','onedrive'])
  assert.equal(x.work(2,month),null)
  sync(x.env,['set','general','icloud'])
  assert.equal(x.work(2,month,{busy:true}),null)
  assert.equal(x.work(2,month,{},()=>false),null)
  assert.equal(x.work(2,month,{},()=>true).key,'storage')
  x.add('dropbox','Dropbox')
  fs.renameSync(dest.path,path.join(x.root,'disconnected'))
  assert.equal(x.work(2,month+day),null)
  assert.match(x.settings('check'),/Dropbox 有足够空间/)
  x.settings('set','1,5')
  assert.equal(x.work(2,month+day),null)
})
test('first launch screen handles multiple accounts and detects removal before applying settings',t=>{
  const x=fixture(t)
  const folder=x.add('dropbox','Dropbox')
  x.mkdir('Dropbox (Work)')
  x.add('gdrive','Google Drive')
  const p=()=>promptPanel(x.env,'id','storage',{scope:'general',locale:'en'})
  let card=p()
  assert.deepEqual(card.options.map(o=>o.key),['icloud','gdrive','dropbox','other','local','skip'])
  card=choosePanel(x.env,'id',{id:card.id,answer:'dropbox'}).card
  assert.equal(card.kind,'account')
  fs.rmdirSync(folder.path)
  assert.throws(()=>choosePanel(x.env,'id',{id:card.id,answer:folder.path}))
  assert.equal(choosePanel(x.env,'id',{id:p().id,answer:'gdrive'}).type,'gdrive')
})
test('manual check bypasses timing only, does not consume the opportunity or write measurement data',t=>{
  const x=fixture(t)
  x.add()
  assert.match(x.ask('@sld help'),/@sld storage/)
  assert.match(x.ask('@sld help storage'),/查看保存位置与推荐设置/)
  assert.match(x.ask('@sld storage'),/sto check/)
  assert.match(x.ask('@sld storage setup'),/哪类断点/)
  assert.match(x.settings('check'),/OneDrive 有足够空间/)
  x.five()
  assert.match(x.work(5,month).text,/OneDrive/)
  const bytes=fs.readFileSync(path.join(x.env.SLD_HOME,'guide','storage-advice.json'),'utf8')
  assert.doesNotMatch(bytes,/business-|account-A|OneDrive|Drive|speed|capacity|result-|session/)
})
test('short and long forms work in help, settings, manual checks and location selection',t=>{
  const x=fixture(t)
  assert.match(x.ask('@sld help'),/@sld storage.*@sld sto/)
  assert.equal(x.ask('@sld help STO'),x.ask('@sld help storage'))
  assert.equal(x.ask('@sld sto --help'),x.ask('@sld help storage'))
  assert.match(x.ask('@sld STO'),/sto set 2,8/)
  assert.equal(x.ask('@sld STO'),x.ask('@sld storage'))
  assert.equal(x.ask('@sld STO check'),x.ask('@sld storage check'))
  assert.equal(x.run('STO','CHECK'),x.run('storage','check'))
  assert.match(x.ask('@sld sto setup'),/哪类断点/)
  assert.equal(JSON.parse(x.run('sto','setup')).kind,'scope')
  assert.doesNotMatch(x.run('sto'),/sto(?:rage)? (?:on|off)/)
})
test('legacy disabled flag cannot pause checks or reset eligibility and prompts',t=>{
  const x=fixture(t)
  const file=path.join(x.env.SLD_HOME,'guide','storage-advice.json')
  const read=()=>JSON.parse(fs.readFileSync(file))
  x.add()
  x.five()
  const original=read()
  assert(!Object.hasOwn(original,'enabled'))
  fs.writeFileSync(file,JSON.stringify({...original,enabled:false}))
  assert.match(x.ask('@sld sto'),/始终开启/)
  assert.match(x.settings('check'),/项目数 · 5/)
  assert.equal(x.work(5,month).key,'storage')
  assert.deepEqual(read(),{...original,shown:true})
  fs.writeFileSync(file,JSON.stringify({...read(),enabled:false}))
  x.run('STO','set','1,5')
  assert.deepEqual(read(),{...original,shown:true})
  assert.equal(x.work(5,month+day),null)
})
test('removed switches and malformed or unauthorized changes leave preferences intact',t=>{
  const x=fixture(t)
  const original=x.run('sto')
  for(const args of [['off'],['on'],['set','0,5'],['set','2','8'],['set','2,'],['set','2,8,1'],['set','-2,8'],['set','1,0'],['set','1.5,8']]){
    assert.throws(()=>x.run('storage',...args))
    assert.match(x.ask('@sld STO '+args.join(' ')),/设置未更改/)
    assert.equal(x.run('storage'),original)
  }
  x.ask('@sld sto set 2,8',{readOnly:true})
  assert.equal(x.run('sto'),original)
})
test('comma-delimited custom timing persists and applies both thresholds',t=>{
  const x=fixture(t)
  x.add()
  assert.match(x.ask('@sld storage set 3，9'),/3 个自然月.*9 个/)
  assert.match(x.run('STO','set','2,','8'),/2 个自然月.*8 个/)
  assert.match(x.ask('@sld STO set 2,8'),/2 个自然月.*8 个/)
  assert.match(x.run('storage'),/2 个自然月.*8 个/)
  x.five()
  for(let i=6;i<=8;i++)assert.equal(x.work(i,month),null)
  assert.equal(x.work(8,start+60*day).key,'storage')
})
test('only delivered work counts and session IDs cannot manufacture a project',t=>{
  const x=fixture(t)
  for(const extra of [{readOnly:true},{work:false},{delivered:false},{point:'preview'},{projectId:null}])
    assert.equal(x.work(1,start,extra),null)
  assert.match(x.settings('check'),/项目数 · 0/)
  x.five()
  assert.match(x.settings('check'),/项目数 · 5/)
})
test('real local relays resolve through the current registry, including later bindings and merges',t=>{
  const x=fixture(t)
  x.run('sync','set','general','local')
  const send=()=>x.run('relay','standard',JSON.stringify({goal:'same',done:'d',next:'n',refs:'r',constraints:'c'})).match(/版本 ([a-f0-9]{64})/)[1]
  const apply=change=>applyProject(x.env,previewProject(x.env,'general',change),()=>true).projectId
  const versions=[send(),send()]
  assert.match(x.run('storage','check'),/项目数 · 0/)
  const projectId=apply({action:'create',name:'A',versions})
  apply({action:'rename',projectId,name:'B'})
  assert.match(x.run('storage','check'),/项目数 · 1/)
  const target=apply({action:'create',name:'C',versions:[send()]})
  assert.match(x.run('storage','check'),/项目数 · 2/)
  apply({action:'merge',projectId,target})
  assert.match(x.run('storage','check'),/项目数 · 1/)
})
test('use actual project location, skip duplicate measurements and allow verified custom providers',t=>{
  const x=fixture(t)
  const second=x.add()
  x.run('sync','files','set','folder',second.path)
  x.five()
  assert.equal(x.work(1,month),null)
  second.capacity=5e9
  const other=x.add('folder','Mounted Drive')
  x.storageObservations.folder=[other,{...other,accountId:'duplicate'}]
  assert.equal(x.work(1,month),null)
  x.storageObservations.folder=other
  assert.match(x.work(1,month).text,/自定义目录/)
  assert.equal(projectSettings(x.env).default,'secondary')
})
test('silent checks refresh candidate roots at work pauses, stay active and do not prompt after display',t=>{
  const x=fixture(t)
  const samples=[]
  const event={storageObservations:drives=>{
    samples.push(drives.map(x=>x.type).sort())
    return x.storageObservations
  }}
  x.five()
  x.work(5,month,event)
  x.add()
  assert.match(x.work(5,month+day,event).text,/OneDrive/)
  x.add('dropbox','Dropbox')
  assert.equal(x.work(5,month+day*2,event),null)
  assert.throws(()=>x.settings('off'))
  assert.equal(x.work(5,month+day*3,event),null)
  assert.deepEqual(samples,[['icloud'],['icloud','onedrive'],['dropbox','icloud','onedrive'],['dropbox','icloud','onedrive']])
})
test('sustained speed issues may justify a change only for the actual delta',t=>{
  const x=fixture(t)
  x.five()
  const dest=x.add()
  const now=x.storageObservations.icloud
  now.capacity=50e9
  now.speed=1e5
  now.persistent=false
  assert.equal(x.work(4,month),null)
  now.persistent=true
  dest.send=now.send=1e6
  assert.equal(x.work(4,month),null)
  dest.send=now.send=80e6
  assert.match(x.work(4,month).text,/同步持续较慢/)
})
