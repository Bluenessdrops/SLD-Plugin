// Author-only decisions. No publication or submission from plugin hooks or model
// input. Private drafts contain only reviewed guidance and evidence digests.
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {createInterface} from 'node:readline/promises'
import fs from 'node:fs'
import {github,personalRoot} from './memory.mjs'
import {decisions} from './experience.mjs'
import {home} from './source.mjs'
import {knowledge} from './knowledge.mjs'
import {resourceRoot} from './sync.mjs'
import {library,candidates,linkAllowed,locked} from './resources.mjs'
import {check,hash,read,save} from './notes.mjs'

const repository='Bluenessdrops/SelfLearningDesign-Feedback'
const base='repos/'+repository
const file='author/experience/v1.json'
const endpoint=base+'/contents/'+file
const labels=['rule','scenario','execution','acceptance','exception']
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const plain=s=>typeof s==='string'&&s.length>0&&s.length<=500&&s===s.trim()&&
  !/[\p{Cc}\p{Cf}<>]|https?:|github_pat_|gh[pousr]_|authorization:|bearer\s|BEGIN .*PRIVATE KEY|(?:^|\s)(?:[A-Za-z]:\\|\/(?:Volumes|Users|home)\/)|\S+@\S+\.\S+/iu.test(s)
const fields=(o,list)=>o&&Object.keys(o).sort().join(' ')===list.slice().sort().join(' ')
const scopes=w=>Array.isArray(w)&&w.length&&w.every(x=>['design','prd'].includes(x))
const uniq=a=>[...new Set(a)]
const empty=()=>({schema:1,events:[]})
export function owner(api){
  const u=api('user'),r=api(base)
  check(u?.login==='Bluenessdrops'&&u.id===38276497&&r?.id===1507096274&&r.owner?.id===u.id&&
    r.full_name===repository&&r.private===true&&r.visibility==='private'&&r.default_branch==='main'&&r.permissions?.push===true,
    '无法核实作者和目标私库。')
}
function replay(log){
  check(fields(log,['schema','events'])&&log.schema===1&&Array.isArray(log.events),'作者库格式无效。')
  const heads=new Map(),groups=new Map()
  let previous=null
  for(const event of log.events){
    const {id,action,revision,at,reason,proposal}=event
    const before=heads.get(id)
    check(fields(event,['id','action','revision','at','previous','reason','proposal'])&&digest(id)&&
      previous===event.previous&&new Date(at).toISOString()===at&&plain(reason),'审核记录已变更。')
    if(action==='submit'){
      check(revision===(before?.revision||0)+1&&fields(proposal,['ids','proof','workflows','text','conflict','verified'])&&
        Array.isArray(proposal.ids)&&proposal.ids[0]===id&&proposal.ids.every(digest)&&
        proposal.ids.length===uniq(proposal.ids).length&&digest(proposal.proof)&&scopes(proposal.workflows)&&
        fields(proposal.text,labels)&&Object.values(proposal.text).every(plain)&&
        typeof proposal.conflict==='boolean'&&typeof proposal.verified==='boolean','提案版本或范围无效。')
      check(!before||before.proposal.ids.every(k=>proposal.ids.includes(k)),'合并的来源不能静默移除。')
      for(const key of proposal.ids){
        check(!groups.has(key)||groups.get(key)===id,'该候选已有独立审核记录。')
        groups.set(key,id)
      }
      heads.set(id,{id,revision,proposal,state:'pending'})
    }else{
      check(before&&before.revision===revision&&proposal===null&&
        (before.state==='pending'&&['approve','reject'].includes(action)||
          before.state==='approved'&&action==='withdraw'),'只有当前对应版本可操作。')
      check(action!=='approve'||before.proposal.verified,'候选还缺有效的复验依据。')
      before.state={approve:'approved',reject:'rejected',withdraw:'withdrawn'}[action]
    }
    previous=hash(event)
  }
  return {heads,previous}
}
function load(api){
  owner(api)
  const entry=api(endpoint)
  if(entry===null)return {log:empty(),sha:null}
  check(entry?.type==='file'&&entry.path===file&&entry.encoding==='base64'&&/^[a-f0-9]{40}$/.test(entry.sha)&&
    typeof entry.content==='string'&&entry.content.length<1_400_000,'需核实作者库当前位置。')
  const log=JSON.parse(Buffer.from(entry.content,'base64').toString('utf8'))
  replay(log)
  return {log,sha:entry.sha}
}
function write(api,before,log){
  replay(log)
  const raw=JSON.stringify(log)+'\n'
  check(Buffer.byteLength(raw)<950000,'作者库接近单文件上限，请保留历史并归档。')
  const current=load(api)
  check(current.sha===before.sha&&hash(current.log)===hash(before.log),'审核期间私库已变化，请重新查看。')
  api(endpoint,{branch:'main',message:before.sha?'Record owner review of private guidance':'Initialize private author review ledger',
    ...(before.sha?{sha:before.sha}:{}),content:Buffer.from(raw).toString('base64')})
  const saved=load(api)
  check(saved.sha&&hash(saved.log)===hash(log),'请先核对私库回读，勿重复提交。')
  return saved
}
export function authorStatus(api=github,initialize=false){
  const current=load(api)
  const {log,sha}=!current.sha&&initialize?write(api,current,empty()):current
  const {heads}=replay(log)
  return {repository,file,initialized:!!sha,sha,events:log.events.length,
    rows:[...heads.values()].map(({id,revision,state})=>({id,revision,state}))}
}
// Resolve only a selected, previously reviewed local method. Keep the source
// locator, project, file and issue history off the remote ledger.
const pointers=env=>path.join(home(env),'author-sources')
function fromBook(env,ref){
  const {key,row}=ref,root=personalRoot(env,'design')
  check(digest(key)&&/^L\d+$/.test(row),'请指定已审核的本机经验。')
  const book=read(path.join(root,'learn','design',key+'.json'))
  check(book.scope.workflow==='design'&&hash(book.scope)===key,'原经验归属已改变。')
  const current=decisions(root,book).find(r=>r.id===row)
  const v=current?.versions.find(d=>d.version===current.activeVersion)
  check(v,'该本机经验未生效或已撤回。')
  const id=hash(['local',key,row])
  const latest={source:id,section:row,workflows:['design'],type:'method',signature:hash(v),
    rule:v.practice,scenario:v.applies,execution:v.practice,acceptance:v.method,
    exception:v.exception+' · '+v.counterexample,verification:'passed',evidence:v.digest}
  return {id,latest,history:[latest],proof:hash([id,v])}
}
export function selectLocalMethod(env,key,row){
  const ref={key,row},entry=fromBook(env,ref)
  const dir=pointers(env)
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  check(fs.lstatSync(dir).isDirectory(),'本机引用目录不可用。')
  save(path.join(dir,entry.id+'.json'),ref)
  return {id:entry.id,rule:entry.latest.rule}
}
function draft(env,ids){
  check(Array.isArray(ids)&&ids.length&&ids.length<=32&&ids.every(digest)&&uniq(ids).length===ids.length,'请指定候选编号。')
  const db=library(env),pool=new Map(candidates(db).map(r=>[r.id,r]))
  const local=new Set()
  const rows=ids.map(id=>{
    const file=path.join(pointers(env),id+'.json')
    if(!fs.existsSync(file))return pool.get(id)
    const method=fromBook(env,read(file))
    check(method.id===id&&!pool.has(id),'本机经验编号冲突。')
    local.add(method.latest)
    return method
  })
  check(rows.every(r=>r&&!r.stale),'原始提案缺失或依据已变。')
  const evidence=rows.flatMap(r=>[...new Map(r.history.map(v=>[hash([v.source,v.section]),v])).values()])
  check(evidence.every(v=>v.type!=='preference'),'个人偏好不可进入作者库。')
  const refs=evidence.flatMap(v=>v.noteRefs||[])
  if(refs.length){
    const result=knowledge(env,'check',{purpose:'revision',refs})
    check(result.state==='current'&&result.refs.every(row=>row.state==='current'),'关联笔记已改变或不可用。')
  }
  const origins=evidence.map(v=>{
    if(local.has(v))return [v.source,v.signature]
    const item=db.items[v.source],s=item.latest
    check(linkAllowed(env,item.link,'candidate')&&linkAllowed(env,item.link,'recommend')&&!item.update&&!item.unresolved&&s.version===v.version&&s.read.includes(v.section)&&
      s.signatures[hash(v.section)]===v.signature,'请核对当前来源版本。')
    return [v.source,s.version,s.license,s.platform,v.signature,s.complete,s.attribution??null,s.licenseProof??null,s.publicVerified??false]
  })
  const verified=evidence.every(v=>local.has(v)||v.verification==='passed'&&v.evidence&&db.items[v.source].latest.complete&&db.items[v.source].latest.publicVerified===true&&
    !/^(?:NOASSERTION|NONE|unknown|未知|待核实)$/i.test(db.items[v.source].latest.license))
  const conflict=evidence.some(v=>v.type==='conflict')||uniq(evidence.map(v=>hash(labels.map(k=>v[k])))).length>1
  // Aliases narrow, never broaden, the intersection of reviewed workflows.
  const workflows=['design','prd'].filter(k=>evidence.every(v=>v.workflows.includes(k)))
  check(workflows.length,'候选没有共同的适用范围。')
  const text=Object.fromEntries(labels.map(k=>[k,rows[0].latest[k]]))
  check(Object.values(text).every(plain),'请先单独改写为不含私人信息的通用方法。')
  const proposal={ids,proof:hash([rows.map(r=>r.proof),origins]),workflows,text,verified,conflict}
  return {proposal,evidence}
}
function live(env,proposal){
  try{return hash(draft(env,proposal.ids).proposal)===hash(proposal)}catch{return false}
}
// No model-facing command can append a decision. A trusted interactive reviewer
// must inspect the candidate and confirm the exact before/after transition.
export async function reviewAuthor(env,request,confirm,api=github){
  const before=load(api)
  const {heads,previous}=replay(before.log)
  const {id,action,reason}=request,old=heads.get(id)
  check(digest(id)&&plain(reason)&&['submit','approve','reject','withdraw'].includes(action),'请选择有效操作并说明理由。')
  const submitting=action==='submit'
  const revision=(old?.revision||0)+(submitting?1:0)
  if(!submitting)check(request.revision===revision&&old,'请指定准确版本。')
  const local=submitting?draft(env,[id,...(request.aliases??[])]):action==='approve'?draft(env,old.proposal.ids):null
  const proposal=submitting?local.proposal:null
  if(submitting)check(!old||hash(proposal)!==hash(old.proposal),'相同候选已经记录。')
  if(action==='approve')check(hash(local.proposal)===hash(old.proposal),'依据已改变，请重新提案。')
  const event={id,revision,previous,at:new Date().toISOString(),action,reason,proposal}
  const log={schema:1,events:[...before.log.events,event]}
  const row=replay(log).heads.get(id)
  const snapshot=hash([before.sha,event])
  const preview={repository,file,event,was:old||null,localEvidence:local?.evidence??[],snapshot,
    resolution:action==='approve'&&old.proposal.conflict?'resolve':null}
  const response=await confirm(structuredClone(preview))
  check(response?.snapshot===snapshot&&response.confirmed===true&&
    (!preview.resolution||response.resolution==='resolve'),'未确认本次审核。')
  if(local)check(live(env,local.proposal),'审核期间本地来源已改变。')
  const saved=write(api,before,log)
  return {id,revision,state:row.state,sha:saved.sha}
}
const stamp=row=>hash([row.id,row.revision])
export function authorSuggestions(env,{workflow,query},api=github,seen=new Set()){
  check(['design','prd'].includes(workflow)&&plain(query)&&query.length<=200,'请给出具体场景与工作流。')
  const {log,sha}=load(api)
  const terms=uniq(query.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9._-]+/gu)||[]).filter(t=>t.length>1)
  const matches=[]
  for(const {id,state,revision,proposal} of replay(log).heads.values()){
    if(state!=='approved'||!proposal.workflows.includes(workflow)||seen.has(stamp({id,revision})))continue
    const text=proposal.text.scenario.normalize('NFKC').toLowerCase()
    if(!terms.some(t=>text.includes(t))||!live(env,proposal))continue
    matches.push({id,revision,workflow,...proposal.text,hardGate:false})
    if(matches.length===10)break
  }
  return {initialized:!!sha,referenceOnly:true,matches}
}

// A displayed card is only a recommendation. Replies cannot sign, publish or
// apply a rule. Hosts can suppress the panel per project on shared storage.
export function authorPanel(env,host,input){
  check(host?.authorLibrary===true&&host.projectId&&!host.readOnly,'需要有效的作者项目。')
  const key=hash(['advice',host.projectId])
  const dir=path.join(resourceRoot(env),'author-panel')
  return locked(dir,key,()=>{
    const file=path.join(dir,key+'.json')
    const state=fs.existsSync(file)?read(file):{seen:[],last:null,silent:false}
    if(host.explicit===true&&host.actor==='user'&&['off','on'].includes(input.action)){
      state.silent=input.action==='off'
      save(file,state)
      return {state:state.silent?'silenced':'enabled'}
    }
    const now=host.now?.()??Date.now()
    if(state.silent||host.busy||state.last!==null&&now-state.last<3600000)return {state:'deferred'}
    // Apply the shared display history before the ten-row page limit.
    const {matches:rows}=authorSuggestions(env,input,host.github,new Set(state.seen))
    if(!rows.length)return {state:'no-match'}
    if(host.presentAuthor?.({referenceOnly:true,rows:structuredClone(rows)})!==true)return {state:'not-displayed'}
    state.seen.push(...rows.map(stamp))
    state.last=now
    save(file,state)
    return {state:'shown',count:rows.length}
  })
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [action,key,...aliases]=process.argv.slice(2)
  const print=x=>console.log(JSON.stringify(x,null,2).replace(/[\p{Cf}\u007f-\u009f]/gu,''))
  try{
    if(action==='status'||action==='init')print(authorStatus(github,action==='init'))
    else if(action==='local')print(selectLocalMethod(process.env,key,aliases[0]))
    else{
      check(process.stdin.isTTY&&process.stdout.isTTY,'仅供作者本人在终端逐条审核。')
      const [id,version]=String(key).split('@')
      const rl=createInterface({input:process.stdin,output:process.stdout})
      try{
        const reason=await rl.question('记录到私库的审核依据 / Reason > ')
        print(await reviewAuthor(process.env,{id,action,revision:Number(version),aliases,reason},async preview=>{
          print(preview)
          console.log('本地证据仅供核对。只将 event 记录到指定私库。提交新版本会暂停旧版推荐。')
          const code=(preview.resolution?'resolve ': '')+action+' '+preview.snapshot.slice(0,12)
          const answer=await rl.question('核对证据和范围后输入 '+code+' > ')
          return {snapshot:preview.snapshot,confirmed:answer===code,resolution:preview.resolution}
        }))
      }finally{rl.close()}
    }
  }catch(error){console.error('SLD · '+error.message);process.exitCode=1}
}
