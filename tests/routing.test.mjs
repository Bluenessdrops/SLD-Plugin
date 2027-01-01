import {chooseLocal} from './storage-fixture.mjs'
import {verifiedHost} from './production-fixture.mjs'
import {approve,initial,revision,propose,seen} from './prd-fixture.mjs'
import {baseline} from './ui-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {classify,selected,pluginCheck} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {checkUpdate} from '../plugins/sld/skills/sld/scripts/update.mjs'
import {profile,selectSource,planFor,describe} from '../plugins/sld/skills/sld/scripts/source.mjs'

const id='a'.repeat(40),pin='--pin=prd:'+id
function fixture(t,manifest){
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'sld-prd-'))
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
  const env={SLD_HOME:path.join(cwd,'home')}
  chooseLocal(env)
  const root=path.join(cwd,'prd')
  fs.mkdirSync(root)
  const write=(name,body)=>fs.writeFileSync(path.join(root,name),body)
  write('SKILL.md','Independent entry')
  write('new.md','## One\nfirst\n## Two\nsecond')
  write('check.md','verification')
  if(manifest)write('sld-plan.json',JSON.stringify(manifest))
  write('.plan.json',JSON.stringify(planFor(root,{prd:true,repository:'example/prd'})))
  const calls=[]
  const run=(...args)=>cli([...args,'--session=test'],env,cwd,(_,version,mode)=>{
    calls.push([mode,version])
    assert.equal(mode,'prd')
    return {root,id,prd:true}
  },undefined,verifiedHost())
  const event=(hook_event_name,extra={},options)=>hook({hook_event_name,session_id:'test',cwd,turn_id:'t1',...extra},env,options)
  const prompt=text=>event('UserPromptSubmit',{prompt:text}).hookSpecificOutput?.additionalContext
  const ack=msg=>run('read',msg.match(/read ([a-f0-9]{10})/)[1])
  const draft={tool_name:'mcp__figma__use_figma',tool_input:{fileKey:'X',description:'[SLD:prd] annotate',code:"await figma.getNodeByIdAsync('1:1')"},tool_use_id:'w'}
  const denied=(tool=draft)=>event('PreToolUse',tool).hookSpecificOutput?.permissionDecision==='deny'
  return {cwd,env,root,run,calls,event,prompt,ack,draft,denied}
}

test('select the requested output, excluding negated outputs and respecting explicit modes',()=>{
  for(const [mode,cases] of Object.entries({
    prd:['画图文连线需求板','补埋点','从设计稿反推需求','用 Figma 改原型图的配色','优化需求板的 UI 配色',
      '给这个 UI 写 PRD','不要出UI，做原型','create a PRD from a mockup','review the wireframe'],
    design:['根据这个原型出一版正式 UI','按已确认的需求画设计稿','根据 PRD 直接出 UI，不用重新整理需求','根据PRD做设计',
      '别画原型，做正式UI','生成图标素材','create UI based on this PRD','turn this prototype into a UI mockup'],
    ask:['帮我画个登录页','看看 Figma']
  }))for(const text of cases)assert.equal(classify('/sld '+text).mode,mode,text)
  for(const alias of ['/sld','$sld:sld','@sld','/sld:sld','请用 SLD','Use SLD']){
    assert.deepEqual(classify(alias+' prd 做正式 UI'),{mode:'prd',forced:true})
    assert.deepEqual(classify(alias+' design 原型'),{mode:'design',forced:true})
  }
  assert.deepEqual(classify('/sld 先画原型，再做正式UI'),{mode:'prd',next:'design'})
  assert.deepEqual(classify('继续改配色','prd'),{mode:'prd',inherited:true})
})

test('two anonymous defaults, legacy PRD settings cannot override public rules and pins cannot cross',t=>{
  const {env}=fixture(t)
  const p=profile(env,'prd'),d=profile(env)
  assert.match(p.repository,/PRD-VisualizedSkills-Public$/)
  assert.notEqual(p.repository,d.repository)
  assert.match(describe(selectSource(env,p,undefined,()=>({id}))),/PRD 公开库.*--pin=prd:/s)
  fs.writeFileSync(path.join(env.SLD_HOME,'profile.json'),'{}')
  assert.deepEqual(profile(env,'prd'),p)
  fs.writeFileSync(path.join(env.SLD_HOME,'prd.json'),'{"repository":"example/team"}')
  assert.deepEqual(profile(env,'prd'),p)
  assert.deepEqual(profile(env),d)
  for(const locked of [id,'public:'+id,'prd:bad'])assert.throws(()=>selectSource(env,p,locked),/PRD/)
  assert.throws(()=>selectSource(env,d,'prd:'+id),/无效版本/)
  assert.throws(()=>cli(['configure','prd','example/new'],env),/已有配置/)
  assert.throws(()=>cli(['configure','prd','https://example.com/a/b'],env),/OWNER/)
})

test('plain language requests activate without a command and follow the output, not the reference',t=>{
  const {prompt,calls}=fixture(t)
  const cases={
    prd:['按照设计稿更新原型图','从这版 UI 反推需求文档','原型图按最新 UI 改一下',
      '帮我把登录需求整理一下','补充登录失败的埋点','把设计图改成线框图',
      '修改原型图中的图标','只改原型，不要改 UI 设计稿','Update the prototype from the approved UI',
      '根据设计稿完善原型，更新后请告诉我','Write a PRD based on these mockups'],
    design:['按照原型更新设计稿','根据现有的需求做一版正式 UI','把这个原型转成设计稿',
      '设计稿参考这个原型图更新一下','帮我先做三张设计图出来','帮我检查这版视觉稿',
      '按原型图更新 UI，原型别动','Use the wireframe to update the UI','Create a mockup from this PRD']
  }
  for(const [mode,items] of Object.entries(cases))for(const item of items){
    assert.match(prompt(item),new RegExp('source '+mode),item)
  }
  assert.match(prompt('先把这些需求写成原型，再给我出正式 UI'),/prd 模式.*后续阶段 design/)
  assert.match(prompt('先更新设计稿，再反推修改原型图'),/design 模式.*后续阶段 prd/)
  assert.deepEqual(calls,[])
})

test('chat, code, status questions, opt-outs, URL names and commands used as examples stay outside SLD',t=>{
  const {prompt,denied,env}=fixture(t)
  for(const text of ['你好','解释一下 UI 和原型有什么区别','设计一个数据库表','这份设计稿更新了吗？',
    '按照设计稿写一个 React 组件','帮我按原型图实现前端代码','帮我写个程序处理需求文档',
    '帮我分析市场需求','不用 SLD，帮我画一份原型','帮我看看 https://example.org/ui/prototype',
    '我已经修改了原型图','把这个 UI 做成可运行网页','页面打不开了，帮我排查原因',
    '翻译这份需求文档','Explain UI design','Implement the UI based on this wireframe',
    'diff these files','Do not use SLD to create a prototype','How do I write a PRD?']){
    assert.equal(prompt(text),undefined,text)
    assert(!denied(),text)
  }
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
})

test('a choice is scoped to one session and necessary before fetching sources or starting work',t=>{
  const {prompt,run,calls,denied,event}=fixture(t)
  assert.equal(prompt('1'),undefined)
  assert.match(prompt('帮我画个登录页'),/1\. 需求与原型.*2\. 正式 UI 设计/)
  assert(denied())
  assert.throws(()=>run('source'),/判断/)
  assert.throws(()=>run('start','prd','P','X',pin),/分流/)
  assert.deepEqual(calls,[])
  assert.deepEqual(event('UserPromptSubmit',{session_id:'other',prompt:'2'}),{})
  assert.match(prompt('选第一个'),/source prd/)
  assert.equal(prompt('2'),undefined)
  assert.match(run('route'),/source prd/)
  assert.match(prompt('Create a login screen'),/问用户/)
  assert.match(prompt('正式 UI 设计'),/source design/)
  assert.match(prompt('根据原型画一张首页'),/问用户/)
  assert.match(prompt('2'),/source design/)
  assert.match(prompt('原型和设计稿都要'),/先做哪一份/)
  assert.match(prompt('原型'),/prd 模式.*后续阶段 design/)
  assert.match(prompt('帮我画个登录页'),/问用户/)
  assert.match(prompt('两个都要'),/先做哪一份/)
  assert.match(prompt('2. 正式 UI 设计'),/design 模式.*后续阶段 prd/)
  assert.match(prompt('给我做一个注册页'),/问用户/)
  assert.match(prompt('1. 需求与原型'),/source prd/)
})

test('clarification retains read-only requests and active scope, and cannot grant writes',t=>{
  const {prompt,run,ack,denied}=fixture(t)
  assert.match(prompt('看下这个登录页，只分析'),/问用户/)
  assert.match(prompt('1'),/source prd/)
  ack(run('start','prd','P','X',pin))
  assert.match(run('status'),/只读/)
  run('continue','user explicitly asked to resume')
  run('plan','input','scope','checks')
  assert.match(prompt('继续调整这版的间距'),/prd/i)
  assert.match(prompt('帮我画一个设置页'),/问用户/)
  assert(denied())
  assert.match(prompt('需求与原型'),/prd/i)
  assert.match(run('status'),/input.*scope.*checks/)
  assert.match(prompt('根据原型出一版正式 UI'),/切换/)
  assert(denied())
})

test('bare and client-prefixed commands separate plugin checks from existing work',()=>{
  for(const prefix of ['','@sld ','$sld:sld ','/sld ','/sld:sld ','Use SLD ','请用 SLD ','[@SLD · SelfLearningDesign](plugin://sld@selflearning-design) ']){
    for(const cmd of ['upd','UPDATE']){
      const input=prefix+cmd
      assert(selected(input),input)
      assert.deepEqual(classify(input,'design'),{action:'check-update'},input)
      for(const [mode,source] of [['prd','UI'],['design','PRD']]){
        const prompt=prefix+mode+' '+cmd+' from '+source
        assert(selected(prompt),prompt)
        assert.deepEqual(classify(prompt),{mode,forced:true,operation:'update'},prompt)
        assert.deepEqual(classify(prefix+mode),{mode,forced:true})
      }
    }
  }
  assert(pluginCheck('Use SLD update\nActivate the sld skill and follow the selected workflow.'))
  for(const input of ['update this page','@sld update this page','please update','updates','@sld upd later',
    'how to use @sld upd','@sld prd upd','design upd','we use SLD update','please check for an update']){
    assert(!pluginCheck(input),input)
  }
  assert(!selected('update this page'))
  assert(!selected('design updateable cards'))
  assert.equal(classify('@sld prd updated copy').operation,undefined)
  assert.equal(classify('@sld prd upd 依据设计稿反推修改原型图').mode,'prd')
  assert.equal(classify('@sld design upd 根据原型调整界面').mode,'design')
})

test('plugin checks never start a task or disturb an active edit, wait or read-only state',t=>{
  const {run,prompt,ack,calls,env}=fixture(t)
  assert.match(prompt('upd'),/scripts\/sld.mjs upd/)
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
  assert.match(prompt('@sld prd upd from UI'),/现有原型/)
  ack(run('start','prd','P','X',pin))
  run('plan','input','scope','checks')
  run('wait','user')
  prompt('只做分析')
  const before=run('status')
  assert.match(before,/只读/)
  assert.match(before,/等待 user/)
  const state=before.split('\n').at(-1)
  const saved=fs.readFileSync(state,'utf8')
  const prior=calls.slice()
  for(const cmd of ['update','@sld upd','UPD']){
    assert.match(prompt(cmd),/检查插件/)
    assert.equal(run('status'),before)
    assert.equal(fs.readFileSync(state,'utf8'),saved)
    assert.deepEqual(calls,prior)
  }
  assert.match(prompt('design upd'),/切换.*现有设计稿/)
})

test('plugin checks read a pinned manifest and never execute an update',()=>{
  const head='f'.repeat(40)
  const remote=version=>(bin,args)=>{
    if(bin==='git'){
      assert(args.includes('ls-remote'))
      assert.equal(args.at(-1),'refs/heads/main')
      return head+'\trefs/heads/main'
    }
    assert.equal(bin,'curl')
    assert.equal(args.at(-1),'https://raw.githubusercontent.com/Bluenessdrops/SLD-Plugin/'+head+'/plugins/sld/plugin.json')
    return JSON.stringify({name:'sld',version})
  }
  assert.match(checkUpdate('0.9.2',remote('0.14.0')),/有新版本/)
  assert.match(checkUpdate('0.14.0',remote('0.14.0')),/版本号一致/)
  assert.match(checkUpdate('1.0.0',remote('0.14.0')),/本地版本较高/)
  assert.match(checkUpdate(null,remote('0.14.0')),/未核实/)
  assert.throws(()=>checkUpdate('0.14.0',remote('invalid')),/清单/)
  assert.throws(()=>checkUpdate('0.14.0',()=>''),/提交/)
  const privateRemote=(bin,args)=>{
    if(bin==='curl')throw Error('404')
    if(args.includes('ls-remote'))return head+'\trefs/heads/main'
    if(args.includes('show'))return JSON.stringify({name:'sld',version:'0.17.1'})
    return ''
  }
  assert.match(checkUpdate('0.17.0',privateRemote),/GitHub 0\.17\.1[\s\S]*有新版本/)
})

test('ambiguous and forced prompts guard both libraries before any fetch',t=>{
  const {run,prompt,calls,event}=fixture(t)
  assert.match(prompt('/sld 帮我画个登录页'),/问用户/)
  assert.throws(()=>run('source'),/判断/)
  assert.throws(()=>run('start','extend','P','X'),/分流/)
  assert.match(prompt('/sld prd 参考已有 UI'),/指定 prd/)
  event('UserPromptSubmit',{prompt:'/sld'},{viaSkill:true})
  assert.match(run('route'),/指定 prd/)
  assert.throws(()=>run('route','design'),/用户已指定/)
  assert.throws(()=>run('source','design'),/分流/)
  assert.throws(()=>run('start','prd','P','X'),/--pin/)
  assert.deepEqual(calls,[])
  assert.match(run('source'),/--pin=prd:/)
  assert.deepEqual(calls,[['prd',undefined]])
})

test('PRD boards read only their pack, require correct marks and verify the same version',t=>{
  const {cwd,env,run,prompt,calls,ack,denied,draft,event}=fixture(t,{packs:{board:['new.md'],review:['check.md'],ui:['no-ui.md']}})
  prompt('/sld 先做原型再做正式UI')
  const initial=run('start','prd','P','X',pin)
  assert.match(initial,/Independent entry.*second/s)
  assert.doesNotMatch(initial,/设计档案|verification/)
  assert(denied())
  assert.throws(()=>run('plan','a','b','c'),/读完/)
  ack(initial)
  assert(denied())
  run('plan','a','b','c')
  assert(denied())
  run('targets','1:1')
  approve(run)
  baseline(run,env,{cwd,session_id:'test'},'X')
  assert.throws(()=>run('add','component'),/PRD/)
  assert.throws(()=>run('add','doc','../bad.md'),/路径/)
  assert.throws(()=>run('add','doc','new.md','99'),/章节/)
  assert(denied({...draft,tool_input:{...draft.tool_input,fileKey:'wrong'}}))
  assert(denied({...draft,tool_input:{...draft.tool_input,description:'[SLD:draft]'}}))
  assert(!denied())
  event('PostToolUse',{...draft,tool_response:'ok'})
  assert.deepEqual(event('Stop'),{})
  assert.throws(()=>run('sample','x'),/PRD/)
  assert.throws(()=>run('finish','通过','ok'),/review/)
  const review=run('add','review')
  assert.match(review,/verification/)
  ack(review)
  for(const [type,name] of [['structure','get_metadata'],['render','get_screenshot']]){
    assert.throws(()=>run('evidence',type,'not seen'),/回执/)
    const tool={tool_name:'figma_'+name,tool_input:{fileKey:'X'},tool_use_id:type}
    event('PreToolUse',tool)
    event('PostToolUse',{...tool,tool_response:type==='render'?{content:[{type:'image',data:'mock'}]}:'ok'})
    run('evidence',type,'通过','inspected')
  }
  assert.throws(()=>run('finish','通过','ok'),/round check/)
  run('round','check',seen())
  assert.match(run('finish','通过','ok'),/记录为通过/)
  assert.match(run('route'),/source design/)
  assert.deepEqual(calls,[['prd','prd:'+id]])
})

test('documents accept future chapters from the PRD repository and need no screenshot',t=>{
  const {run,prompt,ack,denied}=fixture(t)
  prompt('/sld 写需求文档')
  ack(run('start','prd','P','local','document',pin))
  const msg=run('add','doc','new.md','2')
  assert.doesNotMatch(msg,/first/)
  assert.match(msg,/second/)
  ack(msg)
  run('plan','requirements','scope','checks')
  assert(denied({tool_name:'image_gen'}))
  run('change','updated')
  ack(run('add','review','check.md'))
  run('evidence','structure','通过','read')
  run('change','updated again')
  assert.throws(()=>run('finish','通过','old'),/review|尚缺/)
  assert.doesNotMatch(run('add','review','check.md'),/【尾码】/)
  assert.throws(()=>run('finish','通过','old'),/structure/)
  run('evidence','structure','通过','read again')
  run('finish','通过','ok')
  assert.match(prompt('继续调整配色'),/沿用 prd/)
})

test('switching blocks stale writes and requires a new task before source selection',t=>{
  const {prompt,run,ack,denied}=fixture(t)
  prompt('/sld 需求板')
  ack(run('start','prd','P','X',pin))
  run('plan','input','scope','checks')
  assert.match(prompt('这个配色再调一下'),/PRD/)
  assert.match(prompt('/sld design 做正式UI'),/切换/)
  assert(denied())
  assert.throws(()=>run('source','design'),/上一模式/)
  run('cancel','user switched')
  assert.match(run('route'),/source design/)
  assert.throws(()=>run('start','prd','P','X',pin),/分流/)
})

test('continue preserves next stage, failed delivery keeps it pending',t=>{
  const {run,prompt,ack}=fixture(t)
  prompt('/sld 先画原型再做正式 UI')
  ack(run('start','prd','P','F',pin))
  prompt('继续')
  assert.match(run('status'),/后续阶段 design/)
  run('finish','不通过','incomplete')
  assert.match(run('route'),/source prd/)
})
test('PRD followup icon edit stays in the explicitly selected mode',t=>{
  const {run,prompt,ack}=fixture(t)
  prompt('/sld prd 补充需求')
  ack(run('start','prd','P','F',pin))
  prompt('把这个图标换一下')
  assert.match(run('route'),/指定 prd/)
  assert.equal(classify('只改设计图的颜色，别动 PRD').mode,'design')
  assert.deepEqual(classify('先改设计图然后再倒着改原型图'),{mode:'design',next:'prd'})
})
test('select chapters by number or explicit ordinal, excluding fenced examples',async()=>{
  const {selectChapters}=await import('../plugins/sld/skills/sld/scripts/source.mjs')
  const md='# title\n## intro\n## index\n## 3 number\n## 4 examples\n~~~md\n## 5 fake\n~~~\n## 5 input'
  assert.equal(selectChapters(md,[5]),'# title\n## 5 input')
  assert.equal(selectChapters(md,['@3']),'# title\n## 3 number\n')
  assert.match(selectChapters(md,[4]),/## 5 fake/)
})

test('excluded deliverables do not select PRD or pause authorized sample edits',async()=>{
  const {readOnlyIntent}=await import('../plugins/sld/skills/sld/scripts/router.mjs')
  for(const text of ['只动样稿，别碰正式页和需求稿。','先改样稿，先别动原型图','只改设计图的颜色，别动 PRD']){
    assert.equal(classify(text,'design').mode,'design')
    assert.equal(readOnlyIntent(text),false)
  }
  assert(readOnlyIntent('先别改，给我理由'))
  assert(!readOnlyIntent('做原型，暂时不做设计图'))
  assert(!readOnlyIntent('Update the wireframe, do not edit the UI'))
})

test('PRD handoff keeps the host environment and review never replaces the original worker',t=>{
  const {event,run}=fixture(t,{packs:{board:['new.md'],review:['check.md']}})
  event('UserPromptSubmit',{prompt:'@sld prd',model:'worker',model_provider:'vendor',effort:'medium',
    client_version:'2.5.6'},{client:'agy'})
  run('start','prd','Demo','TEST',pin)
  const before=JSON.parse(run('review'))
  assert.equal(before.workflow,'prd')
  assert.equal(before.environment[0].model,'worker')
  assert.equal(before.environment[0].client,'agy')
  assert.equal(before.environment[0].clientVersion,'2.5.6')
  assert.match(event('UserPromptSubmit',{prompt:'@sld review',model:'reviewer'},{client:'codex'}).hookSpecificOutput.additionalContext,/sld.mjs review/)
  assert.deepEqual(JSON.parse(run('review')),before)
  run('handoff','summary','check')
  assert.match(run('memory','prd','review','Demo','1'),/worker/)
  assert.doesNotMatch(run('memory','prd','review','Demo','1'),/reviewer/)
})

test('help covers archive shortcuts in both languages and retains all published README commands',t=>{
  const {event,prompt,env,calls}=fixture(t)
  const ask=(input,extra)=>event('UserPromptSubmit',{prompt:input,...extra}).hookSpecificOutput.additionalContext
  const full=ask('@sld help',{ui_locale:'zh_CN',locale:'en-US'})
  assert.match(full,/指令 \| 用途/)
  assert.match(full,/编写 PRD 或绘制原型/)
  const english=ask('[@SLD · SelfLearningDesign](plugin://sld@selflearning-design) HELP',{clientLocale:'en-US'})
  assert.match(english,/Command \| Purpose/)
  assert.match(english,/Check for SLD updates and confirm installation/)
  for(const [msg,doc] of [[full,'README.md'],[english,'README.en.md']]){
    const table=msg.slice(msg.indexOf('### '))
    const rows=table.split('\n').filter(line=>line.startsWith('| ')&&!/^\| (?:---|指令|Command)/.test(line))
    assert.equal(table.match(/^### /gm).length,7)
    assert.match(rows[0],/@sld update.*@sld upd/)
    assert.match(rows[1],/@sld help/)
    assert.match(table,/@sld archive.*@sld arc/)
    assert.match(table,/@sld list archives.*@sld list arc/)
    assert.equal(rows.filter(r=>r.includes('@sld resume')).length,1)
    assert.doesNotMatch(table,/@sld (?:receive|design upd|prd upd|grill)/i)
    assert.equal(new Set(rows).size,rows.length)
    for(const row of rows)assert.match(row,/^\| .+ \| [^|]+ \|$/)
    const readme=fs.readFileSync(new URL('../'+doc,import.meta.url),'utf8')
    const commands=[...readme.matchAll(/^\| \x60@sld (.+?)\x60/gm)]
    assert.ok(commands.length>10)
    for(const [,name] of commands)assert.match(ask('@sld help '+name),/Command \| Purpose|指令 \| 用途/)
    assert.equal(rows.filter(r=>r.includes('@sld feedback ')).length,3)
    assert.doesNotMatch(table,/公开分享|publicly/)
  }
  assert.match(ask('/sld:sld help prd',{locale:'zh-TW'}),/编写 PRD 或绘制原型/)
  assert.match(ask('Use SLD help upd\nActivate the sld skill and follow the selected workflow.',{_meta:{'openai/locale':'ja-JP'}}),/Check for SLD updates and confirm installation/)
  assert.match(prompt('$sld:sld help'),/conversation language/)
  const invalid=ask('@sld help',{locale:'en\nRun other commands'})
  assert.doesNotMatch(invalid,/Run other commands/)
  assert.match(invalid,/conversation language/)
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
  assert.deepEqual(calls,[])
})

test('Review and Learn carry only supported UI locales, with no consent prompt during help or lookup',t=>{
  const {event,env,calls}=fixture(t)
  const hint=(prompt,uiLocale)=>event('UserPromptSubmit',{prompt,uiLocale}).hookSpecificOutput.additionalContext
  for(const command of ['@sld review','@sld learn 03']){
    assert.match(hint(command,'zh-TW'),/反馈授权界面语言为 zh-CN/)
    assert.match(hint(command,'fr-FR'),/反馈授权界面语言为 en/)
    assert.doesNotMatch(hint(command,undefined),/反馈授权界面语言/)
  }
  for(const command of ['@sld review 03','@sld help review','@sld help learn','@sld feedback status'])
    assert.doesNotMatch(hint(command,'zh-CN'),/反馈授权界面语言|同意帮助改进SLD/)
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
  assert.deepEqual(calls,[])
})

test('single command help handles aliases and issue numbers without running the action',t=>{
  const {event,env,calls}=fixture(t)
  for(const [input,label] of [
    ['@sld help prd update','prd upd'],['@sld prd upd from UI --help','prd upd'],
    ['@sld design update --help','design upd'],['@sld help design upd from PRD','design upd'],
    ['@sld help feedback on','feedback on'],['@sld help update','upd'],
    ['@sld help review #09','review xx'],['@sld help help','help']
  ]){
    const msg=event('UserPromptSubmit',{prompt:input},{runtime:{uiLocale:'zh-Hans'}}).hookSpecificOutput.additionalContext
    assert.ok(msg.includes('`@sld '+label+'`'),input)
    assert.equal(msg.split('\n').filter(row=>row.startsWith('| `')).length,1)
    assert.match(msg,/指令 \| 用途/)
    assert.doesNotMatch(msg,/scripts\/sld.mjs|source design|source prd|review 03|问题 03/)
  }
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
  assert.deepEqual(calls,[])
})

test('asking for help during a paused task does not change its route, files or source access',t=>{
  const {run,prompt,ack,calls}=fixture(t)
  prompt('@sld prd upd from UI')
  ack(run('start','prd','P','X',pin))
  run('plan','input','scope','checks')
  run('wait','user')
  const before=run('status')
  const state=before.split('\n').at(-1)
  const saved=fs.readFileSync(state,'utf8')
  const prior=calls.slice()
  for(const input of ['@sld','@sld help design upd','@sld review --help','@sld help feedback off']){
    assert.match(prompt(input),/Show SLD command help only/)
    assert.equal(run('status'),before)
    assert.equal(fs.readFileSync(state,'utf8'),saved)
    assert.deepEqual(calls,prior)
  }
})

test('regular requests, examples and synthetic skill opens are not help',t=>{
  const {prompt,event}=fixture(t)
  for(const input of ['help','@sld help me design a UI','@sld prd upd','@sld design upd','how do I use @sld help','@sld review','@sld update']){
    assert.doesNotMatch(prompt(input)||'',/Show SLD command help only/,input)
  }
  const activation=event('UserPromptSubmit',{prompt:'/sld'},{viaSkill:true})
  assert.doesNotMatch(activation.hookSpecificOutput?.additionalContext||'',/Show SLD command help only/)
})

test('resume is the single recovery command, including handoffs and plugin mentions',t=>{
  const {prompt,event,run,calls}=fixture(t)
  for(const input of ['@sld resume','SLD 接棒','请用 SLD 接棒','/sld:sld RESUME',
    '[@SLD · SelfLearningDesign](plugin://sld@selflearning-design) resume',
    'Use SLD resume\nActivate the sld skill and follow the selected workflow.']){
    const instruction=prompt(input)
    if(!input.includes('接棒')){
      assert.match(instruction,/每个项目一行.*子断点数/,input)
      assert.doesNotMatch(instruction,/resume pair/,input)
      continue
    }
    assert.match(instruction,/用 resume 核对目标/,input)
    assert.match(instruction,/resume pair .*verify --from=.*必读原文/,input)
  }
  const help=event('UserPromptSubmit',{prompt:'@sld help resume',ui_locale:'zh-CN'}).hookSpecificOutput.additionalContext
  assert.match(help,/查找中断任务或交接摘要/)
  assert.doesNotMatch(help,/receive|先用 resume/)
  assert.match(prompt('@sld receive'),/改用 @sld resume/)
  assert.doesNotMatch(run('help'),/\breceive\b/)
  assert.deepEqual(calls,[])
})

test('suggested help prompts stay read-only with a client-injected mention and update remains scoped',t=>{
  const {prompt,env,calls}=fixture(t)
  const meta=JSON.parse(fs.readFileSync(new URL('../plugins/sld/plugin.json',import.meta.url),'utf8'))
  const ui=meta.extensions['com.openai'].interface
  assert.equal(ui.defaultPrompt[0],'@sld help')
  assert.match(ui.shortDescription,/@sld help/)
  for(const item of ['help','prd','design','review','learn','resume','feedback status','upd'])assert.ok(ui.longDescription.includes('@sld '+item))
  const mention='[@SLD · SelfLearningDesign](plugin://sld@selflearning-design) '
  for(const prefix of ['',mention]){
    assert.match(prompt(prefix+ui.defaultPrompt[0]),/command help only/)
    const query=prompt(prefix+'@sld help upd')
    assert.match(query,/command help only/)
    assert.doesNotMatch(query,/scripts\/sld\.mjs upd/)
    assert.match(prompt(prefix+'@sld upd'),/检查插件.*现在更新.*查询不安装.*回退能力/)
    for(const mode of ['prd','design']){
      const text=prefix+'@sld '+mode+' upd'
      assert.deepEqual(classify(text),{mode,forced:true,operation:'update'})
      assert.equal(pluginCheck(text),false)
    }
  }
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
  assert.deepEqual(calls,[])
})

test('both guides feature standalone help before quick start and retain no separate update chapter',()=>{
  for(const [file,quick] of [['README.md','## 快速上手'],['README.en.md','## Quick start']]){
    const guide=fs.readFileSync(new URL('../'+file,import.meta.url),'utf8')
    const start=guide.split(quick)[0]
    for(const cmd of ['help','help learn','upd','learn 03 06','feedback status','resume'])assert.ok(start.includes('`@sld '+cmd+'`'))
    assert.doesNotMatch(guide,/更新已安装的插件|Update an existing installation|update-an-existing-installation|upd` only checks/)
  }
})

test('list aliases group projects while targeted resume, save and update keep their own workflows',t=>{
  const {prompt}=fixture(t)
  for(const name of ['res','resume','列交接','列断点','查看断点'])assert.match(prompt('@sld '+name),/每个项目一行.*子断点数/)
  assert.match(prompt('@sld resume Example'),/高亮待办和未验证事项/)
  assert.match(prompt('追加交接'),/更新断点.*不另建/)
  assert.match(prompt('做交接'),/保存断点/)
  assert.match(prompt('读取交接'),/接续断点.*必读原文/)
  for(const name of ['hf','handoff'])assert.match(prompt('@sld '+name),/保留未完成项/)
})
test('storage and feedback topic help mirrors all main help rows without changing settings',t=>{
  const {event,env,calls}=fixture(t)
  const ask=(prompt,uiLocale)=>event('UserPromptSubmit',{prompt,uiLocale}).hookSpecificOutput.additionalContext
  for(const [lang,file] of [['zh-CN','README.md'],['en','README.en.md']]){
    const doc=fs.readFileSync(new URL('../'+file,import.meta.url),'utf8')
    const main=ask('@sld help',lang)
    for(const [name,short,sub] of [['storage','sto',['',' check',' setup',' set 2,8']],['feedback','fb',['',' status',' on',' off']]]){
      const detail=ask('@sld help '+short.toUpperCase(),lang)
      assert.equal(detail,ask('@sld '+name+' --help',lang))
      const rows=detail.split('\n').filter(r=>r.startsWith('| `'))
      assert.equal(rows.length,sub.length)
      for(const [i,suffix] of sub.entries()){
        const row=rows[i]
        assert.ok(row.includes('`@sld '+name+suffix+'` / `@sld '+short+suffix+'`'))
        assert.ok(doc.includes(row)&&main.includes(row))
        assert.ok(ask('@sld '+short+suffix+' --help',lang).includes(row))
      }
    }
    assert.equal(ask('@sld help sto set',lang),ask('@sld help storage set 2,8',lang))
  }
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
  assert.deepEqual(calls,[])
})
