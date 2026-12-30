// Only adapter identities and allowlisted host metadata enter a task's local record.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {home} from './source.mjs'
import {genericLesson} from './community.mjs'
import {displayLocale} from './commands.mjs'
import {localVersion} from './update.mjs'

const clients=['codex','claude','cursor','gemini','agy','dsh']
const phases=['request','draft','sample','batch','verification','review']
const unknown='unknown'
const label=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._:+-]{0,70}$/i.test(v)&&
  !/^(?:sk-|gh[pousr]_|github_pat_|bearer)/i.test(v)?v:unknown
const version=v=>typeof v==='string'&&/^v?\d+(?:\.\d+){1,4}(?:[-+][a-z0-9.-]+)?$/i.test(v)?label(v):unknown
const count=n=>Number.isSafeInteger(n)&&n>=0?n:0
function clean(row){
  return {turn:count(row.turn),rev:count(row.rev),phase:phases.includes(row.phase)?row.phase:unknown,
    client:clients.includes(row.client)?row.client:unknown,application:['Codex Desktop','codex_cli_rs','codex_vscode'].includes(row.application)?row.application:unknown,
    clientVersion:version(row.clientVersion),
    cliVersion:version(row.cliVersion),provider:label(row.provider),model:label(row.model),
    effort:label(row.effort),sld:version(row.sld)}
}
const current=localVersion()
export function observed(client,event={}){
  return clean({client,application:event.originator??event.application,clientVersion:event.client_version??event.clientVersion,cliVersion:event.cli_version??event.cliVersion,
    model:event.model?.id??event.model_id??event.modelId??event.model,
    provider:event.model_provider??event.modelProvider??event.provider,
    effort:event.reasoning_effort??event.reasoningEffort??event.effort,sld:current})
}
export function record(s,host,phase,newTurn=false){
  if(newTurn)delete s.reviewSample
  const rows=s.reviewRuntime??=[]
  const prev=rows.at(-1)
  const turn=(prev?.turn||0)+(newTurn||!prev?1:0)
  const row=clean({...host,phase,turn,rev:s.rev})
  // A tool hook often omits the host's version or model. Never infer across turns.
  if(prev&&prev.turn===turn&&prev.client===row.client){
    for(const k of ['application','clientVersion','cliVersion'])if(row[k]===unknown)row[k]=prev[k]
    if(row.model===unknown)row.model=prev.model
    if(row.model===prev.model)for(const k of ['provider','effort'])if(row[k]===unknown)row[k]=prev[k]
  }
  if(JSON.stringify(row)!==JSON.stringify(prev))rows.push(row)
}
// A Codex snapshot contains all changes since this turn started. Retain only
// the unseen transitions and the final current setting for a new phase.
export function sampleRuntime(s,snapshot,phase){
  if(!snapshot?.environment?.models?.length||!snapshot.start)return
  const {environment:env,start}=snapshot
  const prior=s.reviewSample
  const same=prior?.start===start
  const from=same?Math.min(prior.length,env.models.length-1):0
  const rows=env.models.slice(phase==='review'?-1:from)
  for(const [index,model] of rows.entries()){
    const host=observed('codex',{...env,application:env.client,...model})
    record(s,host,phase,!!prior&&!same&&index===0)
  }
  s.reviewSample={start,length:env.models.length}
}
export function environments(rows){
  return Array.isArray(rows)?rows.filter(r=>r&&typeof r==='object').map(clean):[]
}
import {priorities} from './acceptance.mjs'
export function reviewData(s){
  if(!s.id||(!s.active&&!s.report)||s.route?.mode&&s.route.mode!==(s.mode==='prd'?'prd':'design'))return {status:'no-task'}
  const workflow=s.mode==='prd'?'prd':'design'
  const rows=environments(s.reviewRuntime)
  const groups=new Map()
  for(const {turn,rev,...row} of rows){
    const key=JSON.stringify(row)
    if(!groups.has(key))groups.set(key,{...row,turns:[]})
    const group=groups.get(key)
    if(group.turns.at(-1)!==turn)group.turns.push(turn)
  }
  // Only current, in-scope structure probes qualify. Opinions and visual verdicts stay out.
  let checked=0,failed=0
  if(!s.pending&&s.ui&&s.ui.file===s.file&&s.ui.version===s.source?.id&&
     s.audit?.rev===s.rev&&s.audit.nonce===s.ui.nonce){
    for(const {root} of s.ui.targets){
      const proof=s.audit.results[root]?.structure
      if(!proof?.call||!Array.isArray(proof.errors)||proof.gaps?.length)continue
      checked++
      if(proof.errors.length)failed++
    }
  }
  const measurements=[]
  if(!s.pending&&s.ui&&s.audit?.rev===s.rev&&s.audit.nonce===s.ui.nonce)
    for(const [root,r] of Object.entries(s.audit.results)){
      for(const part of ['structure','trial'])if(r[part]?.call)
        measurements.push({root,part,elapsedMs:r[part].elapsedMs??null,samples:r[part].samples,
          failures:r[part].errors?.length,gaps:r[part].gaps?.length})
    }
  const extra=s.inspections?.length||Object.keys(s.verification||{}).length||measurements.some(x=>x.part==='trial')?
    {acceptance:{measurements,warnings:priorities(s),issues:s.inspections||[],unverified:s.verification||{}}}:{}
  return {...extra,workflow,environment:rows,groups:[...groups.values()],structure:{checked,failed}}
}

// No GitHub token, project identity or user text goes to the public receiver.
// The consent key changes when the destination or the disclosure scope changes.
const target='Bluenessdrops/SelfLearningDesign-Feedback'
const receiver='https://sld-feedback-intake.tastybush64.chatgpt.site/api/reviews'
// Presentation only. Locale never changes the scope or creates a new consent key.
export function feedbackQuestion(locale){
  const repository='https://github.com/'+target
  const service=new URL(receiver).origin
  if(displayLocale(locale)==='zh-CN')return {
    title:[
      '愿意公开分享反馈，帮助 SLD 变得更好用吗？',
      'SLD 不会擅自读取你的私人资料。原稿、账号、项目名、链接、对话、用量和私有记录都不会随反馈上传。',
      '同意后，SLD 会在你本次及以后主动复盘或提炼经验时，分享客户端、模型和 SLD 版本等运行信息，以及复盘检查统计或脱敏后的经验摘要。',
      '反馈经 [SLD 接收服务]('+service+') 暂存后，会由机器人发布到 [GitHub 公开反馈库]('+repository+')。你可以随时打开仓库查看，其他人也能看到。',
      '随时可用 @sld feedback off 停止后续分享。已公开的内容会保留。'
    ].join('\n\n'),
    options:['仅自己保留','同意帮助改进SLD']
  }
  return {
    title:[
      'Would you share feedback publicly to help make SLD easier to use?',
      'SLD won’t access your private materials without permission. Feedback excludes original work, account details, project names, links, conversations, usage data and private records.',
      'Your choice covers this request and future reviews or lessons you request. If you agree, SLD will share details such as your client, model and SLD version, plus review check counts or a de-identified lesson summary.',
      'The [SLD intake service]('+service+') stores feedback temporarily. A bot then posts it to the [public GitHub repository]('+repository+'), where you and anyone else can view it.',
      'Use @sld feedback off anytime to stop future sharing. Past posts stay public.'
    ].join('\n\n'),
    options:['Keep to myself','I agree to help improve SLD']
  }
}

const legacyScope='public-environment-structure-v2'
const scope='public-review-learn-v3'
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const local={route:'local',consent:'off',learnConsent:'off'}
const privateRoute={route:'private',consent:'not-applicable',learnConsent:'not-applicable'}
const feedbackRoot=env=>home(env.SLD_FEEDBACK_HOME?{SLD_HOME:env.SLD_FEEDBACK_HOME}:env)

function request(url,body){
  const args=['-q','--proto','=https','--fail','--silent','--max-time','10','--max-filesize','65536']
  if(body)args.push('--header','Content-Type: application/json','--data-binary','@-')
  const result=spawnSync('curl',[...args,'--write-out','\n%{http_code}',url],{
    encoding:'utf8',input:body?JSON.stringify(body):'',timeout:12000,maxBuffer:70000,windowsHide:true})
  if(result.error||result.status!==0||!result.stdout.endsWith(body?'\n202':'\n200'))throw Error('Unverified response')
  return JSON.parse(result.stdout.slice(0,-4))
}
function lookup(key){
  if(key==='learn-capability')return request(receiver)
  if(key==='user'){
    // Optional identity only. Never start an interactive login or treat an outage as a guest.
    const r=spawnSync('gh',['api','--hostname','github.com','user','--jq','{id,login}'],{
      encoding:'utf8',timeout:7000,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_DEBUG:''}})
    if(r.error?.code==='ENOENT'||r.status===4)return {guest:true}
    if(r.error||r.status!==0)throw Error('Unverified identity')
    return JSON.parse(r.stdout)
  }
  const repo=request('https://api.github.com/repos/'+target)
  if(repo.id!==1507096274||repo.owner?.id!==38276497)throw Error('Unexpected repository')
  return repo
}

// Use the same format as the intake validator, with extra redaction for custom models.
const publicVersion = /^(?:unknown|v?\d{1,10}(?:\.\d{1,10}){1,4}(?:-(?:beta|alpha|rc|dev|preview)[.-]?\d{0,8})?)$/i
const model = /^(?:unknown|(?:gpt|o[1-9]|claude|gemini|deepseek|grok|qwen|llama|mistral|kimi|glm|doubao|codex|minimax|sonnet|opus|haiku)[a-z0-9.-]{0,55})$/i
const provider = /^(?:unknown|openai|anthropic|google|gemini|deepseek|microsoft|azure|vertex|bedrock|amazon|xai|openrouter|meta|qwen|alibaba|mistral|moonshot|zhipu|bytedance|minimax)$/i
const effort = /^(?:unknown|off|none|minimal|low|medium|high|xhigh|max|auto|standard|extended|adaptive)$/i
export function publicReport(s){
  if(!s||!['prd','design','concept','extend','asset'].includes(s.mode)||s.moved||s.pending||s.reviewOnly)return
  const data=reviewData(s)
  if(data.status==='no-task')return
  const environment=[]
  for(const {turns,...row} of data.groups){
    for(const key of ['clientVersion','cliVersion','sld'])if(!publicVersion.test(row[key]))row[key]=unknown
    if(!provider.test(row.provider))row.provider=unknown
    if(!model.test(row.model))row.model=unknown
    if(!effort.test(row.effort))row.effort=unknown
    if(!environment.some(prev=>JSON.stringify(row)===JSON.stringify(prev)))environment.push(row)
    if(environment.length>32)return
  }
  if(!data.structure.checked&&!environment.some(e=>e.client!==unknown||e.model!==unknown))return
  return {schema:1,workflow:data.workflow,environment,structure:data.structure}
}
function submit(dir,file,s,report,post){
  const receipt=path.join(dir,digest([file,s.id,report])+'.receipt')
  const id=randomUUID()
  try{
    fs.writeFileSync(receipt,JSON.stringify({id,state:'pending'}),{flag:'wx',mode:0o600})
  }catch(error){
    if(error.code!=='EEXIST')return {state:'local'}
    try{
      const previous=JSON.parse(fs.readFileSync(receipt,'utf8'))
      return {state:previous.state==='queued'?'already-queued':'uncertain',id:previous.id}
    }catch{return {state:'uncertain'}}
  }
  try{
    const result=post(receiver,{id,report})
    if(result?.id!==id||result.queued!==true)throw Error('Unconfirmed receipt')
    fs.writeFileSync(receipt,JSON.stringify({id,state:'queued'}),{mode:0o600})
    return {state:'queued',id}
  }catch{return {state:'uncertain',id}}
}
export function feedback(env,action,api=lookup,s,post=request,lesson){
  if(!['status','on','off','ask','submit'].includes(action))throw Error('feedback status|on|off|ask|submit')
  const root=feedbackRoot(env)
  const dir=path.join(root,'feedback')
  const stop=path.join(dir,'disabled')
  const wasStopped=fs.existsSync(stop)
  // Opting out must work offline, including after an account change.
  if(action==='off'){
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    fs.writeFileSync(stop,'off',{mode:0o600})
  }else if(action!=='on'&&wasStopped)return local
  for(const base of new Set([root,home(env)])){
    if(['target.json','prd-target.json'].some(f=>fs.existsSync(path.join(base,'memory',f))))return privateRoute
  }
  let user,repo
  try{
    user=api('user')
    if(!user?.guest){
      if(!Number.isSafeInteger(user?.id)||user.id<=0||!user.login)return local
      if(user.id===38276497||user.login.toLowerCase()==='bluenessdrops')return privateRoute
    }
    repo=api('repos/'+target)
  }catch{return local}
  if(!Number.isSafeInteger(repo?.id)||repo.id<=0||repo.full_name!==target||
     repo.private!==false||repo.visibility!=='public'||repo.archived||!repo.has_issues)return local
  if(!user.guest&&repo.owner?.id===user.id)return privateRoute
  const preference=schema=>path.join(dir,digest([user.guest?'guest':user.id,repo.id,target,schema,receiver])+'.json')
  const file=preference(scope)
  const legacy=preference(legacyScope)
  const output=(consent,learnConsent=consent)=>({route:'community',target,receiver,scope,consent,learnConsent})
  if(action==='on'||action==='off'){
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    const tmp=file+'.'+randomUUID()
    fs.writeFileSync(tmp,JSON.stringify({consent:action}),{flag:'wx',mode:0o600})
    fs.renameSync(tmp,file)
    if((!wasStopped||action==='on')&&fs.existsSync(stop))fs.unlinkSync(stop)
    return output(action)
  }
  // Older consent only covered statistics. Never upgrade it or prompt again.
  const reviewOnly=!fs.existsSync(file)&&fs.existsSync(legacy)
  if(action==='ask'&&!reviewOnly){
    // Reserve the first question even if it is dismissed.
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    try{
      fs.writeFileSync(file,JSON.stringify({consent:'off'}),{flag:'wx',mode:0o600})
      return output('ask-once')
    }catch(e){if(e.code!=='EEXIST')return local}
  }
  if(!reviewOnly&&!fs.existsSync(file))return output('unset')
  let consent
  try{
    consent=JSON.parse(fs.readFileSync(reviewOnly?legacy:file,'utf8')).consent==='on'?'on':'off'
  }catch{return local}
  const pref=output(consent,reviewOnly?'off':consent)
  if(action!=='submit'||consent!=='on')return pref
  let report
  if(lesson!==undefined){
    const draft=genericLesson(lesson,[s?.product,s?.file,s?.requirement].filter(v=>!['local','new'].includes(v)))
    if(pref.learnConsent!=='on'||!draft||!s?.id||!['prd','design'].includes(s.mode)||s.pending||s.reviewOnly||s.moved)
      return {...pref,state:'local'}
    try{
      if(api('learn-capability')?.learn!==2)return {...pref,state:'not-supported'}
    }catch{return {...pref,state:'local'}}
    const environment=publicReport(s)?.environment||[]
    report={schema:2,workflow:s.mode,kind:'learn',lesson:draft,environment}
  }else report=publicReport(s)
  if(!report||fs.existsSync(stop))return {...pref,state:'local'}
  // The owner may have turned sharing off between the identity and capability checks.
  try{
    if(JSON.parse(fs.readFileSync(fs.existsSync(file)?file:legacy,'utf8')).consent!=='on')return local
  }catch{return local}
  const folder=report.workflow+'/'+(lesson===undefined?'review/':'learn/')
  // Keep the old review receipt namespace so the migration never replays a review.
  return {...pref,folder,...submit(dir,lesson===undefined?legacy:file,s,report,post)}
}
