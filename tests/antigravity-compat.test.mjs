import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {baseline,card} from './ui-fixture.mjs'
import {install} from '../install.mjs'
import {cli,stableCwd} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {antigravity} from '../plugins/sld/hooks/antigravity.mjs'
import {pluginMaintenance,selected} from '../plugins/sld/skills/sld/scripts/router.mjs'

const project=fileURLToPath(new URL('../',import.meta.url))
const sldScript=path.join(project,'plugins','sld','skills','sld','scripts','sld.mjs')
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor

function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-agy-compat-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}
function workspace(t,configured=true){
  const root=temp(t),env={SLD_HOME:path.join(root,'state')}
  if(configured)chooseLocal(env)
  const book=path.join(root,'book')
  const artifactDir=path.join(root,'artifacts')
  const logsDir=path.join(artifactDir,'.system_generated','logs')
  const stepsDir=path.join(artifactDir,'.system_generated','steps')
  fs.mkdirSync(book,{recursive:true})
  fs.mkdirSync(logsDir,{recursive:true})
  fs.mkdirSync(stepsDir,{recursive:true})
  fs.writeFileSync(path.join(book,'AGENTS.md'),'Demo design check')
  fs.writeFileSync(path.join(book,'.plan.json'),JSON.stringify({
    base:['AGENTS.md'],products:'products',notes:'notes',records:[],extras:{},
    packs:{extend:[],concept:[],figma:[],ui:[],assets:[],review:[]}
  }))
  const transcriptPath=path.join(logsDir,'transcript.jsonl')
  const fullTranscriptPath=path.join(logsDir,'transcript_full.jsonl')
  const task=(msg,workDir=root)=>{
    const session=msg.match(/--session=[a-z0-9-]+/)?.[0]
    assert.ok(session,'missing --session in '+msg)
    const run=(...args)=>cli([...args,session],env,workDir,(_env,_pin,mode)=>({root:book,id:'a'.repeat(40),public:true,prd:mode==='prd'}))
    return {session,run,baseline:()=>baseline(run,env,{cwd:workDir,session_id:session.slice(10)},'TEST')}
  }
  return {root,env,book,artifactDir,logsDir,stepsDir,transcriptPath,fullTranscriptPath,task}
}

function makeTrialFigma(rootId,labelId){
  const makeNode=(id,type,props={})=>({
    id,type,visible:true,locked:false,rotation:0,
    absoluteBoundingBox:{x:0,y:0,width:320,height:80},
    ...props
  })
  return {
    loadFontAsync:async()=>{},
    getNodeByIdAsync:async id=>{
      if(id!==rootId)return null
      const clone=(width,scale,len)=>{
        const text=makeNode(labelId,'TEXT',{
          absoluteBoundingBox:{x:16,y:16,width:Math.max(120,width-32),height:scale>1?44:20},
          fontSize:14*scale,
          fontName:{family:'Inter',style:'Regular'},
          characters:'x'.repeat(len),
          textTruncation:'NONE',
          textAutoResize:'HEIGHT',
          layoutPositioning:'AUTO'
        })
        const root={
          id:rootId,type:'FRAME',visible:true,locked:false,rotation:0,
          layoutMode:'VERTICAL',
          parent:{type:'PAGE'},
          absoluteBoundingBox:{x:0,y:0,width,height:scale>1?80:len>10?64:48},
          children:[text],
          remove(){}
        }
        text.parent=root
        return root
      }
      const source=clone(320,1,4)
      source.parent={type:'PAGE'}
      source.clone=()=>{
        const c=clone(320,1,4)
        c.resize=(w)=>{
          c.absoluteBoundingBox.width=w
          c.children[0].absoluteBoundingBox.width=Math.max(120,w-32)
        }
        let fsVal=14,chVal='xxxx'
        Object.defineProperty(c.children[0],'fontSize',{
          get:()=>fsVal,
          set:v=>{fsVal=v;c.children[0].absoluteBoundingBox.height=44;c.absoluteBoundingBox.height=80}
        })
        Object.defineProperty(c.children[0],'characters',{
          get:()=>chVal,
          set:v=>{chVal=v;c.children[0].absoluteBoundingBox.height=36;c.absoluteBoundingBox.height=64}
        })
        return c
      }
      return source
    }
  }
}

test('T1 (P0-1): [SLD:trial] defers until transcript output is flushed and verifies cleanly',async t=>{
  const {root,env,artifactDir,fullTranscriptPath,transcriptPath,task}=workspace(t)
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'trial-conv',cwd:root,
    lastUserInput:'/sld design Demo',artifactDirectoryPath:artifactDir,transcriptPath,...overrides
  },env)
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('route','design')
  const start=w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  w.run('read',start.match(/read ([0-9a-f]{10})/)[1])
  w.run('plan','Demo','Only 1:1','[structure] [extremes] [tokens] [exclude]')
  w.run('targets','1:1')
  w.baseline()
  const spec=[{
    root:'1:1',icons:[],
    layout:[{id:'1:1',mode:'VERTICAL',x:'FIXED',y:'HUG'}],
    behavior:{basis:'spec',widths:[320,390],wrap:['1:2'],grow:['1:1']}
  }]
  w.run('scope',JSON.stringify(spec))
  const writeCall={name:'call_mcp_tool',id:'w1',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:draft] update',code:"await figma.getNodeByIdAsync('1:1')"
  }}}
  assert.deepEqual(agy('PreToolUse',{toolCall:writeCall}),{})
  assert.deepEqual(agy('PostToolUse',{toolCall:writeCall}),{})
  agy('PostInvocation')
  w.run('add','review')

  const probeTree={
    id:'1:1',type:'FRAME',visible:true,opacity:1,clipsContent:false,counterAxisAlignItems:'MIN',rotation:0,overflowDirection:'NONE',
    layoutSizingHorizontal:'FIXED',layoutSizingVertical:'HUG',layoutPositioning:'AUTO',layoutMode:'VERTICAL',
    paddingLeft:16,paddingRight:16,paddingTop:16,paddingBottom:16,fills:[],strokes:[],strokeWeight:0,
    absoluteBoundingBox:{x:0,y:0,width:320,height:48},
    children:[{id:'1:2',type:'TEXT',visible:true,opacity:1,clipsContent:false,rotation:0,characters:'Demo label',
      layoutSizingHorizontal:'FILL',layoutSizingVertical:'HUG',layoutPositioning:'AUTO',layoutMode:'NONE',
      fills:[{type:'SOLID',visible:true,opacity:1}],strokes:[],strokeWeight:0,
      absoluteBoundingBox:{x:16,y:16,width:288,height:20}}]
  }
  const probeCode=w.run('probe','1:1')
  const probeData=await new AsyncFunction('figma',probeCode)({getNodeByIdAsync:async id=>id==='1:1'?probeTree:null})
  const probeCall={name:'mcp_tool',id:'p0',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:read] probe before trial',code:probeCode
  }}}
  assert.deepEqual(agy('PreToolUse',{toolCall:probeCall}),{})
  assert.deepEqual(agy('PostToolUse',{toolCall:probeCall,stepIdx:76}),{})
  fs.appendFileSync(fullTranscriptPath,JSON.stringify({
    step_index:76,status:'DONE',
    content:'Created At: 2026-12-31T02:00:00+08:00\nCompleted At: 2026-12-31T02:00:01+08:00\n'+JSON.stringify(probeData)
  })+'\n')
  assert.match(agy('PostInvocation').injectSteps[0].systemMessage.systemMessage,/已登记的结构项通过/)

  const trialCode=w.run('trial','1:1')
  const trialData=await new AsyncFunction('figma',trialCode)(makeTrialFigma('1:1','1:2'))
  const trialCall={name:'mcp_tool',id:'t1',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:trial] responsive check',code:trialCode
  }}}
  assert.deepEqual(agy('PreToolUse',{toolCall:trialCall}),{})
  // Not flushed yet at PostToolUse time -> must defer instead of feeding "ok".
  assert.deepEqual(agy('PostToolUse',{toolCall:trialCall,stepIdx:77}),{})
  fs.appendFileSync(fullTranscriptPath,JSON.stringify({
    step_index:77,status:'DONE',
    content:'Created At: 2026-12-31T02:00:00+08:00\nCompleted At: 2026-12-31T02:00:01+08:00\n'+JSON.stringify(trialData)
  })+'\n')
  const msg=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(msg,/自适应场景通过/)
  assert.doesNotMatch(msg,/回执无法解析/)
})

test('T2 (P0-2): Stop hook allows non-NO_TOOL_CALL terminations including NO_TOOL_CALL',t=>{
  const {root,env,task}=workspace(t)
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'stop-conv',cwd:root,lastUserInput:'/sld design Demo',...overrides
  },env)
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('route','design')
  const start=w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  w.run('read',start.match(/read ([0-9a-f]{10})/)[1])
  w.run('plan','Demo','Only 1:1','checks')
  w.run('targets','1:1')
  w.baseline()
  w.run('scope',JSON.stringify([card().spec]))
  const writeCall={name:'call_mcp_tool',id:'w2',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:draft] edit',code:"await figma.getNodeByIdAsync('1:1')"
  }}}
  assert.deepEqual(agy('PreToolUse',{toolCall:writeCall}),{})
  agy('PostToolUse',{toolCall:writeCall,result:'ok'})
  for(const reason of ['USER_CANCELED','TERMINAL_STEP_TYPE','MAX_INVOCATIONS','MAX_FORCED_INVOCATIONS','MAX_TOKEN_BUDGET_EXCEEDED','ERROR','TERMINAL_CUSTOM_HOOK']){
    assert.deepEqual(agy('Stop',{fullyIdle:true,terminationReason:reason}),{},reason)
  }
  assert.deepEqual(agy('Stop',{fullyIdle:true,terminationReason:'NO_TOOL_CALL'}),{})
})

test('T3 (P0-3): [plan review] hidden turn does not lock active task into read-only mode',t=>{
  const {root,env,task}=workspace(t)
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'plan-conv',cwd:root,lastUserInput:'/sld design Demo',...overrides
  },env)
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('route','design')
  const start=w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  w.run('read',start.match(/read ([0-9a-f]{10})/)[1])
  w.run('plan','Demo','Only 1:1','checks')
  w.run('targets','1:1')
  w.baseline()
  w.run('scope',JSON.stringify([card().spec]))

  assert.deepEqual(agy('PreInvocation',{invocationNum:0,lastUserInput:'[plan review] Executor finished draft.'}),{})
  assert.deepEqual(agy('PreInvocation',{invocationNum:0,lastUserInput:'[plan review due] Check status.'}),{})
  assert.doesNotMatch(w.run('status'),/只读/)
  const writeCall={name:'call_mcp_tool',id:'w3',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:draft] continue',code:"await figma.getNodeByIdAsync('1:1')"
  }}}
  assert.deepEqual(agy('PreToolUse',{toolCall:writeCall}),{})
})

test('T4 (P0-4): scope - reads UTF-8 JSON from stdin and Windows screenshot hint uses curl.exe',t=>{
  const {root,env,task}=workspace(t)
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'scope-conv',cwd:root,lastUserInput:'/sld design Demo',...overrides
  },env)
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('route','design')
  const start=w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  w.run('read',start.match(/read ([0-9a-f]{10})/)[1])
  w.run('plan','Demo','Only 1:1','checks')
  const c=card('1:1')
  const localCheck=spawnSync(process.execPath,['-e',
    `import {cli} from ${JSON.stringify(pathToFileURL(sldScript).href)}; console.log(cli(['scope','-',${JSON.stringify(w.session)}],{SLD_HOME:${JSON.stringify(env.SLD_HOME)}},${JSON.stringify(root)}));`
  ],{input:JSON.stringify([c.spec]),encoding:'utf8'})
  assert.equal(localCheck.status,0,localCheck.stderr)
  assert.match(localCheck.stdout,/UI 范围 1/)

  const shotCall={name:'mcp_tool',id:'s1',args:{ServerName:'figma_figma',ToolName:'get_screenshot',Arguments:{fileKey:'TEST',nodeId:'1:1'}}}
  agy('PreToolUse',{toolCall:shotCall})
  agy('PostToolUse',{toolCall:shotCall,result:{content:[{type:'text',text:JSON.stringify({image_url:'https://example.com/a.png',width:400,height:300,original_width:400,original_height:300})+'\nThe screenshot is hosted at the URL above.'}]}})
  const notice=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  if(process.platform==='win32')assert.match(notice,/curl\.exe/)
  else assert.match(notice,/\bcurl\b/)
})

test('T5 (P0-5): readTranscriptStep parses AGY 2.0 truncated output URI via fileURLToPath',async t=>{
  const {root,env,artifactDir,stepsDir,fullTranscriptPath,transcriptPath,task}=workspace(t)
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'overflow-conv',cwd:root,
    lastUserInput:'/sld design Demo',transcriptPath,...overrides
  },env)
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('route','design')
  const start=w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  w.run('read',start.match(/read ([0-9a-f]{10})/)[1])
  w.run('plan','Demo','Only 1:1','checks')
  w.run('targets','1:1')
  w.baseline()
  w.run('scope',JSON.stringify([card().spec]))
  const c=card('1:1')
  w.run('scope',JSON.stringify([c.spec]))
  const writeCall={name:'call_mcp_tool',id:'w5',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:draft] write',code:"await figma.getNodeByIdAsync('1:1')"
  }}}
  agy('PreToolUse',{toolCall:writeCall})
  agy('PostToolUse',{toolCall:writeCall,result:'ok'})
  w.run('add','review')

  const probeCode=w.run('probe','1:1')
  const probeData=await new AsyncFunction('figma',probeCode)({getNodeByIdAsync:async id=>id===c.tree.id?c.tree:null})
  const overflowDir=path.join(stepsDir,'59')
  fs.mkdirSync(overflowDir,{recursive:true})
  const overflowFile=path.join(overflowDir,'output.txt')
  fs.writeFileSync(overflowFile,'Created At: 2026-12-31T02:00:00+08:00\nCompleted At: 2026-12-31T02:00:01+08:00\n'+JSON.stringify(probeData))
  const fileUri=pathToFileURL(overflowFile).href
  const probeCall={name:'mcp_tool',id:'p59',args:{ServerName:'figma_figma',ToolName:'use_figma',Arguments:{
    fileKey:'TEST',description:'[SLD:read] probe',code:probeCode
  }}}
  assert.deepEqual(agy('PreToolUse',{toolCall:probeCall}),{})
  // Omit artifactDirectoryPath to force transcript overflow parsing path.
  assert.deepEqual(agy('PostToolUse',{toolCall:probeCall,stepIdx:59}),{})
  fs.appendFileSync(fullTranscriptPath,JSON.stringify({
    step_index:59,status:'DONE',
    content:"Created At: 2026-12-31T02:00:00+08:00\nCompleted At: 2026-12-31T02:00:01+08:00\nThe tool's output was truncated due to being too long. You can find the full output in a file at "+fileUri+".\n\nHere is a preview with the middle of the output truncated:\n..."
  })+'\n')
  const msg=agy('PostInvocation').injectSteps[0].systemMessage.systemMessage
  assert.match(msg,/已登记的结构项通过/)
  void artifactDir
})

test('T6 (P1-6): no-workspace AGY brain/<uuid>/scratch dirs share one stable session bucket',t=>{
  const root=temp(t),env={SLD_HOME:path.join(root,'state')}
  chooseLocal(env)
  const book=path.join(root,'book')
  fs.mkdirSync(book,{recursive:true})
  fs.writeFileSync(path.join(book,'AGENTS.md'),'Demo')
  fs.writeFileSync(path.join(book,'.plan.json'),JSON.stringify({
    base:['AGENTS.md'],products:'products',notes:'notes',records:[],extras:{},
    packs:{extend:[],figma:[],ui:[],assets:[],review:[]}
  }))
  const base=path.join(root,'.gemini','antigravity')
  const cwd1=path.join(base,'brain','11111111-1111-1111-1111-111111111111','scratch')
  const cwd2=path.join(base,'brain','22222222-2222-2222-2222-222222222222','scratch')
  assert.equal(stableCwd(cwd1),stableCwd(cwd2))
  assert.equal(stableCwd(cwd1),path.join(base,'scratch'))
  const run1=(...a)=>cli([...a,'--session=agy-one'],env,cwd1,()=>({root:book,id:'a'.repeat(40),public:true}))
  const run2=(...a)=>cli([...a,'--session=agy-two'],env,cwd2,()=>({root:book,id:'a'.repeat(40),public:true}))
  run1('route','design')
  run1('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  const listed=run2('resume')
  assert.match(listed,/Demo/)
  const taken=run2('resume',listed.split(' · ')[0].trim(),'takeover','旧会话已停止')
  assert.match(taken,/已接管/)
})

test('T7 (P1-7): ask_question same-turn route command clears ask mode and keeps both-mode sequence',t=>{
  const {root,env,task}=workspace(t)
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'ask-conv',cwd:root,...overrides
  },env)
  const m1=agy('PreInvocation',{invocationNum:0,lastUserInput:'原型和设计稿都要'}).injectSteps[0].systemMessage.systemMessage
  assert.match(m1,/route prd 或 route design/)
  const w=task(m1)
  assert.match(w.run('route','prd'),/后续阶段 design/)
  assert.match(w.run('source'),/--pin=prd:/)
})

test('T8 (P1-8): invoke_subagent image-generator is gated while research and browser pass through',t=>{
  const {root,env,task}=workspace(t)
  const settings=JSON.parse(fs.readFileSync(path.join(project,'adapters','antigravity','hooks.json'),'utf8'))['sld-design']
  assert.ok(new RegExp(settings.PreToolUse[0].matcher).test('invoke_subagent'))
  const agy=(hookEventName,overrides={})=>antigravity({
    hookEventName,conversationId:'sub-img-conv',cwd:root,lastUserInput:'/sld design Demo',...overrides
  },env)
  const ctx=agy('PreInvocation',{invocationNum:0}).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('route','design')
  const start=w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  w.run('read',start.match(/read ([0-9a-f]{10})/)[1])
  w.run('plan','Demo','Only 1:1','checks')
  assert.equal(agy('PreToolUse',{toolCall:{id:'i1',name:'invoke_subagent',args:{TypeName:'image-generator',Prompt:'draw hero'}}}).decision,'deny')
  assert.deepEqual(agy('PreToolUse',{toolCall:{id:'i2',name:'invoke_subagent',args:{TypeName:'research',Prompt:'search files'}}}),{})
  assert.deepEqual(agy('PreToolUse',{toolCall:{id:'i3',name:'invoke_subagent',args:{TypeName:'browser',Prompt:'open page'}}}),{})
})

test('T9 (P1-9): sld-reviewer subagent session produces no orphan state and no injected prompt',t=>{
  const {root,env}=workspace(t)
  const reviewerPrompt='请核验本次 SLD 正式 UI 截图是否存在截字与重叠。'
  assert.deepEqual(antigravity({
    hookEventName:'PreToolUse',conversationId:'parent-conv',cwd:root,lastUserInput:'/sld design Demo',
    toolCall:{id:'rv1',name:'invoke_subagent',args:{TypeName:'sld-reviewer',Prompt:reviewerPrompt}}
  },env),{})
  assert.deepEqual(antigravity({
    hookEventName:'PreInvocation',invocationNum:0,conversationId:'reviewer-conv',cwd:root,lastUserInput:reviewerPrompt
  },env),{})
  assert.deepEqual(antigravity({
    hookEventName:'PreInvocation',invocationNum:0,conversationId:'reviewer-conv-2',cwd:root,lastUserInput:'[SLD-REVIEWER] 检查 UI 截图'
  },env),{})
  assert.equal(fs.existsSync(path.join(env.SLD_HOME,'sessions')),false)
})

test('T10 (P1-10): maintenance/install/uninstall prompts with bare SLD stay outside workflow',t=>{
  const {root,env}=workspace(t,false)
  for(const text of ['卸载已安装的 SLD。请帮我安装 SelfLearningDesign（SLD）','检查一下 SLD 插件跟 AGY 兼不兼容']){
    assert.equal(pluginMaintenance(text),true,text)
    assert.equal(selected(text),false,text)
    assert.deepEqual(antigravity({hookEventName:'PreInvocation',invocationNum:0,conversationId:'maint',cwd:root,lastUserInput:text},env),{})
  }
  assert.equal(fs.existsSync(env.SLD_HOME),false)
  for(const text of ['@sld upd','upd','请用 SLD 画原型']){
    assert.equal(pluginMaintenance(text),false,text)
    assert.equal(selected(text),true,text)
  }
})

test('T11 (P2-11): Chinese @sld prompts default to zh-CN while explicit uiLocale wins',t=>{
  const {root,env}=workspace(t)
  const zh=antigravity({hookEventName:'PreInvocation',invocationNum:0,conversationId:'loc-zh',cwd:root,lastUserInput:'@sld 配置同步'},env)
  assert.match(zh.injectSteps[0].systemMessage.systemMessage,/[\u4e00-\u9fff]{4,}/)
  const en=antigravity({hookEventName:'PreInvocation',invocationNum:0,conversationId:'loc-en',cwd:root,lastUserInput:'@sld',uiLocale:'en-US'},env)
  assert.match(en.injectSteps[0].systemMessage.systemMessage,/What would you like to do\?/)
})

test('T12 (P2-12): AGY modelName, application and LS clientVersion are recorded cleanly in review',t=>{
  const {root,env,task}=workspace(t)
  const subEnv={...env,ANTIGRAVITY_LS_VERSION:'hub-2.42.0'}
  const ctx=antigravity({
    hookEventName:'PreInvocation',invocationNum:0,conversationId:'rev-env',cwd:root,
    lastUserInput:'@sld design Demo',modelName:'Gemini Carbon (Medium)',
    artifactDirectoryPath:'C:/Users/demo/.gemini/antigravity/brain/id'
  },subEnv).injectSteps[0].systemMessage.systemMessage
  const w=task(ctx)
  w.run('start','extend','Demo','TEST','--pin=public:'+'a'.repeat(40))
  const review=JSON.parse(w.run('review'))
  assert.equal(review.environment[0].client,'agy')
  assert.equal(review.environment[0].application,'Antigravity App')
  assert.equal(review.environment[0].clientVersion,'2.42.0')
  assert.equal(review.environment[0].provider,'google')
  assert.equal(review.environment[0].model,'gemini-carbon')
  assert.equal(review.environment[0].effort,'medium')
})

test('T13 (P2-13): AGY installer packages README.md and plugin.json metadata including license',t=>{
  const root=temp(t)
  const res=install('agy',path.join(root,'plugins'))
  assert.ok(fs.existsSync(path.join(res.target,'README.md')))
  const manifest=JSON.parse(fs.readFileSync(path.join(res.target,'plugin.json'),'utf8'))
  assert.equal(manifest.license,'PolyForm-Noncommercial-1.0.0')
  assert.equal(manifest.homepage,'https://github.com/Bluenessdrops/SLD-Plugin')
  assert.equal(Array.isArray(manifest.suggestedPrompts),true)
  assert.equal(manifest.suggestedPrompts.length,3)
  const reviewer=fs.readFileSync(path.join(res.target,'agents','sld-reviewer.md'),'utf8')
  assert.match(reviewer,/model:\s*inherit/)
})
