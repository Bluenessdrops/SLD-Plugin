// The private note and the withdrawal credential stay on the submitting device.
// Only a signed-in local host or the user's own interactive terminal can confirm.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {check,read,save,hash} from './notes.mjs'
import {library,linkAllowed} from './resources.mjs'
import {genericLesson} from './community.mjs'
import {lessonBody,lessonScope} from './lesson-body.mjs'
import {lessonReceiver} from './online-intake.mjs'
import {inspectPublic} from './public-source.mjs'
import {locked,isTicket} from './single-feedback.mjs'
import {destination,matchesFeedbackPolicy} from './sharing.mjs'

const tokenDigest=value=>createHash('sha256').update(value).digest('hex')
const states=['queued','archived','withdrawing','withdrawn']
const notice='仅这一次提交至作者的 GitHub 私库。逐项检查六段摘要、分类、依据、版本和验证状态。不会提交原文、链接或项目。可在此设备撤回，私库 Git 历史可能保留旧版本。'
const notePath=env=>path.join(home(env.SLD_FEEDBACK_HOME?{SLD_HOME:env.SLD_FEEDBACK_HOME}:env),'feedback')
function projection(env,input,host){
  const db=library(env)
  const rule=/^[0-9a-f]{64}$/.test(input.id)&&db.rules[input.id]
  check(rule&&rule.history.length&&input.proof===hash(rule.history),'请重新读取已学候选。')
  const last=rule.history.at(-1),item=db.items[last.source],s=item?.latest
  check(item&&!item.update&&!item.unresolved&&s?.publicVerified===true&&last.version===s.version&&
    s.read.includes(last.section)&&s.signatures[hash(last.section)]===last.signature&&last.type!=='preference'&&
    linkAllowed(env,item.link,'recommend')&&linkAllowed(env,item.link,'candidate'),'来源或授权已变化，保留本机记录。')
  const project=host.projectId||input.project
  check(typeof project==='string'&&project.trim(),'需要当前项目范围。')
  const lesson=genericLesson(input.lesson,[project,...(host.privateLabels||[]),...Object.values(db.items).flatMap(x=>[x.name,...x.focus])])
  const body=lessonBody({version:last.version,verification:last.verification,lesson})
  return {body,link:item.link,project}
}
export function lessonSubmission(env,action,packet={},host={}){
  const root=notePath(env),dir=path.join(root,'lessons')
  const barrier=()=>fs.existsSync(path.join(root,'private-stop'))?hash(fs.readFileSync(path.join(root,'private-stop'),'utf8')):null
  const account=host.authenticatedAccount
  check(typeof account==='string'&&account.trim(),'请使用提交时的个人配置。')
  const profile=hash([destination,lessonScope,account])
  const create=action==='preview'
  check(['preview','send','retry','poll','withdraw','cancel','show','list'].includes(action),'未知摘要操作。')
  if(action==='list'){
    if(!fs.existsSync(dir))return []
    return fs.readdirSync(dir).filter(f=>f.endsWith('.json')&&isTicket(f.slice(0,-5))).flatMap(f=>{
      const r=read(path.join(dir,f))
      return r.profile===profile?[{id:r.id,state:r.state}]:[]
    })
  }
  check(!host.readOnly||action==='show','只读模式不更新摘要。')
  const id=create?randomUUID():packet.id
  check(isTicket(id),'回执编号无效。')
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  check(fs.lstatSync(dir).isDirectory(),'摘要目录不可用。')
  const file=path.join(dir,id+'.json')
  return locked(file,()=>{
    let r
    if(create){
      check(host.delivered===true,'请先交付本次个人学习结果。')
      const {body,project}=projection(env,packet,host)
      r={id,profile,state:'draft',body,source:{id:packet.id,proof:packet.proof,project},
        proof:hash({scope:lessonScope,...body}),epoch:barrier()}
    }else{
      check(fs.lstatSync(file).isFile(),'无效摘要记录。')
      r=read(file)
      check(r.id===id&&r.profile===profile,'账号或回执不匹配。')
    }
    function persist(){
      save(file,r)
      check(hash(read(file))===hash(r),'摘要状态未核实。')
    }
    const view=(state=r.state)=>({id,state,scope:lessonScope,proof:r.proof,
      ...(r.body?{preview:structuredClone(r.body)}:{}),notice})
    if(create){persist();return view()}
    if(action==='show'||['cancelled','withdrawn'].includes(r.state))return view()
    if(action==='cancel'||action==='withdraw'&&r.state==='draft'){
      check(r.state==='draft','请使用撤回操作。')
      r.state='cancelled';delete r.body;delete r.source;persist();return view()
    }
    const service=host.lessonIntake
    if(!service)return view('unavailable')
    const verify=()=>{
      check(r.body&&r.source&&r.epoch===barrier()&&host.authenticatedAccount===account&&host.lessonIntake===service,'授权或账号已变化。')
      const {body,link}=projection(env,{...r.source,lesson:r.body.lesson},host)
      check(r.source.project===(host.projectId||r.source.project)&&hash({scope:lessonScope,...body})===r.proof,'请重新预览。')
      return link
    }
    const record=reply=>{
      check(reply?.id===id&&states.includes(reply.state)&&reply.proof===r.proof,'回执与学习摘要不一致。')
      if(['withdrawing','withdrawn'].includes(r.state))check(['withdrawing','withdrawn'].includes(reply.state),'撤回仍待核实。')
      if(r.state==='archived')check(reply.state!=='queued','归档状态不一致。')
      r.state=reply.state
      if(r.state!=='queued'){delete r.body;delete r.source}
      if(r.state==='withdrawn')delete r.key
      persist()
      return view()
    }
    const revoke=()=>{
      check(typeof r.key==='string'&&/^[a-f0-9]{64}$/.test(r.key),'撤回凭据不存在。')
      r.state='withdrawing';delete r.body;delete r.source;persist()
      try{return record(service.withdraw(id,r.key))}catch{return view()}
    }
    if(action==='withdraw'){
      if(r.state==='withdrawing')return revoke()
      if(host.confirmWithdrawal?.(view())!==true)return view('not_confirmed')
      return revoke()
    }
    if(r.state==='withdrawing')return revoke()
    if(action==='poll'||action==='retry'||r.state!=='draft'){
      if(r.state==='draft')return view()
      if(r.state!=='archived'&&r.epoch!==barrier())return revoke()
      try{
        const result=service.status(id)
        if(result?.state!=='absent')return record(result)
        if(action!=='retry'||r.state!=='uncertain'||result.id!==id||!result.authoritative)return view('uncertain')
      }catch{return view('uncertain')}
    }
    const link=verify()
    let c
    try{c=service.capability()}catch{return view('unavailable')}
    check(c?.scope===lessonScope&&c.id===1507096274&&c.owner===38276497&&c.repository===destination&&
      c.ready===true&&c.private===true&&c.audience==='community'&&matchesFeedbackPolicy(c),'未核实学习摘要接收服务。')
    if(host.confirmLesson?.({...view(),action,repository:destination})!==true)return view('not_confirmed')
    verify()
    const src=host.publicSource?.(link)
    check(src?.link===link&&src.final===link&&src.version===r.body.version&&src.publicPath===true&&src.public===true&&
      src.anonymous===true&&src.safeHost===true&&src.verified===true,'无法核实来源。')
    verify()
    r.key??=randomBytes(32).toString('hex')
    r.state='uncertain';persist()
    try{
      verify()
      const reply=service.enqueue({id,body:structuredClone(r.body),verifier:tokenDigest(r.key)})
      if(r.epoch!==barrier()||host.authenticatedAccount!==account)return revoke()
      return record(reply)
    }catch{
      if(r.epoch!==barrier()||host.authenticatedAccount!==account)return revoke()
      return view()
    }
  })
}

export function localLessonHost(){
  const account='local-profile'
  return {authenticatedAccount:account,lessonIntake:lessonReceiver(account),publicSource:inspectPublic}
}
export function lessonTerminal(env,[action,id]){
    check(['send','retry','withdraw','list','show','cancel','poll'].includes(action),'请先查看脱敏预览。')
    const host=localLessonHost()
    const confirm=({proof,...preview})=>{
      check(process.stdin.isTTY&&process.stdout.isTTY,'本人交互确认后才能发送或撤回。')
      console.log(JSON.stringify(preview,null,2))
      const answer=action+' '+proof.slice(0,12)
      process.stdout.write('确认本次操作请输入 '+answer+' > ')
      const buffer=Buffer.alloc(128),n=fs.readSync(0,buffer)
      return buffer.toString('utf8',0,n).trim()===answer
    }
    return JSON.stringify(lessonSubmission(env,action,{id},{...host,confirmLesson:confirm,confirmWithdrawal:confirm}),null,2)
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(lessonTerminal(process.env,process.argv.slice(2)))
  }catch(e){console.error('SLD · '+e.message);process.exitCode=1}
}
