// Intake is disabled by default. A verified adapter can be injected by
// a trusted host. Nothing in a project, prompt or CLI can select a URL.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {home} from './source.mjs'
import {displayLocale,textFields,localeOf} from './locale.mjs'
import {hash,read,save,check} from './notes.mjs'
import {projectFeedback,validateReport} from './feedback-report.mjs'

export const destination='Bluenessdrops/SelfLearningDesign-Feedback'
export const consentScope='private-v4-review-learn-archive-acceptance'
// Submission and receipt access do not grant anyone access to the inbox.
export const feedbackPolicy=Object.freeze({retention:'permanent',readAccess:'owner-only',deletion:'manual-owner'})
export const matchesFeedbackPolicy=c=>!!c&&!Object.hasOwn(c,'retentionDays')&&
  Object.entries(feedbackPolicy).every(([name,value])=>c[name]===value)
const day=86400000
const keys=['review','learn','archive','acceptance']
const local={route:'local',consent:'off',learnConsent:'off',state:'unavailable'}
export function feedbackQuestion(locale,translate){
  const zh=displayLocale(locale)==='zh-CN'
  const question={
    title:(zh?[
      '让 SLD 变得更好用！',
      '为了帮助我们发现潜在的问题，减少等待和返工，您的反馈对 SLD 非常重要。',
      '**对 SLD 有帮助的脱敏信息：**\n客户端、AI 模型、运行参数、耗时、Token 用量、检查结果、返工情况及经验摘要。',
      '**不会收集或使用的私人信息：**\n设计和需求内容、项目相关信息、项目代码、私人链接、对话记录等。',
      'SLD 在收集反馈时不会读取您的私人资料。经您同意后，反馈信息由 Cloudflare 暂存并归档到 GitHub 托管的私有仓库中，仅用于改进 SLD，不对外公开。仅作者本人可查看，默认永久保留，由作者手动删除。停用分享仅影响后续提交。'
    ]:[
      'Help make SLD easier to use!',
      'Your feedback helps us find problems and reduce waiting and rework.',
      '**Helpful de-identified information**\nClient, AI model, runtime settings, elapsed time, token usage, check results, rework and lesson summaries.',
      '**Private information we won’t collect or use**\nDesigns, requirements, project details, source code, private links, conversations and similar content.',
      'SLD won’t read your private materials to collect feedback. With your consent, Cloudflare temporarily holds feedback for archival in a private repository on GitHub. Feedback is not public. Only the author can read it to improve SLD. Feedback is retained indefinitely until the author manually deletes it. Turning sharing off stops future submissions.'
    ]).join('\n\n'),
    options:zh?['暂不分享','同意帮助改进 SLD']:['Not now','I agree to help improve SLD'],
    details:zh?'本次及以后的复盘、经验提炼、项目归档和自动验收共用授权。可预览提交内容，随时在设置中停止后续分享。':
      'This choice covers this and future reviews, lessons, archives and automatic checks. Preview the data or stop future sharing in settings.',
    defaultIndex:0
  }
  const result=textFields(locale,[question.title,...question.options,question.details],translate)
  if(!result.translated)return question
  const [title,decline,agree,details]=result.values
  if(decline===agree)return question
  return {...question,title,options:[decline,agree],details,englishOriginal:question}
}
const directory=env=>path.join(home(env.SLD_FEEDBACK_HOME?{SLD_HOME:env.SLD_FEEDBACK_HOME}:env),'feedback')
function identity(env,service){
  try{
    for(const root of [path.dirname(directory(env)),home(env)]){
      if(['target.json','prd-target.json','partitioned.json'].some(n=>fs.existsSync(path.join(root,'memory',n))))return null
    }
    const c=service?.capability()
    if(c?.scope!==consentScope||c.repository!==destination||c.private!==true||c.ready!==true||
       c.audience!=='community'||typeof c.account!=='string'||!c.account||c.id!==1507096274||
       c.owner!==38276497||!matchesFeedbackPolicy(c))return null
    return {key:hash([c.account,c.repository,c.scope,c.id,feedbackPolicy]),...feedbackPolicy}
  }catch{return null}
}
function initial(epoch){
  return {epoch,consent:'unset',declines:0,shown:0,archiveShown:false,step:0,next:null,
    touched:{},rounds:{},through:{},receipts:{}}
}
const summary=s=>({consent:s.consent,shown:s.shown,declines:s.declines,next:s.next})
function eligible(d){
  return d&&keys.includes(d.kind)&&d.delivered===true&&!d.retry&&!d.cancelled&&!d.readOnly&&
    !d.state?.pending&&!d.state?.moved&&!d.state?.reviewOnly&&
    (d.kind==='acceptance'||d.requested===true)&&
    [d.id,d.round,d.project].every(x=>typeof x==='string'&&x.length>0)
}
function reserve(s,d,now,locale,c){
  if(!eligible(d)||!Number.isSafeInteger(d.completed)||d.completed>now)return {state:'ignored'}
  if(d.kind==='acceptance'&&s.consent!=='on')return {state:'local'}
  const key=hash([d.kind,d.id]),round=hash(d.round)
  if(s.touched[key])return {state:'duplicate',id:s.receipts[key]?.id}
  s.touched[key]=true
  const shared=s.consent==='on'
  if(!shared){
    if(s.pending&&!s.pending.displayed){
      if(s.pending.item?.round===round&&d.kind==='archive')s.pending.includeArchive=true
      delete s.touched[key]
      return {state:'busy'}
    }
    if(s.rounds[round]){
      if(d.kind==='archive'&&!s.archiveShown){
        s.archiveShown=true;s.next=s.last+3*day;s.step=1
      }
      return {state:'same-round'}
    }
    if(s.shown&&(!s.archiveShown?d.kind!=='archive':now<s.next))return {state:'later'}
  }
  const channel=hash([d.project,d.kind==='archive'?'project':d.kind==='learn'?'learn':'execution'])
  const since=shared?s.granted:(Number.isSafeInteger(d.started)&&d.started<=d.completed?
    Math.max(d.started-1,s.last??0):d.completed-1)
  if(shared&&d.completed<=s.granted)return {state:'prior'}
  const previous=s.through[channel]??since
  const until=Math.min(now,d.completed)
  if(until<=previous)return {state:'prior'}
  // Initial consent covers the current delivery, never previous work. An archive
  // starts with this one version; older card history is outside the grant.
  const report=projectFeedback(d,{since:d.kind==='archive'&&!shared?until:since,previous,until})
  if(!shared&&d.kind==='archive'){
    const first={versions:1,incidents:0,recurrences:0,fixes:0}
    report.project={coverage:'current',snapshot:first,added:{...first}}
  }
  const item={key,round,channel,until,report:validateReport(report),id:randomUUID()}
  if(shared)return queue(s,item)
  return invite(s,item,locale,c)
}
function invite(s,item,locale,c){
  const ticket=randomUUID()
  s.pending={ticket,item,prepared:Date.now()}
  return {state:'offer',ticket,question:feedbackQuestion(locale),preview:item?.report||null,...feedbackPolicy}
}
function queue(s,item){
  s.through[item.channel]=Math.max(s.through[item.channel]||0,item.until)
  s.receipts[item.key]={id:item.id,state:'pending',report:item.report,proof:hash(item.report)}
  return {state:'pending',id:item.id,preview:item.report}
}
function handle(s,action,input,now,c){
  if(action==='status')return summary(s)
  if(action==='on')return s.consent==='on'?summary(s):invite(s,null,input.locale,c)
  if(action==='deliver')return reserve(s,input,now,input.locale,c)
  const p=s.pending
  if(!p||p.ticket!==input.ticket)return {state:'stale'}
  if(action==='dismiss'&&!p.displayed){
    delete s.pending
    if(p.item)delete s.touched[p.item.key]
    return {state:'not-displayed'}
  }
  if(action==='shown'){
    if(p.displayed)return {state:'duplicate'}
    p.displayed=true
    if(p.item){
      s.shown++;s.last=now;s.rounds[p.item.round]=true
      if(p.item.report.kind==='archive'||p.includeArchive)s.archiveShown=true
      if(s.archiveShown){
        s.next=now+[3,4,30,90][Math.min(s.step,3)]*day
        s.step++
      }
    }
    return {state:'shown'}
  }
  if(action!=='answer'||!p.displayed||!['yes','no','skip'].includes(input.choice))return {state:'stale'}
  delete s.pending
  if(input.choice==='no')s.declines++
  if(input.choice!=='yes')return {state:'local'}
  s.consent='on';s.granted=now
  return p.item?queue(s,p.item):summary(s)
}
function exchange(s,action,id,service,permitted,persist){
  const r=Object.values(s.receipts).find(x=>x.id===id)
  if(!r||s.consent!=='on'||!permitted())return {state:'blocked'}
  if(action==='preview')return {id,state:r.state,preview:r.report||null}
  if(r.state==='archived'||action==='poll'&&r.state==='pending')return {id,state:r.state}
  check(r.proof===hash(validateReport(r.report)),'本地预览已变化。')
  const body=structuredClone({id,report:r.report})
  const probe=r.state!=='pending'
  r.state='uncertain'
  persist()
  try{
    if(!permitted())return {state:'blocked'}
    let response=probe?service.status(id):service.enqueue(body)
    if(probe&&response?.id===id&&response.state==='absent'&&response.authoritative===true&&action==='send'){
      if(!permitted())return {state:'blocked'}
      response=service.enqueue(body)
    }
    if(!permitted())return {state:'blocked'}
    if(response?.id===id&&response.proof===r.proof&&['queued','archived'].includes(response.state)){
      r.state=response.state
      if(r.state==='archived')delete r.report
    }
  }catch{ /* A lost response never proves failure or successful archival. */ }
  return {id,state:r.state}
}
export function privateFeedback(env,action,input={},service){
  const dir=directory(env),stop=path.join(dir,'private-stop'),legacy=path.join(dir,'disabled')
  const barrier=()=>{
    if(fs.existsSync(stop))return fs.readFileSync(stop,'utf8')
    return fs.existsSync(legacy)?'legacy-off':'initial'
  }
  // An offline stop invalidates every earlier capability and pending delivery.
  if(action==='off'){
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    save(stop,randomUUID())
    save(legacy,'off')
    for(const file of fs.readdirSync(dir)){
      if(/^private-[a-f0-9]{64}\.json$/.test(file)){
        const dest=path.join(dir,file)
        if(fs.lstatSync(dest).isFile())save(dest,{epoch:'revoked'})
      }
    }
    return {...local,state:'disabled'}
  }
  const c=identity(env,service)
  if(!c)return local
  const file=path.join(dir,'private-'+c.key+'.json')
  const epoch=barrier()
  const load=()=>{
    const saved=fs.existsSync(file)?read(file):null
    if(saved?.epoch===epoch)return saved
    return {...initial(epoch),consent:epoch==='initial'?'unset':'off'}
  }
  if(action==='status')return {...summary(load()),route:'private-intake',scope:consentScope}
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const lock=file+'.lock'
  let fd
  try{
    fd=fs.openSync(lock,'wx',0o600)
    const s=load()
    // A client closing before rendering must not reserve all future prompts.
    // Unanswered displayed questions expire too, without recording a refusal.
    if(s.pending&&Date.now()-s.pending.prepared>=day){
      if(!s.pending.displayed&&s.pending.item)delete s.touched[s.pending.item.key]
      delete s.pending
    }
    if(!['deliver','answer','shown','dismiss','on','send','poll','preview'].includes(action))return local
    if(s.consent==='off'&&!['on','shown','answer','dismiss'].includes(action))return {state:'blocked'}
    const permitted=()=>barrier()===epoch&&identity(env,service)?.key===c.key&&barrier()===epoch
    const persist=()=>{if(barrier()===epoch)save(file,s)}
    if(!permitted())return local
    const result=['send','poll','preview'].includes(action)?
      exchange(s,action,input.id,service,permitted,persist):handle(s,action,input,Date.now(),c)
    if(barrier()!==epoch)return {state:'blocked'}
    persist()
    return result
  }catch{return {state:'local'}}
  finally{if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(lock)}}
}

// Adapter boundary. Call only after the host has delivered the actual personal
// result. A preview, saved draft awaiting delivery, or a tool call alone is not a delivery.
export function afterDelivery(env,host,kind,result,s={}){
  if(!host?.delivered||!keys.includes(kind)||!result||host.retry||host.readOnly||host.cancelled)return {state:'ignored'}
  try{
    const d={kind,requested:host.requested,delivered:host.delivered,round:host.round,started:host.started,
      completed:host.completed,locale:localeOf(host),project:s.lineage||s.id,state:s}
    if(kind==='archive'){
      if(!result.id||!result.record||!result.report||result.repeated||result.undo||result.cleanup==='protected')return {state:'ignored'}
      const dir=path.join(home(env),'archives')
      const entry=read(path.join(dir,'index.json')).entries.find(e=>e.id===result.id)
      if(!entry||entry.undo||result.record!==path.join(dir,entry.id,'record.json')||
        result.report!==path.join(dir,entry.id,'report.md'))return {state:'ignored'}
      const intact=(file,h)=>fs.lstatSync(file).isFile()&&createHash('sha256').update(fs.readFileSync(file)).digest('hex')===h
      if(!intact(result.report,entry.reportHash)||!intact(result.record,entry.recordHash))return {state:'ignored'}
      d.record=read(result.record)
      d.id=entry.id
      d.project=entry.project
    }else if(kind==='learn'){
      if(!result.changed||!result.copy?.draft||!fs.existsSync(result.copy.draft))return {state:'ignored'}
      d.project??=hash(result.scope)
      d.id=hash([result.scope,result.version])
      d.state={...s,mode:s.mode||result.scope.workflow}
      d.rows=result.rows.filter(r=>r.revision===result.version).map(r=>({at:host.completed,category:r.category,status:r.status}))
    }else if(kind==='review'){
      if(result.draft&&fs.existsSync(result.draft))d.id=hash([s.id,result.draft,fs.readFileSync(result.draft,'utf8')])
      else if(result.changed&&result.synced&&result.node)d.id=hash([s.file,result.node,result.version])
      else return {state:'ignored'}
    }else{
      if(!s.id||!s.rev||!result.verifiedReceipt)return {state:'ignored'}
      d.id=hash([s.id,s.rev,result.verifiedReceipt])
    }
    const reply=privateFeedback(env,'deliver',d,host.intake)
    if(reply.question&&host.translate)reply.question=feedbackQuestion(d.locale,host.translate)
    return reply
  }catch{return {state:'local'}}
}
