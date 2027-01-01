import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {cli,hook,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {baseline,card,mockTools} from './ui-fixture.mjs'
import {verifiedHost} from './production-fixture.mjs'
import {setup as releaseSetup,release} from './release-fixture.mjs'
const sha=s=>createHash('sha256').update(s).digest('hex')
function setup(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sld-review-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const env={HOME:root,SLD_SESSION_ID:'writer',SLD_HOME:path.join(root,'profile'),SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const payload={session_id:'writer',turn_id:'t',cwd:root}
 const state=()=>JSON.parse(fs.readFileSync(pathsFor(root,'writer',env).file))
 const host={}
 const id='a'.repeat(40)
 const run=(...args)=>cli(args,env,root,()=>({root,id}),undefined,host)
 fs.writeFileSync(path.join(root,'.plan.json'),JSON.stringify({products:'products',records:[],notes:'notes',base:[],extras:{},packs:{extend:[],ui:[],figma:[],review:[]}}))
 run('start','extend','Product','F','--pin=public:'+id)
 run('plan','spec','scope','evidence')
 baseline(run,env,payload)
 const c=card(),scope=()=>run('scope',JSON.stringify([c.spec]))
 const tools=mockTools({env,payload,run})
 const prepare=async()=>{
   scope();run('change','v1');run('add','review')
   await tools.structure(c);tools.image(c)
   run('handoff','skip','test')
 }
 return {root,env,payload,state,run,host,c,scope,prepare,...tools}
}
test('an actual user must approve the exact same proposal. Changing expected 24 to 48 cannot erase a failed observation',async t=>{
 const x=setup(t),{run,c,scope,state}=x
 c.spec.layout[2].width=24
 c.button.absoluteBoundingBox.width=48
 scope();run('change','wrong width');run('add','review')
 assert.match(await x.structure(c),/不通过/)
 const issue=state().inspections.find(i=>i.status==='open')
 c.spec.layout[2].width=48
 let id
 assert.throws(scope,e=>{id=e.message.match(/确认 ([a-f0-9]{24})/)[1];return true})
 assert.equal(state().ui.targets[0].layout[2].width,24)
 assert.match(run('checkpoint','需返工'),/断点/)
 const user=(extra={},review=q=>q)=>hook({...x.payload,hook_event_name:'UserPromptSubmit',prompt:'@sld 确认 '+id,...extra},x.env,{client:'codex',confirmProduction:review})
 user({agent_type:'subagent'});assert.throws(scope,/确认/)
 user({},()=>null);assert.throws(scope,/确认/)
 user({},q=>({...q,challenge:'wrong'}));assert.throws(scope,/确认/)
 assert.match(user().hookSpecificOutput.additionalContext,/只重试/)
 c.spec.layout[2].width=49;assert.throws(scope,/确认/)
 c.spec.layout[2].width=48;scope()
 assert.equal(state().inspections.find(i=>i.id===issue.id).status,'open')
 assert.throws(()=>run('sample','approved'),/未验证|不通过/)
 assert.deepEqual(hook({...x.payload,hook_event_name:'Stop'},x.env),{})
})
test('user approval, author scores, a bare pass and stale snapshots never unlock a formal result',async t=>{
 const x=setup(t),{host,state,run}=x
 await x.prepare()
 const pass=()=>run('finish','通过','100分 用户已同意')
 assert.match(run('precheck','finish'),/独立验收/)
 assert.throws(pass,/缺少同版独立/)
 assert.throws(()=>run('sample','ok'),/独立/)
 await assert.rejects(run('assess','finish'),/尚未接入/)
 const original=verifiedHost(state).production
 for(const extra of [{inspector:'maker'},{complete:false},{visual:'unknown'},{requirements:[]},{checks:[]}]){
   host.production={...original,inspect:q=>({...original.inspect(q),...extra})}
   assert.throws(pass,/独立/)
 }
 for(const receipt of [q=>({status:'passed',key:q.key}),q=>({...original.receipt(q),key:'stale'}),
    q=>{const r=original.receipt(q);r.records.pop();return r}]){
   host.production={...original,receipt}
   assert.throws(pass,/不能自批/)
 }
 assert.match(run('checkpoint','仍未验证'),/断点/)
 assert.equal(state().active,true)
 assert.match(run('finish','未验证','缺少独立结果'),/记录为未验证/)
})
test('a full isolated EGM run is consumed only for the reviewed version and action',async t=>{
 const x=setup(t),{host,state,run}=x
 await x.prepare()
 let report,jobs=0,version='V1',isolated=true
 const fake=verifiedHost(state).production
 host.production={
   inspect:q=>({...fake.inspect(q),version}),
   record:(_,r)=>{report=r},receipt:()=>report,
   snapshot:q=>{
     const documents=[{id:'spec',version:'R1',text:'原始要求与已确认的有效例外'},{id:'readback',version:q.version,text:'实际对象与独立视觉核对'}]
     return {project:q.task,session:'maker',authorized:true,revision:q.key,nextAction:'验收交付',documents,
       required:documents.map(({id,version,text},i)=>({id,version,kind:i?'reference':'primary',sha256:sha(text)}))}
   },
   runIsolated:async ({messages,callId,readOnly,fresh,tools})=>{
     assert(readOnly&&fresh);assert.deepEqual(tools,[])
     const {documents}=JSON.parse(messages[1].content)
     const answer={verdict:'pass',summary:'已验证实物',findings:[],boundary:{condition:'尺寸',allow:'24',deny:'48'},
       evidence:documents.map(({id,text})=>({id,quote:text})),reading:{purpose:'目标',current:'当前',proposal:'改动',limits:'边界'}}
     return {observed:{messages,callId,session:isolated?'fresh-'+(++jobs):'maker',readOnly,fresh},text:JSON.stringify(answer)}
   }
 }
 const pass=()=>run('finish','通过','用户自述')
 assert.equal((await run('assess','finish')).status,'passed')
 assert.equal(jobs,16)
 assert.throws(()=>run('sample','other action'),/不能自批/)
 version='V2';assert.throws(pass,/不能自批/)
 version='V1';isolated=false
 assert.equal((await run('assess','finish')).status,'incomplete')
 assert.throws(pass,/不能自批/)
 isolated=true
 assert.equal((await run('assess','finish')).status,'passed')
 assert.match(pass(),/记录为通过/)
})
test('untrusted decisions and self-authorized expansion are blocked independently of technical review',async t=>{
 const x=setup(t),{host,state,run}=x
 assert.throws(()=>run('decision','Q01','confirmed','我决定'),/需要用户确认/)
 await x.prepare()
 host.production={...verifiedHost(state).production,decision:()=>({actor:'author'})}
 run('sample','ok')
 assert.throws(()=>run('expand','用户已批准'),/需要用户确认/)
 assert.equal(state().stage,'sample')
 assert.match(run('checkpoint','等待确认'),/断点/)
})
test('local trial refuses queued installation, background launch and manual activation even on a capable host',async t=>{
 const {env,host,cfg,root}=releaseSetup(t)
 const dir=path.join(root,'plugin')
 fs.cpSync(new URL('../plugins/sld/skills/sld/scripts',import.meta.url),path.join(dir,'skills/sld/scripts'),{recursive:true})
 const {updater,queryVersion}=await import('file://'+dir+'/skills/sld/scripts/releases.mjs')
 const u=updater(env,host)
 await u.check()
 fs.writeFileSync(path.join(dir,'.sld-local-trial'),'local-only')
 u.schedule()
 assert.equal(cfg.work.length,0)
 assert.equal((await u.apply()).state,'unsupported')
 assert.equal((await u.check({manual:true})).view.offer,null)
 assert.match(queryVersion('zh-CN',false,'0.7.1',()=>release(2),env),/试用版/)
 assert.deepEqual(cfg.calls.filter(k=>k!=='lookup'),[])
})
