// Personal, device-local decisions. No publisher and no remote authority here.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline/promises'
import {personalRoot} from './memory.mjs'
import {check,hash,read,save} from './notes.mjs'
import {reviewCard} from './review-card.mjs'

const groups=['stretch','icons','pills','grow','wrap','ellipsis']
const transitions={pending:['approve','reject'],approved:['suspend'],suspended:['restore'],rejected:[]}
const states={approve:'approved',reject:'rejected',suspend:'suspended',restore:'approved'}
const local=env=>personalRoot(env,'design')
const entry=(book,id)=>book.rows.find(r=>r.id===id)
const folder=(root,{workflow,product,file})=>path.join(root,'experience',hash([workflow,product,file]))
const bookPath=(root,workflow,key)=>path.join(root,'learn',workflow,key+'.json')
const safe=v=>typeof v==='string'&&v.trim()&&v.length<=300&&!/[\p{Cc}\p{Cf}]|github_pat_|gh[pousr]_|https?:\/\/|Bearer\s/iu.test(v)
const current=(book,id)=>book.decisions?.[id]?.at(-1)
const state=d=>d.events.at(-1)?.state||'pending'
// A pending edit or rejected rewrite cannot displace a valid decision.
// A suspension must not reactivate an older approved version.
const decided=series=>series?.findLast(d=>['approved','suspended'].includes(state(d)))
function effective(series){
  const last=decided(series)
  return last&&state(last)==='approved'?last:null
}
export function issueStamp(i){
  if(!i)return null
  const {row,history,...detail}=i
  return hash(detail)
}
function fresh(root,book,id,d){
  const row=entry(book,id)
  if(!row||d.digest!==hash(row))return false
  const {product,file,section,requirement}=book.scope
  const sources=Object.values(row.sources).filter(v=>v.issue)
  if(!sources.length)return true
  const card=reviewCard(root,product,file,['show',section,requirement])
  return sources.every(v=>{
    const issue=card.issues.find(i=>i.id===v.issue)
    return issue?.status==='已解决'&&v.stamp===issueStamp(issue)
  })
}
export function decisions(root,book){
  return Object.entries(book.decisions||{}).map(([id,versions])=>{
    const last=versions.at(-1)
    const prior=effective(versions)
    const activeVersion=prior&&fresh(root,book,id,prior)?prior.version:null
    return {id,version:last.version,state:state(last),activeVersion,stale:!fresh(root,book,id,last),versions}
  })
}
export function propose(root,book,input){
  const {id,trigger,counterexample,method}=input
  const row=entry(book,id),v=row?.history.at(-1)
  check(v&&['method','execution','defect'].includes(v.category)&&['已验证','已采纳'].includes(v.status),
    '仅可提请复核已验证的方法、执行偏差或可复现问题。')
  check(book.scope.workflow==='design'&&groups.includes(trigger)&&!['local','new'].includes(book.scope.file),
    '本机复用试点仅支持已定位设计文件的自适应场景。')
  check(safe(counterexample)&&safe(method)&&counterexample.trim()!==method.trim(),'需要具体反例和独立的复验方法。')
  const {practice,applies,exception}=input
  const draft=[practice,applies,exception,method,counterexample]
  check(draft.every(x=>safe(x)&&![v.scenario,v.rule,v.exception,v.problem,v.cause,v.solution,v.evidence].includes(x.trim())),
    '请单独改写适用条件、通用做法、例外、复验与反例，不要复制项目原文。')
  const series=((book.decisions??={})[id]??=[])
  const data={digest:hash(row),trigger,practice:practice.trim(),applies:applies.trim(),exception:exception.trim(),counterexample:counterexample.trim(),method:method.trim()}
  check(fresh(root,book,id,data),'关联复盘已变化，请重新核对证据。')
  const last=series.at(-1)
  if(!last||Object.keys(data).some(k=>last[k]!==data[k])){
    check(input.previous===(last?.version||0),'请核对上一版提案。')
    series.push({...data,revision:v.revision,version:series.length+1,at:new Date().toISOString(),events:[]})
  }
  return {scopeKey:hash(book.scope),...decisions(root,book).find(r=>r.id===id)}
}

// The human reviews an exact snapshot. Changes while reading invalidate the decision.
// This function is not exposed through the agent's command router.
export async function moderate(root,key,target,ask){
  check(/^[a-f0-9]{64}$/.test(key)&&/^L\d+(?:@[1-9]\d*)?$/.test(target),'请选择有效提案。')
  const [id,version]=target.split('@')
  const file=bookPath(root,'design',key),book=read(file)
  const d=version?decided(book.decisions?.[id]):current(book,id)
  check(!version||d?.version===Number(version),'仅可管理最近一次生效的版本。')
  check(d&&hash(book.scope)===key&&fresh(root,book,id,d),'未找到当前有效提案。')
  const options=transitions[state(d)]
  check(options.length,'已退回，请重新整理。')
  const preview={scope:book.scope,id,reviewing:d.version,lesson:entry(book,id),decisions:book.decisions[id]}
  const {action,reason}=await ask(preview,options)
  check(options.includes(action)&&safe(reason),'请选择有效操作并写明原因。')
  const lock=file+'.lock',fd=fs.openSync(lock,'wx',0o600)
  try{
    check(hash(read(file))===hash(book)&&fresh(root,book,id,d),'审核期间资料已变更，请重读。')
    const dir=folder(root,book.scope)
    fs.mkdirSync(dir,{mode:0o700,recursive:true})
    // Index only the scope digest. A stale pointer can never approve a version.
    save(path.join(dir,key+'.json'),{key})
    d.events.push({at:new Date().toISOString(),action,state:states[action],reason:reason.trim()})
    save(file,book)
    return state(d)
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  check(process.stdin.isTTY&&process.stdout.isTTY&&process.argv.length===4,'仅供本人在本地终端交互审核。')
  const rl=createInterface({input:process.stdin,output:process.stdout})
  try{
    const result=await moderate(local(process.env),process.argv[2],process.argv[3],async(preview,options)=>{
      console.log(JSON.stringify(preview,null,2).replace(/[\p{Cf}\u007f-\u009f]/gu,''))
      console.log('仅对本机同一产品和文件生效。不会发布到公共库。 Local file only. No publication.')
      const action=await rl.question('选择 / Choose '+options.join(' | ')+' > ')
      const reason=await rl.question('审核依据 / Reason > ')
      return {action,reason}
    })
    console.log(result)
  }finally{rl.close()}
}

function matches(env,s,preview=false){
  const found=[]
  if(!['concept','extend'].includes(s.mode)||!s.product||!s.file||s.reviewOnly)return found
  if(!preview&&(!s.ui?.targets||s.file!==s.ui.file||s.source?.id!==s.ui.version))return found
  const root=local(env),dir=folder(root,{...s,workflow:'design'})
  if(!fs.existsSync(dir))return found
  for(const name of fs.readdirSync(dir).sort()){
    if(!/^[0-9a-f]{64}\.json$/.test(name))continue
    const key=name.slice(0,-5),book=read(bookPath(root,'design',key))
    check(hash(book.scope)===key&&folder(root,book.scope)===dir,'本机经验索引不匹配。')
    for(const row of book.rows){
      const d=effective(book.decisions?.[row.id])
      if(!d||!fresh(root,book,row.id,d))continue
      if(preview){
        found.push({trigger:d.trigger})
        continue
      }
      for(const t of s.ui.targets){
        const nodes=t.behavior?.[d.trigger]
        if(!nodes?.length)continue
        const ref=hash([key,row.id,d,t.root,nodes,s.ui.nonce]).slice(0,16)
        found.push({ref,id:row.id,version:d.version,root:t.root,nodes,trigger:d.trigger,
          guidance:[d.applies,d.practice,'例外 '+d.exception,'复验 '+d.method].join(' · ')})
      }
    }
  }
  return found
}
export function previewRules(env,s){
  try{
    const types=[...new Set(matches(env,s,true).map(x=>x.trigger))]
    return types.length?'本机有已审核的场景 '+types.join('、')+'。按需求核对适用对象与例外，在 scope 登记实际行为。':''
  }catch{return '本机经验索引未核实。'}
}
export function choose(env,s,ref,choice,reason){
  check(!s.pending&&['apply','except'].includes(choice)&&safe(reason)&&matches(env,s).some(x=>x.ref===ref),
    '先核对当前有效的经验编号、处理方式和理由。')
  s.nextUse??={}
  s.nextUse[ref]={choice,reason}
}
export function recall(env,s,writing=false){
  let list
  try{list=matches(env,s)}catch{if(writing)delete s.nextUse;return '本机经验索引未核实，未采用。请检查 learn 记录。'}
  if(writing){
    for(const {guidance,...x} of list){
      s.usageLog??=[]
      const basis=s.ui.targets.find(t=>t.root===x.root).behavior.basis
      s.usageLog.push({...x,basis,at:Date.now(),rev:s.rev,nonce:s.ui.nonce,...(s.nextUse?.[x.ref]||{choice:'unconfirmed'})})
    }
    delete s.nextUse
  }
  return list.map(x=>'本机经验 '+x.ref+' '+x.id+' v'+x.version+' · '+x.trigger+' '+x.nodes.join(',')+' · '+x.guidance).join('\n')
}

// Only report observations about the declared target. Passing a trial does not
// establish that the author followed the advice or improved the design.
export function usage(s){
  return (s.usageLog||[]).map(x=>{
    const {rev,root,nonce,nodes,trigger,choice}=x
    if(s.rev!==rev||s.ui?.nonce!==nonce)return x
    const r=s.audit?.rev===rev&&s.audit.nonce===nonce?s.audit.results[root]:null
    const a=r?.structure,b=r?.trial
    const covered=nodes.every(n=>s.ui.targets.find(t=>t.root===root)?.behavior?.[trigger]?.includes(n))
    const failed=b?.errors?.some(e=>nodes.includes(e.node))
    const passed=covered&&a?.call&&b?.call&&b.samples?.length&&
      [a,b].every(p=>p.errors?.length===0&&p.gaps?.length===0)
    const outcome=choice==='except'?'excepted':failed?'failed':passed?'scenario-passed':'unverified'
    return {...x,outcome,structure:a?.call||null,trial:b?.call||null}
  })
}
export function usageText(s){
  return usage(s).map(x=>[x.id+' v'+x.version,x.trigger,x.nodes.join(','),'稿件 v'+x.rev,
    {apply:'声明采用',except:'例外',unconfirmed:'仅提示'}[x.choice],x.reason,
    {'scenario-passed':'对应场景通过',unverified:'未验证',failed:'场景失败',excepted:'未采用'}[x.outcome]||'未验证'
  ].filter(Boolean).join(' · ')).join('\n')
}
