import {chooseLocal} from './storage-fixture.mjs'
import {verifiedHost} from './production-fixture.mjs'
import {approve,initial,revision,propose,seen} from './prd-fixture.mjs'
import {baseline} from './ui-fixture.mjs'
import {card,mockTools} from './ui-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {cli,hook,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {observe,scan,update,alertLevel} from '../plugins/sld/hooks/monitor.mjs'
import {classify} from '../plugins/sld/skills/sld/scripts/router.mjs'

function setup(t,mode='extend',host){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-rt-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={SLD_HOME:path.join(root,'local')}
  chooseLocal(env)
  const id='a'.repeat(40),prd=mode==='prd'
  const simulated=verifiedHost(()=>JSON.parse(fs.readFileSync(pathsFor(root,'old',env).file)))
  const runAs=(who,...args)=>cli([...args,'--session='+who],env,root,()=>({root,id,prd}),undefined,{...simulated,...host})
  const run=(...args)=>runAs('old',...args)
  fs.writeFileSync(path.join(root,'entry.md'),'short entry')
  fs.writeFileSync(path.join(root,'review.md'),'check this revision')
  fs.writeFileSync(path.join(root,'.plan.json'),JSON.stringify({base:['entry.md'],products:'products',records:[],notes:'notes',extras:{},packs:{extend:[],concept:[],component:[],ui:[],figma:[],board:[],document:[],review:['review.md']}}))
  const payload={cwd:root,session_id:'old',turn_id:'turn'}
  const ack=(msg,who='old')=>{
    while(msg.includes('【尾码】'))msg=runAs(who,'read',msg.match(/read ([a-f0-9]{10})/)[1])
    return msg
  }
  ack(run('start',mode,'P','F',...(prd?['board','--pin=prd:'+id]:['--pin=public:'+id])))
  run('plan','source','scope','method')
  baseline(run,env,payload)
  const action=(tag,code='',who='old')=>hook({...payload,session_id:who,hook_event_name:'PreToolUse',tool_use_id:'call',
    tool_name:'figma_use_figma',tool_input:{description:'[SLD:'+tag+'] work',fileKey:'F',code:"const n=await figma.getNodeByIdAsync('1:1');"+code}},env)
  const denied=(...a)=>action(...a).hookSpecificOutput?.permissionDecision==='deny'
  const verify=()=>{
    if(prd)approve(run)
    run('change','manual')
    ack(run('add','review'))
    run('evidence','structure','通过','new')
    run('evidence','render','通过','new')
    if(prd)run('round','check',seen())
  }
  return {root,env,payload,run,runAs,ack,verify,denied}
}

test('approval to expand never grants component, style or variable permissions',async t=>{
  const fixture=setup(t)
  const {run,ack,denied}=fixture
  const {structure,image}=mockTools(fixture)
  const c=card()
  run('add','component')
  assert(denied('draft','figma.createPaintStyle()'))
  assert(denied('component','figma.createComponent()'))
  assert(denied('batch'))
  run('scope',JSON.stringify([c.spec]))
  run('change','manual')
  ack(run('add','review'))
  await structure(c)
  image(c)
  run('sample','edge case')
  assert(denied('batch'))
  run('expand','scope confirmed')
  assert(denied('component','figma.variables.createVariable()'))
  run('engineer','component','approved components only')
  assert(denied('component','figma.createTextStyle()'))
  assert(denied('draft','figma.createComponent()'))
  assert(!denied('component','figma.createComponent()'))
})
test('existing variable binding is allowed on a draft',t=>{
  const f=setup(t)
  f.run('scope',JSON.stringify([card().spec]))
  assert(!f.denied('draft','instance.setBoundVariable("width",v)'))
})
test('PRD flow has separate approval and unresolved Qs prevent an unqualified pass',t=>{
  const {run,verify,denied,env,payload}=setup(t,'prd')
  assert.equal(classify('/sld grill me').mode,'prd')
  assert(denied('prd-batch'))
  verify()
  run('sample','flow','verified')
  assert(denied('prd'))
  run('expand','confirmed')
  run('decision','Q01','open','rule')
  assert(denied('prd-batch'))
  assert.throws(()=>run('finish','通过','ok'),/review/)
  verify()
  assert.throws(()=>run('finish','通过','ok'),/关键决策/)
  run('decision','Q01','confirmed','scope')
  assert(denied('prd-batch'))
  verify()
  run('sample','flow','new basis')
  run('expand','confirmed new decision')
  assert(denied('prd-batch'))
  approve(run);baseline(run,env,payload)
  assert(!denied('prd-batch'))
})
test('recovery preserves pending writes and decisions, invalidates evidence and prevents stale writes',t=>{
  const {root,env,run,runAs,denied,ack}=setup(t,'prd')
  run('decision','Q01','confirmed','choice')
  run('checkpoint','recheck page')
  run('round','first',JSON.stringify(initial))
  assert(!denied('prd'))
  const next=(...args)=>runAs('new',...args)
  const id=next('resume').split(' ')[0]
  assert.match(next('resume',id),/choice/)
  assert.throws(()=>next('resume',id,'takeover'))
  assert.match(next('resume',id,'takeover','old stopped'),/recheck page/)
  assert(denied('prd'))
  assert(denied('prd','','new'))
  assert.throws(()=>next('recovered','checked'),/待定/)
  assert.match(next('decisions'),/choice/)
  ack(next('read'),'new')
  next('reconcile','exists')
  next('recovered','confirmed node')
  baseline(next,env,{cwd:root,session_id:'new'})
  assert(denied('prd','','new'))
  approve(next)
  baseline(next,env,{cwd:root,session_id:'new'})
  assert(!denied('prd','','new'))
})
test('portable checkpoints stay separate from design handoffs and other modes',t=>{
  const {run}=setup(t,'prd')
  run('checkpoint','open questions','portable')
  assert.match(run('transfer','prd','P','show'),/open questions/)
  assert.throws(()=>run('transfer','design','P','show'))
  run('cancel','done')
  assert.doesNotMatch(run('transfer','design','P','show'),/open questions/)
})
test('watcher is opt-in, throttles repeated failures, clears on success or user wait and stores no bodies',t=>{
  const {env,payload,run}=setup(t,'prd')
  const folder=path.join(env.SLD_HOME,'monitor')
  const event=(status,at)=>observe({...payload,hook_event_name:'PostModelRequest',status,error:'sensitive',prompt:'sensitive'},env,at)
  event('failed',1)
  assert(!fs.existsSync(folder))
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder,'enabled.json'),JSON.stringify({token:'active',delay:180000}))
  const log=[],sent=new Set()
  const check=now=>scan(env,'active',sent,now,x=>log.push(x))
  event('failed',1);event('failed',200)
  check(179999);assert.deepEqual(log,[])
  check(180001);check(180020);check(600020)
  assert.deepEqual(log,['retry','persistent'])
  for(const f of fs.readdirSync(folder))assert(!fs.readFileSync(path.join(folder,f),'utf8').includes('sensitive'))
  event('completed',610000);check(900000)
  event('failed',910000);event('failed',910010)
  run('wait','user');check(1600000)
  assert.equal(log.length,2)
  assert.throws(()=>run('change','ignored'),/等待/)
  assert(scan(env,'disabled',sent)===false)
  assert(pathsFor(payload.cwd,'old',env).file.endsWith('state.json'))
})
test('a single ordinary request cannot be mislabeled a retry',()=>{
  const s=update(null,{hook_event_name:'PreModelRequest'},1)
  assert.equal(alertLevel(s,200000),'')
  assert.equal(alertLevel(s,610000),'slow')
  assert.equal(alertLevel(update(s,{hook_event_name:'Interrupt'},20),610000),'')
})

function uiTask(t,cards=[card()]){
  const f=setup(t)
  f.run('scope',JSON.stringify(cards.map(c=>c.spec)))
  f.run('change','fixture')
  f.ack(f.run('add','review'))
  f.run('handoff','skip','fixture')
  const pass=()=>f.run('finish','通过','fixture')
  return {...f,...mockTools(f),pass,c:cards[0]}
}

for(const [reason,defect,pattern] of [
  ['nested text icon',c=>Object.assign(c.icon.children[0],{type:'TEXT',characters:'x'}),/图标中有 TEXT/],
  ['missing shape',c=>c.icon.children=[],/缺少可见图形/],
  ['row direction',c=>c.tree.layoutMode='VERTICAL',/HORIZONTAL，实测 VERTICAL/],
  ['fixed row width',c=>c.tree.layoutSizingHorizontal='FIXED',/FILL，实测 FIXED/],
  ['fill on label',c=>c.label.layoutSizingHorizontal='FILL',/HUG，实测 FILL/],
  ['absolute button',c=>c.button.layoutPositioning='ABSOLUTE',/AUTO，实测 ABSOLUTE/],
  ['gap and padding',c=>Object.assign(c.button.absoluteBoundingBox,{x:311,width:36}),/间距 期望 6，实测 2.*距根右侧 期望 12，实测 6/],
  ['missing measurement',c=>delete c.tree.layoutMode,/结构未验证/]
]){
  test('UI rejects '+reason+' before sample, expansion and delivery',async t=>{
    const {run,c,structure,image,pass,denied}=uiTask(t)
    defect(c)
    await structure(c)
    image(c)
    for(const attempt of [()=>run('sample','ok'),()=>run('expand','approved'),pass])
      assert.throws(attempt,pattern)
    assert(denied('batch'))
    assert.match(run('finish','未验证','fixture'),/记录为未验证/)
  })
}
test('UI manual text cannot replace either tool',t=>{
  const {run,pass}=uiTask(t)
  for(const type of ['structure','render'])for(const label of ['通过','不通过'])
    assert.throws(()=>run('evidence',type,label),/手填/)
  assert.throws(pass,/结构未验证/)
})
test('UI correct shapes, normal text, sizing and visual signoff pass',async t=>{
  const {pass,c,structure,image}=uiTask(t)
  assert.match(await structure(c),/结构项通过/)
  image(c)
  assert.match(pass(),/记录为通过/)
})
test('UI visually rejected sample cannot be expanded or relabelled',async t=>{
  const {run,c,structure,image,pass}=uiTask(t)
  await structure(c)
  image(c,'不通过')
  assert.throws(()=>run('visual',c.tree.id,'通过','again'),/重新取图/)
  assert.throws(pass,/目检不通过/)
})
test('UI missing second target, wrong root and wrong file cannot satisfy coverage',async t=>{
  const a=card(),b=card('2:1')
  const {run,structure,image,pass,send}=uiTask(t,[a,b])
  await structure(a);image(a)
  await structure(b,data=>({...data,tree:{...data.tree,id:a.tree.id}}))
  send('get_screenshot',{fileKey:'other',nodeId:b.tree.id})({content:[{type:'image',data:'mock'}]})
  assert.throws(()=>run('visual',b.tree.id,'通过','again'),/先取/)
  assert.throws(pass,/2:1 结构未验证/)
  await structure(b);image(b)
  assert.match(pass(),/记录为通过/)
})
test('UI stale probe and refresh with no result invalidate old proof',async t=>{
  const {run,structure,image,c,send,pass}=uiTask(t)
  await structure(c);image(c)
  const code=run('probe',c.tree.id)
  const late=send('use_figma',{code,description:'[SLD:read] check'})
  assert.throws(pass,/结构未验证/)
  await structure(c);image(c)
  late({isError:true})
  assert.match(pass(),/记录为通过/)
})
test('UI changed plan cannot reuse a prior sample or expand',async t=>{
  const {run,c,structure,image,denied,pass}=uiTask(t)
  await structure(c);image(c)
  run('sample','ok')
  run('plan','source','other scope','method')
  assert.throws(()=>run('expand','ok'),/等待/)
  assert.throws(pass,/等待/)
  assert(denied('batch'))
})
test('UI authorized batch write cannot inherit sample evidence',async t=>{
  const {run,ack,c,structure,image,send,pass}=uiTask(t)
  await structure(c);image(c)
  run('sample','ok')
  run('expand','approved scope')
  send('use_figma',{description:'[SLD:batch] fixture',code:"await figma.getNodeByIdAsync('1:1')"})('ok')
  ack(run('add','review'))
  assert.throws(pass,/结构未验证/)
})
test('UI stale stamp, wrong template and truncated screenshot are insufficient',async t=>{
  const {run,structure,image,c,send,pass}=uiTask(t)
  await structure(c,data=>({...data,stamp:'wrong'}))
  send('use_figma',{description:'[SLD:read] something',code:'return 1'})('ok')
  image(c)
  assert.throws(pass,/结构未验证/)
  await structure(c)
  send('get_screenshot',{nodeId:c.tree.id})('ok')
  assert.throws(pass,/截图或目检未验证/)
  assert.match(run('finish','不通过','fixture'),/记录为不通过/)
})

test('UI omitted dot glyphs inside a checked root cause a review without copying text',async t=>{
  const a=card()
  a.spec.icons=[]
  a.icon.children=[{id:'1:5',type:'TEXT',characters:'•\n•'}]
  const {run,structure,image,pass}=uiTask(t,[a])
  await structure(a)
  image(a)
  assert.throws(()=>run('sample','looks good'),/独立点号文本未分类/)
  assert.throws(pass,/独立点号文本未分类/)
})
test('UI no visible shape inside hidden ancestor cannot pass',async t=>{
  const {c,structure,image,pass}=uiTask(t)
  c.button.visible=false
  await structure(c);image(c)
  assert.throws(pass,/结构未验证/)
})
test('UI sample cannot cover a batch-only sibling at delivery',async t=>{
  const a=card(),b=card('2:1')
  b.spec.sample=false
  const {run,structure,image,pass}=uiTask(t,[a,b])
  await structure(a);image(a)
  run('sample','selected')
  run('expand','approved')
  assert.throws(pass,/2:1 结构未验证/)
  await structure(b);image(b)
  assert.match(pass(),/记录为通过/)
})
test('local workflow without evidence stays unverified',t=>{
  const {run,ack}=setup(t)
  run('cancel','fixture change')
  ack(run('start','extend','P','local','--pin=public:'+'a'.repeat(40)))
  run('plan','source','scope','method')
  run('change','local')
  ack(run('add','review'))
  run('handoff','skip','fixture')
  assert.throws(()=>run('finish','通过','text'),/structure/)
  assert.match(run('finish','未验证','no local adapter'),/记录为未验证/)
})

for(const [name,change,expected] of [
  ['image-only rectangle',c=>c.icon.children=[{id:'1:5',type:'RECTANGLE',fills:[{type:'IMAGE'}]}],/缺少可见图形/],
  ['empty vector path',c=>c.icon.children=[{id:'1:5',type:'VECTOR',fills:[{type:'SOLID'}],vectorPaths:[]}],/缺少可见图形/],
  ['unregistered overlap',c=>{c.spec.gaps=[];c.label.absoluteBoundingBox.width+=15},/重叠/],
  ['clipped action',c=>{c.tree.clipsContent=true;c.button.absoluteBoundingBox.y+=90},/裁切容器/],
  ['cross axis drift',c=>{c.tree.counterAxisAlignItems='CENTER';c.button.absoluteBoundingBox.y+=8},/交叉轴/],
  ['undeclared symbolic glyph',c=>{c.spec.icons=[];c.icon.children=[{id:'1:5',type:'TEXT',characters:'🔍'}]},/独立符号/]
]){
  test('UI flags '+name+' and allows a corrected retry',async t=>{
    const c=card()
    change(c)
    const {structure,image,pass}=uiTask(t,[c])
    await structure(c);image(c)
    assert.throws(pass,expected)
    const fixed=card()
    await structure(fixed);image(fixed)
    assert.match(pass(),/记录为通过/)
  })
}
test('classified ellipsis stays text, copy exception cannot excuse a text icon',async t=>{
  const c=card()
  c.label.children[0].characters='…'
  c.spec.copy=['1:7','1:5']
  const {structure,image,pass}=uiTask(t,[c])
  c.icon.children=[{id:'1:5',type:'TEXT',characters:'…'}]
  await structure(c);image(c)
  assert.throws(pass,/图标中有 TEXT/)
  c.icon.children=[{id:'1:5',type:'VECTOR',fills:[{type:'SOLID'}],vectorPaths:[{data:'M0 0L2 2Z'}]}]
  await structure(c);image(c)
  assert.match(pass(),/记录为通过/)
})
test('same-file writes require verified IDs and respect excluded direct references',t=>{
  const {run,denied,payload,env}=setup(t)
  run('targets','1:1','2:1')
  assert(denied('draft'))
  baseline(run,env,payload)
  run('scope',JSON.stringify([card().spec]))
  assert(denied('draft',"await figma.getNodeByIdAsync('2:1')"))
  assert(!denied('draft'))
})
test('read-only followup and an explicit wait survive independently',t=>{
  const {run,denied,payload,env}=setup(t)
  run('scope',JSON.stringify([card().spec]))
  const prompt=text=>hook({...payload,hook_event_name:'UserPromptSubmit',prompt:text},env)
  run('wait','approval')
  prompt('现在只讨论，先不要改稿')
  assert(denied('draft'))
  prompt('继续')
  assert(denied('draft'))
  run('continue','resume production')
  assert(denied('draft'))
  run('continue','user confirmed sample')
  prompt('SLD 严格盲评')
  assert(denied('draft'))
  run('continue','review complete')
  assert(!denied('draft'))
})
test('an asset-only grant cannot start page production',t=>{
  const {run,denied}=setup(t)
  run('add','component')
  run('engineer','only','variable','variables only')
  assert(denied('draft'))
  assert(denied('component','figma.createComponent()'))
  assert(!denied('component','figma.variables.createVariable()'))
})
test('same-machine takeover keeps sample waiting, clears engineering and batch authority',async t=>{
  const f=uiTask(t)
  await f.structure(f.c);f.image(f.c)
  f.run('sample','good')
  const next=(...args)=>f.runAs('new',...args)
  next('resume',next('resume').split(' ')[0],'takeover','old stopped')
  f.ack(next('read'),'new')
  next('recovered','checked')
  assert.match(next('status'),/等待 approval/)
  next('continue','approved')
  baseline(next,f.env,{...f.payload,session_id:'new'})
  next('scope',JSON.stringify([f.c.spec]))
  assert(f.denied('batch','','new'))
  assert(!f.denied('draft','','new'))
})
test('local runtime requires a separate observation, rejected facts cannot pass',t=>{
  const {run,ack}=setup(t)
  run('cancel','new')
  ack(run('start','extend','P','local','--pin=public:'+'a'.repeat(40)))
  run('plan','source','editor','keyboard --runtime')
  run('change','tested locally')
  ack(run('add','review'))
  run('handoff','skip','fixture')
  const pass=()=>run('finish','通过','result')
  run('evidence','structure','不通过','wrong image')
  run('evidence','render','通过','desktop')
  assert.throws(pass,/不通过/)
  run('evidence','structure','通过','corrected')
  assert.throws(pass,/runtime/)
  run('evidence','runtime','通过','checked retry and keyboard')
  assert.match(pass(),/记录为通过/)
})
test('a new file can only bind the file key in its response',t=>{
  const {run,ack,env,payload}=setup(t)
  run('cancel','new')
  ack(run('start','extend','P','new','--pin=public:'+'a'.repeat(40)))
  run('plan','new','new file','layout')
  const evt={...payload,tool_name:'figma_create_new_file',tool_use_id:'new',tool_input:{}}
  assert.notEqual(hook({...evt,hook_event_name:'PreToolUse'},env).hookSpecificOutput?.permissionDecision,'deny')
  hook({...evt,hook_event_name:'PostToolUse',tool_response:{structuredContent:{fileKey:'created-A'}}},env)
  assert.throws(()=>run('bind','other-B'),/回执/)
  assert.match(run('bind','created-A'),/created-A/)
})

test('reused call ID and failed refresh cannot recycle prior render evidence',t=>{
  const {run,env,payload,ack}=setup(t,'prd')
  const send=(hook_event_name,tool_name,tool_use_id,tool_response)=>hook({...payload,hook_event_name,tool_name,
    tool_use_id,tool_response,tool_input:{fileKey:'F',nodeId:'1:1',description:'[SLD:prd] work'}},env)
  const pre=(tool,id)=>send('PreToolUse',tool,id)
  const post=(tool,id,answer)=>send('PostToolUse',tool,id,answer)
  run('round','first',JSON.stringify(initial))
  assert.notEqual(pre('figma_use_figma','w').hookSpecificOutput?.permissionDecision,'deny')
  post('figma_use_figma','w','ok')
  ack(run('add','review'))
  const image='figma_get_screenshot'
  pre('figma_get_metadata','bad')
  post(image,'bad','ok')
  const proof=()=>run('evidence','render','通过','observed')
  assert.throws(proof,/回执/)
  pre(image,'good')
  post(image,'good',{content:[{type:'image',data:'mock'}]})
  proof()
  pre(image,'fresh')
  post(image,'fresh',{isError:true})
  assert.throws(proof,/回执/)
})
test('cancel after an uncertain write warns and prevents duplicate submission',t=>{
  const {run,ack,denied}=setup(t)
  run('scope',JSON.stringify([card().spec]))
  assert(!denied('draft'))
  assert.match(run('cancel','switch'),/待核实/)
  assert.match(run('status'),/待核实/)
  ack(run('start','extend','P','F','--pin=public:'+'a'.repeat(40)))
  run('plan','source','scope','checks')
  assert.throws(()=>run('targets','1:1'),/reconcile/)
  run('reconcile','observed the result')
  run('targets','1:1')
})
test('delivery and approval for a previous target cannot be reused',async t=>{
  const f=uiTask(t)
  await f.structure(f.c);f.image(f.c)
  f.run('sample','pass')
  f.run('expand','approved')
  f.run('plan','new','other target','new checks')
  assert(f.denied('batch'))
  assert.throws(f.pass,/review/)
  assert.match(f.run('status'),/UI 范围 0/)
})
test('import operations cannot write during sample review',async t=>{
  const f=uiTask(t)
  await f.structure(f.c);f.image(f.c)
  f.run('sample','pass')
  for(const method of ['send_code_to_figma','html_to_figma']){
    const result=hook({...f.payload,hook_event_name:'PreToolUse',tool_name:'mcp__codex_apps__figma_'+method,
      tool_use_id:method,tool_input:{fileKey:'F'}},f.env)
    assert.match(result.hookSpecificOutput.permissionDecisionReason,/样稿待确认/)
  }
})

test('a nested fixed list cannot pass an outer-only scope, while declared icon sizes remain valid',async t=>{
  const f=uiTask(t),c=f.c
  const wrapper={id:'1:80',type:'FRAME',layoutMode:'VERTICAL',layoutSizingHorizontal:'FILL',layoutSizingVertical:'HUG',
    absoluteBoundingBox:{x:0,y:10,width:320,height:40},children:[]}
  const inner={...wrapper,children:[],id:'1:81',layoutMode:'HORIZONTAL',layoutSizingHorizontal:'FIXED',
    absoluteBoundingBox:{x:0,y:10,width:320,height:40}}
  wrapper.children.push(inner)
  c.tree.children=[wrapper]
  c.spec.layout=c.spec.layout.slice(0,1)
  c.spec.gaps=[];c.spec.pads=[];c.spec.icons=[]
  f.run('scope',JSON.stringify([c.spec]))
  for(const width of [320,430]){
    c.tree.absoluteBoundingBox.width=width
    wrapper.absoluteBoundingBox.width=width
    assert.match(await f.structure(c),/未验证.*1:80 → 1:81.*FIXED/)
    f.image(c)
    assert.throws(()=>f.run('sample','looks right'),/1:81/)
  }
  c.spec.layout.push({id:inner.id,x:'FILL',y:'HUG'})
  f.run('scope',JSON.stringify([c.spec]))
  assert.match(await f.structure(c),/期望 FILL，实测 FIXED/)
  inner.layoutSizingHorizontal='FILL';inner.absoluteBoundingBox.width=430
  assert.match(await f.structure(c),/结构项通过/)
  inner.children=[c.icon]
  c.spec.icons=[c.icon.id]
  c.icon.layoutSizingHorizontal='FIXED'
  c.icon.layoutMode='HORIZONTAL'
  c.icon.absoluteBoundingBox={x:0,y:10,width:24,height:24}
  f.run('scope',JSON.stringify([c.spec]))
  assert.match(await f.structure(c),/结构项通过/)
})

test('coverage checks vertical sizing and ignores hidden and absolute children',async t=>{
  const {c,run,structure}=uiTask(t)
  c.tree.layoutSizingVertical='FILL'
  c.tree.layoutMode='HORIZONTAL'
  c.spec.layout=[{id:c.tree.id,x:'FILL',y:'FILL',mode:'HORIZONTAL'}]
  c.spec.icons=[];c.spec.gaps=[];c.spec.pads=[]
  c.tree.children=[c.label]
  run('scope',JSON.stringify([c.spec]))
  assert.match(await structure(c),/垂直 FIXED/)
  c.label.visible=false
  assert.match(await structure(c),/结构项通过/)
  c.label.visible=true
  c.label.layoutPositioning='ABSOLUTE'
  assert.match(await structure(c),/结构项通过/)
})

test('trial hooks reject changes, stale receipts and missing proof, accept a matching new probe',async t=>{
  const c=card()
  c.spec.behavior={basis:'Q01 fixed action',widths:[320,430],icons:['1:3']}
  const f=uiTask(t,[c]),code=f.run('trial','1:1')
  const input={description:'[SLD:trial]',code}
  const rejected=diff=>assert.throws(()=>f.send('use_figma',{...input,...diff}),/副本测试/)
  rejected({})
  await f.structure(c)
  rejected({code:code+' '});rejected({fileKey:'wrong'})
  f.image(c)
  assert.throws(f.pass,/自适应场景未验证/)
  const submit=body=>f.send('use_figma',input)({structuredContent:body})
  const stamp=code.match(/"([a-f0-9-]+\/1)"/)[1]
  const data={stamp,cleaned:true,results:[353,320,430].map((w,i)=>({scenario:i?'w'+w:'base',
    nodes:{'1:1':{w,h:40},'1:3':{w:26,h:40,outside:false,overlap:[]}}}))}
  assert.match(submit({...data,stamp:'outdated'}),/未验证/)
  assert.throws(f.pass,/未验证/)
  assert.match(submit(data),/场景通过/)
  assert.match(f.pass(),/记录为通过/)
})

test('design changes preserve decision provenance and priority tasks until explicitly resolved',t=>{
  const {run}=setup(t)
  run('decision','Q01','confirmed','fixed','first','brief')
  run('decision','Q01','confirmed','hug','font grows','user')
  assert.match(run('decisions','history','Q01'),/font grows/)
  assert.doesNotMatch(run('decisions'),/fixed/)
  run('todo','add','真机未验证')
  run('todo','add','真机未验证')
  assert.equal(JSON.parse(run('todo')).length,1)
  assert.match(run('status'),/真机未验证.*|未验证/)
  assert.throws(()=>run('todo','resolve','1'))
  assert.doesNotMatch(run('todo','resolve','1','proof'),/真机未验证/)
})

test('repair and recurrence flow through real hook results, scope, review and handoff without pausing',async t=>{
  const {run,c,structure,ack,pass,image}=uiTask(t)
  c.tree.layoutSizingHorizontal='FIXED'
  await structure(c);await structure(c)
  assert.throws(()=>run('repair','A001','method','hint'))
  run('change','fix');run('repair','A001','调整内层','保护受力轴')
  ack(run('add','review'))
  c.tree.layoutSizingHorizontal='FILL'
  await structure(c)
  assert.equal(JSON.parse(run('review')).acceptance.issues[0].status,'verified')
  run('change','later')
  c.tree.layoutSizingHorizontal='FIXED'
  await structure(c)
  const summary=JSON.parse(run('review')).acceptance
  assert.equal(summary.issues[0].occurrences,2)
  assert.match(summary.warnings[0],/严重警示/)
  assert(summary.measurements[0].elapsedMs>=0)
  assert.match(run('checkpoint','recurrence'),/严重警示/)
  assert.match(run('change','keep going'),/严重警示/)
  ack(run('add','review'))
  run('handoff','skip','fixture')
  await structure(c);image(c)
  assert.throws(pass,/实测 FIXED/)
})

test('handoff and missing proof surface without recording a defect',t=>{
  const f=uiTask(t)
  const report=JSON.parse(f.run('review')).acceptance
  assert.equal(report.issues.length,0)
  assert.match(f.run('checkpoint','check'),/结构待复验/)
  f.run('todo','add','Independent decision')
  assert.match(f.run('handoff','status','-'),/Independent decision/)
  assert.match(f.run('memory','show','P'),/Independent decision/)
})

test('screenshot and tool failure reasons remain visible until fresh proof, without false defects',async t=>{
  const f=uiTask(t)
  await f.structure(f.c)
  const send=()=>f.send('get_screenshot',{nodeId:f.c.spec.root})
  send()({isError:true,content:[{type:'text',text:'private diagnostic'}]})
  const first=f.run('checkpoint','continue')
  assert.match(first,/工具失败/)
  assert(!first.includes('private diagnostic'))
  send()({content:[{type:'text',text:'ok'}]})
  assert.match(f.run('checkpoint','continue'),/缺少截图/)
  assert.throws(f.pass,/未验证/)
  assert.equal(JSON.parse(f.run('review')).acceptance.issues.length,0)
  f.image(f.c)
  assert.doesNotMatch(f.run('status'),/缺少截图|工具失败/)
  assert.match(f.pass(),/记录为通过/)
})

function boardEvidence(all){
  return {prototypeEvidence:({target,revision})=>{
    const shared={target,revision,requirement:'Favorites'}
    const expected=[['01.c','empty','success',0,'暂无收藏'],['01.d','loading','loading',null,'加载中'],
      ['01.e','failed','failed',null,'连接中断'],['01.f','forbidden','forbidden',null,'无查看权限']].slice(0,all?4:1)
    const actions=id=>id==='01.e'?[{name:'重新加载',target:'reload',back:'list'}]:[]
    const rows=expected.map(([id,condition,,,visibleText])=>({id,condition,node:id,visibleText,actions:actions(id)}))
    return {plan:{...shared,source:'plan',actor:'author',rows},snapshot:()=>({...shared,current:true,source:'confirmed',
      conditions:expected.map(([id,,request,count,label])=>({id,request,count,node:id,allowedText:[label],actions:actions(id)}))}),
      inspect:()=>({...shared,actor:'other',source:'readback',
        rows:rows.map(x=>({...x,visible:true,exclusive:true,evidence:'independent fixture'}))})}
  }}
}
const savedSlots=[
  {id:'01.a',kind:'icon',label:'搜索'},
  {id:'01.b',kind:'image',ratio:'4:3',label:'封面图'},
  {id:'01.c',kind:'empty',result:'success',count:0,label:'暂无收藏'},
  {id:'01.d',kind:'loading',label:'加载中'},
  {id:'01.e',kind:'error',label:'连接中断',retry:'重新加载',tone:'#AD3525'},
  {id:'01.f',kind:'restricted',label:'无查看权限',tone:'#AD6200'},
  {id:'02',kind:'missing',q:'Q01',label:'详情图',when:'确认详情字段后补齐',tone:'#7046B6'},
  {id:'01.g',kind:'rule',q:'Q02',label:'排序依据',when:'影响首条记录',tone:'#7046B6'}]
function evidence(f){
  f.ack(f.run('add','review'))
  for(const part of ['structure','render'])f.run('evidence',part,'通过','按当前版图文核对')
}
test('first flow needs only intent, entry, action and visible outcome, supports a provisional sample',t=>{
  const f=setup(t,'prd',boardEvidence(true)),{run}=f
  assert.throws(()=>run('round','first',JSON.stringify({...initial,result:''})),/可见结果/)
  run('decision','Q01','open','详情字段')
  run('decision','Q02','deferred','排序规则')
  const r=JSON.parse(run('round','first',JSON.stringify({...initial,slots:savedSlots})))
  assert.equal(r.approved,true)
  assert.match(r.marks[6][2],/待确认 Q01/)
  run('change','展示主路径')
  assert.throws(()=>run('change','重复写入'),/旧确认/)
  evidence(f)
  assert.throws(()=>run('sample','flow','ok'),/round check/)
  run('round','check',seen(savedSlots))
  run('sample','flow','代表版')
  assert.throws(()=>run('expand','approved'),/关键决策/)
  assert.throws(()=>run('finish','通过','ready'),/首稿|关键决策/)
  assert.match(run('checkpoint','暂定稿'),/Q01/)
})
test('a clean first flow requires actual sample approval before final submission',t=>{
  const f=setup(t,'prd'),{run}=f
  run('round','first',JSON.stringify(initial));run('change','first')
  evidence(f);run('round','check',seen())
  assert.throws(()=>run('finish','通过','ok'),/首稿/)
  run('sample','flow','complete')
  run('expand','approved by owner')
  assert.match(run('finish','通过','verified'),/记录为通过/)
})
test('later conflicting observation invalidates an earlier successful slot check',t=>{
  const f=setup(t,'prd',boardEvidence(false)),{run}=f
  approve(run,{...revision,slots:[savedSlots[2]]})
  run('change','show empty')
  evidence(f);run('round','check',seen([savedSlots[2]]))
  const bad=JSON.parse(run('round','check',seen([{...savedSlots[2],kind:'loading'}])))
  assert.equal(bad.matched,false)
  assert.match(run('checkpoint','state'),/实际标记/)
  assert.throws(()=>run('finish','通过','ok'),/实际标记/)
  run('round','check',seen([savedSlots[2]]))
  assert.match(run('finish','通过','ok'),/记录为通过/)
})
test('blocked placeholder combinations never grant a write ticket',t=>{
  const {run,denied}=setup(t,'prd')
  for(const slots of [[{...savedSlots[2],result:'failure'}],[{...savedSlots[2],count:3}],
    [{...savedSlots[1],ratio:'0:0'}],[savedSlots[6]],[savedSlots[7]],
    [savedSlots[4],{...savedSlots[5],tone:savedSlots[4].tone}],[savedSlots[0],savedSlots[0]],
    [{...savedSlots[4],retry:savedSlots[4].label}],[{...savedSlots[3],label:'【待确认 Q01】'}]]){
    assert.throws(()=>run('round','first',JSON.stringify({...initial,slots})))
    assert(denied('prd'))
  }
})
const pin={file:'F',thread:'thread1',comment:'reply1',anchor:'07/列表',version:'1',state:'open'}
const notePin=(fields={})=>({...revision.changes[0],pin:{...pin,...fields}})
test('chat and repeated replies are merged and a changed reply reopens only its own scope',t=>{
  const {run}=setup(t,'prd')
  const a=propose(run,{...revision,changes:[...revision.changes,notePin(),notePin()]})
  assert.equal(a.draft.changes.length,1);assert.equal(a.draft.pins.length,1)
  assert(!JSON.stringify(a).includes('reply1'))
  assert.throws(()=>run('change','before approval'),/旧确认/)
  run('round','confirm',a.signature,'本轮全部')
  const dup=JSON.parse(run('round','add',JSON.stringify(notePin())))
  assert.equal(dup.approved,true)
  run('change','round1')
  assert(propose(run,{...revision,changes:[notePin()]}).unchanged)
  const next=propose(run,{...revision,changes:[notePin({version:'2'}),notePin({state:'reopened'}),notePin({comment:'reply2'})]})
  assert.equal(next.draft.pins.length,3)
  assert.equal(next.draft.changes.length,1)
  assert.throws(()=>run('round','confirm',a.signature,'stale'),/变化/)
})
test('conflicting chat and pin feedback invalidates partial approval until resolved',t=>{
  const {run}=setup(t,'prd')
  const first=approve(run)
  const cmd=JSON.stringify({...notePin(),text:'拒绝后停留'})
  const changed=JSON.parse(run('round','add',cmd))
  assert.equal(changed.approved,false)
  assert.throws(()=>run('round','confirm',first.signature,'stale'),/变化/)
  assert.throws(()=>run('round','confirm',changed.signature,'all'),/冲突/)
  assert.match(run('checkpoint','pending'),/意见冲突/)
  const merged=JSON.parse(run('round','resolve','reject','确认拒绝后回列表'))
  run('round','confirm',merged.signature,'已确认整轮')
  run('decision','Q01','confirmed','new decision')
  assert.throws(()=>run('change','outdated'),/旧确认/)
})
test('a missing anchor or wrong file remains visible and can be deferred without touching comments',t=>{
  const {run}=setup(t,'prd')
  const proposal=propose(run,{...revision,changes:[...revision.changes,{...notePin({file:'other'}),key:'unknown'},notePin({anchor:''})]})
  assert.equal(proposal.conflicts.length,2)
  assert.throws(()=>run('round','confirm',proposal.signature,'all'),/冲突/)
  run('round','defer','unknown','文件不符')
  const final=JSON.parse(run('round','defer','reject','落点已失效'))
  assert.match(run('status'),/待核对图钉/)
  run('round','confirm',final.signature,'只改已明确的部分')
  run('change','only approved')
  assert.match(run('checkpoint','progress'),/落点已失效/)
})
test('updates require post-confirmation baseline and cannot spend the ticket twice',t=>{
  const f=setup(t,'prd')
  const {run,env,payload,denied}=f
  approve(run)
  assert(denied('prd'))
  baseline(run,env,payload)
  const {send}=mockTools(f)
  const event={description:'[SLD:prd] changed area',code:"await figma.getNodeByIdAsync('1:1')"}
  const answer=send('use_figma',event)
  assert(denied('prd'))
  assert.match(answer('ok'),/已记录/)
  assert(denied('prd'))
  assert.equal(JSON.parse(run('round')).last.rev,1)
})
test('unknown write outcome requires reconciliation and no-effect repair needs fresh confirmation',t=>{
  const f=setup(t,'prd')
  const {run,env,payload,denied}=f
  const old=approve(run)
  baseline(run,env,payload)
  const answer=mockTools(f).send('use_figma',{description:'[SLD:prd]',code:"await figma.getNodeByIdAsync('1:1')"})
  assert.match(answer({isError:true}),/不明/)
  assert(denied('prd'))
  run('reconcile','absent','核实目标与写入前一致')
  const r=JSON.parse(run('round'))
  assert.equal(r.approved,false)
  assert.notEqual(r.signature,old.signature)
  assert.throws(()=>run('change','retry'),/旧确认/)
  run('round','confirm',r.signature,'原范围未变化')
  run('change','retry')
})
test('first board can create and bind a file once before its single drawing call',t=>{
  const {run,env,payload,ack}=setup(t,'prd')
  run('cancel','new project')
  ack(run('start','prd','P','new','board','--pin=prd:'+'a'.repeat(40)))
  run('plan','brief','one flow','structure and render')
  const evt={...payload,tool_name:'figma_create_new_file',tool_use_id:'new',tool_input:{}}
  const create=()=>hook({...evt,hook_event_name:'PreToolUse'},env).hookSpecificOutput?.permissionDecision
  assert.equal(create(),'deny')
  run('round','first',JSON.stringify(initial))
  assert.notEqual(create(),'deny')
  hook({...evt,hook_event_name:'PostToolUse',tool_response:{structuredContent:{fileKey:'created-A'}}},env)
  run('bind','created-A')
  assert.equal(create(),'deny')
  const e={...payload,tool_name:'figma_use_figma',tool_use_id:'draw',tool_input:{fileKey:'created-A',description:'[SLD:prd]',code:'figma.createFrame()'}}
  assert.notEqual(hook({...e,hook_event_name:'PreToolUse'},env).hookSpecificOutput?.permissionDecision,'deny')
})

test('a second inspection with missing links or refreshed proof cancels the earlier check',t=>{
  const f=setup(t,'prd'),{run}=f
  approve(run);run('change','initial');evidence(f)
  run('round','check',seen())
  assert.equal(JSON.parse(run('round','check',JSON.stringify({...JSON.parse(seen()),links:''}))).matched,false)
  assert.throws(()=>run('finish','通过','ok'),/缺少实际画面/)
  run('round','check',seen())
  run('evidence','structure','通过','刷新结构')
  assert.throws(()=>run('finish','通过','ok'),/round check/)
})
test('new scope, new placeholders and discarded plans cannot reuse an earlier ticket',t=>{
  const {run}=setup(t,'prd')
  const first=approve(run)
  const changed=JSON.parse(run('round','slots',JSON.stringify([savedSlots[0]])))
  assert.equal(changed.approved,false)
  assert.throws(()=>run('round','confirm',first.signature,'old'),/变化/)
  run('round','discard','上游需求改变')
  const repeat=propose(run)
  assert.notEqual(first.signature,repeat.signature)
  run('round','confirm',repeat.signature,'明确指令')
  run('targets','1:1,2:2')
  assert.throws(()=>run('change','stale'),/旧确认/)
})
test('a text-only screenshot response never verifies a board',t=>{
  const f=setup(t,'prd'),{run}=f
  run('round','first',JSON.stringify(initial))
  const {send}=mockTools(f)
  send('use_figma',{description:'[SLD:prd]',code:"await figma.getNodeByIdAsync('1:1')"})('ok')
  assert.match(send('get_screenshot',{nodeId:'1:1'})('ok'),/截图未验证/)
  assert.throws(()=>run('evidence','render','通过','看过'),/回执/)
})
test('failed write replay with same call ID and another script cannot consume the pending receipt',t=>{
  const {run,env,payload}=setup(t,'prd')
  run('round','first',JSON.stringify(initial))
  const evt={...payload,tool_name:'figma_use_figma',tool_use_id:'round',tool_input:{fileKey:'F',description:'[SLD:prd]',code:"await figma.getNodeByIdAsync('1:1')"}}
  hook({...evt,hook_event_name:'PreToolUse'},env)
  const answer=hook({...evt,hook_event_name:'PostToolUse',tool_input:{...evt.tool_input,code:'other'},tool_response:'ok'},env)
  assert.match(answer.hookSpecificOutput.additionalContext,/不一致/)
  assert.match(run('status'),/写入结果待核实/)
})
test('marker evidence gaps stay separate from defects, reappearing defects warn on the same ID',t=>{
  const f=setup(t,'prd'),{run}=f
  const data={...revision,slots:[savedSlots[0]]}
  const mismatch=()=>run('round','check',seen([{...savedSlots[0],kind:'image'}]))
  const report=()=>JSON.parse(run('review')).acceptance
  approve(run,data);run('change','edit');evidence(f)
  run('round','check',seen())
  assert.equal(report().issues.length,0)
  mismatch();mismatch()
  assert.equal(report().issues[0].occurrences,1)
  run('round','check',seen(data.slots))
  assert.equal(report().issues[0].status,'verified')
  approve(run,data);run('change','edit2');evidence(f)
  mismatch()
  assert.match(report().warnings[0],/严重警示.*修复后复发 1 次/)
  assert.equal(report().issues.length,1)
  assert.throws(()=>run('finish','通过','ok'),/实际标记/)
})
test('public PRD reads default questioning, revision and legend guides only where applicable',t=>{
  const {root,env,run}=setup(t,'prd')
  run('cancel','切换')
  const base=path.join(root,'references')
  fs.mkdirSync(base)
  for(const file of ['09-需求深度问询.md','08-需求执行效率与增量修订.md','10-需求板阅读与状态示例.md'])
    fs.writeFileSync(path.join(base,file),'required '+file)
  const source=()=>({id:'a'.repeat(40),root,prd:true,public:true})
  const start=(output)=>cli(['start','prd','P',output==='board'?'F':'local',output,'--pin=prd:'+'a'.repeat(40),'--session='+output],env,root,source)
  const board=start('board'),doc=start('document')
  assert.match(board,/需求深度问询.*增量修订.*阅读与状态示例/s)
  assert.match(doc,/需求深度问询/)
  assert.doesNotMatch(doc,/增量修订|阅读与状态示例/)
})

import {learn} from '../plugins/sld/skills/sld/scripts/learn.mjs'
import {moderate} from '../plugins/sld/skills/sld/scripts/experience.mjs'
async function localTrial(t){
  const f=setup(t),c=card(),scope={workflow:'design',product:'P',file:'F',section:'21:1',requirement:'original'}
  const item={title:'固定图标',category:'method',key:'fixed-icon',source:'example',
    scenario:'小尺寸图形',problem:'布局拉宽图标',cause:'随文字拉伸',solution:'指定固定槽位',rule:'控件中图标保持尺寸',
    exception:'自适应插图',evidence:'PrivateEvidence',status:'已验证'}
  const run=(op,data)=>learn(f.env,{},[op,'-'],{...scope,...data})
  run('save',{base:0,items:[item]})
  const request={base:1,id:'L01',previous:0,trigger:'icons',practice:'保持图标槽固定',
    applies:'行内操作图标',exception:'可缩放插画',counterexample:'横幅插画应随卡片调整',method:'比对两种宽度下的图标'}
  const r=run('propose',request)
  await moderate(f.env.SLD_HOME,r.scopeKey,r.id,async()=>({action:'approve',reason:'LocalDecision'}))
  c.spec.behavior={basis:'固定图标',widths:[320,430],icons:['1:4']}
  const hint=f.run('scope',JSON.stringify([c.spec]))
  assert.match(hint,/保持图标槽固定/)
  assert.doesNotMatch(hint,/PrivateEvidence|LocalDecision|控件中图标保持尺寸/)
  const ref=hint.match(/本机经验 ([a-f0-9]+)/)[1]
  const log=()=>JSON.parse(f.run('review')).localExperience
  const tools=mockTools(f)
  const trial=(fixed=true)=>{
    const code=f.run('trial','1:1')
    const done=tools.send('use_figma',{description:'[SLD:trial] fixture',code})
    const stamp=code.match(/"1:1","([^"]+)"/)[1]
    const results=[353,320,430].map((w,i)=>({scenario:i?'w'+w:'base',nodes:{
      '1:1':{w,h:40},'1:4':{w:fixed?24:w/10,h:24,outside:false,overlap:[]}}}))
    return done({structuredContent:{cleaned:true,stamp,results}})
  }
  return {...f,...tools,ref,c,trial,log}
}
test('manual change tracks declared use, measured failure, retest and expiry of probes',async t=>{
  const f=await localTrial(t)
  f.run('use-rule',f.ref,'apply','LocalReason')
  f.run('change','first')
  assert.equal(f.log()[0].choice,'apply')
  assert.equal(f.log()[0].outcome,'unverified')
  await f.structure(f.c)
  f.trial(false)
  assert.equal(f.log()[0].outcome,'failed')
  f.trial(true)
  assert.equal(f.log()[0].outcome,'scenario-passed')
  await f.structure(f.c)
  assert.equal(f.log()[0].outcome,'unverified')
  f.trial(true)
  f.run('change','second')
  assert.equal(f.log()[0].outcome,'scenario-passed')
  assert.equal(f.log()[1].choice,'unconfirmed')
  assert.equal(f.log()[1].outcome,'unverified')
  assert.doesNotMatch(JSON.stringify(f.log()),/PrivateEvidence|LocalDecision/)
})
test('pre-write hook surfaces local guidance without recording automatic adoption',async t=>{
  const f=await localTrial(t)
  const e={...f.payload,tool_name:'figma_use_figma',tool_use_id:'new-write',
    tool_input:{description:'[SLD:draft] test',fileKey:'F',code:"const n=await figma.getNodeByIdAsync('1:1');n.name='row'"}}
  const answer=hook({...e,hook_event_name:'PreToolUse'},f.env).hookSpecificOutput
  assert.match(answer.additionalContext||answer.permissionDecisionReason,/保持图标槽固定/)
  assert.equal(f.log()[0].choice,'unconfirmed')
  assert.equal(f.log()[0].outcome,'unverified')
})

test('F a correctly labeled mark without independent evidence cannot pass',t=>{
  const f=setup(t,'prd'),{run}=f
  approve(run,{...revision,slots:[savedSlots[2]]})
  run('change','show empty')
  evidence(f);run('round','check',seen([savedSlots[2]]))
  assert.throws(()=>run('finish','通过','claimed'),/缺少独立/)
  assert.match(run('finish','未验证','缺独立回读'),/未验证/)
})
test('F planned and observed error text cannot impersonate an empty result',t=>{
  const f=setup(t,'prd',boardEvidence(true)),{run}=f
  const wrong={...savedSlots[4],label:'暂无收藏'}
  approve(run,{...revision,slots:[wrong]})
  run('change','show error')
  evidence(f);run('round','check',seen([wrong]))
  assert.throws(()=>run('finish','通过','claimed'),/业务条件不符/)
})
