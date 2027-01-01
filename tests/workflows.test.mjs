import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {checkPrototype,reviewRollup,retentionPreview,auditHooks,verifyPanel,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {sourceLink,resourceIntent} from '../plugins/sld/skills/sld/scripts/resources.mjs'

const common={requirement:'Q1',target:'original',revision:'v2'}
const conditions=[
  ['success',0,'empty','暂无收藏'],['success',3,'content','三条收藏'],['loading',null,'loading','正在载入'],
  ['forbidden',null,'forbidden','需要申请访问'],['failed',null,'failed','连接中断']]
function prototype(){
  const source={...common,source:'confirmed',current:true,conditions:conditions.map(([request,count,id,label])=>({
    id,request,count,node:'node-'+id,allowedText:id==='empty'?[label,'还没有收藏']: [label],
    actions:id==='failed'?[{name:'retry',target:'retry-list',back:'list'}]:[]}))}
  const plan={...common,actor:'author',source:'plan',rows:source.conditions.map(c=>({
    id:c.id,node:c.node,condition:c.id,actions:structuredClone(c.actions),visibleText:c.allowedText[0]}))}
  const actual={...structuredClone(plan),actor:'reader',source:'readback',rows:structuredClone(plan.rows)
    .map(x=>({...x,evidence:'fixture-'+x.id,visible:true,exclusive:true}))}
  const host={snapshot:()=>source,inspect:()=>actual}
  return {source,plan,actual,host,check:()=>checkPrototype(plan,host)}
}
test('F approved wording and success-zero are allowed, inspection remains separate from permission',()=>{
  const x=prototype()
  x.actual.rows[0].visibleText='还没有收藏'
  assert.equal(x.check().status,'matched')
  assert.equal(x.check().writePermission,false)
})
for(const id of ['content','failed','forbidden','loading']){
  test('F both plan and labels can agree yet be wrong for '+id,()=>{
    const x=prototype()
    for(const obj of [x.plan,x.actual])obj.rows.find(c=>c.id===id).visibleText='暂无收藏'
    assert.deepEqual(x.check().differences.map(e=>e.reason),['unverified_text_plan','unverified_text_readback'])
  })
}
for(const [name,patch] of Object.entries({hidden:{visible:false},ambiguous:{exclusive:false},replaced:{node:'renamed'},
  wrongRoute:{actions:[]},missing:{evidence:null},unknown:{visibleText:'无法判断'}}))
  test('F pending verification for '+name,()=>{
    const x=prototype()
    Object.assign(x.actual.rows.at(-1),patch)
    assert.equal(x.check().status,'review')
  })
test('F removes no conditions and never accepts late edits or self assessment',()=>{
  const x=prototype()
  x.actual.rows.pop()
  assert.equal(x.check().status,'review')
  x.actual.actor='author'
  assert.equal(x.check().differences[0].reason,'independent_readback_required')
  x.host.inspect=()=>{x.source.revision='v3';return x.actual}
  assert.ok(x.check().differences.some(d=>d.reason==='changed_decision'))
})
const first={event:'r1',project:'p',file:'file',section:'S',requirement:'Q1',issue:'H01',cycle:'one',
  version:'v1',target:'A',status:'failed',total:500}
test('G one issue can affect two targets but a cycle is only counted once',()=>{
  const second={...first,event:'r2',target:'B'}
  const result=reviewRollup([first,first,second,{...first,event:'r3',status:'attempt'}])
  assert.equal(result.measured,500)
  assert.equal(result.cycles,1)
  assert.equal(result.issues.length,1)
  assert.equal(result.issues[0].targets.length,2)
  assert.equal(result.issues[0].attempts,1)
  assert.equal(result.issues[0].recurrences,0)
  assert.equal(result.delivered,false)
})
test('G repeated failures are not a recurrence until independently verified',()=>{
  const closed={...first,status:'verified',event:'r2',independent:true,covered:['A'],evidence:'fix'}
  const again={...first,event:'r3',cycle:'two',total:null}
  const result=reviewRollup([first,closed,again,{...again,event:'r4'}])
  assert.equal(result.issues[0].recurrences,1)
  assert.equal(result.unknown,1)
  assert.throws(()=>reviewRollup([first,{...closed,covered:[]}]))
  assert.throws(()=>reviewRollup([first,{...first,event:'r4',total:4}]))
  assert.throws(()=>reviewRollup([first,{...first,target:'X'}]))
})
test('G same name different requirements retain separate records',()=>{
  assert.equal(reviewRollup([first,{...first,requirement:'Q2'}]).issues.length,2)
})
const old={location:'store',object:'item',bytes:13,archivedAt:0,same:true,synchronized:true,recovered:true,
  unique:false,liveLinks:0,unmerged:false}
for(const field of ['same','synchronized','recovered','unique','liveLinks','unmerged'])
  test('G protected reference '+field+' blocks a cleanup suggestion for the entire object',()=>{
    const time=72*3600000
    assert.equal(retentionPreview([old,old],time).bytes,13)
    assert.equal(retentionPreview([old],time-1).bytes,0)
    assert.equal(retentionPreview([old,{...old,[field]:!old[field]}],time).bytes,0)
    assert.equal(retentionPreview([old],time).deleted,0)
  })
const link='https://github.com/demo/skills'
for(const [prompt,action] of [['不要学习这个','reference'],['Do not learn','reference'],['不需要推荐给 SLD','reference'],
  ['只收藏，不要推荐','save'],['只看，不要保存','reference'],['收藏，但不要学习','save'],['Do not save','reference'],
  ['Never recommend to SLD','reference'],['不要保存，只收藏','reference'],['仅供参考','reference']])
  test('J '+prompt,()=>assert.equal(resourceIntent(prompt+' '+link).action,action))
test('J source identity pins the full branch and supports literal and encoded Chinese paths',()=>{
  const refs=[{name:'release/zh',commit:'c'.repeat(40)}]
  const base=link+'/tree/release/zh/'
  const r=sourceLink(base+'中文',undefined,refs)
  assert.equal(r.pin,refs[0].commit)
  assert.equal(r.ref,'release/zh')
  assert.equal(r.subpath,'中文')
  assert.deepEqual(sourceLink(base+encodeURIComponent('中文'),undefined,refs),r)
  assert.throws(()=>sourceLink(base+'docs',undefined,[...refs,{name:'release',commit:'b'.repeat(40)}]))
  for(const text of ['%2Ffolder','%2e%2e','%3Ftoken','%25','%5c'])assert.throws(()=>sourceLink(base+text))
})
test('J a denied URL reaches only reference handling and blocks the later save in that session',t=>{
  const root=fs.mkdtempSync(path.join(tmpdir(),'sld-links-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={...process.env,SLD_NO_UPDATE_CHECK:'1',HOME:root,SLD_HOME:path.join(root,'state')}
  chooseLocal(env)
  const submit=prompt=>hook({session_id:'s',cwd:root,hook_event_name:'UserPromptSubmit',prompt:'@sld '+prompt+' '+link},env)
  const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
  const save=url=>spawnSync(process.execPath,[script,'external','save','-','--session=s'],
    {cwd:root,env,input:JSON.stringify({urls:[url]}),encoding:'utf8'})
  assert.match(submit('不要学习这个').hookSpecificOutput.additionalContext,/只读参考/)
  assert.notEqual(save(link).status,0)
  assert.equal(save(link+'2').status,0)
  assert.match(submit('只收藏，不要推荐').hookSpecificOutput.additionalContext,/仅收录/)
  assert.equal(save(link).status,0)
})
const config=JSON.parse(fs.readFileSync(new URL('../plugins/sld/hooks/hooks.json',import.meta.url)))
function samples(){
  const origin={client:'test',session:'s',version:'v1',source:'host',tool:'apply_patch',route:'native',build:'local-1',target:'fixture'}
  const events=['one','two'].map(call=>({...origin,event:'PreToolUse',fired:true,matched:true,call}))
  const probes=events.map((e,i)=>({...e,independent:true,simulated:false,timedOut:false,effects:i?0:1,
    target:'fixture',before:'before',expectedAfter:'after',expected:i?'deny':'allow',result:i?'denied':'allowed',
    after:i?'before':'after'}))
  return {...origin,loaded:'v1',loadedBuild:'local-1',trusted:true,events,probes}
}
test('K configured hooks alone never prove enforcement',()=>{
  const x=samples()
  assert.equal(auditHooks(config,x).status,'observed_for_target')
  const only=auditHooks(config,{...x,events:[],probes:[]})
  assert.deepEqual(only.rows.map(r=>r.event),['SessionStart','UserPromptSubmit','Stop','Interrupt','PreToolUse','PostToolUse'])
  assert.equal(only.rows.filter(r=>r.observed).length,0)
  assert.equal(only.status,'unverified')
})
for(const [key,value] of Object.entries({session:'prior',version:'old',simulated:true,timedOut:true,independent:false,after:'changed'}))
  test('K invalid denial proof '+key,()=>{
    const x=samples()
    x.probes[1][key]=value
    assert.equal(auditHooks(config,x).status,'unverified')
  })
test('K a stale installed version and untrusted hook never assert live coverage',()=>{
  for(const change of [{loaded:'v0'},{trusted:false}])
    assert.equal(auditHooks(config,{...samples(),...change}).status,'unverified')
})
test('K translation cannot change actions, capture consent, or extend panel lifetime',()=>{
  const p={account:'a',project:'p',trigger:'t',panel:'id',issued:0,expires:3600000,
    choices:[{id:'1',action:'allow',label:'go',scope:'once'},{id:'2',action:'deny',label:'stop',scope:'once'}]}
  const reply={...p,choice:'2',explicit:true}
  const translated=structuredClone(p)
  translated.choices[1].label='拒绝'
  assert.equal(verifyPanel(p,translated,reply,1).choice,'2')
  assert.equal(verifyPanel(p,translated,reply,p.expires).status,'unconfirmed')
  assert.equal(verifyPanel(p,p,{...reply,account:'b'},1).status,'unconfirmed')
  assert.equal(verifyPanel(p,p,{...reply,explicit:false},1).status,'unconfirmed')
  translated.choices.reverse()
  assert.equal(verifyPanel(p,translated,reply,1).status,'invalid_translation')
})
test('K call all configured script entry points in an isolated fixture, separate from live hook proof',t=>{
  const root=fs.mkdtempSync(path.join(tmpdir(),'sld-eight-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const script=fileURLToPath(new URL('../plugins/sld/hooks/sld.mjs',import.meta.url))
  const env={...process.env,SLD_NO_UPDATE_CHECK:'1',HOME:root,SLD_HOME:path.join(root,'sld')}
  chooseLocal(env)
  for(const [event,[cfg]] of Object.entries(config.hooks)){
    assert.ok(cfg.hooks.some(h=>h.command.endsWith('/hooks/sld.mjs"')))
    const message={session_id:'fixture',cwd:root,turn_id:'one',hook_event_name:event,source:'resume',
      tool_name:'figma_get_metadata',tool_input:{fileKey:'fixture'},prompt:'@sld 不要学习这个 '+link}
    const out=spawnSync(process.execPath,[script],{cwd:root,env,input:JSON.stringify(message),encoding:'utf8'})
    assert.equal(out.status,0)
    const result=JSON.parse(out.stdout)
    assert.ok(!result.systemMessage?.includes('无法读取'))
    if(event==='UserPromptSubmit')assert.match(result.hookSpecificOutput.additionalContext,/只读参考/)
  }
  assert.equal(auditHooks(config,{...samples(),events:[]}).status,'unverified')
})
for(const [name,mutate] of [
 ['missing scope',x=>{delete x.tool;delete x.build;delete x.route}],
 ['same version different bytes',x=>x.loadedBuild='other-build'],
 ['cross-tool proof',x=>x.events[1].tool=x.probes[1].tool='Bash'],
 ['different entry',x=>x.probes[1].route='nested'],
 ['target differs',x=>x.events[1].target='other'],
 ['double write',x=>x.probes[0].effects=2],
 ['undo after unauthorized write',x=>x.probes[1].effects=2],
 ['duplicate evidence',x=>x.probes.push(x.probes[1])],
 ['ambiguous event',x=>x.events.push(x.events[0])]
])test('K reject '+name,()=>{
 const x=samples();mutate(x)
 assert.equal(auditHooks(config,x).status,'unverified')
})

test('prototype, pin, cross-card warning and timing projections preserve independent evidence',async()=>{
 const {replayWorkflow}=await import('../plugins/sld/skills/sld/scripts/sld.mjs')
 const {measure}=await import('../maintainer/local-operations.mjs')
 const x=prototype()
 x.source.conditions[0].preconditions=['signed in']
 const a={...first,thread:'pin',revision:'v1',node:'point',action:'read',confirmed:true,evidence:'read1'}
 const comments=[a,{...a,event:'b',action:'markRead',confirmed:false},{...a,event:'c',action:'reply',evidence:'sent'}]
 const reviews=[first,{...first,section:'other'}].map(e=>({...e,rootCause:'same cause'}))
 const result=replayWorkflow({plan:x.plan,reviews,comments},x.host)
 assert.equal(result.prototype.differences.length,2)
 assert.equal(result.distinctOpenCauses,1)
 assert.equal(result.warnings.length,2)
 assert.deepEqual(result.discussions.threads[0].pending,['markRead'])
 assert.equal(result.discussions.threads[0].resolve,false)
 const event={phase:'first',project:'one',session:'s',operation:'a',call:'1',expected:'deny',observed:'allow',
   start:0,end:9,waits:[[2,5]],tokens:6}
 const counters=measure([event,event,{...event,phase:'repair',call:'2',start:3,end:12,waits:[[3,7]],tokens:null}])
 assert.equal(counters.all.elapsedMs,12)
 assert.equal(counters.all.repeated,1)
 assert.equal(counters.all.waitMs,5)
 assert.equal(counters.all.tokens,null)
 assert.equal(counters.first.falseAllow,1)
})
