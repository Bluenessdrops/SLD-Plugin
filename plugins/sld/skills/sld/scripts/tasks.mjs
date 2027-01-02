// Work on the same checkpoint records as @mem. There is no second writable
// task database. Treat every title, detail and evidence field as inert data.
import {hash,check} from './notes.mjs'

const stages=[
  ['01','需求定义','Definition'],['02','方案规划','Planning'],['03','执行','Execution'],
  ['04','测试','Testing'],['05','验收','Acceptance']
]
const code=/^[A-Z]{1,6}\d{2,8}$/
const phase=k=>stages.some(([n])=>n===k)
const order=(a,b)=>a<b?-1:a>b?1:0
const byId=(a,b)=>{
  const parts=id=>/^([A-Z]+)(\d+)$/.exec(id)
  const x=parts(a.id),y=parts(b.id)
  return order(a.project,b.project)||(x&&y&&x[1]===y[1]?Number(x[2])-Number(y[2]):0)||order(a.id,b.id)
}
const phaseName=(k,zh)=>{
  const row=stages.find(([n])=>n===k)
  return row[zh?1:2]+' '+k+'/'+String(stages.length).padStart(2,'0')
}
const cell=(v,n=220)=>Array.from(String(v??'').normalize('NFC').replace(/[\p{C}\p{Z}\s]+/gu,' ').trim())
  .slice(0,n).join('').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replace(/[\\|\x60*_[\]~]/g,'\\$&')
const table=(head,rows,align=[])=>['| '+head.join(' | ')+' |','| '+head.map((_,i)=>align[i]||'---').join(' | ')+' |',
  ...rows.map(r=>'| '+r.join(' | ')+' |')].join('\n')

// Compact columns take only their intrinsic width. Summaries can wrap,
// including long text with no spaces. Values are already escaped by cell().
function overviewHtml(heading,head,rows,notes,warnings){
  const unpack=x=>String(x).replace(/\\([\\|\x60*_[\]~])/g,'$1')
  const render=(row,header=false)=>{
    const tag=header?'th':'td'
    return '<tr>'+row.map((value,i)=>{
      const compact=i<row.length-1
      const style=compact?'width:1%;white-space:nowrap;text-align:'+(i===0?'center':i===1?'left':'right'):'overflow-wrap:anywhere;text-align:left'
      return '<'+tag+(header?' scope="col"':'')+' style="vertical-align:top;padding:.35em .4em;'+style+'">'+unpack(value)+'</'+tag+'>'
    }).join('')+'</tr>'
  }
  return ['<table style="width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums">',
    '<caption style="text-align:left">'+unpack(heading).replace('\n\n','<br>')+'</caption>',
    '<thead>'+render(head,true)+'</thead>','<tbody>'+rows.map(row=>render(row)).join('')+'</tbody></table>',
    ...[notes.join(' · '),...warnings].filter(Boolean).map(x=>'<p>'+unpack(cell(x,1000))+'</p>')].join('\n')
}

// Stable identity is independent of the optional detail, status and phase.
// Only this exact format participates in the structured carry-forward rules.
export function taskLabel(value){
  if(typeof value!=='string'||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))return
  const [id,stage,status,title,...details]=value.trim().split(' · ')
  if(!code.test(id)||!phase(stage)||!status?.trim()||status.length>32||!title?.trim())return
  return {id,stage,status:status.trim(),title:title.trim(),detail:details.join(' · ')}
}
export function trackedChecklist(items){
  const map=new Map()
  for(const [label,item] of items){
    const row=taskLabel(label)
    if(!row)continue
    check(!map.has(row.id),'同一断点的待办编号重复，请先核对。')
    map.set(row.id,{...row,...item,label})
  }
  return map
}

// Only direct commands in a session that explicitly enabled SLD. An example,
// a pasted quote, a refusal or an unrelated number must never mutate a task.
export function taskIntent(prompt,prior){
  if(typeof prompt!=='string'||/[\r\n\x60]|~~~/.test(prompt))return
  const raw=prompt.trim().replace(/[。！!，,\s]+$/,'')
    .replace(/^(?:(?:请|帮我|给我|麻烦|你|我想|我要|现在)\s*)+/,'').replace(/^please\s+/i,'')
  if(raw.length>2400)return
  const zh=/\p{Script=Han}/u.test(raw)
  const text=raw.replace(/代办/g,'待办').replace(/事项/g,'').replace(/\s+/g,'')
  if(/^(?:别再?|不用再?|不要再?|关闭|停止)(?:给我)?(?:提醒|提示|推荐)?(?:我)?待办(?:提醒|引导|提示|了)*$/.test(text)||
    /^(?:stop|disable) (?:to-?do|task) (?:tips|hints|reminders)$/i.test(raw))return {mute:true}
  if(/^(?:开启|恢复|打开)待办(?:提醒|提示|引导)$/.test(text)||/^enable (?:to-?do|task) (?:tips|hints)$/i.test(raw))return {mute:false}
  if(/(?:[?？]|[吗么呢])$/.test(text)&&/^(?:记录|新增|添加|记|完成|更新|(?:把|将)?(?:待办)?[A-Z]{1,6}\d{2,8}(?:的)?(?:已|改|更新|标记))/i.test(text))return
  if(/^(?:记录|新增|添加|加|记下|记)(?:一下|一个|一条|这条|这个|个)?待办(?:事项)?(?:吧|[，,:：、 ]|$)/.test(raw.replace(/代办/g,'待办'))||
    /^(?:把|将).{1,180}(?:记入|记到|记进|加入|加到|放进|添加到|列为|设为)待办(?:里|中|吧)?$/.test(text)&&!/(?:别|不|禁止|取消|不要)/.test(text)||
    /^(?:record|add|save) (?:a |this )?(?:to-?do|task)\b/i.test(raw))return {change:'record'}
  if(/^(?:更新|修改|调整|完成|办结|关闭|暂缓|恢复)(?:待办)?[A-Z]{1,6}\d{2,8}(?:吧|$)/i.test(text)||
    /^(?:把|将|更新|修改|调整|完成|办结|关闭|暂缓|恢复)?(?:待办)?[A-Z]{1,6}\d{2,8}(?:的)?(?:[，,]?(?:先|暂时)?(?:完成了|已完成|改为|更新为|进入|转到|暂缓|已经|方案已|标记为|标为|移到|接下来))/i.test(text)||
    /^(?:update|complete|defer|reopen) (?:task )?[a-z]+\d{2,8}\b/i.test(raw))return {change:'update'}
  if(/^(?:这[个项件条]|这个功能|这件事|这一项|剩下的|其余的|测试|验收|联调|.{1,35}[，,])?(?:先放一放|先放着|暂时先?不做|先不做|以后再做|后面再做|下次再(?:做|测|处理|验证)|改天再(?:做|测|处理)|回头再(?:看|做|测)|留到下次)(?:吧|了)?$/.test(text)&&
    !/待办|举例|比如|不要|不用|不必|别|示例|[“”「」]/.test(text)||
    /^(?:let.s )?(?:leave|save) (?:this|it) for (?:later|next time)$/i.test(raw))return {tip:'add'}
  if(/^(?:我们|项目)?(?:上次|现在|目前)?(?:做到哪(?:里|儿)?了|还有(?:什么|哪些)(?:事情|事)?没做完?|进度怎么样了?|还剩什么没做)(?:吗|呢)?[？?]?$/.test(text)||
    /^(?:where did we leave off|what.s left)\??$/i.test(raw))return {tip:'view'}
  const all=/(?:所有|全部|各个|每个)(?:项目|断点)|全局|跨项目/.test(text)||/\ball (?:projects|checkpoints)\b/i.test(raw)
  const z=text.replace(/^(?:把)?(?:目前|现在)?/,'').replace(/(?:给我)?(?:看一下|看看|吧|呢|[？?])$/,'')
  // Project scope and completion filter are independent. “所有断点的待办”
  // is the open overview across projects. “全部待办” includes closed rows.
  const request=z.replace(/[，,、。！()（）]/g,'').replace(/已经/g,'已').replace(/没做完/g,'未完成')
    .replace(/已(?:解决|处理|做完|做|办结|办|结束)|(?<!没)做完/g,'已完成')
    .replace(/已完成了/g,'已完成').replace(/^(?:只|仅)(?=看|列出|显示|查看)/,'')
    .replace(/(?:的)?(?:事情|任务|事)(?=列出来|$)/g,'的待办')
    .replace(/(?:都)?列出来(?=包括|包含|含|加上|也)/,'')
    .replace(/^(?:列出|显示|查看|看看|看|汇总|统计|查询|查查|查)(?:一下)?/,'')
    .replace(/^(?:所有项目|全部项目|所有断点|全部断点|跨项目|全局|当前项目|本项目)(?:的)?/,'')
  const filter=request.replace(/(?:都|全部)?(?:给我)?(?:列出来|显示出来|列出|展示出来)$/,'')
  if(/^(?:(?:加上|包括|也算上|连同)已完成的?(?:待办)?|已完成的?(?:待办)?(?:也|也算上|也要|也加上|一起))$/.test(filter))
    return {query:'full',all:all||!!prior?.all,zh}
  if(/^(?:所有|全部|完整)的?待办(?:清单|列表|明细)?$/.test(filter)||
     /^(?:(?:所有|全部|完整)的?)?待办(?:清单|列表)?(?:也?包括|含|包含|连同|算上|加上|也要)?(?:所有)?已完成的?(?:待办)?(?:一起|在内|也要|也算上|也)?$/.test(filter)||
     /^(?:待办)?(?:已完成的?[和与及]?未完成的?|未完成的?[和与及]?已完成的?)(?:待办)?$/.test(filter)||
     /^(?:show|list|view)(?: my)? (?:all (?:tasks|to-?dos)|(?:tasks|to-?dos) including completed)(?: (?:across|for|in) all (?:projects|checkpoints))?$/i.test(raw))
    return {query:'full',all,zh}
  if(/^(?:所有|全部)?的?已完成的?(?:待办(?:清单|列表|明细)?)?$/.test(filter)&&
    /待办|查看|看看|只看|列出|显示|统计|查询|看一下/.test(z))return {query:'done',all,zh}
  const list=/^(?:列出|列|显示|展开|查看|看看|看下|看|统计|汇总|查查|查|给我看)?(?:一下)?(?:目前|当前|本|这个|全部|所有|每个|各个|全局|跨项目|项目|断点|的|未完成|没做完|未做|剩余|未结|已完成|已做|已办|做完)*待办(?:清单|列表|总览|情况|统计|汇总|有哪些|列出来|还有哪些|有多少|有几个|都有哪些|都列出来)?$/
  if(list.test(z)||/^(查看|列出|看看|显示|查询|统计)(?:一下)?(?:所有项目|所有断点|全部项目|当前项目)?(?:的)?(?:已完成|已做|没做完|未完成|未做|已办)(?:的)?$/.test(z)||
    /^(?:show|list|view)(?: my| all| open| pending| completed| done| remaining)* (?:tasks|to-?dos|completed)(?: (?:across|for|in) all (?:projects|checkpoints))?$/i.test(raw))
    return {query:/已完成|已做|已办|(?<!没)做完|\b(completed|done)\b/i.test(raw)?'done':'list',all,zh}
  const m=/^(?:把)?(?:待办)?(?:展开|查看|显示|看一下|看下|看)?(?:第)?(0?[1-5]|[A-Z]{1,6}\d{2,8}|L[A-F0-9]{10})(?:阶段|的)?(?:详细|详情|明细)?(?:展开|列出来|展开一下|给我看一下)?$/i.exec(z)
    ||/^(?:expand|show|view) (?:stage |task )?([1-5]|0[1-5]|[A-Z]{1,6}\d{2,8}|L[A-F0-9]{10})$/i.exec(raw)
  if(m&&(prior||text.includes('待办')||/\b(?:stage|task)\b/i.test(raw))&&
      /展开|查看|显示|看|详情|详细|列出来|明细|待办|expand|show|view/i.test(raw))
    return {query:m[1].toUpperCase().padStart(2,'0'),all:!!prior?.all,zh}
}

export const legacyLabel=text=>/^([A-Z]{1,6}\d{2,8})[　 ·、.:-]+(.+)$/i.exec(text)
function itemsFor(project,checklist,notices,t){
  const entries=new Map()
  for(const rec of project.items){
    const h=rec.h
    if(h.mode==='pair'){notices.add(t('仅有工程包的断点需另行核对。','Verify package-only checkpoints separately.'));continue}
    const records=checklist(h)
    if(h.relay?.data?.next?.trim()&&!records.some(r=>r.line))
      notices.add(t('部分断点的下一步只有正文，需核对原文。','Check the original text for checkpoints without explicit task lists.'))
    for(const row of records){
      const parsed=taskLabel(row.text)
      const inherited=legacyLabel(row.text)
      const id=parsed?.id||inherited?.[1]?.toUpperCase()||'L'+hash(row.id).slice(0,10).toUpperCase()
      const done=row.state!=='open'
      const item={id,project:project.id,name:project.name,stage:parsed?.stage||'01',legacy:!parsed,
        title:parsed?.title||inherited?.[2]||row.text,detail:parsed?.detail||'',
        status:done?'已完成':parsed?.status||'阶段待核',done,evidence:row.evidence||'',pinned:row.pinned===true}
      const before=entries.get(id)
      if(before){
        item.pinned||=before.pinned
        if(before.done!==item.done||before.stage!==item.stage||before.title!==item.title||
          before.status!==item.status||before.detail!==item.detail||before.conflict){
          // An old close must never hide an open branch. Keep disagreements
          // visible without summing over copies of a shared item.
          const keep=!before.done?before:item
          entries.set(id,{...keep,pinned:item.pinned,conflict:true,status:'版本冲突待核',done:before.done&&done})
          notices.add(t('同项目同号记录不一致，保留各版本待核，未重复计数。','Records for the same task disagree. Counted once pending review.'))
          continue
        }
      }
      entries.set(id,item)
    }
  }
  return [...entries.values()]
}

export function taskBoard(view,checklist,{current,projectId,all=false,query='list',zh=true,receipt=false,html=false}={}){
  const t=(a,b)=>zh?a:b
  const projects=all?view.rows:view.rows.filter(p=>projectId?p.id===projectId:
    current&&p.items.some(f=>f.h.id===current||f.pair===current))
  if(!all&&projects.length!==1)return t('未定位当前项目。请用 @list res 核对并选择项目，不会默认查询全部项目。','Choose the current project with @list res before checking its tasks.')
  const notices=new Set([...view.data.issues,...view.errors,...(all?view.warnings:[])])
  if(projects.some(p=>p.status==='conflict'))notices.add(t('有冲突分支，待核对。','Branches conflict. Review the results.'))
  const rows=projects.flatMap(p=>itemsFor(p,checklist,notices,t))
  const open=rows.filter(x=>!x.done)
  const name=all?t('全局','All projects'):cell(projects[0].name)
  const checkpoints=projects.reduce((n,p)=>n+p.count,0)
  if((['done','full'].includes(query)?rows:open).some(r=>r.legacy))notices.add(t('缺少阶段的旧待办暂列 01，待核对。','Legacy tasks lacking a phase are shown under 01 for review.'))
  const qualify=notices.size?t('（仅统计可核对记录）',' (available records only)'):''
  const finish=body=>[body,...notices].join('\n\n')
  if(!rows.length&&notices.size){
    if(query==='next')throw Error('请先核对原断点中的待办。')
    if(html)return [name+t(' · 待办数量未核实',' · Unable to verify task counts'),...[...notices].map(v=>cell(v))].join('<br>')
    return finish(name+t(' · 待办数量未核实',' · Unable to verify task counts'))
  }
  const label=r=>cell(r.title,1700)
  const projectCol=all?[t('项目','Project')]:[]
  const rowTitle=r=>[...(all?[cell(r.name)]:[]),r.id]
  const status=r=>zh?r.status:({'待推进':'Pending','暂缓':'On hold','等待数据':'Waiting for data','等待实际使用':'Awaiting real usage','长期跟进':'Long term','阶段待核':'Check phase','已完成':'Done','版本冲突待核':'Conflict'}[r.status]||r.status)
  if(query==='next'){
    check(!all&&!view.errors.length&&!view.data.issues.length&&!projects.some(p=>p.status==='conflict'||p.status==='pending')&&!rows.some(r=>r.conflict),'请先核对当前项目及冲突。')
    const n=rows.reduce((k,r)=>/^V\d+$/.test(r.id)?Math.max(k,Number(r.id.slice(1))):k,0)
    check(n<99999999,'待办编号已满。')
    return 'V'+String(n+1).padStart(2,'0')
  }
  if(query==='list'){
    const count=all?t('项目总数 '+projects.length+' · 断点总数 '+checkpoints+' · ','Projects '+projects.length+' · Checkpoints '+checkpoints+' · '):''
    const heading=name+t(' · 待办总览',' · Task summary')+qualify+'\n\n'+count+t('未完成待办 '+open.length,'Open tasks '+open.length)
    const head=[t('编号','No.'),t('阶段','Phase'),...(all?[t('项目数','Projects')]:[]),t('待办数','Tasks'),t('内容摘要','Summary')]
    const grouped=stages.map(([n,c,e])=>{
      const tasks=open.filter(r=>r.stage===n)
      const lines=tasks.sort(byId).slice(0,3).map(r=>cell(r.title,1700))
      if(tasks.length>3)lines.push(t('另 '+(tasks.length-3)+' 项','+'+(tasks.length-3)+' more'))
      return [n,t(c,e),...(all?[new Set(tasks.map(x=>x.project)).size]:[]),tasks.length,lines.join(t('、',', '))||'—']
    })
    const notes=['暂缓','长期跟进'].map(s=>{
      const n=open.filter(x=>x.status===s).length
      return n?status({status:s})+' '+n:''
    }).filter(Boolean)
    if(html)return overviewHtml(heading,head,grouped,notes,[...notices])
    const align=[':---:','---',...(all?['---:']:[]),'---:','---']
    return finish([heading,table(head,grouped,align),notes.join(' · ')].filter(Boolean).join('\n\n'))
  }
  if(phase(query)||query==='done'||query==='full'){
    const done=query==='done',full=query==='full'
    const subset=full?[...rows]:done?rows.filter(r=>r.done):open.filter(r=>r.stage===query)
    const title=full?t('全部待办','All tasks'):done?t('已完成','Completed'):phaseName(query,zh)
    const counts=full?t(' · 未完成 '+open.length+' · 已完成 '+(rows.length-open.length),
      ' · Open '+open.length+' · Completed '+(rows.length-open.length)):''
    const heading=name+' · '+title+' · '+subset.length+counts+qualify
    if(!subset.length)return finish(heading)
    const head=[...projectCol,t('编号','ID'),...(full?[t('阶段','Phase')]:[]),t('内容摘要','Summary'),t('状态','Status')]
    const details=subset.sort(byId).map(r=>[...rowTitle(r),...(full?[phaseName(r.stage,zh)]:[]),
      (r.pinned&&!r.done?'🔴 ':'')+label(r),cell(status(r))])
    return finish(heading+'\n\n'+table(head,details))
  }
  const found=rows.filter(x=>x.id===query)
  if(found.length!==1)return finish(found.length?t('多个项目使用该编号，请先指定项目。','Choose a project for this ID.'):t('未找到该待办编号。','Task not found.'))
  const r=found[0],stage=phaseName(r.stage,zh)
  if(receipt){
    check(!all&&!r.conflict&&!view.data.issues.length&&!view.errors.length&&
      !projects.some(p=>['pending','conflict'].includes(p.status)),'请先核对项目及待办记录。')
    return finish([cell(r.name)+' · '+r.id+' · '+cell(r.title,1700),
      t('当前阶段　','Phase · ')+stage+' · '+cell(status(r)),
      t('未完成待办 ','Open tasks ')+open.length].join('\n\n'))
  }
  return finish([cell(r.name)+' · '+r.id+' · '+cell(r.title,1700),stage+' · '+cell(status(r)),
    cell(r.detail,1700),r.evidence?t('完成依据　','Evidence · ')+cell(r.evidence,1700):''].filter(Boolean).join('\n\n'))
}
