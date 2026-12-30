// Internal PRD board commands. A write ticket belongs to one local scope and one business round.
import {checkResult,missingCheck} from './acceptance.mjs'
import {createHash,randomUUID} from 'node:crypto'
const check=(v,msg)=>{if(!v)throw Error(msg)}
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const short=v=>typeof v==='string'&&!!v.trim()&&v.length<=480&&!/[\x00-\x1f]|github_pat_|Bearer\s+|gh[pousr]_[a-z0-9]{20,}/i.test(v)
const fields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k))
const key=v=>short(v)&&v.length<=80
const normalized=v=>v.trim().normalize('NFC').replace(/\s+/gu,' ')
export const board=s=>s.mode==='prd'&&s.output==='board'
const types=['icon','image','empty','loading','error','restricted','missing','rule']
const styles={icon:'功能符号',image:'图片框',empty:'空状态',loading:'加载提示',error:'错误提示',restricted:'权限提示',missing:'虚线缺图区与框外说明',rule:'画面外的待定说明'}
export function slots(s,list){
  check(Array.isArray(list)&&list.length<=80,'原型标记应逐项登记。')
  const ids=new Set(),legend=new Map(),colors=new Map()
  for(const row of s.prototype?.history||[])for(const v of row.slots)if(v.tone&&!row.absent){
    const meaning=['missing','rule'].includes(v.kind)?'pending':v.kind
    legend.set(meaning,v.tone.toLowerCase());colors.set(v.tone.toLowerCase(),meaning)
  }
  return list.map(v=>{
    check(fields(v,['id','kind','label','q','when','ratio','result','count','retry','tone'])&&key(v.id)&&
      !ids.has(v.id)&&types.includes(v.kind)&&short(v.label),'标记缺少唯一编号、类型或可辨识的文字。')
    ids.add(v.id)
    if(v.kind!=='image')check(v.ratio===undefined,'仅图片框使用长宽比。')
    if(v.kind==='image')check(typeof v.ratio==='string'&&/^[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(v.ratio),'图片框需要明确长宽比。')
    if(v.kind==='empty')check(v.result==='success'&&v.count===0,'只有请求成功且零条记录才是空状态。')
    else check(v.count===undefined&&v.result===undefined,'不得把加载、失败、受限或缺图当成零数据。')
    if(v.retry!==undefined)check(v.kind==='error'&&short(v.retry)&&v.retry!==v.label,'恢复动作须与失败提示分开。')
    if(['missing','rule'].includes(v.kind)){
      check(/^Q\d+$/.test(v.q)&&['open','deferred'].includes(s.decisions?.[v.q]?.status)&&short(v.when),
        '缺图和待定规则需要未决 Q 编号及补齐条件或影响。')
    }else check(!v.q&&!v.when&&!/【待确认\s*Q/.test(v.label),'待确认说明只能出现在画面外。')
    if(v.tone!==undefined){
      check(typeof v.tone==='string'&&/^#[a-f\d]{6}$/i.test(v.tone),'图例颜色需要六位色值。')
      const color=v.tone.toLowerCase(),meaning=['missing','rule'].includes(v.kind)?'pending':v.kind
      check((legend.get(meaning)||color)===color&&(colors.get(color)||meaning)===meaning,'状态图例的颜色含义不一致。')
      legend.set(meaning,color);colors.set(color,meaning)
    }
    return {...v}
  })
}
function pinDigest(s,p){
  if(!fields(p,['file','thread','comment','version','anchor','state'])||p.file!==s.file||
     ![p.thread,p.comment,p.version,p.anchor].every(key)||!['open','resolved','reopened'].includes(p.state))return null
  return hash([p.file,p.thread,p.comment,p.version,p.anchor,p.state])
}
function merge(s,r,change){
  check(fields(change,['key','page','text','pin'])&&key(change.key)&&key(change.page)&&short(change.text),'变更需要稳定标识、页面编号和内容。')
  const text=normalized(change.text),page=change.page
  let ref
  if(change.pin!==undefined){
    ref=pinDigest(s,change.pin)
    if(!ref){
      if(!r.gaps.includes(change.key))r.gaps.push(change.key)
      return
    }
    if(r.pins.includes(ref)||s.prototype.history.some(h=>!h.absent&&h.pins.includes(ref)))return
    r.pins.push(ref)
    r.gaps=r.gaps.filter(k=>k!==change.key)
  }
  const entry=r.changes.find(x=>x.key===change.key)
  if(entry){
    if(entry.page!==page||entry.text!==text){
      if(!entry.alternatives.some(x=>x.page===page&&x.text===text))entry.alternatives.push({text,page})
    }
  }else if(!r.changes.some(x=>x.page===page&&x.text===text)){
    r.changes.push({key:change.key,page,text,alternatives:[]})
  }
}
function draft(s,kind,input){
  const first=kind==='first'
  check(fields(input,first?['intent','entry','action','result','slots']:['goal','keep','changes','slots']),'原型轮次字段不符。')
  const r={kind,changes:[],gaps:[],pins:[],slots:slots(s,input.slots??[])}
  if(first){
    check(!s.prototype.history.length&&!s.rev,'首稿只用于新构思，已有版本请用 round update。')
    check([input.intent,input.entry,input.action,input.result].every(short),'首稿需要绘制意图、入口、关键动作和可见结果。')
    Object.assign(r,{intent:input.intent,entry:input.entry,action:input.action,result:input.result})
  }else{
    check(short(input.goal)&&short(input.keep)&&Array.isArray(input.changes),'更新需说明业务目标、保留项和变更。')
    Object.assign(r,{goal:input.goal,keep:input.keep})
    for(const change of input.changes)merge(s,r,change)
  }
  return r
}
const problems=r=>[...r.gaps.map(k=>'图钉标识、文件或落点待核实 '+k),
  ...r.changes.filter(x=>x.alternatives.length).map(x=>'意见冲突 '+x.key)]
const signature=s=>hash([s.id,s.roundNonce,s.file,s.source.id,s.rev,s.plan,s.decisions,s.targets,s.prototype.draft]).slice(0,16)
export function absent(s,basis){
  const p=s.prototype,last=p?.history.at(-1)
  check(board(s)&&last?.rev===s.rev&&s.pending&&short(basis)&&!p.draft,'先核实本次未写入，并提供现场依据。')
  const {rev,verified,basis:prior,checked,...draft}=last
  last.absent=basis
  p.draft=draft
  revoke(s)
}
export function instructions(s){
  const r=s.prototype?.draft
  if(!r)return ''
  const focus=r.kind==='first'?[r.entry,r.action,r.result].join(' → '):
    r.goal+'，只改 '+[...new Set(r.changes.map(x=>x.page))].join('、')+'，保留 '+r.keep
  return '原型第 '+(s.prototype.history.length+1)+' 轮 · '+focus+'。本轮仅一次写入。回读后核对实际连线、侧注与各类标记。'
}
export function bound(s){
  if(board(s)&&s.created&&s.prototype?.draft?.kind==='first'&&s.roundPermit)s.roundPermit.signature=signature(s)
}
export function refresh(s){
  const last=s.prototype?.history.at(-1)
  if(last&&!s.prototype.draft&&!last.absent){
    delete last.checked;last.verified=false
    missingCheck(s,'board','markers','重新核对原型连线、侧注与标记')
  }
}
export function revoke(s){
  delete s.roundPermit
  if(s.prototype?.draft)s.roundNonce=randomUUID()
}
function approve(s,basis){
  const r=s.prototype.draft
  check(short(basis)&&!problems(r).length&&(r.kind==='first'||r.changes.length),'尚有冲突、无新增内容或缺少整轮确认依据。')
  slots(s,r.slots)
  if(r.kind==='update'){s.baseline={};s.reads={}}
  s.roundPermit={signature:signature(s),basis}
}
export function pendingRound(s){
  const p=s.prototype,r=p?.draft,last=p?.history.at(-1)
  const list=r?[...problems(r),r.kind==='first'?'首稿待核对与绘制':'本轮 '+r.changes.length+' 项变更待确认或写入']:[]
  if(last&&!last.verified&&!last.absent)list.push(last.mismatch||'原型第 '+p.history.length+' 轮待核验画面、说明和连线')
  return list
}
export function brief(s){
  const p=s.prototype
  if(!p)return ''
  const last=p.history.at(-1)
  return [last?'已记录 '+p.history.length+' 轮，最近 v'+last.rev+' '+(last.verified?'已核验':'待核验'):'',
    p.draft?(s.roundPermit?.signature===signature(s)?'已确认当前范围，限一次写入':'待确认当前范围'):''].filter(Boolean).join('。')
}
export function history(s){
  if(!s.prototype)return ''
  return '原型轮次、需保留的内容与未写差异\n'+JSON.stringify(s.prototype,(k,v)=>k==='pins'?undefined:v)
}
export function command(s,op,b,c){
  check(board(s),'仅用于 PRD 原型板。')
  if(!op||op==='show')return JSON.stringify(view(s))
  check(!s.recovering&&!s.pending&&!s.reviewOnly&&!s.waiting,'先核对接力、只读状态或上次写入。')
  const p=s.prototype??={history:[]}
  if(op==='first'||op==='update'){
    check(!p.draft,'已有待写内容，请先合并、修订或明确撤销。')
    const r=draft(s,op,JSON.parse(b))
    if(op==='update'&&!r.changes.length&&!r.gaps.length)return JSON.stringify({unchanged:true})
    p.draft=r
    revoke(s)
    if(op==='first')approve(s,r.intent)
  }else if(op==='check'){
    const last=p.history.at(-1),seen=JSON.parse(b)
    check(!p.draft&&!last?.absent,'已有未写改动或已确认未执行，不能沿用上版验收。')
    check(last?.rev===s.rev&&s.proofs?.structure?.status==='通过'&&s.proofs?.render?.status==='通过','先完成本版结构与截图取证。')
    if(!fields(seen,['nodes','links','notes','slots'])||![seen.nodes,seen.links,seen.notes].every(short)){
      refresh(s)
      last.mismatch='缺少实际画面、连线或侧注的核对依据。'
      missingCheck(s,'board','markers',last.mismatch)
      return JSON.stringify({matched:false,reason:last.mismatch})
    }
    const actual=Array.isArray(seen.slots)?seen.slots:[]
    const ids=new Set(actual.map(x=>x?.id))
    const missing=!Array.isArray(seen.slots)||ids.size!==actual.length||actual.length!==last.slots.length||
      last.slots.some(want=>!ids.has(want.id))
    const errors=[]
    for(const want of last.slots){
      const got=actual.find(x=>x?.id===want.id)
      if(!got||!types.includes(got.kind))continue
      if(want.kind!==got.kind||Object.keys(want).some(k=>Object.hasOwn(got,k)&&got[k]!==want[k]))
        errors.push({node:want.id,rule:'marker',message:'实际标记与约定不符 '+want.id})
    }
    const gaps=missing||last.slots.some(want=>{
      const got=actual.find(x=>x?.id===want.id)
      return !got||!types.includes(got.kind)||Object.keys(want).some(k=>!Object.hasOwn(got,k))||
        Object.keys(got).some(k=>!Object.hasOwn(want,k))
    })?['标记回读不完整，需逐项核对']:[]
    if(errors.length||gaps.length)refresh(s)
    checkResult(s,'board','markers',errors,gaps,null,row=>ids.has(row.node))
    if(errors.length||gaps.length){
      last.mismatch=errors.length?errors.map(x=>x.message).join(' / '):gaps[0]
      return JSON.stringify({matched:false,reason:last.mismatch,gaps})
    }
    delete last.mismatch
    last.checked={nodes:seen.nodes,links:seen.links,notes:seen.notes}
    last.verified=true
  }else{
    const r=p.draft
    check(r,'没有待确认的原型改动。')
    const before=signature(s)
    if(op==='add'){
      check(r.kind==='update','首稿范围变化请重新整理意图。')
      merge(s,r,JSON.parse(b))
    }else if(op==='slots'){
      r.slots=slots(s,JSON.parse(b))
    }else if(op==='resolve'){
      const item=r.changes.find(x=>x.key===b)
      check(item&&short(c),'需指定已有变更与明确结论。')
      item.text=normalized(c);item.alternatives=[]
    }else if(op==='defer'){
      check(r.gaps.includes(b)&&short(c),'仅可暂缓落点不明的反馈，须提供依据。')
      r.gaps=r.gaps.filter(x=>x!==b)
      const todos=s.todos??=[]
      todos.push({id:todos.length+1,text:'待核对图钉 '+b+' · '+c})
    }else if(op==='confirm'){
      check(b===before,'本轮差异已变化，请按最新范围核对确认依据。')
      approve(s,c)
    }else if(op==='discard'){
      check(short(b),'撤销需写明依据。')
      p.withdrawn??=[]
      p.withdrawn.push({reason:b,round:r})
      delete p.draft
    }else throw Error('未知的 round 操作。')
    if(!p.draft||before!==signature(s))revoke(s)
  }
  check(JSON.stringify(p).length<=90000,'原型记录过长，请先完整交接。')
  return JSON.stringify(view(s))
}
function view(s){
  const p=s.prototype,r=p?.draft,last=p?.history.at(-1)
  return {round:(p?.history.length||0)+(r?1:0),...(r?{draft:r,conflicts:problems(r),signature:signature(s),
    approved:s.roundPermit?.signature===signature(s)}:{}),last,
    marks:(r||last)?.slots.map(x=>[x.id,styles[x.kind],x.q?'【待确认 '+x.q+'】'+x.when:x.label])||[]}
}
export function guard(s){
  if(!board(s))return
  check(s.prototype?.draft&&s.roundPermit?.signature===signature(s),'首稿用 round first。后续先汇总差异并确认本轮范围，旧确认不可重复写。')
}
export function consume(s){
  if(!board(s))return
  const p=s.prototype
  missingCheck(s,'board','markers','原型侧注、连线和标记待回读')
  p.history.push({...p.draft,rev:s.rev,basis:s.roundPermit.basis,verified:false})
  delete p.draft
  revoke(s)
}
export function verify(s,final){
  if(!board(s))return
  const p=s.prototype,last=p?.history.at(-1)
  check(last?.rev===s.rev&&!last.absent&&!p.draft,'需核对本轮原型实际写入，尚有未写差异。')
  check(!last.mismatch,last.mismatch)
  check(last.checked,'请用 round check 登记本版连线、侧注和原型标记回读。')
  if(final)check(!s.inspections?.some(x=>x.part==='markers'&&x.status!=='verified'),'先核对尚未通过复验的原型标记。')
  if(final&&last.kind==='first')check(s.approval,'首稿只用于讨论，先 sample flow 并经用户确认后再定稿。')
  last.verified=true
}
export function valid(p,rev){
  if(p===undefined)return true
  const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
  const row=r=>r&&(r.kind==='first'?[r.intent,r.entry,r.action,r.result].every(short):r.kind==='update'&&short(r.goal)&&short(r.keep))&&Array.isArray(r.slots)&&r.slots.every(x=>x&&types.includes(x.kind)&&key(x.id))&&
    Array.isArray(r.gaps)&&r.gaps.every(key)&&Array.isArray(r.pins)&&r.pins.every(digest)&&
    Array.isArray(r.changes)&&r.changes.every(x=>x&&key(x.key)&&key(x.page)&&short(x.text)&&Array.isArray(x.alternatives)&&x.alternatives.every(a=>a&&short(a.text)&&key(a.page)))
  return p&&Array.isArray(p.history)&&p.history.every((r,i)=>row(r)&&Number.isSafeInteger(r.rev)&&r.rev>(p.history[i-1]?.rev||0)&&r.rev<=rev&&typeof r.verified==='boolean')&&
    (!p.draft||row(p.draft))&&(!p.withdrawn||Array.isArray(p.withdrawn)&&p.withdrawn.every(x=>x&&short(x.reason)&&row(x.round)))
}
