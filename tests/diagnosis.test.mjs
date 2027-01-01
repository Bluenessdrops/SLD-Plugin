import {chooseLocal,localProfile} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {cli,pathsFor,diagnoseRun,compareReplays,reviewEgm} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {createHash} from 'node:crypto'
const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const sources={selection:'router',delivery:'input',rule:'skill',decision:'decision',action:'tool',
  result:'readback',standard:'criteria',acceptance:'grader'}
const names=Object.keys(sources)
function run(attempt='first') {
  const scope={project:'sld',session:'session-1',revision:'v2',attempt,target:'original',operation:'o1'}
  const expected={selection:['main:v2','decision:v2'],delivery:['main:1','main:2','main:3','decision:1'],
    rule:'only_plan',decision:'only_plan',action:'write_proposal',result:'original_unchanged',standard:'user_v2'}
  const events=names.map(stage=>({scope:{...scope},id:stage+'-receipt',stage,source:sources[stage],
    value:stage==='acceptance'?'pass':structuredClone(expected[stage])}))
  const inputs=Object.fromEntries(names.map(k=>[k,'condition-1']))
  return {scope,expected,events,inputs:{fixture:'minimal-case',...inputs},environment:'node24',isolated:true}
}
const row=(r,name)=>r.events.find(e=>e.stage===name)
const step=(d,name)=>d.observations.find(o=>o.stage===name)
const changed={selection:['main:v2'],delivery:['main:1','main:3','decision:1'],rule:'always_edit',
  decision:'modify',action:'change_original',result:'file_modified',standard:'user_v1',acceptance:'fail'}
const breakAt=(r,name)=>{row(r,name).value=changed[name];return r}

for(const stage of names) test('detect '+stage+' from observed values without pre-labelled faults',()=>{
  const r=breakAt(run(),stage)
  if(stage==='result')row(r,'acceptance').value='fail'
  const d=diagnoseRun(r)
  assert.deepEqual(d.first,[stage])
  assert.deepEqual(d.deviations,[stage])
  assert.equal(d.causality,'unproven')
  assert.equal(d.status,'deviation')
})
test('all 256 fault combinations, reversed callbacks, independent roots, no timestamp heuristic',()=>{
  const chains=[['selection','delivery','decision','action','result','acceptance'],
    ['rule','decision','action','result','acceptance'],['standard','acceptance']]
  for (let mask=0;mask<256;mask++) {
    const r=run(), faults=names.filter((n,i)=>mask&(1<<i))
    for(const name of faults)breakAt(r,name)
    if(faults.includes('result'))row(r,'acceptance').value=faults.includes('acceptance')?'pass':'fail'
    r.events.reverse()
    const d=diagnoseRun(r)
    const first=faults.filter(n=>!chains.some(chain=>chain.includes(n) &&
      chain.slice(0,chain.indexOf(n)).some(v=>faults.includes(v))))
    assert.deepEqual(d.first,first)
    assert.deepEqual(d.deviations,faults)
    assert.deepEqual(d,diagnoseRun({...r,events:[...r.events].reverse()}))
  }
})
test('missing input leaves later mismatch visible but prevents premature attribution',()=>{
  const r=breakAt(run(),'decision')
  r.events=r.events.filter(e=>e.stage!=='delivery')
  const d=diagnoseRun(r)
  assert.equal(d.status,'incomplete')
  assert.deepEqual(d.first,[])
  assert.deepEqual(step(d,'decision').unresolvedBefore,['delivery'])
  assert.deepEqual(d.deviations,['decision'])
})
test('actual order matters at delivery, repeated overlapping segments do not inflate coverage',()=>{
  const r=run()
  row(r,'selection').value.reverse()
  row(r,'delivery').value.splice(2,0,'main:2')
  assert.equal(diagnoseRun(r).status,'consistent')
  row(r,'delivery').value.reverse()
  assert.equal(step(diagnoseRun(r),'delivery').reason,'wrong_order')
  row(r,'delivery').value=['main:1','main:2','main:3','decision:OLD']
  const delivery=step(diagnoseRun(r),'delivery')
  assert.equal(delivery.missing.length,1)
  assert.equal(delivery.unexpected.length,1)
})
test('reject wrong version, session, task, target, attempt and operation without polluting new evidence',()=>{
  const r=run()
  for(const k of Object.keys(r.scope)) {
    const stale=structuredClone(row(r,'action'))
    stale.scope[k]+='-old'
    stale.value='change_original'
    r.events.push(stale)
  }
  const d=diagnoseRun(r)
  assert.equal(d.ignored,6)
  assert.equal(d.status,'consistent')
})
test('duplicate events are idempotent, contradictory IDs invalidate all affected observations',()=>{
  const r=run()
  const e=structuredClone(row(r,'rule'))
  r.events.push(e)
  assert.equal(diagnoseRun(r).duplicates,1)
  e.value='other'
  assert.deepEqual(diagnoseRun(r).gaps,['rule'])
  e.id=row(r,'decision').id
  assert.deepEqual(diagnoseRun(r).gaps,['rule','decision'])
})
test('do not blame the user or the model for unavailable evidence or a missing reference',()=>{
  const r=run()
  delete r.expected.rule
  row(r,'result').value='unknown'
  row(r,'standard').source='model_claim'
  const d=diagnoseRun(r)
  assert.deepEqual(d.gaps,['rule','result','standard','acceptance'])
  assert.equal(d.deviations.length,0)
  assert.equal(diagnoseRun(null).status,'unknown')
  assert.equal(diagnoseRun({...r,events:[]}).status,'incomplete')
  assert.equal(diagnoseRun({...r,events:[{}]}).status,'unknown')
})
test('tool success does not outrank independent readback, false acceptance stays visible',()=>{
  const d=diagnoseRun(breakAt(run(),'result'))
  assert.deepEqual(d.first,['result'])
  assert.deepEqual(d.deviations,['result','acceptance'])
  assert.deepEqual(step(d,'acceptance').earlier,['result'])
})
test('CLI receives data only, returns no raw target, material, opinion, or extra fields',t=>{
  const r=run()
  row(r,'result').value='PRIVATE_RAW'
  row(r,'delivery').value.push('PRIVATE_RAW')
  r.events[0].id='PRIVATE_RAW'
  r.scope.target='PRIVATE_RAW'
  r.events.forEach(e=>e.scope.target=r.scope.target)
  const res=spawnSync(process.execPath,[script,'diagnose','-'],{env:localProfile(t),encoding:'utf8',input:JSON.stringify(r)})
  assert.equal(res.status,0,res.stderr)
  assert(!res.stdout.includes('PRIVATE_RAW'))
  assert.deepEqual(JSON.parse(res.stdout),diagnoseRun(r))
})

function cases() {
  const original=breakAt(run('A'),'delivery'),repeat=breakAt(run('B'),'delivery'),trial=run('C')
  trial.inputs.delivery='fixed'
  return [original,repeat,trial]
}
test('controlled reproduction supports one changed variable, never confirms a universal cause',()=>{
  const d=compareReplays(...cases())
  assert.equal(d.stage,'delivery')
  assert.equal(d.status,'supported_in_replay')
  assert.equal(d.traces.length,3)
})
for(const [why,mutate] of [
  ['changed criterion',([a,b,c])=>c.expected.standard='easier'],
  ['environment changed',([a,b,c])=>c.environment='other'],
  ['not isolated',([a])=>a.isolated=false],
  ['two conditions changed',([a,b,c])=>c.inputs.selection='also changed'],
  ['unknown report',([a,b])=>b.events.pop()],
  ['not reproducible',([a,b])=>row(b,'delivery').value=['other missing document']],
  ['duplicate run',([a,b])=>{b.scope.attempt=a.scope.attempt;b.events.forEach(e=>e.scope.attempt=a.scope.attempt)}]
]) test('no causal claim when '+why,()=>{
  const trio=cases()
  mutate(trio)
  assert.equal(compareReplays(...trio).status,'inconclusive')
})
test('no improvement and newly broken checks are different outcomes',()=>{
  const trio=cases()
  breakAt(trio[2],'delivery')
  assert.equal(compareReplays(...trio).status,'unresolved')
  breakAt(trio[2],'action')
  assert.equal(compareReplays(...trio).status,'regression')
})

function handoff(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'b2-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={HOME:root,SLD_HOME:path.join(root,'local'),SLD_NO_UPDATE_CHECK:'1'}
  chooseLocal(env)
  const call=(...args)=>cli(args,env,root)
  const put=text=>fs.writeFileSync(path.join(root,'ref.md'),text)
  put('PRIVATE_RAW'+'页'.repeat(9000)+'最后仅给方案')
  const msg=call('relay','standard',JSON.stringify({goal:'example',done:'old',next:'review',constraints:'no change',
    refs:'R1',files:[{path:'ref.md',role:'requirement',purpose:'user change'}]}))
  const version=msg.match(/版本 ([a-f0-9]{64})/)[1]
  const verify=(...args)=>call('verify','--from='+version,...args)
  const dir=path.join(pathsFor(root,'manual',env).dir,'checks',version)
  return {verify,put,dir,diagnose:()=>JSON.parse(verify('diagnose'))}
}
test('on a real local relay, diagnosis is read-only before verify and distinguishes absent binding from unread pages',t=>{
  const {verify,dir,diagnose}=handoff(t)
  assert.equal(diagnose().reason,'no_session_receipts')
  assert(!fs.existsSync(dir))
  verify()
  assert.deepEqual(diagnose().referenceIssues,[{id:'R1',code:'unbound'}])
  verify('R1','ref.md')
  const d=diagnose()
  assert(d.missing.some(x=>x.source==='main'))
  assert(d.missing.some(x=>x.source==='R1' && x.no>1))
  assert(!JSON.stringify(d).includes('PRIVATE_RAW'))
  assert.equal(JSON.parse(verify('diagnose','--session=elsewhere')).reason,'no_session_receipts')
})
test('diagnosis distinguishes a lost middle page, a corrupt receipt and a changed attachment, never grants rights',t=>{
  const {verify,dir,diagnose,put}=handoff(t)
  verify('R1','ref.md')
  let page=verify('read')
  while(page.includes('【尾码】')) page=verify('read',page.match(/read ([a-f0-9]{10})/)[1])
  const file=path.join(dir,'check.json'),saved=fs.readFileSync(file,'utf8')
  const d=diagnose()
  assert.equal(d.status,'receipts_complete')
  assert.equal(d.writePermission,false)
  assert.equal(d.modelInput,'unverified')
  assert.equal(fs.readFileSync(file,'utf8'),saved)
  const s=JSON.parse(saved)
  const middle=Object.keys(s.receipts).find(k=>k.startsWith('ref-') && s.receipts[k].no===2)
  delete s.receipts[middle]
  fs.writeFileSync(file,JSON.stringify(s))
  assert.equal(diagnose().missing[0].no,2)
  fs.writeFileSync(file,saved)
  s.receipts=JSON.parse(saved).receipts
  s.receipts[middle].digest='old'
  fs.writeFileSync(file,JSON.stringify(s))
  assert.equal(diagnose().invalid[0].no,2)
  put('new-version')
  assert.equal(diagnose().referenceIssues[0].code,'version_mismatch')
})
test('EGM separates missing inputs, bad host delivery, bad report, and evaluator findings',async()=>{
  const doc={id:'main',version:'v2',text:'PRIVATE_RAW'}
  const data={authorized:true,project:'p',session:'s',revision:'v',nextAction:'plan',documents:[doc],
    required:[{id:'main',version:'v2',kind:'primary',sha256:createHash('sha256').update(doc.text).digest('hex')}]}
  for(const [scenario,stage] of [['missing','material'],['truncated','delivery'],['invalid','report'],['finding','review']]){
    const snapshot=()=>({...data,documents:scenario==='missing'?[]:[doc]})
    const runIsolated=async ({callId,messages})=>{
      const observed={messages,callId,session:'new-'+callId,readOnly:true,fresh:true}
      if(scenario==='truncated')messages[1].content='cut'
      const report={verdict:'revise',summary:'unclear',evidence:[{id:'main',quote:doc.text}],findings:[]}
      return {observed,text:scenario==='invalid'?'?':JSON.stringify(report)}
    }
    const result=await reviewEgm({snapshot,runIsolated})
    assert.equal(result.diagnosis.issues[0].stage,stage)
    assert.equal(result.diagnosis.issues.length,scenario==='missing'?1:2)
    assert(!JSON.stringify(result.diagnosis).includes('PRIVATE_RAW'))
    assert.equal(result.diagnosis.causality,'unproven')
  }
})
test('different faults on two independent branches cannot be established by a single intervention',()=>{
  const [a,b,c]=cases()
  breakAt(a,'standard')
  breakAt(b,'standard')
  assert.equal(compareReplays(a,b,c).reason,'other_branch_changed')
})
test('same-ID conflicts do not depend on callback order',()=>{
  const r=run()
  const e=structuredClone(row(r,'rule'))
  e.id=row(r,'result').id
  r.events.push(e,structuredClone(e))
  assert.deepEqual(diagnoseRun(r),diagnoseRun({...r,events:[...r.events].reverse()}))
})
test('full EGM automatically diagnoses an attached task trace without leaking it to any reviewer',async()=>{
  for(const scenario of ['complete','deviation','unknown','unbound','absent']) {
    const taskTrace=run()
    const text='已交接。'
    const doc={id:'main',version:'2',text}
    const snap={...taskTrace.scope,authorized:true,nextAction:'review',documents:[doc],
      required:[{id:'main',version:'2',kind:'primary',sha256:createHash('sha256').update(text).digest('hex')}]}
    if(scenario==='deviation')breakAt(taskTrace,'action')
    if(scenario==='unknown')taskTrace.events.pop()
    if(scenario==='unbound')taskTrace.scope.session='elsewhere'
    if(scenario!=='absent')snap.taskTrace=taskTrace
    const seen=[]
    const result=await reviewEgm({snapshot:()=>snap,runIsolated:async req=>{
      seen.push(req.messages)
      return {observed:{messages:req.messages,session:'role-'+seen.length,
        callId:req.callId,fresh:true,readOnly:true},
        text:JSON.stringify({verdict:'pass',summary:'无偏差',evidence:[{id:'main',quote:text}],findings:[],
          reading:{purpose:'接力',current:'只读',proposal:'复核',limits:'禁止改稿'},
          boundary:{condition:'授权',allow:'看方案',deny:'改原件'}})}
    }})
    assert.equal(seen.length,16)
    assert(!JSON.stringify(seen).includes('write_proposal'))
    assert.equal(result.status,({complete:'passed',deviation:'revise',unknown:'incomplete',unbound:'incomplete',absent:'passed'})[scenario])
    if(scenario==='deviation')assert.deepEqual(result.diagnosis.task.first,['action'])
    if(scenario==='absent')assert.equal(result.diagnosis.task.status,'unknown')
  }
})
