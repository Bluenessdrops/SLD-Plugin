// The agent edits Figma. This local, versioned record gives it a single target,
// stable issue numbers and a recoverable plan if a canvas receipt is lost.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash,randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'

const ensure=(ok,msg)=>{if(!ok)throw Error(msg)}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const states=['待确认','处理中','已解决','已失效','已重开']
const closedIssue=status=>status==='已解决'||status==='已失效'
const idFor=n=>String(n).padStart(2,'0')
const figmaId=v=>typeof v==='string'&&/^\d+:\d+$/.test(v)
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
function string(v,limit=240){
  ensure(typeof v==='string'&&v.trim()&&v.length<=limit&&!/[\u0000-\u001f]|github_pat_|gh[pousr]_[a-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY|authorization:\s*bearer/i.test(v),'字段为空、过长或包含不适合记录的内容。')
  return v.trim().normalize('NFC')
}
function fields(obj,allowed){
  ensure(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>allowed.includes(k)),'仅接受增量字段，不支持删除、重排或覆盖整卡。')
}
function directory(root,product,file){
  ensure(path.isAbsolute(root)&&!['new','local'].includes(file),'请先确认本地目录和实际 Figma 文件。')
  return path.join(root,'review-cards',digest([string(product,160).toLowerCase(),string(file,160)]))
}
// Named issues and automatic checks keep their own IDs. Only a verified fix followed
// by a reopen is evidence of recurrence. Edits to an open row never add incidents.
function issueAlerts(card){
  const lines=[]
  for(const item of card.issues){
    const count=item.history.filter((v,i,h)=>v.status==='已重开'&&
      h[i-1]?.status==='已解决'&&h[i-1].verification).length
    if(count)lines.push('🔴 严重警示 · 问题 '+item.id+' · '+item.ref+' · '+item.title+' · 修复后复发 '+count+' 次 · '+item.status)
  }
  return lines
}
function banner(card,checks){
  return [...new Set([...issueAlerts(card),...checks])].sort((a,b)=>rank(a)-rank(b))
}
function rank(text){
  return text.startsWith('🔴')?0:text.startsWith('🟠')?1:2
}
function visible(card){
  const counts=Object.fromEntries(states.map(s=>[s,0]))
  const issues=card.issues.map(({history,...i})=>{
    counts[i.status]++
    return {...i,revision:history.at(-1).version,row:card.rows[i.id]||null}
  })
  return {section:card.section,requirement:card.requirement,version:card.version,closed:card.closed,
    node:card.node,alerts:card.alerts||[],summary:card.summary,counts,issues,synced:!!card.node&&card.synced===card.version}
}
function lookup(card,number){
  ensure(/^\d+$/.test(number)&&Number(number)>0,'需要问题编号。')
  const issue=card.issues.find(i=>i.id===idFor(Number(number)))
  ensure(issue,'没有这个问题编号，请核对需求或稿件号。')
  return {section:card.section,requirement:card.requirement,alerts:card.alerts||[],node:card.node,row:card.rows[issue.id]||null,issue}
}
// Never guess among several requirements in the same file.
export function projectCards(root,product,file){
  if(!file||['new','local'].includes(file))return []
  const dir=directory(root,product,file)
  return fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).sort()
    .map(name=>read(path.join(dir,name))):[]
}
export function reviewIndex(root,product,file,number){
  const dir=directory(root,product,file)
  const cards=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>read(path.join(dir,f))):[]
  if(number&&cards.length===1)return lookup(cards[0],number)
  return {cards:cards.map(({section,requirement,node,version,closed})=>({section,requirement,node,version,closed})),
    ...(number?{status:cards.length?'select-requirement':'no-card'}:{})}
}

// The display string is also the source of Figma's UTF-16 range offsets.
// Keep the target file explicit so a copied card cannot import another file's IDs.
function linkRanges(card,file,ref,links){
  fields(links,['file','nodes'])
  ensure(links.file===file,'稿件链接必须在当前文件重新核对。')
  const labels=[...ref.matchAll(/\d+/g)]
  ensure(labels.length&&!/\d\s*[-–—~至]\s*\d/.test(ref),'请逐一列出稿号，不使用区间。')
  ensure(Array.isArray(links.nodes)&&links.nodes.length===labels.length,'每个稿号都需要对应的节点或 null。')
  const used=new Set([card.node,card.section,...Object.values(card.rows)])
  return labels.map(({0:label,index:start},i)=>{
    const node=links.nodes[i]
    ensure(node===null||figmaId(node)&&!used.has(node),'只能指向已核实的独立稿件节点，不能用外部链接或复盘节点。')
    used.add(node)
    return {start,end:start+label.length,label,target:node===null?null:{type:'NODE',value:node}}
  })
}
const details=['ref','title','cause','action','status','reason','verification']
function change(card,delta,adopting,seen,file){
  fields(delta,['id','key','links',...details])
  const key=delta.key===undefined?undefined:string(delta.key,100)
  const id=delta.id===undefined?undefined:String(delta.id)
  ensure(!id||/^\d{2,}$/.test(id)&&Number.isSafeInteger(Number(id))&&Number(id)>0&&idFor(Number(id))===id,'请用卡片上的完整问题编号。')
  let item=card.issues.find(i=>id?i.id===id:i.key===key)
  if(!item){
    ensure(key&&!card.issues.some(i=>i.key===key),'新问题需要唯一稳定的 key。')
    ensure(adopting||!card.issues.some(i=>i.title===string(delta.title)&&i.ref===string(delta.ref)),
      '相同位置已有同名问题，请核对原号。')
    const next=Number(card.issues.at(-1)?.id||0)+1
    ensure(Number.isSafeInteger(next)&&(!id||adopting&&Number(id)>=next),'编号由系统顺延。已有编号不能修改、重排或复用。')
    item={id:id||idFor(next),key,history:[]}
    card.issues.push(item)
  }
  ensure((!key||item.key===key)&&!seen.has(item.id),'问题标识冲突或同一批重复指定。')
  seen.add(item.id)
  const previous=item.history.at(-1)
  const next={}
  for(const k of details){
    if(delta[k]!==undefined)next[k]=string(delta[k])
    else if(item[k]!==undefined)next[k]=item[k]
  }
  ensure(next.title&&next.ref&&next.cause&&next.action&&states.includes(next.status),'请填写问题、稿件位置、原因、处理和有效状态。')
  const transition=previous?.status!==next.status
  if(transition){
    if(delta.reason===undefined)delete next.reason
    if(delta.verification===undefined)delete next.verification
  }
  if(previous&&closedIssue(previous.status)&&!closedIssue(next.status)){
    ensure(next.status==='已重开','已解决或已失效的问题再次出现，沿用原号并标为已重开。')
  }
  if(next.status==='已重开')ensure((!transition||adopting||closedIssue(previous?.status))&&next.reason,'重开需有原结论和重开原因。')
  if(next.status==='已失效')ensure(next.reason,'请记录失效原因。')
  if(next.status==='已解决'){
    const amended=previous&&['ref','title','cause','action'].some(k=>next[k]!==previous[k])
    ensure(next.verification&&(!amended||delta.verification),'确认已解决需提供对应版本的复验依据。')
  }
  if(delta.links!==undefined){
    const ranges=linkRanges(card,file,next.ref,delta.links)
    if(JSON.stringify(ranges)!==JSON.stringify(item.ranges)){
      item.ranges=ranges
      item.linkVersion=card.version+1
    }
  }else if(item.ranges&&item.ref!==next.ref){
    throw Error('稿件位置已变化，需重新核实链接。')
  }
  if(previous&&details.every(k=>item[k]===next[k]))return
  for(const k of details)if(!(k in next))delete item[k]
  Object.assign(item,next)
  item.history.push({version:card.version+1,...next})
}

// Existing cards are adopted once using their actual numbers. A missing field or
// a missing record in an incoming delta never removes an issue or its history.
const changedAfter=(issue,version)=>issue.history.at(-1).version>version||issue.linkVersion>version
function apply(card,input,file,checks){
  fields(input,['base','summary','closed','issues','observed'])
  const fingerprint=checks.length?digest([input,checks]):digest(input)
  if(card.last===fingerprint)return false
  ensure(input.base===card.version,'复盘已更新，请先 show 核对当前版本。')
  ensure(card.version||input.observed!==undefined,'首次复盘先核对原卡。确认空位用 observed=null，已有卡提供节点 ID。')
  const adopting=!card.version&&figmaId(input.observed)
  ensure(input.observed!==card.section,'原始 Section 不能作为复盘卡。')
  if(input.observed!==undefined){
    ensure(adopting||input.observed===card.node,'原卡缺失或节点不符，请先定位原卡，不另建卡。')
    if(adopting)card.node=input.observed
  }
  ensure(input.issues===undefined||Array.isArray(input.issues),'issues 必须是增量数组。')
  const seen=new Set()
  for(const delta of input.issues||[])change(card,delta,adopting,seen,file)
  const affected=card.issues.filter(i=>changedAfter(i,card.version)).map(i=>i.id)
  if(input.summary!==undefined)card.summary=string(input.summary,1200)
  ensure(card.summary,'首次建卡需要交付概览。')
  if(input.closed!==undefined)ensure(typeof input.closed==='boolean','closed 需要布尔值。')
  const prior=card.revisions.at(-1)
  const issueChanged=card.issues.some(i=>i.history.at(-1).version>card.version)
  card.closed=input.closed??(issueChanged?false:card.closed)
  const alerts=banner(card,checks)
  if(!affected.length&&prior?.summary===card.summary&&prior.closed===card.closed&&digest(card.alerts||[])===digest(alerts))return false
  card.alerts=alerts
  card.checks=checks
  card.version++
  card.last=fingerprint
  card.revisions.push({version:card.version,at:new Date().toISOString(),summary:card.summary,closed:card.closed,affected,alerts})
  return true
}
function receipt(card,input,checks){
  fields(input,['base','node','rows','links','alerts'])
  ensure(digest(checks)===digest(card.checks||[]),'验收状态已变化，请重新 apply 并核对卡片顶部。')
  if(card.alerts?.length||card.revisions[card.synced-1]?.alerts?.length||input.alerts!==undefined)
    ensure(Array.isArray(input.alerts)&&digest(input.alerts)===digest(card.alerts||[]),'卡片顶部警示回读缺失或不一致。')
  ensure(card.version&&input.base===card.version,'请核对当前复盘版本。')
  ensure(figmaId(input.node)&&input.node!==card.section&&(!card.node||card.node===input.node),'不得改绑到其他复盘卡。')
  fields(input.rows,card.issues.map(i=>i.id))
  const nodes=new Set([card.section,input.node])
  for(const {id} of card.issues){
    const row=input.rows[id]
    ensure(figmaId(row)&&!nodes.has(row)&&(!card.rows[id]||card.rows[id]===row),'缺少问题行、节点重复或对应关系已变化，请先核对原卡。')
    nodes.add(row)
  }
  for(const {id,ranges} of card.issues){
    if(!ranges)continue
    const expected=ranges.map(r=>r.target?.value??null)
    ensure(expected.every(v=>!nodes.has(v))&&JSON.stringify(input.links?.[id])===JSON.stringify(expected),
      '稿件链接回读与问题 '+id+' 不符，请核对实际目标和顺序。')
  }
  if(card.synced===card.version)return false
  card.node=input.node
  card.rows=input.rows
  card.synced=card.version
  return true
}
export function reviewCard(root,product,file,args,stdin=()=>fs.readFileSync(0,'utf8'),context){
  const [op,section,key,param]=args
  ensure(['show','apply','receipt'].includes(op)&&figmaId(section)&&args.length<=4,'review show|apply|receipt 原始SectionID 需求标识 [问题号或 -]')
  const requirement=string(key,160)
  const dir=directory(root,product,file)
  const dest=path.join(dir,digest([section,requirement])+'.json')
  const load=()=>fs.existsSync(dest)?read(dest):{section,requirement,node:null,rows:{},version:0,synced:0,summary:'',closed:false,issues:[],revisions:[]}
  if(op==='show'){
    const card=load()
    if(param?.startsWith('since=')){
      const base=Number(param.slice(6))
      ensure(/^since=\d+$/.test(param)&&base<=card.version,'请核对复盘起始版本。')
      const revisions=card.revisions.filter(r=>r.version>base)
      const ids=new Set(revisions.flatMap(r=>r.affected))
      return {...visible(card),revisions,issues:visible(card).issues.filter(i=>ids.has(i.id))}
    }
    return param?lookup(card,param):visible(card)
  }
  ensure(param==='-'&&args.length===4,'请从标准输入提供 JSON 增量。')
  const input=JSON.parse(stdin())
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const lock=path.join(dir,'write.lock')
  const fd=fs.openSync(lock,'wx',0o600)
  try{
    const card=load()
    const source=context&&digest([context.lineage,product,file])
    const checks=context?.warnings||[]
    // Keep task-level findings on one explicitly selected requirement, not every card in the file.
    const elsewhere=checks.length>0&&fs.readdirSync(dir).filter(f=>f.endsWith('.json')&&path.join(dir,f)!==dest)
      .some(f=>Object.hasOwn(read(path.join(dir,f)).byTask||{},source))
    const byTask=card.byTask||{}
    if(source&&!elsewhere&&(checks.length||Object.hasOwn(byTask,source)))byTask[source]=checks
    const current=Object.values(byTask).flat()
    const changed=op==='apply'?apply(card,input,file,current):receipt(card,input,current)
    if(changed&&op==='apply'){
      card.byTask=byTask
      if(source)card.lineages=[...new Set([...(card.lineages||[]),source])]
    }
    if(changed){
      if(card.node){
        const occupied=reviewIndex(root,product,file).cards.some(c=>c.node===card.node&&
          (c.section!==section||c.requirement!==requirement))
        ensure(!occupied,'该卡片已绑定其他需求，请核对原始 Section 和需求标识。')
      }
      const tmp=dest+'.'+randomUUID()
      fs.writeFileSync(tmp,JSON.stringify(card)+'\n',{flag:'wx',mode:0o600})
      fs.renameSync(tmp,dest)
    }
    const view=visible(card)
    // Only a first, explicitly checked empty location permits creation. A retry
    // without a receipt must rediscover the original even when its ID is unknown.
    const operation=view.synced?'none':card.node&&input.observed===card.node?'update':
      changed&&card.version===1&&input.observed===null?'create':'locate'
    const alertsChanged=digest(card.alerts||[])!==digest(card.revisions[card.synced-1]?.alerts||[])
    return {...view,operation,changed,alertsChanged,...(elsewhere?{checksElsewhere:true}:{}),affected:card.issues.filter(i=>changedAfter(i,card.synced)).map(i=>i.id)}
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}

if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [op,product,file,...args]=process.argv.slice(2)
    const {partitioned}=await import('./memory.mjs')
    ensure(!partitioned(process.env),'分区模式请从当前任务的 review show 查询。')
    const root=process.env.SLD_REVIEW_HOME||process.env.SLD_HOME||(process.platform==='win32'
      ?path.join(os.homedir(),'Documents','Codex','SLD-User'):path.join(os.homedir(),'.local','share','selflearningdesign'))
    console.log(JSON.stringify(reviewCard(root,product,file,[op,...args])))
  }catch(e){console.error('SLD · '+e.message);process.exitCode=1}
}
