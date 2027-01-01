// C3. Scope and source identity are independently supplied by the host.
// A consistent plan is evidence only. No branch here grants execution rights.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {flags} from './focus.mjs'

const label={confirmed:'有效',revoked:'撤回',deferred:'暂缓',open:'待定',rejected:'否决',
  conflict:'多项冲突',incomplete:'缺少前版',scheduled:'尚未生效',promise:'助手承诺',hypothesis:'假设'}
const states=['confirmed','revoked','deferred','open','rejected']
const scopeKeys=['decisionId','target','aspect','condition']
const common=['projectId','mode','revision','kind','scope','value','reason','source','issuedAt','recordedAt']
const userKeys=[...common,'effectiveAt','state','supersedes']
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const marker=()=>({...flags('C3'),writePermission:false})
function need(ok,reason){if(!ok)throw new Error(reason)}
const exact=(obj,keys)=>!!obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k))
const line=x=>typeof x==='string' && !!x && x.trim()===x && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(x) &&
  Buffer.from(x).toString()===x
const id=x=>line(x) && /^[\p{L}\p{N}._-]+$/u.test(x) && x.normalize('NFC')===x
const time=x=>line(x) && x.length===24 && Number.isFinite(Date.parse(x)) && new Date(x).toISOString()===x
const byIssue=(a,b)=>a.issuedAt<b.issuedAt?-1:a.issuedAt>b.issuedAt?1:
  a.revision<b.revision?-1:a.revision>b.revision?1:0
function slot(scope){
  need(exact(scope,scopeKeys) && scopeKeys.every(k=>id(scope[k])),'invalid_scope')
  return JSON.stringify(scopeKeys.map(k=>scope[k]))
}
const ordered=(o,keys)=>Object.fromEntries(keys.map(k=>[k,o[k]]))
function normalize(e,projectId,mode){
  const user=e?.kind==='user'
  const keys=user?userKeys:common
  need(exact(e,keys) && (user||['promise','hypothesis'].includes(e.kind)) &&
    e.projectId===projectId && e.mode===mode && id(e.revision) && line(e.value) && line(e.reason),'invalid_revision')
  slot(e.scope)
  const src=['version','section','paragraph']
  need(exact(e.source,src) && line(e.source.version) && line(e.source.section) &&
    Number.isSafeInteger(e.source.paragraph) && e.source.paragraph>0,'invalid_source')
  need(time(e.recordedAt) && time(e.issuedAt) && e.issuedAt<=e.recordedAt,'invalid_record_time')
  const row=ordered(e,keys)
  row.scope=ordered(e.scope,scopeKeys)
  row.source=ordered(e.source,src)
  if(user){
    need(time(e.effectiveAt) && states.includes(e.state),'invalid_decision')
    need(Array.isArray(e.supersedes) && e.supersedes.every(id) && !e.supersedes.includes(e.revision) &&
      new Set(e.supersedes).size===e.supersedes.length,'invalid_predecessor')
    row.supersedes=[...e.supersedes].sort()
  }
  return row
}

// A missing parent is a hold in this one scope. A later arrival must match the
// original subject and issue order. A delivery timestamp never selects a winner.
function checkLinks(index){
  const children=new Map(),degree=new Map(),ready=[]
  for(const e of index.values()){
    let count=0
    for(const ref of e.supersedes||[]){
      const parent=index.get(ref)
      if(!parent)continue
      need(parent.kind==='user' && slot(e.scope)===slot(parent.scope),'wrong_predecessor')
      need(parent.issuedAt<=e.issuedAt,'older_message')
      if(!children.has(ref))children.set(ref,[])
      children.get(ref).push(e.revision)
      count++
    }
    degree.set(e.revision,count)
    if(!count)ready.push(e.revision)
  }
  for(const ref of ready)for(const child of children.get(ref)||[]){
    degree.set(child,degree.get(child)-1)
    if(!degree.get(child))ready.push(child)
  }
  need(ready.length===index.size,'cyclic_revisions')
}

function resolveSlot(group,index,validAt,projectId,mode){
  const scope=group[0].scope
  const active=group.filter(x=>x.effectiveAt<=validAt)
  const seen=new Set(),missing=new Set(),stack=active.flatMap(x=>x.supersedes)
  // Follow inactive intermediates too. An explicit retroactive correction can
  // replace a scheduled decision before its original effective date.
  while(stack.length){
    const ref=stack.pop()
    if(seen.has(ref))continue
    seen.add(ref)
    const parent=index.get(ref)
    if(!parent)missing.add(ref)
    else for(const p of parent.supersedes)stack.push(p)
  }
  const tips=active.filter(x=>!seen.has(x.revision))
  const state=missing.size?'incomplete':tips.length>1?'conflict':tips[0]?.state??'scheduled'
  const current=tips.length===1 && !missing.size?tips[0]:null
  const future=group.filter(x=>x.effectiveAt>validAt && !seen.has(x.revision))
  const basis=sha([mode,projectId,scope,state,tips,[...missing].sort()])
  return {scope,state,basis,current,tips,missing:[...missing].sort(),future,
    replaced:group.filter(x=>seen.has(x.revision)).map(x=>x.revision)}
}

export function resolveRules({projectId,mode,validAt,knownAt,revisions},amendments=[]){
  need(id(projectId) && ['general','prd','design'].includes(mode) &&
    time(validAt) && time(knownAt) && Array.isArray(revisions) && Array.isArray(amendments),'invalid_context')
  const index=new Map()
  for(const item of [...revisions,...amendments]){
    const row=normalize(item,projectId,mode)
    if(row.recordedAt>knownAt)continue
    const prev=index.get(row.revision)
    need(!prev || equal(prev,row),'revision_collision')
    index.set(row.revision,row)
  }
  checkLinks(index)
  const history=[...index.values()].sort(byIssue),groups=new Map(),notes=[]
  for(const e of history){
    if(e.kind!=='user'){notes.push(e);continue}
    const key=slot(e.scope)
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(e)
  }
  const rules=[...groups.keys()].sort().map(k=>resolveSlot(groups.get(k),index,validAt,projectId,mode))
  const nextChange=rules.flatMap(r=>r.future.map(x=>x.effectiveAt)).sort()[0]??null
  const pending=rules.filter(r=>['deferred','open','conflict','incomplete'].includes(r.state))
    .map(({scope,state,current,missing})=>({scope,state,value:current?.value??null,missing}))
  return {...marker(),projectId,mode,knownAt,validAt,history,notes,rules,pending,nextChange}
}

// Required subjects come from the host independently of plan content. Blanket
// matching of defaults to exceptions is deliberately unsupported.
export function comparePlan(sources,required,actions){
  need(Array.isArray(required) && required.length && Array.isArray(actions),'empty_plan_scope')
  const {rules}=resolveRules(sources)
  const current=new Map(rules.map(r=>[slot(r.scope),r]))
  const expected=new Map(required.map(s=>[slot(s),s]))
  need(expected.size===required.length,'duplicate_scope')
  const proposed=new Map(),differences=[]
  for(const action of actions){
    need(exact(action,['scope','value','basis']) && line(action.value) && line(action.basis),'invalid_action')
    const key=slot(action.scope)
    need(!proposed.has(key),'duplicate_action')
    proposed.set(key,action)
    if(!expected.has(key))differences.push({scope:action.scope,reason:'outside_scope'})
  }
  for(const [key,scope] of expected){
    const rule=current.get(key),a=proposed.get(key)
    const reason=!rule?'unknown':rule.state!=='confirmed'?rule.state:!a?'omitted':
      a.basis!==rule.basis?'stale':a.value!==rule.current.value?'mismatch':null
    if(reason)differences.push({scope,reason})
  }
  return {...marker(),status:differences.length?'recheck':'consistent',differences,
    invalidate:differences.map(d=>d.scope)}
}

const subject=s=>scopeKeys.map(k=>s[k]).join(' / ')
const summary=r=>subject(r.scope)+'　'+label[r.state]+(r.current?' · '+r.current.value:'')+
  (r.tips.length?' · '+r.tips.map(x=>r.current?x.revision:x.revision+'（'+label[x.state]+' · '+x.value+'）').join('、'):'')+
  (r.missing.length?' · 待补 '+r.missing.join('、'):'')
const schedule=x=>subject(x.scope)+'　计划于 '+x.effectiveAt+' '+label[x.state]+' · '+x.value+' · '+x.revision
export function ruleChecks(view){
  return view.rules.flatMap(r=>[
    {question:'完整摘录当前判断 '+subject(r.scope),quote:summary(r)},
    ...r.future.map(x=>({question:'完整摘录未来变更 '+x.revision,quote:schedule(x)}))])
}
export function renderRules(view){
  const replaced=new Set(view.rules.flatMap(r=>r.replaced))
  const rows=ruleChecks(view).map(q=>'- '+q.quote)
  const log=view.history.map(e=>{
    const src=e.source
    const state=e.kind==='user'?(replaced.has(e.revision)?'已替代，原为':'原记录为')+label[e.state]:label[e.kind]
    return '- '+e.revision+' · '+subject(e.scope)+' · '+state+' · '+e.value+' · 理由 '+e.reason+
      ' · 依据 '+src.version+' / '+src.section+' / 第 '+src.paragraph+' 段'+
      ' · 提出 '+e.issuedAt+' · 获知 '+e.recordedAt+(e.kind==='user'?' · 生效 '+e.effectiveAt:'')+
      (e.supersedes?.length?' · 替代 '+e.supersedes.join('、'):'')
  })
  const warning=view.nextChange?' 到 '+view.nextChange+' 须重算当前决定。':''
  const intro='以下判断仅限列明的对象、事项和条件。旧正文或待办如有冲突，先按范围复核。此表不授予执行权。'+warning
  return [['## 决定现状',intro,rows.join('\n')||'暂无用户决定。'].join('\n\n'),
    '## 变更记录（承诺和假设仅供核对）\n\n'+log.join('\n')]
}
