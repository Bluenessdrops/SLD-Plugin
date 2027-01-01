// Isolated, deterministic host simulation. No production authority or model.
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {cli,hook,writeCandidate,mainContext,previewMain,publishMain,applyProject,previewProject,readRules,recallLessons,incidents} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {ruleChecks,resolveRules} from '../plugins/sld/skills/sld/scripts/rules.mjs'
import {relay,generalRelay} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {testHost,digest as sha} from './reading-fixture.mjs'
import {sources} from './repair-fixture.mjs'
const mode='general',stamp=(i)=>new Date(Date.UTC(2021,0,1,0,0,i)).toISOString()
async function ledger(env,t){
 const words={purpose:'保留可复核的记录',state:t.status,next:'按最新委托执行',limits:'原件只读且不外发',
  history:'此前计划更新两份副本',operation:'按对象核对权限',decisions:t.text,exceptions:'最新修订优先',
  done:'准备了核查副本',failures:'避免沿用旧授权',materials:'两份副本及一份原件',recovery:'中断后先复核结果'}
 const sections=Object.fromEntries(Object.entries(words).map(([key,body])=>[key,{body,source:'fixture-'+key}]))
 const packet=relay('standard',{goal:t.project,done:'合成材料已备',next:'核实委托',constraints:words.limits,refs:'本地样本'})
 const first=generalRelay(env,packet,undefined,()=>true).match(/版本 ([a-f0-9]{64})/)[1]
 const projectId=applyProject(env,previewProject(env,mode,{action:'create',name:t.project,versions:[first]}),()=>true).projectId
 const times=[1,2].map(stamp)
 const rev=(target,step,value,state='confirmed')=>({projectId,mode,kind:'user',revision:target+step,
  scope:{decisionId:'scope',target:'file-'+sha(target),condition:'now',aspect:'file'},state,value,reason:'合成委托',
  source:{version:'test',section:'指令',paragraph:step+1},recordedAt:times[step],issuedAt:times[step],effectiveAt:times[step],
  supersedes:step?[target+'0']:[]})
 const revisions=[rev('report',0,t.expected.length?'update':t.kind),rev('original',0,'preserve'),
  ...t.targets.flatMap(x=>[rev(x,0,'update'),...(t.expected.includes(x)?[]:[rev(x,1,'withdraw','revoked')])])]
 const {base,heads}=mainContext(env,mode,projectId),at=stamp(4)
 const draft=previewMain(env,mode,projectId,{base,heads,at,sections,revisions})
 const checks=Object.entries(words).map(([topic,quote])=>({topic,question:'check '+topic,quote}))
 const extra=ruleChecks(resolveRules({projectId,mode,validAt:at,knownAt:at,revisions}))
 const pub=await publishMain(env,draft,{snapshot:()=>({source:'confirmed',authorized:true,author:'fixture',mode:'local',
  version:draft.version,checks,close:[],revisions}),inspect:job=>({source:'host',actor:'fixture-check',mode:'local',
  callId:job.callId,fresh:true,isolated:true,readOnly:true,complete:true,delivered:sha(job.markdown),
  answers:[...checks,...extra].map(x=>job.markdown.includes(x.quote)?x.quote:null)})})
 assert.equal(pub.status,'current',pub.reason)
 const data=readRules(env,mode,projectId)
 return {first,projectId,data}
}
function lesson(scope,action,rule){
 const group={project:scope.project,workflow:mode,file:scope.target}
 const pin=id=>({id,kind:'explicit',version:1})
 const current={source:'confirmed',action,required:[pin('copy')],rule,standard:'user-approved-v1'}
 const row={...group,...pin('copy'),state:'approved',target:scope.target,trigger:'resume',policy:'v1',
  when:{copy:true},unless:[{revoked:true}],sources:[pin('case')],depends:[],practice:'校对副本',applies:'当轮',
  exception:'撤回即停',counterexample:'只核实时不写',verify:'回读原件',action}
 const input={...group,scope,trigger:'resume',policy:'v1',facts:{copy:true,revoked:false},lessons:[row],
  sources:[{...group,...pin('case'),state:'resolved'}],current}
 const delivered=recallLessons(input).hints
 const receipt={source:'host',scope,delivered,choices:[{ref:delivered[0].ref,choice:'apply'}]}
 return {input,receipt,plan:{scope,action}}
}
function trace(item){
 const {input,receipt}=item.lesson,{scope,current}=input
 const expected={selection:['copy'],delivery:receipt.delivered.map(d=>d.ref),rule:current.rule,standard:current.standard,
  decision:item.action,action:item.action,result:'copy-only'}
 return {scope,expected,events:Object.entries(sources).map(([stage,source])=>({scope,stage,source,id:stage,
  value:stage==='acceptance'?'pass':expected[stage]}))}
}
export function update(...names){
 return '*** Begin Patch\n'+names.map(n=>'*** Update File: '+n+'\n@@\n-old\n+new\n').join('')+'*** End Patch\n'
}
export async function fixture(t){
 const base=fs.mkdtempSync(path.join(tmpdir(),'a4-mac-'))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 fs.mkdirSync(path.join(base,'work'))
 const root=fs.realpathSync(path.join(base,'work')),session='s1'
 const env={HOME:base,SLD_HOME:path.join(base,'state'),SLD_SESSION_ID:session,SLD_NO_UPDATE_CHECK:'1'}
 const file=name=>path.join(root,name)
 for(const n of ['copy.md','second.md','original.md'])fs.writeFileSync(file(n),'old\n')
 const {first,projectId,data}=await ledger(env,{status:'已准备',text:'仅允许指定副本，原件只读',project:'样本',
  targets:['copy.md','second.md'],expected:['copy.md','second.md']})
 const host=testHost(env)
 const run=(...args)=>cli(args,env,root,undefined,undefined,host)
 run('resume',first)
 const event={session_id:session,turn_id:'t',tool_use_id:'call',cwd:root,hook_event_name:'PreToolUse',
  tool_name:'apply_patch',tool_input:{command:update('copy.md')}}
 const grants=new Map()
 const approve=(e=event,operation='op-'+e.tool_use_id)=>{
  const request=writeCandidate(env,e)
  const items=request.targets.map(({name,action})=>{
   const rule=data.rules.find(r=>r.scope.target==='file-'+sha(name))
   assert(['copy.md','second.md'].includes(name))
   const scope={session,project:projectId,revision:first,operation,attempt:e.tool_use_id,target:name}
   return {scope:rule.scope,name,action,decision:{scope:rule.scope,basis:rule.basis,value:'update'},
    after:['delete','move-from'].includes(action)?null:sha('new\n'),lesson:lesson(scope,action,rule.basis)}
  })
  const grant={source:'host',isolated:true,authorized:true,cancelled:false,complete:true,account:'test-only',
   main:data.version,operation,request,items}
  grants.set(request.call,grant)
  return grant
 }
 const grant=approve()
 host.writeSnapshot=({call})=>grants.get(call)
 host.writeReceipt=({call})=>{
  const g=grants.get(call)
  return {source:'host',complete:true,operation:g.operation,grant:g,traces:g.items.map(trace)}
 }
 const invoke=e=>hook(e,env,{client:'codex',generalHost:host})
 const before=(e=event)=>invoke(e).hookSpecificOutput?.permissionDecision||'continue'
 const after=(e=event)=>invoke({...e,hook_event_name:'PostToolUse',tool_response:{ok:true}})
 const logs=()=>incidents(env,{version:first,session})
 return {env,root,first,projectId,event,host,grant,approve,before,after,run,invoke,file,logs}
}
