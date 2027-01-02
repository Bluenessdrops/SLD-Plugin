// One project, across workflows. The portable index is published after its contents.
import {archivePlan,packageIndex,packArchive,packageDetail,restoreArchive,openPackage} from './vault.mjs'
import {readMain} from './main-handoff.mjs'
import {bindingLedger} from './projects.mjs'
import {sharedProjects,projectHistory} from './sync.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {check,hash,read,save} from './notes.mjs'
import {home} from './source.mjs'
import {sealFiles} from './references.mjs'
import {personalRoot} from './memory.mjs'
import {projectCards} from './review-card.mjs'
import {archiveIndex,sharedArchives,publishArchiveState,archiveSources,localBranch,checkpointText,reminders,historyText,relayText} from './sync.mjs'
import {history as prototypeHistory} from './prototype.mjs'
import {environments} from './review.mjs'
import {priorities} from './acceptance.mjs'

const period=72*3600000
const base=env=>path.join(home(env),'archives')
const digest=v=>createHash('sha256').update(v).digest('hex')
const exists=f=>fs.existsSync(f)&&fs.lstatSync(f).isFile()
const ok=(file,sha)=>exists(file)&&digest(fs.readFileSync(file))===sha
const stamp=()=>new Date(Date.now()).toISOString()
const equal=(a,b)=>hash(a)===hash(b)
const identifiers=/^[0-9a-f]{64}$/
function directory(dir){
  if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive:true,mode:0o700})
  check(fs.lstatSync(dir).isDirectory(),'归档位置不可用。')
}
function text(v){
  check(typeof v==='string'&&v.trim()&&v.length<=4000&&!/[\p{Cc}\p{Cf}]|github_pat_|gh[pousr]_|bearer\s|(?:password|token|secret|密码)\s*[:=]/iu.test(v),'请提供不含凭据的单行记录。')
  return v.trim()
}
function links(list){
  check(Array.isArray(list),'请提供已核实的项目链接。')
  const unique=new Map()
  for(const item of list){
    const u=new URL(text(item.url))
    check(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password,'不保存含登录信息或非网页地址的链接。')
    u.hash=''
    for(const key of [...new Set(u.searchParams.keys())]){
      if(u.searchParams.getAll(key).length>1){u.searchParams.delete(key);continue}
      if(!['node-id','page-id','version-id','v','id'].includes(key)||!/^[\w:.-]{1,120}$/.test(u.searchParams.get(key)))u.searchParams.delete(key)
    }
    unique.set(u.href,{url:u.href,purpose:text(item.purpose),source:text(item.source||'本次提供'),version:text(item.version||'仅引用')})
  }
  return [...unique.values()]
}
function files(cwd,list){
  check(!list||Array.isArray(list),'请提供材料列表。')
  if(!list?.length)return []
  const roots=list.map(f=>({path:f.path,purpose:text(f.purpose),role:'artifact'}))
  return sealFiles(cwd,{files:roots}).files
}
function paths(env,id){
  check(identifiers.test(id),'归档编号错误。')
  const dir=path.join(base(env),id)
  return {dir,report:path.join(dir,'report.md'),data:path.join(dir,'record.json')}
}
function blob(env,sha){
  check(identifiers.test(sha),'无效附件标识。')
  return path.join(base(env),'files',sha)
}
function intact(env,e){
  const p=paths(env,e.id)
  return ok(p.report,e.reportHash)&&ok(p.data,e.recordHash)&&e.files.every(f=>ok(blob(env,f.sha256),f.sha256))
}
function detail(env,e){
  if(e.sharedOnly&&e.packaged)return packageDetail(env,e)
  if(e.sharedOnly)return {...e,available:false,report:null,record:null,attachments:[],links:[],
    summary:'归档状态来自同步目录。复盘和附件保留在归档设备上。'}
  const p=paths(env,e.id)
  const attachments=e.files.map(f=>({...f,copy:blob(env,f.sha256),available:ok(blob(env,f.sha256),f.sha256),
    original:exists(path.join(e.cwd,f.path))?'本地路径存在，版本待核对':'本地材料缺失'}))
  return {id:e.id,project:e.project,workflow:e.workflow??null,version:e.version,at:e.at,title:e.title,summary:e.summary,release:e.release,
    packaged:!!e.packaged,report:ok(p.report,e.reportHash)?p.report:null,record:ok(p.data,e.recordHash)?p.data:null,
    attachments,links:e.links,gaps:e.gaps,receipt:e.receipt,feedback:'仅本机，未提交',cleanup:e.cleanup,
    undoUntil:e.cleanup==='retained'?e.undoUntil:null,undo:!!e.undo}
}
function inventory(env,db,input){
  const search=String(input.search||'').toLowerCase(),page=input.page??1
  check(Number.isSafeInteger(page)&&page>=1,'页码无效。')
  const groups=new Map()
  for(const e of db.entries.slice().reverse()){
    if(!groups.has(e.project))groups.set(e.project,[])
    groups.get(e.project).push(e)
  }
  const groupsFound=[...groups.values()].filter(group=>group.some(e=>e.title.toLowerCase().includes(search)))
  const items=groupsFound.slice((page-1)*10,page*10).map((group,i)=>{
    const current=group[0]
    return {number:i+1,title:current.title,summary:current.summary,project:current.project,
      versions:group.map(({id,at,release,version,workflow})=>({id,at,release,version,workflow:workflow??null})),available:current.packaged||(!current.sharedOnly&&intact(env,current)),
      originals:current.packaged?'已保存工程清单':current.sharedOnly?'仅同步归档状态':fs.existsSync(current.cwd)&&current.files.every(f=>exists(path.join(current.cwd,f.path)))?'路径存在':'本地材料缺失'}
  })
  return {page,total:groupsFound.length,items}
}

function cardKey(c){return hash([c.section,c.requirement])}
function collect(env,s,head,tasks,selected,prior){
  const root=personalRoot(env,head.mode)
  const sources=tasks.map(task=>hash([task,head.product,head.file]))
  const all=projectCards(root,head.product,head.file)
  const wanted=new Set(selected)
  const candidates=[],cards=new Map((prior?.cards||[]).map(c=>[cardKey(c),c]))
  const lessons=new Map((prior?.lessons||[]).map(l=>[hash(l.scope),l]))
  for(const c of all){
    const key=cardKey(c)
    if(!wanted.has(key)&&!cards.has(key)&&!sources.some(k=>c.lineages?.includes(k)||Object.hasOwn(c.byTask||{},k))){
      candidates.push({key,section:c.section,requirement:c.requirement})
      continue
    }
    wanted.delete(key)
    const old=cards.get(key)
    check(!old||equal(old.revisions,c.revisions.slice(0,old.version)),'复盘历史冲突，请保留原卡并核对。')
    cards.set(key,c)
    const scope={workflow:head.mode,product:head.product,file:head.file,section:c.section,requirement:c.requirement}
    const f=path.join(root,'learn',head.mode,hash(scope)+'.json')
    if(exists(f)){
      const book=read(f)
      check(equal(book.scope,scope),'经验来源不匹配。')
      lessons.set(hash(scope),{scope,version:book.version,rows:book.rows})
    }
  }
  check(wanted.size===0,'未能匹配所选复盘卡。')
  const local={...prior?.local}
  if(s?.portable?.id===head.id){
    check(!s.syncError&&!s.pending&&!s.unresolved&&!s.recovering&&!s.moved,'当前任务未核实。')
    local[s.id]={id:s.id,runtime:environments(s.reviewRuntime),inspections:s.inspections||[],usage:s.usageLog||[],report:s.report}
  }
  return {cards:[...cards.values()],candidates,lessons:[...lessons.values()],local}
}

function analyze(record){
  const issues=[],repairs=new Map(),runtime=[],usage=[],checks=new Map()
  for(const c of record.cards)for(const item of c.issues){
    let recurrences=0,fixes=0
    for(const [i,h] of item.history.entries()){
      const prev=item.history[i-1]
      if(h.status==='已重开'&&prev?.status==='已解决')recurrences++
      if(h.status==='已解决'&&prev?.status!=='已解决')fixes++
    }
    issues.push({section:c.section,requirement:c.requirement,id:item.id,title:item.title,status:item.status,
      fixes,recurrences,occurrences:1+recurrences,history:item.history})
  }
  for(const snapshot of record.history)for(const r of snapshot.inspections||[])checks.set(r.key,r)
  for(const info of Object.values(record.local)){
    runtime.push(...info.runtime)
    usage.push(...info.usage)
    for(const r of info.inspections)for(const event of r.events||[]){
      const cost=event.cost
      if(event.kind==='repair'&&cost?.basis==='turn'){
        const key=hash([info.id,cost.from])
        if(!repairs.has(key)||cost.tokens>repairs.get(key).tokens)repairs.set(key,cost)
      }
    }
  }
  const totals={cards:record.cards.length,issues:issues.length,incidents:0,recurrences:0,open:0,fixes:0}
  for(const i of issues){
    totals.incidents+=i.occurrences;totals.recurrences+=i.recurrences;totals.fixes+=i.fixes
    if(!['已解决','已失效'].includes(i.status))totals.open++
  }
  return {issues,totals,usage,runtime,checks:[...checks.values()],turns:[...repairs.values()]}
}
const displayDate=iso=>iso.slice(0,19).replace('T',' ')+' UTC'
const cell=v=>String(v??'').replaceAll('|','&#124;').replace(/[\r\n]+/g,' ')
function report(record,e,previous){
  const {history,head,analysis:a}=record
  const t=a.totals,prev=previous?.analysis.totals
  const repeated=a.issues.filter(i=>i.recurrences)
  const lines=['# '+e.title+' · 项目归档记录',displayDate(e.at)+' · 第 '+e.version+' 次归档 · '+e.release,
    '## 项目摘要',history[0].relay?.data.goal||history[0].plan[0],e.summary,
    '原验收结论　'+(head.result||'未记录，归档不改变验收状态'),reminders(head),
    '## 迭代时间线']
  const decisions=new Set(),relays=new Set()
  for(const r of history){
    lines.push('### '+displayDate(r.at)+' · '+({draft:'草稿',handoff:'交接',batch:'批量延展',sample:'代表稿'}[r.stage]||r.stage)+' v'+r.rev+' · '+r.id.slice(0,12),...r.plan,r.relay?'':r.checkpoint)
    if(!decisions.has(hash(r.changes||r.decisions))){
      lines.push(historyText(r),...Object.entries(r.decisions).map(([k,x])=>k+' '+x.status+' '+x.detail))
      decisions.add(hash(r.changes||r.decisions))
    }
    if(r.relay&&!relays.has(hash(r.relay))){
      lines.push(relayText(r.relay));relays.add(hash(r.relay))
    }
  }
  if(head.prototype)lines.push(prototypeHistory(head))
  for(const item of Object.values(record.local)){
    if(item.report)lines.push('交付记录　'+item.report.status+' · '+item.report.detail)
    for(const check of item.inspections)for(const ev of check.events||[]){
      if(ev.kind==='repair')lines.push(check.id+' v'+ev.rev+'　'+ev.method+'　后续建议 '+ev.prevention)
    }
  }
  for(const c of record.cards){
    lines.push('### '+c.section+' · '+c.requirement+' · '+(c.node||'本机卡片'))
    lines.push(['| 版本 | 时间 | 阶段成果 | 相关问题 |','| --- | --- | --- | --- |',
      ...c.revisions.map(v=>'| v'+v.version+' | '+displayDate(v.at)+' | '+cell(v.summary)+' | '+(v.affected.join('、')||'—')+' |')].join('\n'))
  }
  lines.push('## 跨阶段问题分析',
    t.cards+' 张阶段卡，'+t.issues+' 个独立问题，'+t.incidents+' 次发生，'+t.recurrences+' 次复发，'+t.fixes+' 次解决，'+t.open+' 个卡片问题未结。')
  for(const i of a.issues){
    lines.push('### '+i.section+' / '+i.requirement+' #'+i.id+' '+i.title+' · '+i.status+' · 复发 '+i.recurrences+' 次')
    lines.push(['| 版本 | 状态 | 位置 | 原因 | 处理 | 复验与说明 |','| --- | --- | --- | --- | --- | --- |',
      ...i.history.map(v=>'| '+['v'+v.version,v.status,v.ref,v.cause,v.action,[v.verification,v.reason].filter(Boolean).join(' · ')||'—'].map(cell).join(' | ')+' |')].join('\n'))
  }
  if(repeated.length)lines.push('🔴 修复后复发，优先比对最后通过版本，核查源组件及同类实例。',...repeated.map(i=>i.requirement+' #'+i.id+' '+i.title))
  lines.push('### 自动验收记录（与复盘卡分别统计）',a.checks.length?'':'没有独立的自动验收记录。',...priorities({inspections:a.checks}),
    ...a.checks.filter(x=>x.level===1&&x.status==='verified').map(r=>r.id+' '+r.rule+' 已复验'),
    '## 成本与经验','以下只统计有观测值的返工整轮。相同轮次不重复相加，项目总量未单独统计。')
  if(a.turns.length)lines.push(a.turns.length+' 轮 · '+a.turns.reduce((n,v)=>n+v.tokens,0)+' Token · '+
    (a.turns.every(v=>Number.isFinite(v.seconds))?a.turns.reduce((n,v)=>n+v.seconds,0)+' 秒':'时长不完整'))
  else lines.push('返工耗时及 Token 未单独统计。')
  for(const p of new Set(a.runtime.map(r=>[r.phase,r.client,r.model,r.effort].join(' · '))))lines.push('- '+p)
  for(const l of record.lessons)for(const row of l.rows){
    const v=row.history.at(-1)
    lines.push('- '+l.scope.requirement+' '+row.id+' '+v.status+'　'+v.rule+'　例外 '+v.exception+'　依据 '+v.evidence)
  }
  lines.push('经验提示 '+a.usage.length+' 次，声明采用 '+a.usage.filter(x=>x.choice==='apply').length+' 次。审美成效需独立评估。',record.assessment,
    '## 成果与资料',...e.files.map(f=>'- '+f.path+' · '+f.purpose+' · [归档副本](../files/'+f.sha256+')'),
    !e.files.length&&!e.links.length?'本次未另附材料或项目链接。':'',
    ...e.links.map(l=>'- '+l.purpose+' · '+l.version+' · '+l.source+' · '+l.url+'（未联网）'),
    '## 覆盖说明','最早可追溯记录 '+displayDate(history[0].at)+'，共 '+history.length+' 个可读断点版本。')
  if(previous)lines.push('较上次归档新增 '+(history.length-previous.history.length)+' 个版本、'+(t.incidents-prev.incidents)+' 次发生、'+(t.recurrences-prev.recurrences)+' 次复发。')
  lines.push(...e.gaps,'仅按本机可核实记录统计。未授权的资料、在线变更、工具等待和未记录的漏检不推算。')
  return lines.filter(Boolean).join('\n\n')+'\n'
}

// Deletion is limited to exact, verified standalone checkpoint pairs. Never
// delete user files, session state, queued writes, shared copies or a directory.
function eligible(env,record,local){
  if(!local)return []
  const {head,history}=record
  const folder=path.join(home(env),'portable',head.mode)
  const allowed=new Map(history.filter(r=>r.task===head.task).map(r=>[r.id,r]))
  const pairs=[]
  if(!fs.existsSync(folder)||fs.realpathSync(folder)!==path.join(fs.realpathSync(home(env)),'portable',head.mode))return pairs
  for(const name of fs.readdirSync(folder).sort()){
    if(!/^[a-f0-9-]{36}$/.test(name))continue
    const dir=path.join(folder,name)
    if(!fs.lstatSync(dir).isDirectory())continue
    const json=path.join(dir,'checkpoint.json'),md=path.join(dir,'handoff.md')
    if(!exists(json)||!exists(md)||fs.statSync(json).nlink!==1||fs.statSync(md).nlink!==1)continue
    const bytes=fs.readFileSync(json),r=JSON.parse(bytes)
    if(!allowed.has(r.id)||!equal(allowed.get(r.id),r)||r.pending)continue
    const note=fs.readFileSync(md)
    if(note.toString()!==checkpointText(r))continue
    pairs.push({name,id:r.id,json:digest(bytes),md:digest(note),bytes:bytes.length+note.length})
  }
  return pairs
}
function cleanup(env,e,input){
  check(e.cleanup==='retained'&&!e.undo&&intact(env,e),'请先核对归档及附件，清理不可用。')
  const record=read(paths(env,e.id).data)
  const {local,history}=archiveSources(env,record.head.mode,record.head.id)
  check(local&&history.every(r=>e.covered.includes(r.id)),'同步设置或历史已变化，保留旧副本。')
  const pairs=eligible(env,record,local)
  check(pairs.length&&equal(pairs,e.pairs),'可清理清单已变化，未授权扩大清理范围。')
  const bytes=pairs.reduce((n,x)=>n+x.bytes,0)
  const ticket=hash([e.id,pairs])
  if(Date.now()<Date.parse(e.undoUntil)){
    check(Number.isSafeInteger(input.budgetBytes)&&input.budgetBytes>0&&bytes>input.budgetBytes,'保留 72 小时撤销期。')
    if(input.deleteNow!==ticket)return {location:'local',bytes,count:pairs.length,ticket,warning:'仅旧断点，立即删除不可撤销。默认保留三天。'}
  }
  for(const pair of pairs){
    const dir=path.join(home(env),'portable',record.head.mode,pair.name)
    const md=path.join(dir,'handoff.md'),json=path.join(dir,'checkpoint.json')
    check(fs.lstatSync(dir).isDirectory()&&ok(md,pair.md)&&ok(json,pair.json),'旧副本已变化，停止清理。')
    fs.unlinkSync(md)
    fs.unlinkSync(json)
  }
  e.cleanup='cleaned'
  return {removed:pairs.length,bytes}
}
function commit(env,db){
  const file=path.join(base(env),'index.json')
  save(file,db)
  check(equal(archiveIndex(env),db),'目录回读失败。')
}
function locked(env,callback){
  directory(base(env))
  const file=path.join(base(env),'write.lock'),fd=fs.openSync(file,'wx',0o600)
  try{return callback(archiveIndex(env))}finally{fs.closeSync(fd);fs.unlinkSync(file)}
}
// No timer is installed. Recheck expired local copies at the next successful
// archival write or dedicated maintenance pass, never on browsing or retry.
function expire(env,db){
  const results=[]
  for(const e of db.entries){
    if(e.cleanup!=='retained'||!e.pairs.length||!(Date.parse(e.undoUntil)<=Date.now()))continue
    try{results.push({id:e.id,...cleanup(env,e,{})})}
    catch{results.push({id:e.id,status:'需核对，停止清理'})}
  }
  if(results.some(r=>r.removed))commit(env,db)
  return results
}
export function maintainArchives(env){
  return locked(env,db=>expire(env,db))
}
export function browse(env,input={},cwd=process.cwd()){
  const db=archiveIndex(env),warnings=[]
  const packages=packageIndex(env,warnings)
  const shared=[...packages,...sharedArchives(env,warnings).filter(e=>!packages.some(x=>x.id===e.id))]
  for(const row of shared){
    const local=db.entries.find(e=>e.id===row.id)
    if(!local)db.entries.push(row)
    else if(row.undo)local.undo=row.undo
  }
  db.entries.sort((a,b)=>a.at.localeCompare(b.at))
  if(!input.id){
    check(!input.action,'请从列表选择归档版本。')
    const result=inventory(env,db,input)
    return warnings.length?{...result,warnings}:result
  }
  const find=data=>{
    const e=data.entries.find(x=>x.id===input.id)
    check(e,'未找到归档版本。')
    return e
  }
  const selected=find(db)
  if(input.action==='restore'||input.action==='reactivate'||(input.action==='continue'&&selected.packaged)){
    const saved=packages.find(e=>e.id===selected.id)
    check(saved,'此版本只有旧版归档，请先在原设备补全。')
    if(input.action==='continue')text(input.checked)
    return restoreArchive(env,cwd,saved,input.action!=='restore')
  }
  if(!input.action){
    const portable=packages.find(e=>e.id===selected.id)
    return detail(env,portable&&!selected.sharedOnly&&!intact(env,selected)?portable:selected)
  }
  check(!find(db).sharedOnly,'仅同步归档状态，请在保留原始复盘的设备操作。')
  return locked(env,data=>{
    const e=find(data)
    if(input.action==='sync'||input.action==='pack'){
      check(intact(env,e)&&!e.undo&&e.covered.length,'请先核对归档原件和范围。')
      if(packages.some(p=>p.id===e.id))return {id:e.id,head:e.head,synced:true,repeated:true}
      const record=read(paths(env,e.id).data)
      check(hash(record.head)===e.headStamp,'归档记录异常。')
      const group=groupHistory(env,record.head)
      const history=[...new Map([...record.history,...group.history].map(r=>[r.id,r])).values()]
      const materials=archivePlan(env,history,e.files)
      check(!materials.missing.length,'请补齐历史资料 '+materials.missing.join('、'))
      const full={...record,history,materials,mainDocuments:mainDocuments(env,group.project,history)}
      full.analysis=analyze(full)
      const entry={...e,project:group.project,covered:history.map(r=>r.id),
        gaps:e.gaps.filter(x=>!x.startsWith('目录只在本机')&&!x.startsWith('同步目录仅保存'))}
      const plan=hash([entry.id,entry.covered,materials,full.mainDocuments])
      if(!input.confirm)return {id:e.id,confirm:plan,project:group.project,versions:history.length,files:e.files.length}
      check(input.confirm===plan,'归档范围已变更，请重新预览。')
      const original=fs.readFileSync(paths(env,e.id).report,'utf8')
      packArchive(env,entry,full,original,f=>fs.readFileSync(blob(env,f.sha256)))
      Object.assign(e,{packaged:true,project:entry.project,covered:entry.covered,gaps:entry.gaps})
      commit(env,data)
      return {id:e.id,head:e.head,synced:true}
    }
    let result
    if(input.action==='undo'){
      check(e.cleanup==='retained'&&Date.now()<Date.parse(e.undoUntil),'撤销期已过或已处理。')
      const record=read(paths(env,e.id).data)
      check(hash(record.head)===e.headStamp,'归档记录异常。')
      archiveSources(env,record.head.mode,record.head.id)
      e.undo=stamp()
      if(e.packaged)restoreArchive(env,cwd,e,true,false)
      else if(e.shared||shared.some(x=>x.id===e.id))check(publishArchiveState(env,e,record.head),'请恢复原同步位置。')
      e.cleanup='cancelled'
      result=detail(env,e)
    }else if(input.action==='continue'){
      check(intact(env,e)&&text(input.checked),'请核对版本、实际材料和现场变化。')
      const next=localBranch(env,read(paths(env,e.id).data).head)
      e.branches??=[]
      e.branches.push(next.task)
      result={id:next.id,task:next.task,mode:next.mode,checked:input.checked,notice:'已生成独立工作记录。接力前重新核对现场、权限和待办。'}
    }else{
      check(input.action==='cleanup','请从归档详情选择操作。')
      result=cleanup(env,e,input)
      if(result.ticket)return result
    }
    commit(env,data)
    return result
  })
}
function groupHistory(env,head){
  const groups=['general','design','prd'].map(mode=>{
    const db=bindingLedger(env,mode)
    const tasks=new Map(db.tasks)
    for(const row of sharedProjects(env,mode)){
      if(db.shared&&tasks.has(row.task))continue
      check(!tasks.has(row.task)||tasks.get(row.task)===row.projectId,'项目归属冲突，请先核对。')
      tasks.set(row.task,row.projectId)
    }
    return {mode,tasks}
  })
  const project=groups.find(x=>x.mode===head.mode).tasks.get(head.task)||head.task
  const history=[]
  for(const {mode,tasks} of groups){
    const scope=new Set([...tasks].filter(([,id])=>id===project).map(([task])=>task))
    if(mode===head.mode)scope.add(head.task)
    if(!scope.size)continue
    const versions=projectHistory(env,mode,scope)
    for(const task of scope)check(versions.some(v=>v.task===task),'项目的子断点未完整到达。')
    const ancestors=new Set(versions.flatMap(r=>r.parents))
    check(!versions.some(r=>!ancestors.has(r.id)&&r.pending),'子断点仍有未决写入。')
    history.push(...versions)
  }
  return {project,history:history.sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id))}
}
function mainDocuments(env,project,history){
  const documents=[]
  for(const mode of new Set(history.map(r=>r.mode))){
    const main=readMain(env,mode,project)
    check(main.status!=='unavailable','项目主文暂不可用。')
    if(main.manifest&&main.markdown)documents.push({mode,version:main.version,status:main.status,
      manifest:main.manifest,markdown:main.markdown})
  }
  return documents
}
function prepare(env,cwd,s,input,db){
  const mode=input.mode||(s.mode==='prd'?'prd':s.mode?'design':'general')
  const id=input.head||s.portable?.id
  const {head,local}=archiveSources(env,mode,id)
  const {project:group,history:batch}=groupHistory(env,head)
  const relative=path.relative(fs.realpathSync(cwd),fs.realpathSync(home(env)))
  check(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep),'归档目录需独立于项目，请核对本机 SLD 数据位置。')
  check(!s.active||!s.reviewOnly,'只读任务不能封存。')
  check(!s.active||s.portable?.id===id,'不能在当前活动任务中封存其他项目。')
  const parent=db.entries.find(e=>e.branches?.includes(head.task))
  const project=parent?.project||group
  const prior=[...packageIndex(env),...db.entries].filter(e=>e.project===project).sort((a,b)=>a.at.localeCompare(b.at)).at(-1)
  if(prior&&!prior.sharedOnly)check(ok(paths(env,prior.id).data,prior.recordHash),'上次归档记录缺失或损坏，请先恢复。')
  const previous=prior?.sharedOnly?openPackage(env,prior).data:prior?read(paths(env,prior.id).data):null
  const history=[...new Map([...(previous?.history||[]),...batch].map(r=>[r.id,r])).values()]
  const gaps=[]
  if(batch.length<head.parents.length+1)gaps.push('部分早期版本只有索引，无法重建正文。')
  if(parent&&parent!==prior)gaps.push('基于较早归档继续，本次分支来源 '+parent.id)
  const approved=files(cwd,input.files)
  const materials=archivePlan(env,history,approved)
  const documents=mainDocuments(env,project,history)
  const missing=materials.missing
  for(const doc of documents)for(const f of doc.manifest.files||[]){
    if(!f.sha256)continue
    if(!approved.some(a=>a.sha256===f.sha256)&&!materials.versions.some(v=>
      v.files.some(x=>x.digest===f.sha256||x.reference===f.sha256)))missing.push('项目主文引用 '+f.path)
  }
  if(missing.length)gaps.push('未独立备份，保留原断点　'+missing.join('、'))
  const sources=collect(env,s,head,[...new Set(history.map(r=>r.task))],input.cards||[],previous)
  if(sources.candidates.length)gaps.push('同文件有 '+sources.candidates.length+' 张未确认归属的卡片，未纳入。')
  if(input.gaps)gaps.push(...input.gaps.map(text))
  const included=new Set([head.mode+'|'+head.product+'|'+head.file])
  for(const r of history){
    const key=r.mode+'|'+r.product+'|'+r.file
    if(included.has(key)||!r.file)continue
    included.add(key)
    const related=collect(env,{},r,history.filter(x=>x.mode===r.mode).map(x=>x.task),[])
    sources.cards.push(...related.cards)
    sources.lessons.push(...related.lessons)
  }
  const record={head,history,materials,mainDocuments:documents,...sources,assessment:input.assessment?text(input.assessment):'有效性与改进建议待复核。'}
  check(!/https?:\/\/[^"\\\s]*(?:[?&](?:access_token|token|sig|signature|key|x-amz-[^=]*|auth|password)=|[^/?"\s]+@)/i.test(JSON.stringify(record)),
    '历史资料含临时授权链接或登录信息，请先核对安全副本。')
  record.analysis=analyze(record)
  const pairs=eligible(env,record,local)
  const entry={project,workflow:head.mode,version:(prior?.version||0)+1,title:text(input.title||head.product),release:text(input.release||head.id),
    summary:text(input.summary||head.result||head.stage),headStamp:hash(head),head:id,cwd:fs.realpathSync(cwd),
    covered:missing.length?[]:batch.map(r=>r.id),pairs:missing.length?[]:pairs,
    files:approved,links:links([...(prior?.links||[]),...(input.links||[])]),gaps}
  return {entry,record,previous,key:hash([entry,record])}
}
export function archive(env,cwd,s,input={}){
  const run=db=>{
    const id=input.head||s.portable?.id
    const packages=packageIndex(env)
    const saved=[...packages,...db.entries].findLast(e=>e.head===id&&!e.undo&&!packages.some(p=>p.id===e.id&&p.undo))
    if(saved&&!input.repack&&!(saved.cleanup==='protected'&&input.files?.length&&input.confirm!==saved.id)){
      check(!input.confirm||input.confirm===saved.id,'本版已有归档，请先查看留存版本。')
      return {...detail(env,saved),repeated:true}
    }
    const {entry,record,previous,key}=prepare(env,cwd,s,input,db)
    if(!input.confirm)return {confirm:key,head:id,release:entry.release,project:entry.project,summary:entry.summary,
      title:entry.title,assessment:record.assessment,versions:record.history.length,tasks:[...new Set(record.history.map(r=>r.task))],materials:record.materials.versions.reduce((n,v)=>n+v.files.length,0),missing:record.materials.missing,files:entry.files,links:entry.links,issues:record.analysis.totals,
      candidates:record.candidates,gaps:entry.gaps,covered:entry.covered.length,cleanupBytes:entry.pairs.reduce((n,x)=>n+x.bytes,0)}
    check(input.confirm===key,'版本、资料或范围已变化，重新预览。')
    check(!record.materials.missing.length,'存在未封存的文件或历史版本，请先补齐，原项目保持活动。')
    const final=paths(env,key)
    const p=paths(env,hash([key,randomUUID()]))
    directory(p.dir)
    directory(path.join(base(env),'files'))
    for(const f of entry.files){
      const dest=blob(env,f.sha256)
      if(!exists(dest)){
        const content=fs.readFileSync(path.join(cwd,f.path))
        check(digest(content)===f.sha256,'附件已变化。')
        fs.writeFileSync(dest,content,{mode:0o600,flag:'wx'})
      }
      check(ok(dest,f.sha256),'独立附件校验失败。')
    }
    const e={...entry,id:key,at:stamp(),receipt:randomUUID(),cleanup:entry.covered.length?'retained':'protected'}
    const md=report(record,e,previous)
    save(p.report,md)
    save(p.data,record)
    e.reportHash=digest(md)
    e.recordHash=digest(JSON.stringify(record)+'\n')
    check(ok(p.report,e.reportHash)&&ok(p.data,e.recordHash),'归档回读不完整，保留全部断点。')
    check(prepare(env,cwd,s,input,db).key===key,'保存期间来源发生变化，保留旧断点。')
    if(fs.existsSync(final.dir)){
      check(ok(final.report,e.reportHash)&&ok(final.data,e.recordHash),'目录存在未登记副本，请保留并核对。')
    }else fs.renameSync(p.dir,final.dir)
    check(intact(env,e),'归档回读不完整，保留全部断点。')
    e.undoUntil=new Date(Date.now()+period).toISOString()
    if(e.covered.length){
      packArchive(env,e,record,md,f=>fs.readFileSync(blob(env,f.sha256)))
      e.packaged=true
    }
    db.entries.push(e)
    commit(env,db)
    return {...detail(env,e),maintenance:expire(env,db)}
  }
  return input.confirm?locked(env,run):run(archiveIndex(env))
}
