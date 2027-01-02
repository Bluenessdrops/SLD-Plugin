// Real author workflow. Only the private, verified receipt index drives due
// dates. Summaries and report drafts contain no user prose or project details.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {home} from './source.mjs'
import {check,hash,read,save} from './notes.mjs'
import {github} from './memory.mjs'
import {owner} from './author-library.mjs'
import {destination} from './sharing.mjs'
import {lessonScope,lessonBody} from './lesson-body.mjs'
import {isTicket,singleScope} from './single-feedback.mjs'
import {validateReport} from './feedback-report.mjs'
import {analyze,facts,renderMonthly,nextMonth} from './monthly-metrics.mjs'

const base='repos/'+destination+'/contents/'
const indexPath='author/monthly/index.json',reportPath='author/monthly/review.json'
const extras=[lessonScope,singleScope,'sld-resource-v1']
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const sha=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x)
const natural=x=>Number.isSafeInteger(x)&&x>=0
function get(api,name){
  const r=api(base+name)
  if(!r)return null
  check(r.path===name&&r.type==='file'&&r.encoding==='base64'&&sha(r.sha),'月报来源类型异常。')
  const raw=Buffer.from(r.content,'base64')
  check(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex')===r.sha,'月报来源校验失败。')
  return {sha:r.sha,value:JSON.parse(raw)}
}
function snapshot(api){
  owner(api)
  const i=get(api,indexPath),r=get(api,reportPath)
  check(i,'归档索引尚未接通。')
  const index=i.value,review=r?.value??{schema:1,latest:null,snooze:null}
  check(index.schema===1&&natural(index.cursor)&&index.rows&&review.schema===1&&
    (!review.snooze||stamp(review.snooze)),'请核实月报索引。')
  const first=new Set()
  for(const [id,row] of Object.entries(index.rows)){
    check(isTicket(id)&&natural(row.first)&&row.first>0&&natural(row.changed)&&row.changed>=row.first&&
      row.changed<=index.cursor&&natural(row.revision)&&row.revision>0&&stamp(row.at)&&stamp(row.updated)&&row.at<=row.updated&&
      typeof row.active==='boolean'&&(!row.active||sha(row.sha))&&!first.has(row.first)&&
      [...extras,'review','learn','acceptance','archive'].includes(row.kind),'月报回执无效。')
    first.add(row.first)
  }
  const last=review.latest
  if(last)check(natural(last.through)&&last.through<=index.cursor&&stamp(last.at)&&
    hash([last.at,last.through,last.source,last.body])===last.proof,'历史月报校验失败。')
  if(review.approved)check(last&&review.approved.proof===last.proof&&stamp(review.approved.at)&&
    review.approved.at>=last.at&&review.approved.by===38276497,'月报审核状态不符。')
  return {index,review,source:i.sha,sha:r?.sha||null,version:hash([i.sha,r?.sha||null])}
}
function overview(s,now){
  const all=Object.values(s.index.rows),latest=s.review.latest,after=latest?.through||0
  const visible=all.filter(r=>r.active)
  const first=visible.map(r=>r.at).sort()[0]||null
  const additions=visible.filter(r=>r.first>after).length
  const corrections=all.filter(r=>r.first<=after&&r.changed>after).length
  const withdrawals=all.filter(r=>!r.active&&r.first<=after&&r.changed>after).length
  const baseline=latest?.at||first
  const dueAfter=baseline?nextMonth(baseline):null
  const due=!!(additions+corrections&&dueAfter&&now>dueAfter&&(!s.review.snooze||now>=s.review.snooze))
  return {state:'ready',version:s.version,first,dueAfter,due,snooze:s.review.snooze,through:after,
    cursor:s.index.cursor,last:latest?.at||null,active:visible.length,additions,corrections,withdrawals,
    summaries:visible.filter(r=>r.kind===lessonScope).length,needsRevision:corrections>0,
    approved:corrections?null:s.review.approved??null}
}
function loadFacts(env,api,id,row){
  const dir=path.join(home(env),'monthly','resume')
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  check(fs.lstatSync(dir).isDirectory(),'统计缓存目录不可用。')
  const file=path.join(dir,hash([id,row.sha,'v1'])+'.json')
  if(fs.existsSync(file)&&fs.lstatSync(file).isFile()){
    let old
    try{old=read(file)}catch(error){
      // A truncated derived cache is disposable. The archive must still
      // pass the same content and receipt checks as on a cold start.
      if(!(error instanceof SyntaxError)&&error.code!=='ENOENT')throw error
    }
    if(old?.proof===hash([row.sha,old?.facts])&&old?.facts?.kind===row.kind)return old.facts
  }
  const source=get(api,'community/v4/'+id+'.json')
  check(source?.sha===row.sha&&source.value.id===id&&source.value.report?.kind===row.kind,'来源已变化，等待归档更新。')
  const result=facts(validateReport(source.value.report))
  save(file,{facts:result,proof:hash([row.sha,result])})
  check(hash(read(file).facts)===hash(result),'统计进度尚未核实。')
  return result
}
const number=(rows,fn)=>rows.filter(fn).length
function generate(env,api,s,info,now){
  const grouped={},aux=[]
  const ordered=Object.entries(s.index.rows).sort((a,b)=>a[1].first-b[1].first)
  for(const [id,r] of ordered){
    check(r.updated<=now,'请先核对设备时间。')
    if(!r.active)continue
    if(extras.includes(r.kind))aux.push(r)
    else grouped[id]={...r,proof:r.sha,facts:loadFacts(env,api,id,r)}
  }
  const since=info.through
  // Keep affected months visible when the last report was withdrawn.
  // Never load withdrawn records or include them in active totals.
  const removed=ordered.map(([,r])=>r).filter(r=>!r.active&&!extras.includes(r.kind)&&r.first<=since&&r.changed>since)
  const result=analyze({cursor:s.index.cursor,rows:grouped},since,removed)
  const active=Object.values(grouped)
  const fresh=aux.filter(x=>x.first>since)
  const lessons=aux.filter(r=>r.kind===lessonScope)
  const issues=fresh.filter(r=>r.kind===singleScope)
  const linkCount=fresh.filter(r=>r.kind==='sld-resource-v1').reduce((n,x)=>n+x.summary.links,0)
  check(natural(linkCount)&&lessons.every(x=>/^[a-f0-9]{64}$/.test(x.summary.key)),'摘要分类无法核实。')
  const categories=['method','execution','defect'].map(k=>number(lessons,x=>x.summary.category===k))
  const comparable=new Map()
  for(const {facts:f} of active){
    if(!['review','acceptance'].includes(f.kind))continue
    const versions=[...new Set(f.environments.map(x=>x.sld))]
    const version=versions.length===1&&versions[0]&&/^\d+\.\d+(\.\d+)?$/.test(versions[0])?versions[0]:'未知或多版本'
    const bucket=comparable.get(version)||{reports:0,recurred:0,failed:0}
    bucket.reports++
    for(const i of f.issues){bucket.recurred+=i.recurred;bucket.failed+=i.failed}
    comparable.set(version,bucket)
  }
  const lines=['## 私有收件与撤回',
    '本次新增 '+info.additions+' 份，修订或撤回 '+info.corrections+' 份，其中撤回 '+info.withdrawals+' 份。当前有效 '+info.active+' 份。',
    '新增单次问题 '+issues.length+' 份，公开资源链接 '+linkCount+' 条。新增学习摘要 '+number(fresh,x=>x.kind===lessonScope)+' 份。',
    '当前有效学习摘要 '+lessons.length+' 份，按分类和相同规则去重后 '+new Set(lessons.map(x=>x.summary.key)).size+' 组。方法 '+categories[0]+' 份，执行偏差 '+categories[1]+' 份，可复现问题 '+categories[2]+' 份。',
    '以上按唯一回执计数。修订替换原记录，撤回移出有效数据。同文仅作分组线索，候选须由作者复核。以下阶段数据只覆盖授权的统计报告。',
    '## 当前有效记录按入库月份复算',
    '| UTC 月份 | 阶段与归档报告 | 单次问题 | 资源提交 | 学习摘要 |',
    '| --- | ---: | ---: | ---: | ---: |']
  const months=new Map()
  for(const [,r] of ordered){
    const month=r.at.slice(0,7)
    if(!r.active&&r.first>since)continue
    const counts=months.get(month)||[0,0,0,0]
    if(r.active)counts[[singleScope,'sld-resource-v1',lessonScope].indexOf(r.kind)+1]++
    months.set(month,counts)
  }
  for(const [m,counts] of [...months].sort())lines.push('| '+[m,...counts].join(' | ')+' |')
  lines.push('','## 分版本复核线索','逐稿首检、最终通过率与跨版本回归证据不足时保留未知。不同报告的临时序号不可用于识别同一个问题。')
  for(const [version,c] of [...comparable].sort())lines.push('- '+version+'　报告 '+c.reports+' 份，复发 '+c.recurred+' 次，修复失败 '+c.failed+' 次。')
  const text=renderMonthly(result,now,info.last,true)
  const body=text.replace('## 优先复核',lines.join('\n')+'\n\n## 优先复核')
  const through=s.index.cursor,source=s.source
  return {body,at:now,through,source,proof:hash([now,through,source,body])}
}
// Only an independently confirmed author action updates the private report head.
// A changed index, stale confirmation or competing write invalidates the attempt.
export function authorMonthly(env,action,options={},api=github){
  const now=options.now||new Date().toISOString()
  check(stamp(now),'时间无效。')
  const s=snapshot(api),info=overview(s,now)
  if(action==='status')return info
  if(action==='sources')return {version:s.version,through:info.through,source:s.source,
    receipts:Object.entries(s.index.rows).map(([id,r])=>({id,sha:r.sha,kind:r.kind,at:r.at,updated:r.updated,
      active:r.active,revision:r.revision,inLatest:r.first<=info.through&&r.changed<=info.through&&r.active}))}
  if(action==='inspect'){
    const id=options.receipt,row=isTicket(id)&&s.index.rows[id]
    check(row?.active&&row.kind===lessonScope,'摘要已撤回或尚未归档。')
    const source=get(api,'community/v4/'+id+'.json')
    check(source?.sha===row.sha&&source.value.id===id&&source.value.report?.scope===lessonScope,'摘要版本已变更。')
    return {id,revision:row.revision,referenceOnly:true,requiresIndependentReview:true,
      summary:lessonBody(source.value.report.body)}
  }
  if(action==='reminder'){
    if(!info.due||!options.session||!['startup','task-ended'].includes(options.point)||options.busy)return null
    const dir=path.join(home(env),'monthly','sessions')
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    const file=path.join(dir,hash(options.session))
    try{fs.writeFileSync(file,now,{flag:'wx',mode:0o600})}catch(e){if(e.code==='EEXIST')return null;throw e}
    return {question:'有新增或修订的反馈，是否生成作者月报？',choices:['生成月报','7 天后提醒'],version:s.version}
  }
  if(action==='show')return {...info,report:info.needsRevision?null:s.review.latest}
  check(['generate','skip','withdraw','approve'].includes(action),'请选择月报操作。')
  if(action==='generate'&&!info.additions&&!info.corrections)return {...info,state:'empty'}
  if(action==='withdraw'&&!s.review.latest)return {...info,state:'empty'}
  if(action==='skip'&&!info.due)return {...info,state:'not_due'}
  if(action==='approve')check(s.review.latest&&!info.needsRevision&&!info.approved,'当前月报不可核准，请先查看状态。')
  check(!info.last||now>=info.last,'请先核对设备时间。')
  check(!options.version||options.version===s.version,'月报版本已改变。')
  check(options.confirm?.({...info,action,...(action==='approve'?{report:structuredClone(s.review.latest)}:{})})===true,'请由作者本人确认。')
  const latest=action==='generate'?generate(env,api,s,info,now):action==='withdraw'?null:s.review.latest
  const approved=action==='approve'?{by:38276497,at:now,proof:latest.proof}:action==='skip'?s.review.approved??null:null
  const value={schema:1,latest,approved,snooze:action==='skip'?new Date(Date.parse(now)+7*86400000).toISOString():null}
  check(snapshot(api).version===s.version,'归档或月报在处理期间发生变化。')
  const raw=JSON.stringify(value)+'\n'
  check(Buffer.byteLength(raw)<950000,'月报需拆分，未覆盖上一版。')
  const payload={branch:'main',message:'Update private monthly report and review status',
    content:Buffer.from(raw).toString('base64'),...(s.sha?{sha:s.sha}:{})}
  try{api(base+reportPath,payload)}catch{ /* Recover a lost response by reading the exact proposed value. */ }
  const saved=snapshot(api)
  check(saved.source===s.source&&hash(saved.review)===hash(value),'未核实保存结果，请先读取月报状态。')
  return {...overview(saved,now),state:{generate:'draft',skip:'skipped',withdraw:'withdrawn',approve:'approved'}[action],
    ...(action==='generate'?{report:latest}:{})}
}
export function monthlyTerminal(env,[action='status',session]){
    const confirm=info=>{
      check(process.stdin.isTTY&&process.stdout.isTTY,'请在本机终端确认。')
      if(info.report)console.log(info.report.body)
      const text=action+' '+info.version.slice(0,12)
      process.stdout.write('当前有效 '+info.active+' 份，新增 '+info.additions+' 份，变更 '+info.corrections+' 份。确认请输入 '+text+' > ')
      const buffer=Buffer.alloc(128)
      return buffer.toString('utf8',0,fs.readSync(0,buffer)).trim()===text
    }
    const result=authorMonthly(env,action,{point:'startup',session,receipt:session,confirm})
    return result?.report?.body||(result?JSON.stringify(result,null,2):'')
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(monthlyTerminal(process.env,process.argv.slice(2)))
  }catch(e){console.error('SLD · '+e.message);process.exitCode=1}
}
