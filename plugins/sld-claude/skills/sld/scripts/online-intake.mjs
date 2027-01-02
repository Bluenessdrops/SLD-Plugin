import {lessonBody,lessonScope} from './lesson-body.mjs'
import {singleScope,issueBody} from './single-feedback.mjs'
import {validateResourcePayload} from './recommend.mjs'
import {spawnSync} from 'node:child_process'
import {validateReport} from './feedback-report.mjs'
import {privateFeedback,consentScope,destination,matchesFeedbackPolicy} from './sharing.mjs'

// Used only by a trusted host with an authenticated local account boundary.
// Neither the account identifier nor credentials go over the wire.
const origin='https://sld-feedback-v4.bluenessdrops.workers.dev'
function request(path,body){
  const client=`
    import fs from 'node:fs'
    const data=fs.readFileSync(0,'utf8')
    const r=await fetch(process.argv[1],{method:data?'POST':'GET',redirect:'error',
      signal:AbortSignal.timeout(7000),...(data?{headers:{'Content-Type':'application/json'},body:data}:{})})
    if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))process.exit(1)
    process.stdout.write(await r.text())`
  const r=spawnSync(process.execPath,['--input-type=module','-e',client,origin+'/api/'+path],{
    input:body?JSON.stringify(body):'',encoding:'utf8',windowsHide:true,timeout:9000,maxBuffer:16384,
    env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}})
  if(r.status!==0)throw Error('Feedback unavailable')
  return JSON.parse(r.stdout)
}
export function createPrivateIntake(account){
  if(typeof account!=='string'||!account.trim())return undefined
  let checked=0,info
  return {
    capability(){
      if(!info||Date.now()-checked>=10000||Date.now()<checked){
        const c=request('capability')
        if(c?.repository!==destination||c.id!==1507096274||c.owner!==38276497||c.scope!==consentScope||
          c.private!==true||c.ready!==true||c.audience!=='community'||!matchesFeedbackPolicy(c))throw Error('Intake unavailable')
        checked=Date.now()
        info=Object.freeze({...c,account:'v4:'+account})
      }
      return info
    },
    enqueue({id,report}){this.capability();return request('submit',{id,report:validateReport(report)})},
    status(id){this.capability();return request('status',{id})}
  }
}
// A lesson has its own one-shot permission. Reading or withdrawing a receipt
// remains possible when the pickup heartbeat has expired.
export function lessonReceiver(account){
  if(typeof account!=='string'||!account.trim())throw Error('Missing local account')
  return {
    capability(){
      const c=createPrivateIntake(account).capability()
      if(!c.scopes?.includes(lessonScope))throw Error('Summary sharing unavailable')
      return {...c,scope:lessonScope}
    },
    enqueue({id,body,verifier}){return request('submit',{id,report:{scope:lessonScope,body:lessonBody(body)},verifier})},
    status(id){return request('status',{id})},
    withdraw(id,key){return request('withdraw',{id,key})}
  }
}
// The host displays the actual offer before recording shown and answer.
// No delivery or authorization can be inferred from a command line.
export function privateHost(env,account,host){
  const intake=createPrivateIntake(account)
  if(!intake)throw Error('Authenticated account required')
  const extra=(scope,normalize)=>{
    const capability=()=>{
      const c=intake.capability()
      if(!c.scopes?.includes(scope))throw Error('One-time submission unavailable')
      return {...c,scope:scope===singleScope?scope:c.scope}
    }
    return {capability,status:id=>{capability();return intake.status(id)},
      enqueue(packet){
        capability()
        const body=normalize(packet)
        return request('submit',{id:packet.id,report:{scope,body}})
      }}
  }
  const issueIntake=extra(singleScope,packet=>{
    if(packet.scope!==singleScope)throw Error('Issue scope required')
    return issueBody(packet.body)
  })
  const resourceScope='sld-resource-v1'
  const resources=host.resources&&{...host.resources,service:{resourceScope,
    publicSource:host.resources.publicSource,...extra(resourceScope,({payload})=>{
      if(!Array.isArray(payload))throw Error('Select links only')
      return validateResourcePayload(payload,host.resources.publicSource)
    })}}
  const action=(op,input)=>privateFeedback(env,op,input,intake)
  return {...host,intake,issueIntake,lessonIntake:lessonReceiver(account),resources,feedback:action,receive(reply){
    host.receive(reply)
    if(reply?.state==='pending')host.receive(action('send',{id:reply.id}))
  }}
}
