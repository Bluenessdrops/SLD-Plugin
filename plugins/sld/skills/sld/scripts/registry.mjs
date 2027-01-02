// Portable project changes are facts, not the local numbering cache.
// A change is immutable. Two machines writing from the same parent create
// different files, even if the cloud provider does not support hard links.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'

export const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export const cmp=(a,b)=>a===b?0:a<b?-1:1
export const workflows=['general','prd','design']
export const slot=x=>x.mode?x.mode+'/'+x.task:x.task
const version=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const uid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
const label=x=>typeof x==='string'&&x.trim()&&x.length<=256&&!/[\p{Cc}\p{Cf}\p{Zp}\p{Zl}]/u.test(x)
const need=(ok,msg='共享项目记录损坏，暂停编号接续。')=>{if(!ok)throw Error(msg)}
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const limit=8*1024*1024
const paths=['events','recovery']
function dir(root,part,create=false){
  need(fs.realpathSync(root)===root&&stat(root).isDirectory(),'主存储位置已变化。')
  let p=root
  for(const s of ['SLD','project-index-v1',part]){
    p=path.join(p,s)
    if(!stat(p)){
      if(!create)return
      try{fs.mkdirSync(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
    }
    need(stat(p).isDirectory(),'项目索引路径异常。')
  }
  return p
}
function validProject(p,id){
  if(p===null)return
  need(p.id===id&&label(p.name)&&Array.isArray(p.aliases)&&p.aliases.every(label)&&
    equal(p.hints,[])&&equal(p.sessions,[])&&Array.isArray(p.anchors)&&p.anchors.length&&
    p.anchors.every(a=>uid(a.task)&&version(a.id)&&workflows.includes(a.mode)))
  if(p.choice)need(version(p.choice.version)&&p.choice.heads.every(version)&&p.choice.heads.includes(p.choice.version))
}
function readCopy(file,key){
  const st=stat(file)
  if(!st?.isFile()||st.size>limit)return
  try{
    const data=JSON.parse(fs.readFileSync(file,'utf8'))
    if(digest(data)===key)return data
  }catch{}
}
export function registry(root){
  const files=new Map(),events=new Map(),last=new Map(),projects=new Map(),tasks=new Map(),recovered=[]
  for(const part of paths){
    const p=dir(root,part)
    if(!p)continue
    for(const file of fs.readdirSync(p)){
      if(file.startsWith('.'))continue
      need(/^\d{12}-[a-f0-9]{64}\.json$/.test(file),'共享项目索引有无法识别的文件或同步冲突。')
      if(!files.has(file))files.set(file,[])
      files.get(file).push(path.join(p,file))
    }
  }
  const ordered=[...files.keys()].sort()
  const competing=ordered.filter((file,i)=>[ordered[i-1],ordered[i+1]].some(f=>f?.slice(0,12)===file.slice(0,12)))
  need(!competing.length,'共享项目索引并发冲突，已保留双方，暂停接续。'+competing.map(x=>x.slice(13,25)).join('、'))
  let previous=null
  for(const [i,file] of ordered.entries()){
    const key=file.slice(13,-5)
    const copies=files.get(file).map(f=>readCopy(f,key)).filter(Boolean)
    need(copies.length,'共享项目记录及恢复副本均不可读，暂停接续。')
    if(copies.length<2)recovered.push(key)
    const event=copies[0],{change,before,after,pair}=event
    need(Number(file.slice(0,12))===i+1&&event.schema===1&&event.previous===previous&&
      workflows.includes(event.mode)&&uid(change.id)&&!events.has(change.id)&&version(event.basis)&&
      ['create','attach','rename','merge','split','prefer','align','undo'].includes(change.action)&&
      equal(change.hints,[])&&equal(change.sessions,[]))
    function set(id,from,to){
      need(uid(id)&&(!last.has(id)||equal(projects.get(id)??null,from)))
      validProject(from,id)
      validProject(to,id)
      if(to)projects.set(id,to)
      else projects.delete(id)
      last.set(id,change.id)
    }
    set(change.projectId,before,after)
    if(pair){
      need(pair.other!==change.projectId)
      set(pair.other,pair.from,pair.to)
    }
    previous=key
    events.set(change.id,event)
  }
  for(const p of projects.values())for(const a of p.anchors){
    need(!tasks.has(slot(a))||tasks.get(slot(a))===p.id,'同一任务存在多个已确认归属。')
    tasks.set(slot(a),p.id)
  }
  return {projects,tasks,events,last,previous,recovered,sessions:new Map()}
}
export function publishChange(root,event){
  const db=registry(root)
  need(db.previous===event.previous,'共享索引已变化，请重新预览。')
  const key=digest(event),file=String(db.events.size+1).padStart(12,'0')+'-'+key+'.json'
  const body=JSON.stringify(event)
  need(Buffer.byteLength(body)<=limit,'单次项目变更过大。')
  for(const part of paths){
    const p=dir(root,part,true),tmp=path.join(p,'.tmp-'+randomUUID()),dest=path.join(p,file)
    const fd=fs.openSync(tmp,'wx',0o600)
    try{
      try{fs.writeFileSync(fd,body);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
      // The file name includes the complete digest. A different change can
      // never replace this one, including after disconnected copies sync.
      if(!stat(dest))fs.renameSync(tmp,dest)
      need(readCopy(dest,key),'项目变更回读失败。')
    }finally{if(stat(tmp))fs.unlinkSync(tmp)}
  }
  need(registry(root).events.has(event.change.id),'项目变更待核对。')
}
