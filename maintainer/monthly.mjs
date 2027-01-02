import {randomUUID} from 'node:crypto'
import {hash,check} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {analyze} from './aggregate.mjs'
import {requireOwner} from './review.mjs'

const verifiedTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t
const digest=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
import {nextMonth,renderMonthly} from '../plugins/sld/skills/sld/scripts/monthly-metrics.mjs'
export {nextMonth,renderMonthly}

// Metadata is fetched independently. A reminder never reads the journal,
// invokes a model, mutates report timestamps or grants permission to write.
function inspect(port){
  requireOwner(port)
  const m=port.metadata()
  check(m?.verified===true&&digest(m.indexHash)&&Number.isSafeInteger(m.cursor)&&m.cursor>=0&&
    Number.isSafeInteger(m.changed)&&m.changed>=0&&m.changed<=m.cursor&&
    (m.changed?verifiedTime(m.first):m.first===null)&&
    (m.latest===null||m.latest?.verified===true&&verifiedTime(m.latest.at)&&digest(m.latest.proof)&&
      Number.isSafeInteger(m.latest.through)&&m.latest.through>0&&m.latest.through<=m.cursor),'月报状态无法核实。')
  return m
}
const uncovered=m=>m.changed>(m.latest?.through??0)
export function authorSession(port){
  let asked=false,pending=null
  function reminder(point,now=new Date().toISOString()){
    if(asked||!['startup','task-ended'].includes(point))return null
    try{
      const m=inspect(port)
      if(!uncovered(m)||!verifiedTime(now)||now<=nextMonth(m.latest?.at??m.first))return null
      asked=true
      pending={id:randomUUID(),head:hash(m)}
      return {id:pending.id,question:m.latest?'距离上次更新 Feedback 月报已超过一个月。要现在生成一份月报吗？':
        '首条有效反馈入库已超过一个月。要现在生成首份月报吗？',choices:['现在生成','暂不生成']}
    }catch{return null}
  }
  function generate(command,now=new Date().toISOString()){
    const invitation=pending
    pending=null
    if(command.kind!=='direct'&&!(command.kind==='accept'&&invitation&&command.id===invitation.id))return {state:'skipped'}
    const before=inspect(port)
    if(command.kind==='accept')check(hash(before)===invitation.head,'提示后版本已变化，请重新核实。')
    if(!uncovered(before))return {state:'empty'}
    check(verifiedTime(now)&&(!before.latest||now>before.latest.at),'时间或报告版本异常。')
    check(port.authorized('monthly',hash(before))===true,'等待作者本人确认。')
    const index=port.statistics()
    check(index.cursor===before.cursor&&hash(index)===before.indexHash&&index.last<=now,'统计快照未核实。')
    const after=before.latest?.through??0
    const data=analyze(index,after)
    check(data.current.count+data.revisions>0,'本期没有可汇总的记录。')
    const body=renderMonthly(data,now,before.latest?.at)
    const draft={at:now,after,through:before.cursor,body,proof:hash([now,after,before.cursor,body])}
    check(hash(inspect(port))===hash(before),'身份、归档或月报状态已变化。')
    // The simulated writer must atomically compare the source and previous head.
    // An interrupted response is not permission to append again.
    try{port.compareAndWrite(hash(before),structuredClone(draft))}catch{ /* reconcile below */ }
    try{
      const saved=inspect(port).latest
      if(saved?.proof===draft.proof&&saved.at===now&&saved.through===draft.through&&
         hash(port.readReport(saved.proof))===hash(draft))return {state:'verified',draft}
    }catch{ /* unreadable */ }
    return {state:'unverified',proof:draft.proof}
  }
  return {reminder,generate}
}
