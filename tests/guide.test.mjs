import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {cli,hook,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {currentPanel,guide,promptPanel,choosePanel,deadlines,usedFeature} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {sync,storageState,deferStorage} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {commandTable} from '../plugins/sld/skills/sld/scripts/commands.mjs'
const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const jan=Date.parse('2028-01-31T08:00:00Z'),day=86400000
function setup(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'sld-guide-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const env={HOME:base,USERPROFILE:base,SLD_HOME:path.join(base,'data')}
  const loc=pathsFor(base,'one',env),session=loc.dir
  const ask=(prompt,ui_locale='zh-CN',options={})=>hook({hook_event_name:'UserPromptSubmit',cwd:base,
    prompt,ui_locale,session_id:'one'},env,options).hookSpecificOutput?.additionalContext||''
  const open=()=>promptPanel(env,session,'storage',{locale:'zh-CN'})
  const select=(card,answer,extra={},now)=>choosePanel(env,session,{id:card.id,answer,...extra},{now})
  let i=0
  const pause=(event={},now=jan,present)=>guide(env,session,{point:'pause',work:true,delivered:true,project:'p',
    resultId:String(++i),locale:'zh-CN',...event},present,now)
  const mkdir=name=>{const p=path.join(base,name);fs.mkdirSync(p,{recursive:true});return p}
  const run=(...args)=>cli([...args,'--session=one'],env,base)
  return {base,env,loc,session,ask,open,select,pause,mkdir,run}
}
function configured(t){
  const x=setup(t)
  x.select(x.open(),'local')
  return x
}
test('entry is opt-in, enter is inert, synthetic skill opening does not take a turn',t=>{
  const {env,session,loc,ask}=configured(t)
  assert.match(ask('@sld'),/A　做设计\nB　做需求\nC　help/)
  const first=currentPanel(env,session)
  assert.equal(first.defaultChoice,null)
  assert.equal(first.single&&first.freeText,true)
  assert.equal(ask('@sld','zh-CN',{viaSkill:true}),'')
  assert.match(ask('  '),/你想做什么/)
  assert.equal(currentPanel(env,session).id,first.id)
  assert.match(ask('C'),/### 基础/)
  assert.equal(currentPanel(env,session),null)
  assert(!fs.existsSync(loc.file))
  assert.deepEqual(fs.readdirSync(env.SLD_HOME).sort(),['guide','portable','routing'])
})
test('entry choice A then B goes to design extension',t=>{
  const {ask,loc}=configured(t)
  ask('@sld')
  assert.match(ask('我选 A'),/怎么做设计/)
  assert.match(ask('B'),/延展已有成果.*source design/)
  assert.equal(JSON.parse(fs.readFileSync(loc.file)).route.operation,'update')
})
test('entry choice B then A goes to PRD with inquiry enabled and a stop condition',t=>{
  const {ask}=configured(t)
  ask('@sld')
  assert.match(ask('B'),/怎么做需求/)
  assert.match(ask('A'),/从零开始.*source prd.*Grill Me.*停止/)
})
test('English and resume do not accidentally start a new product',t=>{
  const {ask,loc}=configured(t)
  assert.match(ask('@sld','en-US'),/What would you like/)
  assert.match(ask('A','en'),/Resume from a checkpoint/)
  assert.match(ask('c','en'),/resume.*design.*需求变更.*不得新建/)
  assert(!fs.existsSync(loc.file))
})
test('free text and direct tasks bypass an unnecessary question',t=>{
  const {ask,session,env}=configured(t)
  ask('@sld')
  assert.match(ask('请帮我写一份需求文档'),/source prd/)
  assert.equal(currentPanel(env,session),null)
  assert.match(ask('@sld des 做一个全新的设置页面'),/source design/)
})
test('des and rev work, and legacy help remains addressable',t=>{
  const {ask}=configured(t)
  assert.match(ask('@sld des'),/怎么做设计/)
  assert.match(ask('@sld rev 03'),/03/)
  assert.equal(ask('@sld rev'),ask('@sld review'))
  assert.equal(commandTable('des'),commandTable('design'))
  assert.equal(commandTable('rev 03'),commandTable('review 03'))
  assert.match(ask('@sld help design upd'),/design upd/)
})
test('manual setup opens in both languages and does not write to a drive',t=>{
  const {env,mkdir,ask}=setup(t)
  const cloud=mkdir('OneDrive')
  assert.match(ask('SLD 配置同步'),/A　OneDrive(?!（推荐）)/)
  assert.match(ask('SLD configure sync','en'),/Where should SLD save/)
  assert.match(ask('cancel','en'),/Cancelled/)
  assert(!storageState(env).configured)
  assert.deepEqual(fs.readdirSync(cloud),[])
})
test('only detected native clients appear in order with skip always last',t=>{
  const {open,mkdir}=setup(t)
  const rows=()=>open().options.map(row=>row.key)
  assert.deepEqual(rows(),['other','local','skip'])
  mkdir('Dropbox')
  mkdir('OneDrive')
  assert.deepEqual(rows(),['onedrive','dropbox','other','local','skip'])
  mkdir('Library/Mobile Documents/com~apple~CloudDocs')
  assert.deepEqual(rows(),['icloud','onedrive','dropbox','other','local','skip'])
  assert.doesNotMatch(open().options[0].text,/推荐/)
})
test('choosing a native drive sets defaults and honors separate overrides later',t=>{
  const {open,select,mkdir,run,pause}=setup(t)
  mkdir('iCloudDrive')
  assert.equal(select(open(),'A').type,'icloud')
  for(const m of ['design','prd','general'])assert(run('sync','status').includes(m+' icloud'))
  assert.equal(pause(),null)
  const scoped=select(open(),'prd').card
  assert.equal(select(scoped,'local').type,'local')
  assert.match(run('sync','status'),/design icloud/)
  assert.match(run('sync','status'),/prd local/)
  assert.match(run('sync','status'),/general · 未设置主存储位置/)
})
test('a missing native drive is not silently replaced',t=>{
  const {open,select,mkdir,env}=setup(t)
  const drive=mkdir('OneDrive')
  const card=open()
  fs.rmdirSync(drive)
  assert.throws(()=>select(card,'A'),/云盘已变化/)
  assert(!storageState(env).configured)
})
test('multiple OneDrive accounts need a second explicit selection',t=>{
  const {open,select,mkdir,env,run}=setup(t)
  const a=mkdir('OneDrive - A'),b=mkdir('OneDrive - B')
  const card=select(open(),'A').card
  assert.equal(card.kind,'account')
  assert(!storageState(env).configured)
  assert.deepEqual(card.options.map(o=>o.text),[fs.realpathSync(a),fs.realpathSync(b)])
  assert.equal(select(card,'B').type,'onedrive')
  assert.deepEqual(fs.readdirSync(a),[])
  assert(run('sync','status').includes(fs.realpathSync(b)))
})
test('custom folders require an independent, absolute path confirmation',t=>{
  const {open,select,mkdir,env}=setup(t)
  assert.throws(()=>select(select(open(),'other').card,'folder',{folder:'relative'}),/完整目录/)
  assert(!storageState(env).configured)
  assert.equal(select(select(open(),'other').card,'folder',{folder:mkdir('private')}).type,'folder')
})
test('new panel, wrong session, blank, stale and replayed selections cannot opt in',t=>{
  const {open,select,session,env}=setup(t)
  const stale=open(),card=open()
  assert.throws(()=>select(stale,'B'))
  assert.throws(()=>choosePanel(env,session+'wrong',{id:card.id,answer:'B'}))
  assert.equal(select(card,'').action,'unselected')
  assert(!storageState(env).configured)
  select(card,'B')
  assert.throws(()=>select(card,'B'))
  const old=promptPanel(env,session,'start',{now:jan})
  assert.throws(()=>select(old,'A',{},jan+3600000))
})
test('changing storage in another session invalidates the current offer',t=>{
  const {open,select,env}=setup(t)
  const card=open()
  sync(env,['set','design','local'])
  assert.throws(()=>select(card,'skip'),/保存位置已变化/)
  const next=select(open(),'design').card
  assert.equal(select(next,'skip').action,'unchanged')
})
test('CLI selection reads stdin and returns a durable receipt',t=>{
  const {base,env,run}=setup(t)
  const p=JSON.parse(run('guide','storage'))
  const r=execFileSync(process.execPath,[script,'guide','choose','-','--session=one'],{
    env,cwd:base,input:JSON.stringify({id:p.id,answer:'C'})})
  assert.equal(JSON.parse(r).action,'deferred')
  assert(storageState(env).since)
  assert.equal(run('guide','show'),'null')
})
test('month-end clamping includes leap days without timezone drift',()=>{
  assert.deepEqual(deadlines(jan).map(ms=>new Date(ms).toISOString().slice(0,10)),['2028-02-07','2028-02-29','2028-04-30'])
  assert.equal(new Date(deadlines(Date.UTC(2027,0,31))[1]).getUTCDate(),28)
})
test('slot order is based on first skip, not on dismissals or late reminders',t=>{
  const {pause,env,select}=setup(t)
  const first=pause({point:'start'})
  assert.equal(select(first.card,'C',{},jan).action,'deferred')
  for(const time of deadlines(jan)){
    assert.equal(pause({},time-1),null)
    assert.equal(pause({point:'start'},time),null)
    assert.equal(pause({busy:true},time),null)
    const p=pause({},time)
    assert.equal(p.card.kind,'reminder')
    assert.equal(select(p.card,'later',{},time).action,'later')
    assert.equal(pause({},time+1000),null)
  }
  assert.equal(storageState(env).since,jan)
  assert.equal(pause({},jan+366*day),null)
})
test('long gap merges all elapsed slots and does not repeat',t=>{
  const {pause,env}=setup(t)
  deferStorage(env,jan)
  assert.equal(pause({},jan+130*day).card.kind,'reminder')
  assert.equal(pause({},jan+131*day),null)
})
test('switch and schedule coalesce once, permanent local stops both',t=>{
  const {pause,select,env}=setup(t)
  deferStorage(env,jan)
  const time=jan+7*day
  const r=pause({switchId:'a',changedDevice:true},time)
  assert.match(r.card.hint,/原设备/)
  assert.equal(pause({switchId:'a'},time),null)
  assert.equal(pause({},time),null)
  const s=pause({switchId:'b'},time)
  assert.equal(select(s.card,'local',{},time).type,'local')
  assert.equal(pause({switchId:'c'},jan+160*day),null)
})
test('later cloud opt-in goes back through the folder selector',t=>{
  const {env,pause,mkdir,select}=setup(t)
  deferStorage(env,jan)
  const time=jan+10*day
  const cloud=mkdir('OneDrive')
  const p=select(pause({},time).card,'choose',{},time)
  assert.equal(p.card.kind,'storage')
  assert.deepEqual(fs.readdirSync(cloud),[])
  assert.equal(select(p.card,'A',{},time).type,'onedrive')
  assert.equal(pause({},jan+100*day),null)
})
test('delivery failures, read-only and competing invitations consume nothing',t=>{
  const {pause,env}=setup(t)
  for(const x of [{busy:true},{invitation:true},{important:true},{readOnly:true},{delivered:false},{work:false}])assert.equal(pause(x),null)
  assert.equal(pause({},jan,()=>false),null)
  assert.equal(pause({},jan,()=>{throw Error('offline')}),null)
  assert(!storageState(env).offered)
  assert.equal(pause({resultId:'one'}).card.kind,'storage')
  assert.equal(pause({resultId:'one',stage:true}),null)
  assert.equal(pause({stage:true}).key,'review')
})
test('confirming a feature hides future hints in the same project',t=>{
  const {pause,env}=setup(t)
  deferStorage(env,jan)
  usedFeature(env,'p','review')
  assert.equal(pause({stage:true}),null)
  assert.equal(pause({stage:true,project:'another'}).key,'review')
})
test('only one contextual hint per result and no automatic archive action',t=>{
  const {pause,env}=setup(t)
  deferStorage(env,jan)
  assert.equal(pause({explicit:true,complete:true}),null)
  assert.equal(pause({resultId:'x',complete:true,stage:true,leaving:true}).key,'archive')
  assert.equal(pause({resultId:'x',stage:true}),null)
  assert.equal(pause({leaving:true,stage:true}).key,'handoff')
  assert.equal(pause({correction:true,stage:true}).key,'learn')
  assert.equal(pause({stage:true}).key,'review')
  assert.equal(pause({stage:true}),null)
  assert.equal(pause({confused:true}).key,'help')
  assert.deepEqual(fs.readdirSync(env.SLD_HOME).sort(),['guide','portable'])
})
test('native renderer receives single-choice payload once with no duplicate fallback',t=>{
  const {ask}=configured(t)
  const seen=[],presentGuide=p=>{seen.push(p);return true}
  assert.equal(ask('@sld','en',{presentGuide}),'')
  assert.equal(ask('B','en',{presentGuide}),'')
  assert.deepEqual(seen.map(p=>p.kind),['start','prd'])
  assert.match(ask('B','en'),/source prd/)
})
test('a free-form idea without a keyword remains inside the conversation',t=>{
  const {ask,loc}=configured(t)
  ask('@sld')
  assert.match(ask('一个给家人一起记账的小工具'),/用户刚才的描述/)
  assert(!fs.existsSync(loc.file))
})
test('cloud handoff tip is scoped to the selected workflow and never assumes arrival',t=>{
  const {env,mkdir,pause}=setup(t)
  mkdir('OneDrive')
  sync(env,['set','design','onedrive'])
  assert.doesNotMatch(pause({leaving:true,mode:'prd'}).text,/同步/)
  assert.match(pause({leaving:true,mode:'design',project:'q'}).text,/等另一台设备完成同步后/)
})
test('damaged optional state never blocks the next request',t=>{
  const {ask,env}=configured(t)
  ask('@sld')
  const dir=path.join(env.SLD_HOME,'guide')
  fs.writeFileSync(path.join(dir,fs.readdirSync(dir)[0]),'{')
  assert.match(ask('@sld design 画设置页面'),/source design/)
})
test('priority keeps a pending recommendation until the next delivered handoff',async t=>{
  const {service,urls}=await import('./resource-fixture.mjs')
  const {resourceSession}=await import('../plugins/sld/skills/sld/scripts/recommend.mjs')
  const {env,pause}=setup(t)
  const shown=[]
  const resources={project:'p',active:true,simulation:true,service:service(),now:()=>jan,present:x=>{shown.push(x);return true}}
  resourceSession(env,'p',resources.service).remember(urls.slice(0,2))
  deferStorage(env,jan)
  assert.equal(pause({resources,invitation:true}),null)
  assert.equal(pause({resources,resultId:'r',stage:true}).key,'review')
  assert.equal(pause({resources,resultId:'r'}),null)
  assert.equal(shown.length,0)
  assert.equal(pause({resources,point:'handoff',explicit:true}).action,'resources')
  assert.equal(shown.length,1)
  assert.equal(pause({resources,point:'archive',explicit:true}),null)
})
test('review help displays lowercase xx, while numeric commands retain the requested issue number',t=>{
  const {ask}=configured(t)
  for(const locale of ['zh-CN','en']){
    const main=ask('@sld help',locale)
    const row=main.split('\n').find(s=>s.includes('@SLD review'))
    assert.match(row,/@SLD review.*@rev.*#xx/)
    assert.doesNotMatch(main,/@sld (?:review|rev) #?\d+|问题 03|issue 03/)
    for(const cmd of ['help review xx','help rev xx','review xx','rev xx','rev xx --help','help review #21']){
      const output=ask('@sld '+cmd,locale)
      assert.ok(output.includes(row),cmd)
      assert.doesNotMatch(output,/scripts\/sld.mjs|@sld (?:review|rev) #?\d+/)
    }
  }
  assert.match(ask('@sld rev 17'),/17/)
  assert.match(ask('@sld review 26'),/26/)
})

test('first recovery distinguishes local, deferred and offline storage',t=>{
 for(const key of ['local','skip','other']){
  const {ask,run,select,env,session,mkdir}=setup(t)
  assert.match(run('res'),/断点保存在哪里/)
  assert.match(ask('@sld res'),/明文保存/)
  const result=select(currentPanel(env,session),key)
  if(key==='other'){
   const folder=mkdir('portable')
   select(result.card,'folder',{folder})
   fs.renameSync(folder,folder+'-offline')
   assert.match(run('res'),/检查同步/)
  }
  assert.equal(storageState(env).configured,key!=='skip')
  if(key==='skip'){assert.match(ask('@sld hf'),/断点保存在哪里/);continue}
  assert.doesNotMatch(ask('@sld hf'),/断点保存在哪里/)
  assert.doesNotMatch(run('res'),/断点保存在哪里/)
 }
})

test('res shows a synced project on the very turn a new user chooses the drive',t=>{
 const x=setup(t),other=setup(t),cloud=x.mkdir('iCloudDrive')
 other.run('sync','set','general','folder',cloud)
 const project={goal:'共同接力样本',done:'完成第一项',next:'- [ ] 确认同步',refs:'无',constraints:'仅演示'}
 const version=other.run('relay','standard',JSON.stringify(project)).match(/版本 ([a-f0-9]{64})/)[1]
 assert.match(x.ask('@sld res'),/iCloud Drive/)
 const listing=x.ask('A')
 assert.match(listing,/共同接力样本.*1/)
 assert.doesNotMatch(listing,new RegExp(version+'|确认同步'))
 assert.equal(currentPanel(x.env,x.session),null)
 assert.doesNotMatch(x.ask('@sld res'),/断点保存在哪里/)
})
test('first recovery continues only after the account or custom folder is confirmed',t=>{
 const x=setup(t)
 x.mkdir('OneDrive - A')
 const selected=x.mkdir('OneDrive - B')
 x.ask('@sld resume')
 assert.match(x.ask('OneDrive'),/OneDrive - B/)
 assert(!storageState(x.env).configured)
 assert.match(x.ask('B'),/已自动执行 resume/)
 assert(x.run('sync','status').includes(fs.realpathSync(selected)))
 const y=setup(t)
 y.ask('@sld res')
 assert.match(y.ask('other'),/完整路径/)
 assert.match(y.ask(y.mkdir('my folder')),/已自动执行 resume/)
})
test('manual skip leaves storage unset and does not resume',t=>{
 const x=setup(t)
 x.run('res')
 const id=currentPanel(x.env,x.session).id
 const out=execFileSync(process.execPath,[script,'guide','choose','-','--session=one'],{
   env:x.env,cwd:x.base,input:JSON.stringify({id,answer:'skip'})})
 assert.equal(JSON.parse(out).listing,undefined)
 assert.match(x.run('res'),/断点保存在哪里/)
 assert(!storageState(x.env).configured)
})
for(const cmd of ['hf','design 修改样式','prd 写需求'])test('storage response never starts a write for '+cmd,t=>{
 const x=setup(t)
 assert.match(x.ask('@sld '+cmd),/断点保存在哪里/)
 assert.match(x.ask('local'),/不将本次选择作为操作授权/)
 assert.doesNotMatch(x.ask('@sld '+cmd),/断点保存在哪里/)
 assert(!fs.existsSync(path.join(x.env.SLD_HOME,'portable','general')))
})

test('no implicit local storage, even with old skip markers and an active session',t=>{
 const x=setup(t)
 assert.match(x.run('sto'),/未设置/)
 assert.doesNotMatch(x.run('sto'),/· 本机/)
 deferStorage(x.env,jan)
 fs.mkdirSync(x.loc.dir,{recursive:true})
 fs.writeFileSync(x.loc.file,JSON.stringify({active:true,mode:'prd'}))
 for(const entry of ['@sld','@sld resume','@sld hf','@sld design','@sld prd','列出断点','接棒']){
   const r=x.ask(entry)
   assert.match(r,/断点保存在哪里/)
   assert.doesNotMatch(r,/子断点数|暂无断点/)
 }
 assert.match(x.ask('skip'),/暂停/)
 assert(!storageState(x.env).configured)
 assert.match(x.ask('@sld res'),/断点保存在哪里/)
})
test('a lost primary configuration reopens the question without resetting the session',t=>{
 const x=configured(t)
 for(let i=0;i<2;i++)assert.doesNotMatch(x.ask('@sld resume'),/断点保存在哪里/)
 fs.unlinkSync(path.join(x.env.SLD_HOME,'portable','defaults.json'))
 assert.match(x.ask('@sld resume'),/断点保存在哪里/)
 assert.match(x.ask('local'),/暂无断点/)
 assert.match(x.run('sto'),/本机/)
 assert.doesNotMatch(x.ask('@sld resume'),/断点保存在哪里/)
})
test('offline drive remains configured, reconnect is silent',t=>{
 const x=setup(t),cloud=x.mkdir('iCloudDrive')
 x.select(x.open(),'icloud')
 fs.renameSync(cloud,cloud+'.off')
 assert.match(x.ask('@sld res'),/暂不可用/)
 assert.match(x.run('sto'),/不可用/)
 fs.renameSync(cloud+'.off',cloud)
 assert.match(x.ask('@sld res'),/暂无断点/)
})
test('partial configuration asks only for the missing mode',t=>{
 const x=setup(t)
 x.run('sync','set','design','local')
 assert.match(x.ask('@sld prd'),/设置范围 prd/)
 x.ask('local')
 assert.match(x.run('sync','status'),/prd local/)
 assert.match(x.run('sync','status'),/design local/)
})
test('unconfigured entry asks before menu, no task or default on unrelated chat',t=>{
 const x=setup(t)
 assert.equal(x.ask('你好'),'')
 assert.match(x.ask('@sld help'),/断点保存在哪里/)
 assert.match(x.ask('@sld'),/断点保存在哪里/)
 assert.match(x.ask('local'),/你想做什么/)
 assert(!fs.existsSync(x.loc.file))
})
test('Codex bridge blocks cached results until a durable selection and notices deletion',t=>{
 const x=setup(t)
 const bridge=path.resolve(path.dirname(script),'../../../hooks/sld.mjs')
 const ask=prompt=>JSON.parse(execFileSync(process.execPath,[bridge],{cwd:x.base,
   env:{...x.env,SLD_NO_UPDATE_CHECK:'1'},input:JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:'one',ui_locale:'zh-CN',cwd:x.base,prompt})})).hookSpecificOutput.additionalContext
 const tag='[@SLD · SelfLearningDesign](plugin://sld@selflearning-design)'
 const settings=path.join(x.env.SLD_HOME,'portable','defaults.json')
 x.select(x.open(),'local')
 x.run('relay','standard',JSON.stringify({goal:'已有断点',done:'测试',next:'检查',refs:'无',constraints:'无'}))
 fs.unlinkSync(settings)
 assert.match(ask(tag+' resume'),/断点保存在哪里/)
 assert.match(ask('取消'),/已取消/)
 assert(!fs.existsSync(settings))
 assert.doesNotMatch(ask(tag+' resume'),/已有断点/)
 assert.match(ask('local'),/已有断点/)
 assert.match(ask(tag+' resume'),/已有断点/)
 fs.unlinkSync(settings)
 assert.match(ask(tag+' resume'),/断点保存在哪里/)
})
test('direct work commands cannot bypass the choice',t=>{
 const x=setup(t)
 for(const args of [['resume','index'],['route','prd'],['source','design'],['relay','standard','-'],['start','prd'],['checkpoint','x'],['project','list','general']]){
   assert.match(x.run(...args),/断点保存在哪里/)
   assert(!fs.existsSync(x.loc.file))
   assert(!storageState(x.env).configured)
 }
})
