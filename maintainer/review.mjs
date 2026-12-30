// Explicitly offline. Trust comes from an independent adapter in the simulation,
// never from a client report, a model response or a CLI flag.
import {destination} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {check,hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {analyze} from './aggregate.mjs'

export function requireOwner(port){
  const cap=port.identity()
  check(cap?.simulation===true&&cap.verified===true&&cap.actor===38276497&&cap.owner===cap.actor&&
    cap.id===1507096274&&cap.repository===destination&&cap.private===true&&cap.role==='author'&&
    cap.interactive===true,'无法核实作者或私有目标。')
}
const names={
  method:'可复用方法',execution:'执行偏差',defect:'可复现问题',width:'宽度跟随',icon:'图标固定尺寸',radius:'全圆角',grow:'内容增高',overflow:'越界',overlap:'重叠',
  wrap:'换行',clip:'文字截断',size:'布局尺寸',align:'对齐',marker:'原型标记',graphic:'图形',
  visual:'视觉判断',structure:'结构',runtime:'运行验证',render:'截图'
}
export const name=g=>names[g.rule]||'规则未核实'
const hypotheses={
  layout:'父级或内层尺寸约束可能不一致',coverage:'检查范围可能不完整',
  reuse:'复用的源组件可能仍有旧约束',visual:'视觉主次需要人工确认',unknown:'证据不足'
}
const methods={
  resize:'在副本上比较宽窄屏与内层尺寸',replay:'对照上次通过版本复测',source:'同时检查母件和实例',
  compare:'由作者查看同尺寸前后稿',inspect:'核对原检查项与回执'
}
const accepted=new Set(['test','observe','reject','adopt','amend'])
const safe=v=>typeof v==='string'&&v.trim().length>0&&v.length<=500&&!/[\p{Cc}\p{Cf}]|https?:|github_pat_|gh[pousr]_|@|[\\/]/iu.test(v)
const visual=g=>g.rule==='visual'||g.part==='visual'
export function cards(index,decisions=[]){
  return analyze(index).groups.map(g=>{
    const decision=decisions.findLast(d=>d.key===g.key&&d.version===g.version)??null
    return {...g,decision,folded:g.level==='sample'||!!decision,requiresJudgment:visual(g)||g.part==='lesson'}
  })
}
// No free text, IDs, dates, decisions, paths, model names or credentials enter
// the model batch. An allowlist approves only these exact versions.
export function adviceBatch(groups,approved=[],handled=[]){
  const selected=groups.filter(g=>!g.folded&&g.part!=='lesson'&&approved.includes(g.version)&&!handled.includes(g.version))
  const input=selected.map(({ref,rule,part,level,cases,occurrences,recurred,failed,unverified})=>
    ({ref,rule,part,level,cases,occurrences,recurred,failed,unverified}))
  return {input,binding:hash([input,selected.map(g=>g.version)])}
}
export function explain(groups,batch,binding,rows){
  const base=()=>groups.map(g=>({...g,suggestion:null}))
  try{
    const selected=groups.filter(g=>batch.input.some(r=>r.ref===g.ref))
    const versions=selected.map(g=>g.version)
    check(binding===batch.binding&&hash(batch)===hash(adviceBatch(groups,versions))&&
      Array.isArray(rows)&&rows.length<=versions.length,'建议批次已变化。')
    const notes=new Map()
    for(const row of rows){
      check(row&&Object.keys(row).sort().join(',')==='check,hypothesis,ref'&&
        selected.some(g=>g.ref===row.ref)&&!notes.has(row.ref)&&
        typeof row.hypothesis==='string'&&Object.hasOwn(hypotheses,row.hypothesis)&&
        typeof row.check==='string'&&Object.hasOwn(methods,row.check),'无效建议。')
      notes.set(row.ref,{hypothesis:hypotheses[row.hypothesis],check:methods[row.check]})
    }
    return {valid:true,items:base().map(g=>({...g,suggestion:notes.get(g.ref)??null}))}
  }catch{return {valid:false,items:base()}}
}

// A disposition concerns a particular evidence and wording version. This
// interface has no way to promote, publish, or mutate a design rule.
const proposalValues=p=>p?['before','after','range','counterexample','risk','ruleVersion','test'].map(k=>p[k]):null
export const proposalProof=({key,version,action,proposal})=>hash([key,version,action,proposalValues(proposal)])
export const decisionProof=row=>hash([proposalProof(row),row.reason])
export function decide(port,request){
  requireOwner(port)
  const {key,version,action,reason,proposal}=request
  const before=port.reviewState()
  const current=cards(before.index,before.decisions).find(g=>g.key===key)
  check(current&&current.version===version,'证据已变更，请重新审核。')
  check(accepted.has(action)&&safe(reason),'请写明人工处理依据。')
  const approval=['adopt','amend'].includes(action)
  if(approval){
    check(proposal&&Object.keys(proposal).sort().join(',')==='after,before,counterexample,range,risk,ruleVersion,test'&&
      Object.values(proposal).every(safe)&&proposal.before!==proposal.after&&
      request.confirm===proposalProof(request),'须逐项确认拟改内容、例外、风险、测试与规范版本。')
  }
  const row={key,version,action,reason,proposal:approval?structuredClone(proposal):null}
  if(current.decision&&decisionProof(current.decision)===decisionProof(row))return current.decision
  requireOwner(port)
  check(port.authorized('decision',decisionProof(row))===true,'等待作者确认此版本。')
  check(port.appendDecision(hash(before),row)===true,'审核记录发生并发修改。')
  const saved=port.reviewState()
  check(hash(saved.decisions.at(-1))===hash(row),'审核回读未通过。')
  return row
}
