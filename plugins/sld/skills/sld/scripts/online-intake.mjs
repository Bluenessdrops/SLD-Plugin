import {spawnSync} from 'node:child_process'
import {validateReport} from './feedback-report.mjs'
import {privateFeedback,consentScope,destination,matchesFeedbackPolicy} from './sharing.mjs'

// Used only by a trusted host with an authenticated local account boundary.
// Neither the account identifier nor credentials go over the wire.
const origin='https://sld-feedback-v4.dylan-bc-winchester.chatgpt.site'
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
// The host displays the actual offer before recording shown and answer.
// No delivery or authorization can be inferred from a command line.
export function privateHost(env,account,host){
  const intake=createPrivateIntake(account)
  const action=(op,input)=>privateFeedback(env,op,input,intake)
  return {...host,intake,feedback:action,receive(reply){
    host.receive(reply)
    if(reply?.state==='pending')host.receive(action('send',{id:reply.id}))
  }}
}
