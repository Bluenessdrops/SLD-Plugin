// Internal, explicit private sync. No discovery, scheduler or default transport.
// Callers must supply a stable project ID and a scoped snapshot, not a task folder.
import fs from 'node:fs'
import path from 'node:path'
import {check,hash,read,save} from './notes.mjs'
import {home} from './source.mjs'
import {privateBinding,personalRoot,repository,checkedBlob} from './memory.mjs'

const label=v=>typeof v==='string'&&v.length<=160&&v.trim()===v&&v.length>0&&!/[\p{Cc}\p{Cf}]/u.test(v)
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const fields=['workflow','project','kind','key']
function route(env,scope){
  check(scope&&fields.every(k=>label(scope[k]))&&Object.keys(scope).length===fields.length&&
    ['design','prd'].includes(scope.workflow)&&['reviews','checks','archives'].includes(scope.kind),'请指定工作流、项目编号、记录类型与稳定标识。')
  const {workflow,project,kind,key}=scope
  const binding=privateBinding(home(env),workflow)
  check(binding?.layout===2,'分区记录需要明确绑定，原有独立库不自动迁移。')
  const prefix=workflow+'/SLD-Memory/'
  const suffix='v2/projects/'+hash(project)+'/'+kind+'/'+hash([workflow,project,kind,key])+'.json'
  const file=prefix+suffix
  const location=path.join(personalRoot(env,workflow),'records',hash(file)+'.json')
  return {binding,scope:{workflow,project,kind,key},file,location,suffix,
    stamp:hash([binding.owner,binding.id,binding.repository,file])}
}
function content(scope,data){
  check(data&&Object.getPrototypeOf(data)===Object.prototype&&data.workflow===scope.workflow&&data.project===scope.project&&
    data.kind===scope.kind&&data.key===scope.key,'源记录与目标范围不一致。')
  const raw=JSON.stringify(data)
  check(!/https?:\/\/[^"\\\s]*(?:[?&](?:access_token|token|sig|signature|key|x-amz-[^=]*|auth|password)=)/i.test(raw),'请移除临时授权链接。')
  check(!/github_pat_|gh[pousr]_[a-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY|https?:\/\/[^/\s]+@|authorization:\s*bearer/i.test(raw),'记录可能包含敏感凭据。')
  return JSON.parse(raw)
}
function validate(r,doc){
  check(doc?.schema===2&&doc.stamp===r.stamp&&hash(doc.scope)===hash(r.scope)&&Array.isArray(doc.versions)&&
    Object.keys(doc).sort().join(',')==='schema,scope,stamp,versions','私有记录范围不符。')
  let previous=null
  for(const [i,v] of doc.versions.entries()){
    const data=content(r.scope,v.data)
    check(Object.keys(v).sort().join(',')==='data,previous,proof,revision'&&v.previous===previous&&v.revision===i+1&&v.proof===hash([r.stamp,previous,i+1,data]),'历史顺序或内容已变化。')
    previous=v.proof
  }
  return doc
}
const head=doc=>doc.versions.at(-1)?.proof??null
function transaction(env,scope,run){
  const r=route(env,scope)
  fs.mkdirSync(path.dirname(r.location),{recursive:true,mode:0o700})
  const lock=r.location+'.lock',fd=fs.openSync(lock,'wx',0o600)
  try{
    const local=fs.existsSync(r.location)?read(r.location):{doc:{schema:2,scope:r.scope,stamp:r.stamp,versions:[]},receipt:null}
    validate(r,local.doc)
    const receipt=local.receipt
    check(receipt===null||receipt.file===r.file&&receipt.stamp===r.stamp&&digest(receipt.proof)&&
      local.doc.versions.some(v=>v.proof===receipt.proof)&&/^[a-f0-9]{40}$/.test(receipt.sha),'回执与当前记录不符。')
    const current=()=>check(route(env,scope).stamp===r.stamp,'私有目标已变化。')
    const finish=write=>{
      current()
      if(write){
        save(r.location,local)
        check(hash(read(r.location))===hash(local),'本地记录回读失败。')
      }
      const proof=head(local.doc)
      return {file:r.file,proof,pending:!!proof&&proof!==local.receipt?.proof,...local}
    }
    return run({r,local,current,finish})
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
export const inspectRecord=(env,scope)=>transaction(env,scope,({finish})=>finish(false))
export function stageRecord(env,scope,previous,snapshot){
  return transaction(env,scope,({r,local,finish})=>{
    const data=content(scope,snapshot)
    const {doc}=local,last=doc.versions.at(-1)
    if(last&&hash(last.data)===hash(data)&&(previous===last.previous||previous===last.proof))return finish(false)
    check(head(doc)===previous,'已有更新，请先查看本地历史。')
    const revision=doc.versions.length+1
    doc.versions.push({revision,previous,data,proof:hash([r.stamp,previous,revision,data])})
    return finish(true)
  })
}
// No blind overwrite. Only prefix extensions are permitted in either direction.
// A PUT with an unknown outcome leaves the local job pending until the next GET.
export function syncRecord(env,scope,command,api){
  return transaction(env,scope,({r,local,current,finish})=>{
    const push=command?.action==='push'
    check(typeof api==='function'&&(command?.action==='pull'||push&&digest(command.confirm)&&
      command.confirm===head(local.doc)),'请核对待同步版本和个人授权范围。')
    const endpoint=()=>{
      current()
      return repository(r.binding,api,scope.workflow)+r.suffix
    }
    const url=endpoint(),remote=api(url)
    check(remote===null||remote&&typeof remote==='object','远端状态不明，请先核实。')
    const original=remote?validate(r,JSON.parse(checkedBlob(remote,r.file).toString('utf8'))):null
    check(!remote||original.versions.length,'缺少远端版本。')
    const a=local.doc.versions,b=original?.versions||[]
    const common=Math.min(a.length,b.length)
    check(!common||hash(a.slice(0,common))===hash(b.slice(0,common)),'历史分叉，保留双方版本。')
    if(local.receipt)check(b.some(v=>v.proof===local.receipt.proof),'远端缺失已核实版本，请先核对。')
    let sha=remote?.sha
    if(b.length>a.length){
      check(!push,'远端已更新，请先拉取。')
      local.doc=original
    }else if(a.length>b.length){
      if(!push)return finish(false)
      const raw=Buffer.from(JSON.stringify(local.doc)+'\n')
      check(raw.length<=600000,'记录过大，已留在本机。请单独管理附件。')
      check(endpoint()===url,'写入目标已变化。')
      const reply=api(url,{message:'更新个人项目记录',content:raw.toString('base64'),...(sha?{sha}:{})})
      check(endpoint()===url,'回读目标已变化。')
      const actual=api(url)
      check(checkedBlob(actual,r.file).equals(raw)&&reply?.content?.path===r.file&&reply.content.sha===actual.sha,
        '私有回执未核实，下次先回读。')
      sha=actual.sha
    }
    if(!head(local.doc))return finish(false)
    check(endpoint()===url,'回执目标已变化。')
    local.receipt={file:r.file,stamp:r.stamp,proof:head(local.doc),sha}
    return finish(true)
  })
}

// Only explicitly selected archive revisions are joined. An event must have a
// shared evidence ID and identical digest before it can be counted just once.
export function linkedArchives(env,project,refs){
  check(label(project)&&Array.isArray(refs)&&refs.length>0,'请明确关联的项目和版本。')
  const events=new Map(),selected=new Set(),sources=[]
  for(const {workflow,key,proof} of refs){
    const scope={workflow,project,kind:'archives',key}
    const {doc}=inspectRecord(env,scope)
    const item=doc.versions.find(v=>v.proof===proof)
    check(item&&!selected.has(workflow)&&Array.isArray(item.data.events),'同一工作流请选一个已核实的归档版本。')
    selected.add(workflow)
    sources.push({workflow,key,proof,revision:item.revision})
    for(const e of item.data.events){
      check(label(e.id)&&digest(e.proof),'请核实事件来源。')
      const id=hash([e.linked===true?null:workflow,e.id])
      check(!events.has(id)||events.get(id)===e.proof,'同一事件证据不一致。')
      events.set(id,e.proof)
    }
  }
  return {sources,events:events.size}
}
