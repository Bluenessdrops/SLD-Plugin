import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {fork,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {release} from './release-fixture.mjs'
import {hash,read,save} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {feedbackQuestion} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {guideCopy,asText,promptPanel,choosePanel,currentPanel,guide} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {commandTable} from '../plugins/sld/skills/sld/scripts/commands.mjs'
import {storageState,deferStorage} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {sessionCommand} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {hook,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'

function isolated(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sld-session-')))
  const env={HOME:root,USERPROFILE:root,SLD_HOME:path.join(root,'data'),SLD_NO_UPDATE_CHECK:'1'}
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}))
  return {env,root}
}
function updates(t){
  const {root}=isolated(t)
  const dir=path.join(root,'updates',hash(['codex','fixture','stable']))
  const state=path.join(dir,'state.json')
  const lock=path.join(dir,'lock')
  const file=path.join(root,'fake-install.json')
  save(file,release(1))
  const children=new Set()
  t.after(()=>{for(const child of children)child.kill('SIGKILL')})
  async function start(action){
    const child=fork(fileURLToPath(new URL('./release-interrupt.mjs',import.meta.url)),[root,action],{
      cwd:root,execArgv:[],timeout:15000})
    children.add(child)
    const done=once(child,'exit').then(([code,signal])=>{children.delete(child);return {code,signal}})
    const msg=await Promise.race([once(child,'message').then(([v])=>v),
      done.then(()=>{throw Error('Release fixture exited before sending a receipt')})])
    if(msg.paused)return {msg,kill:async()=>{child.kill('SIGKILL');await done}}
    assert.equal((await done).code,0)
    return msg
  }
  return {root,start,state,lock,file}
}
test('two processes respect live owners, dead owners and a busy device before activation',async t=>{
  const {start,lock,file}=updates(t)
  assert.equal((await start('upgrade-busy')).state,'queued')
  const active=await start('apply-before')
  assert.equal(active.msg.paused,'before')
  const owner=read(lock)
  assert.equal((await start('recover')).state,'busy')
  assert.equal((await start('apply')).state,'busy')
  assert.deepEqual(read(lock),owner)
  await active.kill()
  assert.equal((await start('recover-busy')).state,'deferred')
  assert.equal((await start('recover')).state,'recovered')
  assert.equal((await start('apply')).state,'idle')
  assert.equal(read(file).version,'0.7.1')
})
test('interrupted upgrade and interrupted rollback retain verified fallback and suppress the rolled-back build',async t=>{
  const {start,state,lock}=updates(t)
  const active=await start('upgrade-after')
  assert.equal(active.msg.paused,'after')
  await active.kill()
  assert.equal((await start('apply')).state,'busy')
  assert.equal((await start('recover-fail')).state,'recovery-unverified')
  assert.equal((await start('apply')).state,'recovery-unverified')
  assert.equal((await start('query')).offer,false)
  assert.equal((await start('recover')).state,'recovered')
  assert.equal(read(state).previous.version,'0.7.1')
  assert.equal(read(state).receipt.version,'0.7.2')
  assert.equal(read(state).receipt.at,undefined)
  const back=await start('rollback-after')
  assert.equal(back.msg.paused,'after')
  await back.kill()
  const after=await start('recover')
  assert.equal(after.version,'0.7.1')
  assert.equal(after.state,'recovered')
  assert.equal(read(state).receipt.rollback,true)
  assert.equal(read(state).blocked.version,'0.7.2')
  assert.equal(fs.existsSync(lock),false)
  assert.equal((await start('apply')).state,'idle')
})
test('truncated and structurally damaged state and foreign locks never authorize a switch',async t=>{
  const {start,lock,state,file}=updates(t)
  await start('upgrade-busy')
  const before=read(state)
  for(const raw of ['{','null','{}',JSON.stringify({...before,request:{...before.request,target:{}}}),
    JSON.stringify({...before,request:{...before.request,rollback:true}})]){
    fs.writeFileSync(state,raw)
    assert.equal((await start('apply')).state,'unverified')
    assert.equal(fs.readFileSync(state,'utf8'),raw)
    assert.equal(read(file).version,'0.7.1')
  }
  save(state,before)
  save(lock,{pid:2147483647,installation:'elsewhere',at:0})
  assert.equal((await start('recover')).state,'unverified')
  assert.equal(read(lock).installation,'elsewhere')
})
test('a fresh bridge process per message preserves choices across locales without taking consent',t=>{
  const {root,env}=isolated(t)
  const entry=fileURLToPath(new URL('../plugins/sld/hooks/sld.mjs',import.meta.url))
  const session_id='first'
  function ask(prompt,ui_locale='en-US',extra={}){
    const input=JSON.stringify({cwd:root,session_id,hook_event_name:'UserPromptSubmit',prompt,ui_locale,...extra})
    return JSON.parse(execFileSync(process.execPath,[entry],{input,env,cwd:root})).hookSpecificOutput?.additionalContext??''
  }
  assert.match(ask('@SLD'),/Where should SLD save/)
  assert.match(ask('cancel'),/Cancelled/)
  assert.equal(storageState(env).configured,false)
  assert.match(ask('@SLD','zh-CN'),/断点保存在哪里/)
  assert.match(ask('local'),/What would you like/)
  const stamp=storageState(env).stamp
  assert.match(ask('C'),/Full command/)
  assert.match(ask('@STO'),/Silent checks/)
  assert.match(ask('set 2，8'),/2 calendar month.*8 distinct/)
  assert.match(ask('@sto set 2,8','zh-CN'),/2 个自然月.*8 个不同项目/)
  assert.match(ask('@FB'),/OFF/)
  assert.match(ask('off'),/feedback off/)
  for(const invalid of ['name@off.example','\x60@off\x60','\x60\x60\x60js\n@off\n\x60\x60\x60'])
    assert.equal(ask(invalid),'')
  assert.equal(ask('@off','en',{native_mention:true}),'')
  assert.match(ask('@help'),/Full command/)
  assert.match(ask('@off'),/paused/)
  assert.equal(ask('@help'),'')
  assert.match(ask('@SLD','zh-CN'),/你想做什么/)
  assert.match(ask('取消','zh-CN'),/已取消/)
  assert.equal(storageState(env).stamp,stamp)
  assert.equal(fs.existsSync(path.join(env.SLD_HOME,'feedback')),false)
})
test('both help tables preserve all 16 command and alias pairs and panel text has unique accessible labels',()=>{
  const parse=locale=>{
    const text=commandTable('',locale)
    assert.equal(text.match(/^### /gm).length,5)
    const rows=text.split('\n').filter(x=>x.startsWith('| \x60@SLD')).map(x=>x.split('|').slice(1,3))
    assert.equal(rows.length,16)
    return rows
  }
  assert.deepEqual(parse('zh'),parse('en'))
  for(const kind of ['start','design','prd','storage','reminder','scope']){
    const zh=guideCopy(kind,'zh-CN',{}),en=guideCopy(kind,'en',{})
    assert.deepEqual(zh.options.map(o=>o.key),en.options.map(o=>o.key))
    for(const card of [zh,en]){
      assert.equal(card.defaultChoice,null)
      assert.equal(card.single,true)
      assert.equal(new Set(card.options.map(o=>o.text)).size,card.options.length)
      for(const o of card.options){
        assert.ok(o.text.trim()&&!o.selected)
        assert.ok(asText(card).includes(o.letter+'　'+o.text))
      }
    }
  }
  for(const lang of ['zh-CN','en']){
    const q=feedbackQuestion(lang)
    assert.equal(q.defaultIndex,0)
    assert.match(q.options[0],/Not now|暂不分享/)
    assert.match(q.options[1],/I agree|同意/)
    assert.match(q.title,/Cloudflare/)
    assert.match(q.title,/GitHub/)
    assert.match(q.details,/本次及以后|this and future/)
  }
  assert.equal(sessionCommand('off',{menu:'fb',on:true,at:0},false,300000).prompt,undefined)
})
test('a stale UI cannot acknowledge a different session and failed rendering consumes no event',t=>{
  const {env,root}=isolated(t)
  const shown=[]
  const emit=(session_id,prompt,presentGuide)=>hook({hook_event_name:'UserPromptSubmit',session_id,cwd:root,prompt,ui_locale:'en'},
    env,{presentGuide})
  const session=pathsFor(root,'first',env).dir
  emit('first','@SLD',()=>false)
  assert.equal(currentPanel(env,session),null)
  assert.deepEqual(emit('first','@SLD',card=>{shown.push(card);return true}),{})
  assert.equal(shown.length,1)
  const {id}=shown[0]
  assert.throws(()=>choosePanel(env,pathsFor(root,'next',env).dir,{id,answer:'local'}))
  const now=Date.now()
  const fresh=promptPanel(env,session,'storage',{now})
  assert.throws(()=>choosePanel(env,session,{id,answer:'local'},{now}))
  assert.throws(()=>choosePanel(env,session,{id:fresh.id,answer:'local'},{now:now+3600000}))
  assert.equal(storageState(env).configured,false)
})
test('calendar reminders coalesce across language and time-zone changes and stop after three slots',t=>{
  const {env}=isolated(t)
  const first=Date.parse('2028-01-31T23:15:00Z')
  deferStorage(env,first)
  const copy=process.env.TZ
  try{
    for(const [i,date] of ['2028-02-07','2028-02-29','2028-04-30'].entries()){
      process.env.TZ=['Pacific/Kiritimati','America/Los_Angeles','Asia/Shanghai'][i]
      const now=Date.parse(date+'T23:15:00Z')
      const base={delivered:true,work:true,point:'pause',project:'winter',locale:i%2?'en':'zh-CN'}
      const present=(extra,time=now)=>guide(env,'session'+i,{...base,...extra},()=>true,time)
      assert.equal(present({},now-1),null)
      assert.equal(present({important:true}),null)
      assert.equal(present({invitation:true}),null)
      const {card}=present({})
      assert.equal(card.kind,'reminder')
      assert.equal(choosePanel(env,'session'+i,{id:card.id,answer:'later'},{now}).action,'later')
      assert.equal(present({}),null)
    }
    assert.equal(guide(env,'last',{delivered:true,work:true,point:'pause',project:'winter'},()=>true,first+500*86400000),null)
  }finally{
    if(copy===undefined)delete process.env.TZ
    else process.env.TZ=copy
  }
})
