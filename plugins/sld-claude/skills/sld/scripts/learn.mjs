// Extraction is done by the assistant. This module binds evidence to the right
// task, keeps a private original and projects only the user-facing fields.
import fs from 'node:fs'
import path from 'node:path'
import {decisions,propose,issueStamp} from './experience.mjs'
import {advice} from './acceptance.mjs'
import {canvas} from './learn-canvas.mjs'
import {home} from './source.mjs'
import {feedback,environments} from './review.mjs'
import {reviewIndex,reviewCard} from './review-card.mjs'
import {github,verify,privateBinding,checkedBlob,personalRoot,partitioned} from './memory.mjs'
import {check,hash,read,save,markdown} from './notes.mjs'

const figma=v=>typeof v==='string'&&/^\d+:\d+$/.test(v)
const labels={scenario:'适用场景',problem:'问题',cause:'原因',solution:'解决方案',rule:'可复用做法',exception:'不适用场景',evidence:'验证依据'}
const categories={preference:'个人偏好',project:'项目决定',defect:'可复现问题',execution:'已有规范执行偏差',method:'可复用方法'}
const statuses=['待验证','已验证','已采纳','已失效']
const clean=(v,limit=500)=>{
  check(typeof v==='string'&&v.trim()&&v.length<=limit&&!/[\u0000-\u001f]|github_pat_|gh[pousr]_[a-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY|authorization:\s*bearer/i.test(v),'字段缺失、过长或包含敏感凭据。')
  return v.trim().normalize('NFC')
}
const normalized=v=>clean(v).normalize('NFKC').replace(/\s+/g,' ').toLowerCase()
const versionOf=row=>row.history.at(-1)
const display=({id,history,sources})=>{
  const {revision,at,source,...view}=versionOf({history})
  const examples=Object.values(sources)
  return {id,revision,...view,categoryName:categories[view.category],occurrences:examples.length,
    issues:[...new Set(examples.map(e=>e.issue).filter(Boolean))]}
}
function asMarkdown(book){
  const lines=['# '+book.scope.product+' · '+book.scope.workflow.toUpperCase()+' 经验记录','']
  for(const record of book.rows){
    const item=display(record)
    lines.push('## '+item.id+'　'+item.title,'',item.categoryName+' · '+item.status+' · '+item.occurrences+' 个来源','')
    if(item.issues.length)lines.push('关联复盘问题 '+item.issues.join('、'),'')
    for(const [k,name] of Object.entries(labels))lines.push('**'+name+'**　'+item[k],'')
    if(item.reason)lines.push('**状态依据**　'+item.reason,'')
    if(item.occurrences>1){
      lines.push('### 案例依据','')
      for(const s of Object.values(record.sources))lines.push('- '+(s.issue?'问题 '+s.issue+'　':'')+s.scenario+' · '+s.evidence)
      lines.push('')
    }
  }
  return lines.join('\n')
}
export function suggestions(issues=[]){
  return issues.filter(i=>i.status==='已解决'&&i.verification&&i.action&&i.cause)
    .map(({id,title})=>({issue:id,title,status:'待验证'}))
}
function resolve(root,s,input,numbers){
  const active=!!s.id&&!!(s.active||s.report)
  const mode=active?(s.mode==='prd'?'prd':'design'):input.workflow
  if(!mode)return {status:'choose-workflow'}
  check(['prd','design'].includes(mode)&&(!input.workflow||input.workflow===mode),'请核对当前工作流。')
  const product=clean(active?s.product:input.product||'个人经验',160)
  const file=clean(active?s.file:input.file||'local',160)
  check((!input.product||input.product===product)&&(!input.file||input.file===file),'不允许跨任务取用经验。')
  const real=!['local','new'].includes(file)
  const cards=real?reviewIndex(root,product,file).cards:[]
  let section=input.section,requirement=input.requirement
  if(!section&&!requirement){
    if(cards.length>1)return {status:'select-requirement',cards}
    if(cards.length===1)({section,requirement}=cards[0])
  }
  if(section||requirement)check(typeof section==='string'&&typeof requirement==='string','请同时提供区段和需求标识。')
  const scope={workflow:mode,product,file,section:clean(section||'local',160),requirement:clean(requirement||'general',160)}
  const found=cards.find(c=>c.section===section&&c.requirement===requirement)
  check(found||!numbers.length,'没有对应复盘卡，不推测问题号。')
  const card=found?reviewCard(root,product,file,['show',section,requirement]):null
  const issues=numbers.map(n=>reviewCard(root,product,file,['show',section,requirement,n]).issue)
  return {scope,card,issues}
}
function merge(book,item,card,environment){
  const key=normalized(item.key)
  const title=clean(item.title,120)
  const issue=item.issue==null?null:card?.issues.find(r=>r.id===String(item.issue).padStart(2,'0'))
  check(item.issue==null||issue,'复盘问题号不属于当前卡。')
  const source=issue?'issue-'+issue.id:'case-'+clean(item.source,120)
  const data={title,category:item.category,status:item.status||'待验证'}
  check(Object.hasOwn(categories,data.category)&&statuses.includes(data.status),'核对经验类型及状态。')
  for(const field of Object.keys(labels))data[field]=clean(item[field])
  if(item.reason)data.reason=clean(item.reason)
  if(['已验证','已采纳'].includes(data.status)){
    check(!['preference','project'].includes(data.category)&&!/^未|^待|^无$|^unknown/i.test(data.evidence)&&
      (!issue||issue.status==='已解决'&&issue.verification),'经验需有可复查的验证依据，偏好和项目决定不可自动升级。')
  }
  if(data.status==='已失效'||data.status==='已采纳')check(data.reason,'请保留失效或采纳的依据。')
  let row=book.rows.find(r=>r.key===key)
  const same=book.rows.find(r=>normalized(versionOf(r).rule)===normalized(data.rule))
  check(!row||!same||row===same,'已有相同做法，请先核对原编号。')
  row??=same
  if(!row){
    row={key,id:'L'+String(book.rows.length+1).padStart(2,'0'),sources:{},history:[]}
    book.rows.push(row)
  }
  const ref=hash(source)
  const previous=row.sources[ref]
  const snapshot={source,issue:issue?.id||null,scenario:data.scenario,evidence:data.evidence,environment,content:hash(data)}
  if(issue)snapshot.stamp=issueStamp(issue)
  // A client/model change is not a new example. Never silently roll a later
  // correction back to an earlier observation when a batch is replayed.
  if(previous?.content===snapshot.content&&previous.stamp===snapshot.stamp)return false
  if(row.history.some(v=>v.source.source===source&&v.source.content===snapshot.content&&v.source.stamp===snapshot.stamp))
    check(item.restore===true&&data.reason,'旧版内容已被修订，恢复请注明理由。')
  if(row.history.length&&!previous){
    const prior=versionOf(row)
    check(prior.category===data.category&&normalized(prior.rule)===normalized(data.rule),
      '新案例不能直接改写已有方法，请先核对原来源。')
  }
  row.sources[ref]=snapshot
  row.history.push({...data,at:new Date().toISOString(),revision:book.version+1,source:snapshot})
  return true
}
function view(book,card,changed=false){
  const rows=book.rows.map(display)
  return {scope:book.scope,marker:'SLD Learn · '+hash(book.scope).slice(0,16),version:book.version,changed,rows,platform:book.platform||null,
    review:card?{node:card.node,version:card.version}:null,
    affected:book.rows.filter(r=>versionOf(r).revision>(book.platform?.synced||0)).map(r=>r.id)}
}
function plan(book,card,input,changed){
  const dest=input.destination
  if(!['figma','document'].includes(dest))return 'markdown'
  if(dest==='figma')check(figma(book.scope.section)&&!['local','new'].includes(book.scope.file),'缺少原始文件或 Section。')
  const ref=book.platform
  if(ref){
    check(ref.kind===dest,'请先核对原有写入平台。')
    if(input.observed!==ref.node)return 'locate'
    return ref.synced===book.version?'none':'update'
  }
  if(input.observed){
    check(!card?.issues.some(i=>i.row===input.observed)&&input.observed!==card?.node&&input.observed!==book.scope.section,'不能把复盘或原稿当作经验区。')
    check(dest!=='figma'||figma(input.observed),'经验区节点无效。')
    book.platform={kind:dest,node:clean(input.observed,240),synced:0,rows:{}}
    return 'update'
  }
  return changed&&book.version===1&&input.observed===null?'create':'locate'
}
function receipt(book,card,input){
  const {node,rows,destination}=input
  const prior=book.platform
  check(book.version&&['figma','document'].includes(destination)&&(!prior||prior.kind===destination&&prior.node===node),'平台或原经验区不符。')
  const used=new Set([book.scope.section,card?.node,...(card?.issues||[]).map(i=>i.row)])
  const verify=id=>{
    clean(id,240)
    check((destination!=='figma'||figma(id)&&figma(book.scope.section)&&!['local','new'].includes(book.scope.file))&&!used.has(id),'缺少唯一的经验节点。')
    used.add(id)
  }
  verify(node)
  check(rows&&Object.keys(rows).length===book.rows.length,'请回读所有经验行。')
  for(const {id} of book.rows){
    verify(rows[id])
    check(!prior?.rows[id]||prior.rows[id]===rows[id],'不可替换已绑定的行。')
  }
  book.platform={kind:destination,node,rows,synced:book.version}
}

// Private destinations are pinned to the owner's already configured
// repositories. An unavailable or conflicting private write never changes routes.
const privateTargets={
  prd:'64a6fed31d3f4a3e79183c287d2326c02b98e0ef0353e90b8dc026e9db25a4f0',
  design:'ae491a00037886afcc2e71286be9889493f76d724a5760b531a4bf72bac2ec82'
}
function pushPrivate(env,book,api,targets=privateTargets){
  const {workflow}=book.scope
  const roots=new Set([home(env),env.SLD_FEEDBACK_HOME].filter(Boolean))
  const configured=()=>[...roots].map(r=>privateBinding(r,workflow)).filter(Boolean)
  const bindings=configured(),binding=bindings[0]
  const target=binding?.repository,shared=binding?.layout===2
  const pin=shared?'design':workflow
  check(typeof target==='string'&&hash([pin,target.toLowerCase(),binding.id])===targets[pin]&&shared===partitioned(env),
    '当前绑定与该工作流的私有目标不一致，保留本机记录。')
  check(bindings.length&&bindings.every(b=>hash(b)===hash(binding)),'未绑定对应私有库，保留本机记录。')
  const confirm=()=>{
    check(hash(configured())===hash(bindings)&&api('user')?.id===38276497&&verify(target,api,binding.owner).id===binding.id,'私有目标不符，只保留本机。')
  }
  confirm()
  const paths=[]
  for(const row of book.rows){
    const file=shared?workflow+'/learn/'+hash([workflow,row.key])+'.json':'learn/'+hash(row.key)+'.json'
    const endpoint='repos/'+target+'/contents/'+file
    const original=api(endpoint)
    if(shared&&original!==null)checkedBlob(original,file)
    const data=original?JSON.parse(Buffer.from(original.content,'base64').toString()):{schema:1,key:row.key,workflow,cases:{}}
    check(data.schema===1&&data.key===row.key&&data.workflow===workflow&&data.cases&&
      (!original||/^[0-9a-f]{40}$/.test(original.sha)),'远端格式不符，请先核对。')
    check(!shared||Object.entries(data.cases).every(([k,v])=>v.scope?.workflow===workflow&&hash(v.scope)===k&&v.row?.key===row.key),'远端经验跨区或来源不符。')
    const id=hash(book.scope),previous=data.cases[id]
    if(hash(previous||null)!==hash({scope:book.scope,row})){
      if(previous)check(previous.row.history.length<row.history.length&&
        hash(previous.row.history)===hash(row.history.slice(0,previous.row.history.length)),'远端有不同的经验版本，不覆盖。')
      data.cases[id]={scope:book.scope,row}
      const raw=Buffer.from(JSON.stringify(data,null,2)+'\n')
      check(raw.length<600000,'经验文件过大，请先归档。')
      confirm()
      const receipt=api(endpoint,{message:'更新私有候选经验',content:raw.toString('base64'),...(original?{sha:original.sha}:{})})
      if(shared)confirm()
      const actual=api(endpoint)
      if(shared)check(checkedBlob(actual,file).equals(raw)&&receipt?.content?.path===file&&receipt.content.sha===actual.sha,'分区回执异常，先核实远端。')
      check(actual&&Buffer.from(actual.content,'base64').equals(raw),'未核实私有库回执，先回读再重试。')
    }
    paths.push(file)
  }
  return {state:'private-saved',repository:target,paths}
}

export function learn(env,s,args,input={},services={}){
  const [op,param]=args
  const query=!op||args.every(n=>/^\d+$/.test(n))
  check(query||['show','save','propose','canvas','receipt','export','push','share'].includes(op)&&param==='-'&&args.length===2,'learn [问题号…] 或 learn show|save|propose|canvas|receipt|export|push|share -')
  const numbers=query?args:input.issues||[]
  check(Array.isArray(numbers)&&numbers.every(n=>/^\d+$/.test(n)),'请使用实际复盘问题号。')
  const active=!!s.id&&!!(s.active||s.report)
  const workflow=active?(s.mode==='prd'?'prd':['concept','extend','asset'].includes(s.mode)?'design':null):input.workflow
  if(partitioned(env)&&!workflow)return {status:'choose-workflow'}
  const root=personalRoot(env,workflow)
  const resolved=resolve(root,s,input,numbers)
  if(resolved.status)return resolved
  const {scope,card,issues}=resolved
  const key=hash(scope),dir=path.join(root,'learn',scope.workflow),file=path.join(dir,key+'.json')
  const load=()=>{
    const book=fs.existsSync(file)?read(file):{schema:1,scope,version:0,rows:[]}
    check(hash(book.scope)===key,'本地经验来源不匹配。')
    return book
  }
  if(query||op==='show'){
    const book=load(),since=input.since??0
    check(Number.isSafeInteger(since)&&since>=0&&since<=book.version,'请核对经验起始版本。')
    const result=view(book,card)
    if(input.since!==undefined)result.rows=result.rows.filter(r=>r.revision>since)
    const history=input.id?book.rows.find(r=>r.id===input.id)?.history:undefined
    check(!input.id||history,'经验编号不存在。')
    const inspections=(s.inspections||[]).filter(()=>s.id&&(s.active||s.report))
      .sort((a,b)=>b.level-a.level).map(r=>({id:r.id,level:r.level,rule:r.rule,status:r.status,
        occurrences:r.occurrences,failedRepairs:r.failedRepairs,advice:advice(r)}))
    return {...result,issues,history,inspections,candidates:suggestions(card?.issues),decisions:decisions(root,book)}
  }
  check(!s.reviewOnly&&!s.moved&&!s.pending&&!s.cancelled&&(!s.route?.mode||s.route.mode===scope.workflow),'只读、待核实或已转移任务不写入经验。')
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const lock=file+'.lock',fd=fs.openSync(lock,'wx',0o600)
  try{
    const book=load()
    check(hash(scope)===hash(book.scope)&&book.version===input.base,'经验版本或范围已变，请先读取现有记录。')
    if(op==='save'){
      check(['figma','document','markdown',undefined].includes(input.destination),'请选择原平台或 Markdown。')
      check(Array.isArray(input.items)&&input.items.length,'没有可提炼的经验。')
      const environment=environments(s.reviewRuntime)
      let changed=false
      for(const item of input.items)if(merge(book,item,card,environment))changed=true
      if(changed)book.version++
      // Never lose the user's local copy because a platform target is ambiguous.
      let operation,warning
      try{operation=plan(book,card,input,changed)}catch(error){operation='markdown';warning=error.message}
      if(changed||book.platform)save(file,book)
      const copy=markdown(root,'learn',key,asMarkdown(book),{deliver:operation==='markdown',folder:input.folder,remember:input.remember})
      return {...view(book,card,changed),operation,warning,copy}
    }
    check(book.version>0,'请先提炼并保存经验。')
    if(op==='propose'){
      const result=propose(root,book,input)
      save(file,book)
      return result
    }
    if(op==='canvas')return canvas(scope,view(book,card),input)
    if(op==='receipt'){
      receipt(book,card,input)
      save(file,book)
      return view(book,card)
    }
    if(op==='export')return markdown(root,'learn',key,asMarkdown(book),input)
    if(op==='push')return pushPrivate(env,book,services.api||github,services.privateTargets)
    const row=book.rows.find(r=>r.id===input.id)
    const data=row&&versionOf(row)
    check(data&&['execution','defect','method'].includes(data.category)&&data.status!=='已失效'&&
      input.lesson?.category===data.category&&input.redacted===true,'只分享另行脱敏的通用做法。')
    check(!Object.values(input.lesson).some(v=>typeof v==='string'&&Object.keys(labels).some(k=>data[k]===v&&v.length>6)),'请独立改写通用方法，不可照抄项目正文。')
    check(input.lesson.basis==='candidate'||['已验证','已采纳'].includes(data.status),'待验证经验不可标记为已有验证。')
    return feedback(env,'submit',services.lookup,{id:key+row.id+hash(Object.keys(row.sources).sort()),mode:scope.workflow,active:true,
      product:scope.product,file:scope.file,requirement:scope.requirement,reviewRuntime:environments(s.reviewRuntime)},services.post,input.lesson)
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
