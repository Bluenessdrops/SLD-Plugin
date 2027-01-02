// Separate from automatic v4 statistics. Neither a CLI flag nor project text
// can provide a receiver, authorize the send, or opt in to future sharing.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {hash,check,read,save} from './notes.mjs'
import {destination,feedbackPolicy,matchesFeedbackPolicy} from './sharing.mjs'

export const singleScope='sld-private-issue-v1'
export const isTicket=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
const categories=['plugin','design','handoff','suggestion','other']
const fields=['category','problem','steps','expected','actual','client','clientVersion','sld']
const exact=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).every(k=>keys.includes(k))
// Only short, independently rewritten summaries. Unknown keys fail closed.
// This filter cannot establish that all identifying details were removed.
const unsafe=/(?:https?:|www\.|[a-z0-9-]+\.[a-z]{2,}\b|[\\/@<>$`{}\[\]]|\d{6,}|[a-z0-9_-]{24,}|gh[pousr]_|github_pat_|sk-|bearer|password|api[ _-]?key|cookie|authorization|密钥|密码|电话|邮箱|账号|客户名|项目名|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}])/iu
const short=(v,mandatory=false)=>{
 if(v==null&&!mandatory)return null
 check(typeof v==='string'&&v.length<=420,'请提供简短的问题摘要。')
 const text=v.normalize('NFKC').trim()
 check(text.length>0&&text.length<=420&&!unsafe.test(text),'请去掉私人资料、链接、路径、账号和凭据，再提供简短描述。')
 return text
}
function version(v){
 check(v==null||typeof v==='string'&&/^\d{1,4}\.\d{1,4}(?:\.\d{1,5})?$/.test(v),'请核对版本号。')
 return v??null
}
export function issueBody(input){
 check(exact(input,fields),'单次反馈不接收附件、对话或额外字段。')
 const {category='other',client=null}=input
 check(categories.includes(category)&&[null,'codex','claude','gemini','cursor','dsh','agy'].includes(client),'请核对分类和客户端。')
 return {category,problem:short(input.problem,true),steps:short(input.steps),expected:short(input.expected),
  actual:short(input.actual),client,clientVersion:version(input.clientVersion),sld:version(input.sld)}
}
export const issueProof=body=>hash([singleScope,destination,issueBody(body)])
function receiver(service){
 try{
  const c=service?.capability()
  if(c?.scope===singleScope&&c.repository===destination&&c.id===1507096274&&c.owner===38276497&&
     c.private===true&&c.ready===true&&c.audience==='community'&&typeof c.account==='string'&&c.account.trim()&&
     matchesFeedbackPolicy(c))
    return {key:hash([singleScope,c.account,c.repository,feedbackPolicy,c.localOnly===true]),localOnly:c.localOnly===true}
 }catch{}
 return null
}
function root(env){
 return path.join(home(env.SLD_FEEDBACK_HOME?{SLD_HOME:env.SLD_FEEDBACK_HOME}:env),'feedback')
}
export function locked(file,fn){
 const lock=file+'.lock'
 // Publish a complete lock atomically. Recover only a verified dead owner.
 const candidate=lock+'.'+randomUUID()
 fs.writeFileSync(candidate,JSON.stringify({pid:process.pid}),{flag:'wx',mode:0o600})
 try{
  try{fs.linkSync(candidate,lock)}
  catch(error){
   if(error.code!=='EEXIST')throw error
   const claim=lock+'.recover'
   fs.linkSync(candidate,claim)
   try{
    check(fs.lstatSync(lock).isFile(),'反馈锁异常。')
    const {pid}=read(lock)
    check(Number.isSafeInteger(pid)&&pid>0,'反馈锁异常。')
    try{process.kill(pid,0);throw Error('反馈处理中。')}catch(e){if(e.code!=='ESRCH')throw e}
    fs.unlinkSync(lock)
    fs.linkSync(candidate,lock)
   }finally{fs.unlinkSync(claim)}
  }
 }finally{fs.unlinkSync(candidate)}
 try{return fn()}finally{fs.unlinkSync(lock)}
}
export function singleFeedback(env,op,packet={},host={}){
 if(op==='open')return {state:'local',categories,fields,...feedbackPolicy,message:'描述问题或建议即可。可以补充复现步骤、预期和实际结果。先看脱敏草稿，本次反馈不改变长期分享。若提交，只有作者本人能查看，默认永久保留，由作者手动删除。'}
 check(['draft','edit','preview','cancel','send','retry','poll'].includes(op),'未知反馈操作。')
 const dir=root(env),folder=path.join(dir,'one-time')
 const barrier=()=>fs.existsSync(path.join(dir,'private-stop'))?readStop():null
 const readStop=()=>fs.readFileSync(path.join(dir,'private-stop'),'utf8')
 const create=op==='draft'
 const id=create?randomUUID():packet.id
 check(isTicket(id)&&exact(packet,create?['body']:op==='edit'?['id','revision','body']:['send','retry','cancel'].includes(op)?['id','revision']:['id']),'请核对草稿编号与参数。')
 check(!host?.readOnly||op==='preview','当前会话只读。')
 if(create)fs.mkdirSync(folder,{recursive:true,mode:0o700})
 check(fs.lstatSync(dir).isDirectory()&&fs.lstatSync(folder).isDirectory(),'反馈目录不可用。')
 const file=path.join(folder,id+'.json')
 return locked(file,()=>{
  if(!create)check(fs.lstatSync(file).isFile(),'草稿不可用。')
  const rec=create?{id,state:'draft',revision:randomUUID(),body:issueBody(packet.body)}:read(file)
  check(rec.id===id&&isTicket(rec.revision),'反馈记录不匹配。')
  if(rec.submission&&rec.body)check(rec.proof===issueProof(rec.body),'原反馈内容不一致。')
  const persist=()=>save(file,rec)
  const view=(state=rec.state)=>({id,state,revision:rec.revision,submission:rec.submission??null,
   target:destination,...feedbackPolicy,localOnly:rec.localOnly??true,scope:singleScope,proof:rec.proof??null,preview:rec.body?issueBody(rec.body):null})
  if(create){persist();return view()}
  if(rec.confirmation)check(rec.confirmation.receiver===rec.receiver&&rec.confirmation.proof===rec.proof&&
    rec.confirmation.submission===rec.submission,'反馈回执与原提交不符。')
  if(op==='preview')return view()
  if(op!=='poll')check(rec.revision===packet.revision,'预览已变化，请重新核对。')
  if(['archived','cancelled','stopped'].includes(rec.state))return view()
  if(op==='cancel'){
   rec.state=rec.submission?'stopped':'cancelled'
   delete rec.body
   persist()
   return view()
  }
  if(op==='edit'){
   check(rec.state==='draft'&&exact(packet.body,fields),'已开始投递，不能修改原提交，请新建反馈。')
   rec.body=issueBody({...rec.body,...packet.body})
   rec.revision=randomUUID()
   persist()
   return view()
  }
  if(op==='poll'&&!rec.submission)return view()
  check(op!=='retry'||rec.submission,'还未提交。')
  check(op!=='send'||!rec.submission,'先按原号查询回执。')
  const stop=barrier()
  if(rec.submission&&stop!==rec.epoch)return view('stopped')
  const service=host?.issueIntake,c=receiver(service)
  if(!c||!service.status||!service.enqueue)return view('unavailable')
  if(rec.submission&&rec.receiver!==c.key)return view('wrong_receiver')
  const body=issueBody(rec.body),proof=issueProof(body)
  if(rec.submission)check(rec.proof===proof,'原反馈内容不一致。')
  const allowed=()=>!host.readOnly&&host.issueIntake===service&&barrier()===stop&&
    receiver(service)?.key===c.key&&barrier()===stop
  // Human choice comes through the trusted host, not a user-supplied JSON field.
  if(op!=='poll'){
   const prompt={...view(),proof,localOnly:c.localOnly,...feedbackPolicy,action:op,receiver:c.key}
   if(host.confirmIssue?.(structuredClone(prompt))!==true||!allowed())return view('not_confirmed')
  }
  if(!rec.submission){
   Object.assign(rec,{submission:randomUUID(),receiver:c.key,localOnly:c.localOnly,proof,epoch:stop,state:'uncertain'})
   persist()
  }
  const ticket=rec.submission
  try{
   if(!allowed())return view('stopped')
   const prior=op==='send'?null:service.status(ticket)
   let answer=prior
   if(op==='send'||op==='retry'&&prior?.id===ticket&&prior.state==='absent'&&prior.authoritative===true){
    if(!allowed())return view('stopped')
    rec.state='uncertain'
    persist()
    if(!allowed())return view('stopped')
    answer=service.enqueue({id:ticket,scope:singleScope,body:structuredClone(body)})
   }
   if(!allowed())return view('stopped')
   if(answer?.id===ticket&&answer.proof===proof&&['queued','archived'].includes(answer.state)){
    rec.state=answer.state
    rec.confirmation={submission:ticket,receiver:c.key,proof,state:answer.state}
    if(rec.state==='archived')delete rec.body
   }else rec.state='uncertain'
  }catch{rec.state='uncertain'}
  persist()
  return view()
 })
}
