// Offline owner workflows. The Feedback queue has no handle to the personal store.
import {hash,check} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {validateResourcePayload} from '../plugins/sld/skills/sld/scripts/recommend.mjs'
import {candidates,sourceLink} from '../plugins/sld/skills/sld/scripts/resources.mjs'
import {requireOwner} from './review.mjs'

export function resourceGroups(records,probe){
  const receipts=new Map(),sources=new Map(),lessons=[]
  for(const r of records){
    if(r.state!=='archived')continue
    check(typeof r.id==='string'&&r.id&&hash(r.payload)===r.proof,'回执内容不一致。')
    if(receipts.has(r.id)){
      check(receipts.get(r.id)===r.proof,'回执编号冲突。')
      continue
    }
    receipts.set(r.id,r.proof)
    const payload=validateResourcePayload(r.payload,probe)
    if(!Array.isArray(payload)){
      lessons.push({proof:r.proof,summary:payload})
      continue
    }
    const counted=new Set()
    for(const {link,category} of payload){
      const source=sourceLink(link)
      const key=hash([source.source,source.subpath])
      const row=sources.get(key)??{link,links:[],count:0,categories:{},versions:[],evidence:[]}
      if(!row.links.includes(link))row.links.push(link)
      const version=source.ref||probe(link).version
      if(version&&!row.versions.includes(version))row.versions.push(version)
      if(!counted.has(key)){
        row.evidence.push(hash([r.id,r.proof]))
        row.count++
        counted.add(key)
      }
      row.categories[category]=(row.categories[category]||0)+1
      sources.set(key,row)
    }
  }
  return {receipts:receipts.size,lessons,links:[...sources.values()].sort((a,b)=>b.count-a.count)
    .map(({evidence,...row})=>({...row,proof:hash([row.links.slice().sort(),evidence.sort(),row.versions.slice().sort()])}))}
}
const short=v=>typeof v==='string'&&v.trim()&&v.length<=360&&!/[\p{Cc}\p{Cf}]|https?:|github_pat_|gh[pousr]_/iu.test(v)
function owner(port){
  const c=port.identity()
  check(c?.simulation===true&&c.verified===true&&c.actor===38276497&&c.owner===c.actor&&
    c.role==='author'&&c.interactive===true&&c.private===true&&c.repository==='Bluenessdrops/SelfLearningDesign-Private'&&
    Number.isSafeInteger(c.id)&&c.id===port.pinnedId&&c.id>0&&c.id!==1507096274,'作者私人目标未核实。')
  return hash(c)
}
export function syncPersonal(port,db,confirm){
  const identity=owner(port),before=port.current()
  const prior=before.library
  check(confirm===hash([identity,hash(before),hash(db)])&&port.authorized('personal',confirm)===true,'请核准个人同步范围。')
  if(prior){
    for(const [id,v] of Object.entries(prior.items)){
      const row=db.items[id]
      check(row&&row.link===v.link&&hash(row.history.slice(0,v.history.length))===hash(v.history)&&
        v.focus.every(f=>row.focus.includes(f)),'私人学习进度冲突。')
    }
    for(const [id,r] of Object.entries(prior.rules))
      check(db.rules[id]&&hash(db.rules[id].history.slice(0,r.history.length))===hash(r.history),'私人候选记录有冲突。')
  }
  const next={path:'external-skills/library.json',library:structuredClone(db),references:[]}
  for(const row of candidates(db)){
    for(const workflow of row.workflows){
      check(['design','prd'].includes(workflow)&&/^[a-f0-9]{64}$/.test(row.id),'候选引用范围无效。')
      next.references.push({path:workflow+'/learn/external-'+row.id+'.json',id:row.id,proof:row.proof})
    }
  }
  check(owner(port)===identity&&port.compareAndWrite(hash(before),next)===true&&owner(port)===identity&&
    hash(port.current())===hash(next),'个人记录未核实，保留本机。')
  return {state:'verified',proof:hash(next)}
}
export function approvalKey({proof,action,reason,scope,text}){
  return hash([proof,action,reason,scope??null,text??null])
}
export function reviewResource(port,request){
  const community=request.kind==='recommendation'
  const auth=()=>community?requireOwner(port):owner(port)
  const identity=auth(),before=port.reviewState()
  const row=before.rows.find(r=>r.proof===request.proof)
  check(row&&!row.stale&&before.kind===request.kind&&['recommendation','candidate'].includes(request.kind),'请重新核对证据。')
  const {action,reason,proof}=request
  check((community?['research','observe','reject']:['adopt','amend','observe','reject']).includes(action)&&short(reason),'请核实处理类别和理由。')
  const adopt=['adopt','amend'].includes(action)
  check(!adopt||short(request.scope)&&short(request.text)&&(action!=='adopt'||request.text===row.latest.rule),'请明确适用范围和采纳文本。')
  const decision={proof,action,reason,scope:adopt?request.scope:null,text:adopt?request.text:null}
  if(before.decisions.some(x=>approvalKey(x)===approvalKey(decision)))return {state:'recorded',decision}
  check(port.authorized('decision',approvalKey(decision))===true&&auth()===identity&&
    port.appendDecision(hash(before),decision)===true&&approvalKey(port.reviewState().decisions.at(-1))===approvalKey(decision),'无确认或版本已变化。')
  return {state:'recorded',decision}
}
