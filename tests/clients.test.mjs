import {chooseLocal} from './storage-fixture.mjs'
import {baseline,card} from './ui-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {install} from '../install.mjs'
import {apply} from '../adapters/deepseek.mjs'
import {verifiedHost} from './production-fixture.mjs'
import {cli,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {antigravity} from '../plugins/sld/hooks/antigravity.mjs'

const project=fileURLToPath(new URL('../',import.meta.url))
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const sample={code:"const n=await figma.getNodeByIdAsync('1:1')",fileKey:'TEST',description:'[SLD:draft] sample'}
const draft={name:'call_mcp_tool',id:'d1',args:{
  ServerName:'Figma',ToolName:'use_figma',Arguments:JSON.stringify(sample)
}}

function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld clients '))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}
function workspace(t){
  const root=temp(t),env={SLD_HOME:path.join(root,'state')}
  chooseLocal(env)
  const book=path.join(root,'book')
  fs.mkdirSync(book)
  fs.writeFileSync(path.join(book,'AGENTS.md'),'Demo check')
  fs.writeFileSync(path.join(book,'.plan.json'),JSON.stringify({
    base:['AGENTS.md'],products:'products',notes:'notes',records:[],extras:{},
    packs:{extend:[],figma:[],ui:[],assets:[],review:[]}
  }))
  function task(msg){
    const session=msg.match(/--session=[a-z0-9-]+/)?.[0]
    assert.ok(session)
    const run=(...args)=>cli([...args,session],env,root,()=>({root:book,id:'a'.repeat(40),public:true}),undefined,verifiedHost(()=>JSON.parse(fs.readFileSync(pathsFor(root,session.slice(10),env).file))))
    return (...args)=>{
      const out=run(...args)
      if(args[0]==='plan'){
        baseline(run,env,{cwd:root,session_id:session.slice(10)},'TEST')
        run('scope',JSON.stringify([card().spec]))
      }
      return out
    }
  }
  return {root,env,task}
}

test('native installer is repeatable, refuses edited content and installs no knowledge',t=>{
  const root=temp(t)
  const installed=install('agy',path.join(root,'plugins'))
  const dir=installed.target
  const version=json(path.join(project,'package.json')).version
  assert.equal(json(path.join(dir,'plugin.json')).version,version)
  assert.equal(json(path.join(project,'plugins/sld/plugin.json')).version,version)
  assert(install('agy',path.join(root,'plugins')).unchanged)
  const settings=json(path.join(dir,'hooks.json'))['sld-design']
  assert.equal(Object.keys(settings).length,6)
  const pattern=new RegExp(settings.PreToolUse[0].matcher)
  for(const name of ['mcp_tool','read_file','mcp__provider__create_image','call_mcp_tool','mcp_Figma_use_figma','generate_image'])assert(pattern.test(name))
  for(const rel of ['rules/AGENTS.md','agents/sld-reviewer.md']){
    const text=fs.readFileSync(path.join(dir,rel),'utf8')
    assert.match(text,/\[AGY-ONLY/)
  }
  const cmd=settings.PreToolUse[0].hooks[0].command
  const payload={hookEventName:'PreToolUse',conversationId:'demo',cwd:root,lastUserInput:'/sld demo',toolCall:draft}
  const r=spawnSync(process.execPath,[cmd.slice(5)],{cwd:dir,encoding:'utf8',input:JSON.stringify(payload),env:{...process.env,SLD_HOME:root}})
  assert.equal(r.status,0,r.stderr)
  assert.equal(JSON.parse(r.stdout).decision,'deny')
  const file=path.join(dir,'plugin.json')
  fs.appendFileSync(file,' ')
  assert.throws(()=>install('agy',path.join(root,'plugins')),/未改动/)
  assert.equal(fs.readFileSync(file,'utf8').at(-1),' ')
  const separate=install('dsh-skill',path.join(root,'skills'))
  assert.deepEqual(fs.readdirSync(separate.target).sort(),['.sld-install.json','LICENSE','SKILL.md','learn.md','memory.md','prd.md','runtime.md','scripts','workflow.md'])
  for(const manifest of [path.join(project,'package.json'),path.join(project,'plugins/sld/plugin.json'),path.join(dir,'plugin.json')]){
    assert.equal(json(manifest).license,'PolyForm-Noncommercial-1.0.0')
  }
  const license=fs.readFileSync(path.join(project,'LICENSE'),'utf8')
  for(const pkg of [path.join(project,'plugins/sld'),dir,separate.target]){
    assert.equal(fs.readFileSync(path.join(pkg,'LICENSE'),'utf8'),license)
  }
  assert.deepEqual(fs.readdirSync(path.join(separate.target,'scripts')).sort(),['acceptance.mjs','archive.mjs','author-library.mjs','author-monthly.mjs','commands.mjs','community.mjs','continuity.mjs','diagnosis.mjs','egm-review.mjs','experience.mjs','feedback-report.mjs','focus.mjs','gate.mjs','guide.mjs','knowledge.mjs','learn-canvas.mjs','learn.mjs','learning-eval.mjs','lesson-body.mjs','lesson-recall.mjs','lesson-submission.mjs','locale.mjs','main-handoff.mjs','memory.mjs','monthly-metrics.mjs','native-review.mjs','notes.mjs','online-intake.mjs','pair-zip.py','private-records.mjs','project-folders.mjs','project-index.mjs','projects.mjs','prototype.mjs','public-source.mjs','reading.mjs','recommend.mjs','recovery.mjs','references.mjs','registry.mjs','releases.mjs','repair-plan.mjs','resources.mjs','reverification.mjs','review-card.mjs','review.mjs','router.mjs','rules.mjs','sharing.mjs','single-feedback.mjs','skill-revision.mjs','sld.mjs','source.mjs','storage-advice.mjs','stress.mjs','sync.mjs','targets.mjs','tasks.mjs','ui-check.mjs','update.mjs','usage.mjs','vault.mjs','workflows.mjs','write-guard.mjs'])
  assert.throws(()=>install('agy',path.join(root,'skills')))
})

test('Antigravity recognizes unprefixed requests and answers without capturing development',t=>{
  const {root,env}=workspace(t)
  const ask=lastUserInput=>antigravity({hookEventName:'PreInvocation',invocationNum:0,conversationId:'plain',
    cwd:root,lastUserInput},env).injectSteps?.[0]?.systemMessage?.systemMessage
  assert.equal(ask('按设计稿写一个 React 组件'),undefined)
  assert.match(ask('根据原型出一版正式 UI'),/source design/)
  assert.match(ask('按照设计稿更新原型图'),/source prd/)
  assert.match(ask('画一个登录页'),/1\. 需求与原型.*2\. 正式 UI 设计/)
  assert.match(ask('2'),/source design/)
  assert.match(ask('@[plugin:sld] prd upd from UI'),/现有原型/)
  assert.equal(ask('upd'),undefined)
  assert.match(ask('@sld upd'),/检查插件/)
})

test('Antigravity translates direct and lazy MCP tools and allows a stop after a write',t=>{
  const {root,env,task}=workspace(t)
  function agy(hookEventName,overrides={}){
    return antigravity({hookEventName,conversationId:'conv',cwd:root,lastUserInput:'/sld demo',...overrides},env)
  }
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  assert.deepEqual(agy('PreInvocation',{invocationNum:1}),{})
  assert.deepEqual(agy('PreToolUse',{toolCall:draft,lastUserInput:'other task'}),{})
  assert.equal(agy('PreToolUse',{toolCall:{name:'generate_image'}}).decision,'deny')
  assert.equal(agy('PreToolUse',{toolCall:{name:'mcp_figma_generate_diagram'}}).decision,'deny')
  for(const code of ['node.rescale(2)','Object.assign(node,{visible:false})']){
    const toolCall={name:'mcp_figma_use_figma',args:{...sample,description:'[SLD:read] inspect',code}}
    assert.equal(agy('PreToolUse',{toolCall,lastUserInput:'用SLD设计新资产'}).decision,'deny')
  }
  const run=task(ctx)
  assert.match(agy('PreInvocation',{lastUserInput:'/sld 需求原型'}).injectSteps[0].systemMessage.systemMessage,/source prd/)
  assert.match(run('route'),/source prd/)
  run('route','design')
  const msg=run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  assert.equal(agy('PreToolUse',{toolCall:draft}).decision,'deny')
  run('read',msg.match(/read ([0-9a-f]{10})/)[1])
  run('plan','demo','scope','checks')
  assert.equal(agy('PreToolUse',{toolCall:{name:'mcp_figma_use_figma',args:{...sample,fileKey:'other'}}}).decision,'deny')
  assert.deepEqual(agy('PreToolUse',{toolCall:draft}),{})
  agy('PostToolUse',{toolCall:draft,result:'ok'})
  assert.match(run('status'),/v1/)
  assert.doesNotMatch(run('status'),/待核实/)
  assert.deepEqual(agy('Stop',{fullyIdle:true}),{})
  assert.deepEqual(agy('Stop',{fullyIdle:true}),{})
  assert.equal(agy('PreToolUse',{toolCall:{name:'generate_image'}}).decision,'deny')
})

test('[AGY-ONLY] Antigravity @mention, mcp_tool, transcript hydration, and PNG read_file gate',async t=>{
  const root=temp(t),env={SLD_HOME:path.join(root,'state')}
  chooseLocal(env)
  const book=path.join(root,'book')
  const logsDir=path.join(root,'artifacts','.system_generated','logs')
  const artifactDir=path.join(root,'artifacts')
  const transcriptPath=path.join(logsDir,'transcript.jsonl')
  const fullTranscriptPath=path.join(logsDir,'transcript_full.jsonl')
  fs.mkdirSync(book,{recursive:true})
  fs.mkdirSync(logsDir,{recursive:true})
  fs.writeFileSync(path.join(book,'AGENTS.md'),'Demo check')
  fs.writeFileSync(path.join(book,'.plan.json'),JSON.stringify({
    base:['AGENTS.md'],products:'products',notes:'notes',records:[],extras:{},
    packs:{extend:[],figma:[],ui:[],assets:[],review:[]}
  }))
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'agy-v14',cwd:root,
    lastUserInput:'@[plugin:sld] design Demo',
    transcriptPath,artifactDirectoryPath:artifactDir,...overrides
  },env)

  // @[plugin:sld] routes PRD cleanly and normalizes @mention
  const prdCtx=agy('PreInvocation',{invocationNum:0,lastUserInput:'@[plugin:sld] 需求原型'}).injectSteps[0].systemMessage.systemMessage
  assert.match(prdCtx,/source prd/)
  const session=prdCtx.match(/--session=[a-z0-9-]+/)?.[0]
  assert.ok(session)
  const run=(...args)=>cli([...args,session],env,root,()=>({root:book,id:'a'.repeat(40),public:true}),undefined,verifiedHost(()=>JSON.parse(fs.readFileSync(pathsFor(root,session.slice(10),env).file))))
  assert.match(run('route'),/source prd/)
  run('route','design')

  const startMsg=run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  run('read',startMsg.match(/read ([0-9a-f]{10})/)[1])
  run('plan','Demo','Only 1:1','[structure] [extremes] [tokens] [exclude]')
  run('targets','1:1')

  // mcp_tool baseline read with NO event.result still establishes baseline
  const baselineCall={name:'mcp_tool',id:'b1',args:{
    ServerName:'figma_figma',ToolName:'use_figma',
    Arguments:{fileKey:'TEST',description:'[SLD:read] check 1:1',code:"return await figma.getNodeByIdAsync('1:1')"}
  }}
  assert.deepEqual(agy('PreToolUse',{toolCall:baselineCall}),{})
  assert.deepEqual(agy('PostToolUse',{toolCall:baselineCall}),{})

  const c=card('1:1')
  run('scope',JSON.stringify([c.spec]))

  // mcp_tool write with NO event.result clears pending and emits notice via PostInvocation
  const writeCall={name:'mcp_tool',id:'w1',args:{
    ServerName:'figma_figma',ToolName:'use_figma',
    Arguments:JSON.stringify(sample)
  }}
  assert.deepEqual(agy('PreToolUse',{toolCall:writeCall}),{})
  assert.deepEqual(agy('PostToolUse',{toolCall:writeCall}),{})
  const writeNotice=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(writeNotice,/v1/)
  assert.doesNotMatch(run('status'),/待核实/)

  run('add','review')

  // probe hydrated from transcript_full.jsonl via PostInvocation
  const probeCode=run('probe','1:1')
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
  const probeData=await new AsyncFunction('figma',probeCode)({getNodeByIdAsync:async id=>id===c.tree.id?c.tree:null})
  const probeCall={name:'mcp_tool',id:'p1',args:{
    ServerName:'figma_figma',ToolName:'use_figma',
    Arguments:{fileKey:'TEST',description:'[SLD:read] probe',code:probeCode}
  }}
  assert.deepEqual(agy('PreToolUse',{toolCall:probeCall}),{})
  // Transcript not flushed yet on PostToolUse -> deferred until PostInvocation
  assert.deepEqual(agy('PostToolUse',{toolCall:probeCall,stepIdx:10}),{})
  fs.appendFileSync(fullTranscriptPath,JSON.stringify({
    step_index:10,status:'DONE',
    content:'Created At: 2026-12-22T17:00:00+08:00\nCompleted At: 2026-12-22T17:00:01+08:00\n'+JSON.stringify(probeData)
  })+'\n')
  const probeMsg=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(probeMsg,/已登记的结构项通过/)

  // Downscaled screenshot rejected (< 50% of original_width > 1600)
  const downCall={name:'mcp_tool',id:'s0',args:{
    ServerName:'figma_figma',ToolName:'get_screenshot',
    Arguments:{fileKey:'TEST',nodeId:'1:1'}
  }}
  assert.deepEqual(agy('PreToolUse',{toolCall:downCall}),{})
  fs.appendFileSync(fullTranscriptPath,JSON.stringify({
    step_index:11,status:'DONE',
    content:'Created At: 2026-12-22T17:00:02+08:00\nCompleted At: 2026-12-22T17:00:03+08:00\n'+JSON.stringify({
      image_url:'https://example.com/down.png',width:800,height:600,original_width:4000,original_height:3000
    })+'\nThe screenshot is hosted at the URL above.'
  })+'\n')
  assert.deepEqual(agy('PostToolUse',{toolCall:downCall,stepIdx:11}),{})
  const downMsg=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(downMsg,/缩放过小/)

  // Valid resolution screenshot waits until read_file reads a matching real PNG header
  const shotCall={name:'mcp_tool',id:'s1',args:{
    ServerName:'figma_figma',ToolName:'get_screenshot',
    Arguments:{fileKey:'TEST',nodeId:'1:1'}
  }}
  assert.deepEqual(agy('PreToolUse',{toolCall:shotCall}),{})
  fs.appendFileSync(fullTranscriptPath,JSON.stringify({
    step_index:12,status:'DONE',
    content:'Created At: 2026-12-22T17:00:04+08:00\nCompleted At: 2026-12-22T17:00:05+08:00\n'+JSON.stringify({
      image_url:'https://example.com/full.png',width:400,height:300,original_width:400,original_height:300
    })+'\nThe screenshot is hosted at the URL above.'
  })+'\n')
  assert.deepEqual(agy('PostToolUse',{toolCall:shotCall,stepIdx:12}),{})
  const waitMsg=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(waitMsg,/待真看图/)

  // Before read_file, finish 通过 must fail
  assert.throws(()=>run('visual','1:1','通过','未看图尝试'),/先取当前目标截图/)
  assert.throws(()=>run('finish','通过','未看图尝试'),/未验证/)

  // Create minimal valid 24-byte PNG header (400x300)
  const pngFile=path.join(root,'shot.png')
  const pngBuf=Buffer.alloc(24)
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(pngBuf,0)
  pngBuf.writeUInt32BE(13,8)
  pngBuf.write('IHDR',12,'ascii')
  pngBuf.writeUInt32BE(400,16)
  pngBuf.writeUInt32BE(300,20)
  fs.writeFileSync(pngFile,pngBuf)

  assert.deepEqual(agy('PostToolUse',{toolCall:{name:'read_file',id:'r1',args:{Path:pngFile}}}),{})
  const seenMsg=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(seenMsg,/已核实真看图/)
  assert.match(seenMsg,/sld-reviewer/)

  run('visual','1:1','通过','独立核验通过')
  run('handoff','skip','测试')
  assert.match(run('finish','通过','全部核验通过'),/本次记录为通过/)
})

function harness(t){
  const {root,env,task}=workspace(t)
  const old=process.env.SLD_HOME
  process.env.SLD_HOME=env.SLD_HOME
  t.after(()=>{if(old===undefined)delete process.env.SLD_HOME;else process.env.SLD_HOME=old})
  const events={},notices=[]
  const agent={session:{header:{id:'sample'}},steer:x=>notices.push(x)}
  let skill
  apply({skills:{register:x=>{skill=x}},workingDirectory:{async ensure(){return root}},on:(k,f)=>events[k]=f})
  assert.equal(skill.name,'sld')
  assert.match(skill.content,/scripts\/sld.mjs/)
  assert(fs.existsSync(path.join(skill.resourceBase.path,'scripts','sld.mjs')))
  const exec={agent,callId:'a',name:'mcp__figma__use_figma',arguments:sample}
  const step=(prompt,turn=1)=>events['agent/pre-step']({agent,turn,messages:[{content:[{type:'text',text:prompt}]}]},async()=>({kind:'enter',messages:[]}))
  const pre=(kind='allow',fields={})=>events['tools/pre-execute']({...exec,...fields},async()=>({kind}))
  const post=(result,fields={})=>events['tools/post-execute']({...exec,...fields},result,async()=>({kind:'accept'}))
  const stop=()=>events['agent/turn-stopping']({agent})
  return {task,step,pre,post,stop,notices}
}

test('DSH keeps native consent and target checks, including an ask decision',async t=>{
  const {task,step,pre,post,stop,notices}=harness(t)
  assert.equal((await pre()).kind,'allow')
  const result=await step('请用 SLD 设计设置页')
  const run=task(result.messages.at(-1).content[0].text)
  assert.match(run('route'),/需求与原型.*正式 UI/)
  assert.equal((await pre('ask')).kind,'deny')
  assert.equal((await pre('allow',{name:'image_gen'})).kind,'deny')
  assert.throws(()=>run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40)),/分流/)
  await step('正式 UI 设计',2)
  assert.match(run('route'),/source design/)
  const msg=run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  assert.equal((await pre()).kind,'deny')
  run('read',msg.match(/read ([0-9a-f]{10})/)[1])
  run('plan','demo','scope','checks')
  assert.equal((await pre('allow',{arguments:{...sample,fileKey:'other'}})).kind,'deny')
  assert.equal((await pre('deny')).kind,'deny')
  assert.equal((await pre('cancel')).kind,'cancel')
  assert.match(run('status'),/v0/)
  assert.equal((await pre('ask')).kind,'ask')
  await post({content:[{type:'text',text:'ok'}]})
  assert.match(run('status'),/v1/)
  await stop()
  await stop()
  assert.equal(notices.length,0)
})

test('DSH blind review does not preload docs, native skill selection sets the session',async t=>{
  const {step,pre,post}=harness(t)
  assert.equal((await step('/sld 盲评')).messages.length,0)
  assert.equal((await pre()).kind,'deny')
  await step('another task',2)
  assert.equal((await pre()).kind,'allow')
  const selected=await post({isError:false},{name:'skill',arguments:{name:'sld'}})
  assert.match(selected.additionalContexts[0].content[0].text,/--session=dsh-/)
  assert.equal((await pre()).kind,'deny')
})

test('DSH keeps a PRD prompt after loading the native skill',async t=>{
  const {task,step,post}=harness(t)
  const result=await step('请用 SLD 根据设计稿反推需求文档')
  const run=task(result.messages.at(-1).content[0].text)
  await post({isError:false},{name:'skill',arguments:{name:'sld'}})
  assert.match(run('route'),/source prd/)
})

test('Antigravity passes explicit command help and the UI locale through the existing adapter',t=>{
  const {root,env}=workspace(t)
  const result=antigravity({hookEventName:'PreInvocation',invocationNum:0,conversationId:'help',
    cwd:root,lastUserInput:'@[plugin:sld] help prd upd',uiLocale:'zh-TW'},env)
  const message=result.injectSteps[0].systemMessage.systemMessage
  assert.match(message,/更新已有需求或原型/)
  assert.doesNotMatch(message,/source prd|source design|@sld design/)
})
