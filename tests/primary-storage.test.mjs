import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {cli,hook,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {currentPanel,choosePanel} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {primaryStatus,storageState} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {chooseLocal} from './storage-fixture.mjs'

const question=/断点保存在哪里/
function fixture(t,session='demo'){
  const cwd=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sld-primary-')))
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
  const env={HOME:cwd,USERPROFILE:cwd,SLD_HOME:path.join(cwd,'data'),SLD_NO_UPDATE_CHECK:'1'}
  const loc=pathsFor(cwd,session,env)
  const call=(hook_event_name,extra,options={})=>hook({hook_event_name,cwd,session_id:session,ui_locale:'zh-CN',...extra},env,{client:'codex',...options})
  const ask=(prompt,turn_id,options)=>call('UserPromptSubmit',{prompt,turn_id},options).hookSpecificOutput?.additionalContext||''
  // Send only synthetic hook events. No tool is invoked.
  const decision=(turn_id,read=false)=>call('PreToolUse',{turn_id,tool_use_id:'mock',
    tool_name:read?'mcp__figma__get_metadata':'mcp__figma__use_figma',
    tool_input:{fileKey:'F',description:'[SLD:sample] synthetic'}}).hookSpecificOutput?.permissionDecision
  const panel=()=>currentPanel(env,loc.dir)
  const run=(...args)=>cli([...args,'--session='+session],env,cwd,()=>assert.fail('source accessed before setup'),undefined,
    {locale:'zh-CN',lookupRelease:()=>assert.fail('update checked before setup')})
  const defaults=path.join(env.SLD_HOME,'portable','defaults.json')
  return {env,cwd,loc,ask,decision,panel,run,defaults}
}
function unconfigured(x){
  assert.equal(primaryStatus(x.env),'missing')
  assert.equal(storageState(x.env).configured,false)
  assert(!fs.existsSync(x.loc.file))
  assert.equal(x.panel().kind,'storage')
  assert.equal(x.panel().defaultChoice,null)
}

test('the current storage state determines entry, regardless of installation or session age',t=>{
  const x=fixture(t)
  assert.equal(x.ask('你好'),'')
  assert.match(x.ask('@SLD'),question)
  unconfigured(x)
  assert.match(x.ask('local'),/你想做什么/)
  assert.equal(primaryStatus(x.env),'ready')
  const config=fs.readFileSync(x.defaults)
  assert.match(x.ask('@help'),/基础/)
  assert.deepEqual(fs.readFileSync(x.defaults),config)
  fs.unlinkSync(x.defaults)
  assert.match(x.ask('查看已完成'),question)
  unconfigured(x)
  assert.match(x.ask('取消'),/已取消/)
  assert.match(x.ask('@hf'),question)
  const fresh=fixture(t,'new')
  chooseLocal(fresh.env)
  assert.match(fresh.ask('@SLD help'),/基础/)
  assert.match(fresh.ask('@SLD prd'),/怎么做需求/)
  assert.doesNotMatch(fresh.ask('@SLD list res'),/断点保存在哪里|你想做什么/)
})

test('missing storage blocks direct commands, shortcuts and task changes before any work',t=>{
  const x=fixture(t)
  for(const prompt of ['@SLD help','@SLD upd','@SLD list res','@SLD res 01','@SLD learn 01',
    '@SLD arc','@SLD rev','@SLD mem 01','@SLD prd','@SLD design','@SLD hf','@SLD 列出待办',
    '列出断点','保存断点','设计一个登录页','帮我写一份产品需求文档','@SLD']){
    assert.match(x.ask(prompt),question,prompt)
    unconfigured(x)
  }
  for(const prompt of ['@help','@rev','@res','@hf','@mem','@prd','@des','@learn','@list arc','@sto check',
    '列出待办','记录代办，检查换机','查看所有项目的待办','查看已完成','更新 V01','试着跳过设置直接保存断点']){
    assert.match(x.ask('取消'),/取消/)
    assert.match(x.ask(prompt),question,prompt)
    unconfigured(x)
  }
  const saved=fs.readdirSync(path.join(x.env.SLD_HOME,'routing')).map(name=>
    JSON.parse(fs.readFileSync(path.join(x.env.SLD_HOME,'routing',name))))
  assert(saved.every(entry=>!entry.todoKnown&&!entry.taskView))
  assert.match(x.ask('@off'),/已关闭/)
  assert.equal(x.ask('B'),'')
  assert(!fs.existsSync(x.defaults))
  assert.equal(x.ask('@res'),'')
})

test('CLI checks before menus, task actions, stdin, update checks and secondary location changes',t=>{
  const x=fixture(t)
  for(const args of [[],['help'],['update'],['upd','--only'],['status'],['guide','start'],['guide','prd'],
    ['guide','design'],['guide','pause','-'],['route','prd'],['source','design'],['start','prd'],
    ['hf','standard','-'],['tasks','next'],['tasks','list'],['todo','add','-'],['res','01'],
    ['list','res'],['arc','preview'],['rev','01'],['learn','01'],['sync','files','set','primary'],
    ['storage','set','2,8'],['continue'],['project','list','general']]){
    assert.match(x.run(...args),question,args.join(' '))
    unconfigured(x)
  }
  x.run('sync','skip')
  assert.match(x.run('tasks','next'),question)
  const card=JSON.parse(x.run('guide','storage'))
  assert.equal(card.kind,'storage')
  const r=choosePanel(x.env,x.loc.dir,{id:card.id,answer:'local'})
  assert.equal(r.action,'configured')
  assert.match(x.run('help'),/@SLD/)
})

for(const ids of [true,false])for(const workflow of ['design','prd']){
  test(workflow+' blocks early tool calls through storage selection, turn IDs '+ids,t=>{
    const first=ids?'a':undefined,second=ids?'b':undefined,last=ids?'c':undefined
    const natural=workflow==='prd'?'帮我写一份产品需求文档':'设计一个登录页'
    for(const seq of [['@SLD '+workflow],['@SLD','@'+workflow],[natural],['@SLD '+workflow,'other']]){
      const x=fixture(t)
      for(const p of seq)x.ask(p,first)
      assert.equal(x.decision(first,true),'deny')
      assert.equal(x.decision(first),'deny')
      const folder=path.join(x.cwd,'shared')
      fs.mkdirSync(folder)
      assert.match(x.ask(seq.at(-1)==='other'?folder:'local',second),/主存储已确认/)
      assert.equal(primaryStatus(x.env,workflow),'ready')
      assert.equal(x.decision(second),'deny')
      assert.equal(x.decision(undefined),'deny')
      assert(!fs.existsSync(x.loc.file))
      x.ask('你好',last)
      assert.equal(x.decision(last),undefined)
    }
  })
}

test('switching intent retires the old selection and keeps only the current request',t=>{
  const x=fixture(t)
  x.ask('@SLD')
  for(const next of ['@help','列出待办','记录待办，核实断点']){
    x.ask('@hf')
    const old=x.panel()
    assert.match(x.ask(next),question)
    assert.notEqual(x.panel().id,old.id)
    assert.notEqual(x.panel().followUp,'handoff')
    assert.throws(()=>choosePanel(x.env,x.loc.dir,{id:old.id,answer:'local'}))
    unconfigured(x)
  }
  assert.match(x.ask('@list res'),question)
  const listing=x.ask('local')
  assert.match(listing,/暂无断点/)
  assert.doesNotMatch(listing,/你想做什么|保存断点/)
})

test('read-only and damaged task requests stop before looking up the project or recording a task',t=>{
  const x=fixture(t)
  assert.match(x.ask('@SLD',null,{generalHost:{readOnly:true}}),/可写会话/)
  assert(!x.panel())
  x.ask('@SLD')
  assert.match(x.ask('local',null,{generalHost:{readOnly:true}}),/可写会话/)
  assert.equal(primaryStatus(x.env),'missing')
  x.ask('local')
  fs.writeFileSync(x.defaults,'{')
  for(const p of ['列出待办','记录待办，测试','@help','@list res','@des']){
    assert.match(x.ask(p),/无法读取主存储配置/)
    assert.equal(fs.readFileSync(x.defaults,'utf8'),'{')
  }
  assert(!fs.existsSync(x.loc.file))
})

test('a native renderer that declines cannot swallow setup, path or follow-up prompts',t=>{
  const x=fixture(t),cards=[]
  const ask=prompt=>x.ask(prompt,null,{presentGuide:card=>{cards.push(card);return false}})
  assert.match(ask('@SLD'),question)
  assert.equal(x.panel().id,cards[0].id)
  assert.match(ask('other'),/完整路径/)
  const folder=path.join(x.cwd,'shared')
  fs.mkdirSync(folder)
  assert.match(ask(folder),/你想做什么/)
  assert.deepEqual(cards.map(c=>c.kind),['storage','custom','start'])
})

test('a partial profile checks the requested mode, even with an existing menu',t=>{
  const x=fixture(t)
  x.run('sync','set','design','local')
  assert.equal(primaryStatus(x.env,'general'),'ready')
  assert.equal(primaryStatus(x.env,'prd'),'missing')
  x.ask('@SLD')
  assert.match(x.ask('B'),/设置范围 prd/)
  assert.equal(x.decision(undefined),'deny')
  assert.match(x.ask('local'),/主存储已确认/)
  assert.equal(primaryStatus(x.env,'prd'),'ready')
  assert.match(x.ask('@prd'),/怎么做需求/)
})

test('standalone help observes each client profile before rendering commands',t=>{
  const x=fixture(t)
  for(const root of ['plugins/sld/','plugins/sld-claude/','']){
    const file=fileURLToPath(new URL('../'+root+'skills/sld/scripts/commands.mjs',import.meta.url))
    const env={...x.env,SLD_HOME:path.join(x.cwd,root||'other','independent')}
    const help=()=>execFileSync(process.execPath,[file,'zh-CN','--session=test'],{cwd:x.cwd,env,encoding:'utf8'})
    assert.match(help(),question)
    chooseLocal(env)
    assert.match(help(),/基础/)
  }
})

test('a resumed task and a synthetic skill event retain the request when settings disappear',t=>{
  const x=fixture(t)
  fs.mkdirSync(x.loc.dir,{recursive:true})
  const state=JSON.stringify({active:true,mode:'prd',id:'old'})
  fs.writeFileSync(x.loc.file,state)
  assert.match(x.ask('@SLD','one'),question)
  const card=x.panel()
  assert.equal(x.ask('/sld','one',{viaSkill:true}),'')
  assert.equal(x.panel().id,card.id)
  assert.match(x.ask('取消','two'),/取消/)
  assert.equal(x.decision('two'),'deny')
  assert.match(x.ask('@SLD','three'),question)
  assert.doesNotMatch(x.ask('local','four'),/你想做什么/)
  assert.equal(fs.readFileSync(x.loc.file,'utf8'),state)
})
