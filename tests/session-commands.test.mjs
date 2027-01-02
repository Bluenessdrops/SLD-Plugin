import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {localProfile} from './storage-fixture.mjs'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {sessionCommand,classify} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {external,saveAuthorLinks} from '../plugins/sld/skills/sld/scripts/resources.mjs'

test('session toggles, menus, native mentions and literal text',t=>{
  const env=localProfile(t),cwd=env.HOME
  const ask=(prompt,session_id='a',other={})=>hook({cwd,prompt,session_id,hook_event_name:'UserPromptSubmit',...other},env).hookSpecificOutput?.additionalContext
  assert.equal(ask('@help'),undefined)
  ask('@SLD')
  assert.match(ask('@help'),/Shortcut|精简指令/)
  assert.equal(ask('@help','b'),undefined)
  assert.equal(ask('@off','a',{native_mention:true}),undefined)
  assert.equal(ask('`@off`'),undefined)
  assert.equal(sessionCommand('a@off.com',{on:true}).off,undefined)
  assert.match(ask('@fb'),/OFF\non \/ off/)
  assert.match(ask('off'),/feedback off/)
  assert.match(ask('@sto'),/setup/)
  assert.equal(ask('check'),ask('@sto check'))
  assert.match(ask('@rev #1 #20'),/review 01 20/)
  assert.match(ask('@learn #7 #8'),/learn 07 08/)
  assert.match(ask('@off'),/已关闭/)
  assert.equal(ask('设计一个登录页'),undefined)
  assert.equal(ask('@help'),undefined)
  ask('@SLD')
  assert.match(ask('show project memory'),/只读/)
  assert.equal(classify('@SLD prototype').mode,'prd')
  assert.equal(sessionCommand('保存断点',{on:true}).prompt,'@SLD handoff')
})
test('numbered memory needs no prior listing, never takes over, and resume selects latest',t=>{
  const env=localProfile(t),cwd=env.HOME,run=(...args)=>cli(args,env,cwd)
  const head=run('relay','standard',JSON.stringify({goal:'New',done:'one',next:'two',constraints:'none',refs:'doc'})).match(/版本 ([a-f0-9]{64})/)[1]
  const m=JSON.parse(run('mem','01'))
  assert.equal(m.command,'resume '+head)
  assert.equal(m.versions[0].remaining,'two')
  assert.match(run('memory'),/未定位/)
  assert.equal(JSON.parse(run('memory','latest')).command,m.command)
  assert.equal(run('list','res'),run('resume','index'))
})
test('library follows primary storage, deduplicates and refuses offline fallback',t=>{
  const env=localProfile(t),drive=fs.realpathSync(env.HOME)+'/drive'
  fs.mkdirSync(drive)
  cli(['sync','set','general','folder',drive],env,env.HOME)
  const input={urls:['https://github.com/Example/repo','https://github.com/example/repo/']}
  assert.equal(external(env,'save',input).length,1)
  assert(external(env,'save',input)[0].existing)
  assert(fs.existsSync(path.join(drive,'SLD/external-skills/library.json')))
  fs.renameSync(drive,drive+'-offline')
  assert.throws(()=>external(env,'save',input))
  assert(!fs.existsSync(path.join(env.SLD_HOME,'external-skills')))
})
test('only authenticated owner writes exact links to private author namespace',()=>{
  let owner=false
  const files=new Map(),urls=['https://github.com/example/public']
  const api=(key,data)=>{
    if(key==='user')return {id:owner?38276497:1,login:'Bluenessdrops'}
    if(!key.includes('/contents/'))return {id:1507096274,owner:{id:38276497},visibility:'private',private:true,full_name:'Bluenessdrops/SelfLearningDesign-Feedback'}
    assert.match(key,/\/author\/resources\/[a-f0-9]{64}.json$/)
    if(data)files.set(key,{type:'file',encoding:'base64',content:data.content})
    return files.get(key)
  }
  assert.throws(()=>saveAuthorLinks(urls,api))
  assert.equal(files.size,0)
  owner=true
  assert(!saveAuthorLinks(urls,api)[0].existing)
  assert(saveAuthorLinks(urls,api)[0].existing)
  assert.equal(files.size,1)
})
