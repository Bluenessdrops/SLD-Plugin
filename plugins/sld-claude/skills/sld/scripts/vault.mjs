// Versioned project material. The primary holds manifests, text and archive
// commits. Only the configured file location holds the immutable binary objects.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {bindingLedger} from './projects.mjs'
import {home} from './source.mjs'
import {bundleLocation,deliveryRoots,sharedProjects,checkpointText,validateCheckpoint} from './sync.mjs'

const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
const modes=['general','design','prd']
const need=(v,msg='项目资料不完整，已停止操作。')=>{if(!v)throw Error(msg)}
const sha=b=>createHash('sha256').update(b).digest('hex')
const json=x=>Buffer.from(JSON.stringify(x)+'\n')
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const names=p=>p?fs.readdirSync(p).sort():[]
function directory(root,parts,create=false){
  let p=path.resolve(root)
  if(!stat(p)&&create){
    // Only the local bundle store can be initialized here. Never recreate an offline drive.
    need(path.basename(p)==='bundles'&&path.basename(path.dirname(p))==='portable')
    fs.mkdirSync(p,{recursive:true,mode:0o700})
  }
  if(!stat(p))return
  need(stat(p).isDirectory())
  p=fs.realpathSync(p)
  for(const part of parts){
    need(part&&part!=='.'&&part!=='..'&&path.basename(part)===part)
    p=path.join(p,part)
    if(!stat(p)){
      if(!create)return
      fs.mkdirSync(p,{mode:0o700})
    }
    need(stat(p).isDirectory(),'资料目录不能经过符号链接。')
  }
  return p
}
function bytes(file,expected){
  need(stat(file)?.isFile(),'文件缺失或尚未同步。')
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  let data
  try{
    const before=fs.fstatSync(fd)
    need(before.isFile())
    data=fs.readFileSync(fd)
    const after=fs.fstatSync(fd)
    need(data.length===before.size&&before.size===after.size&&before.mtimeMs===after.mtimeMs,'资料在保存过程中已改变。')
  }finally{fs.closeSync(fd)}
  need(!expected||sha(data)===expected,'文件内容与保存版本不符。')
  return data
}
function put(dir,name,data){
  const file=path.join(dir,name)
  if(!stat(file)){
    const tmp=path.join(dir,'.'+randomUUID())
    fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600})
    try{fs.renameSync(tmp,file)}finally{if(stat(tmp))fs.unlinkSync(tmp)}
  }
  bytes(file,sha(data))
  return file
}
function primary(env,mode){
  need(modes.includes(mode))
  return bundleLocation(env,mode,undefined,null).store
}
const vault=(root,parts,create)=>directory(root,['SLD','资料库',...parts],create)
const refName=x=>{
  need(typeof x==='string'&&x.length>0&&x.split('/').every(n=>n&&n!=='.'&&n!=='..'&&
    !/[\\:\x00-\x1f\x7f]/.test(n)&&!/[. ]$/.test(n)&&!/^\.git$/i.test(n)),'资料路径异常。')
  return x
}
function source(cwd,name){
  const parts=refName(name).split('/'),base=parts.pop(),dir=directory(cwd,parts)
  need(dir,'项目文件目录缺失。')
  return path.join(dir,base)
}
function object(env,mode,file,data){
  need(hex(file.digest)&&(!file.location||uuid(file.location)))
  const setting=bundleLocation(env,mode,undefined,file.location??null)
  const root=setting.location?.path||setting.store
  const dir=vault(root,['文件',file.digest.slice(0,2)],data!==undefined)
  need(dir,'文件位置未就绪。')
  if(data!==undefined)put(dir,file.digest,data)
  return bytes(path.join(dir,file.digest),file.digest)
}
function saveObject(env,mode,name,data){
  const {location}=bundleLocation(env,mode)
  need(!location||location.type==='folder','工程位置需要支持目录读写，未回退到其他位置。')
  const file={path:refName(name),digest:sha(data),location:location?.id??null,size:data.length}
  object(env,mode,file,data)
  return file
}
function matches(data,ref){
  return sha(ref.role==='requirement'?new TextDecoder('utf-8',{fatal:true}).decode(data).replace(/\r\n?/g,'\n'):data)===ref.sha256
}
const recordDir=(env,mode,create)=>vault(primary(env,mode),['断点',mode],create)
export function loadSnapshot(env,mode,id){
  need(hex(id))
  const dir=recordDir(env,mode)
  if(!dir||!stat(path.join(dir,id+'.json')))return
  const {digest,...item}=JSON.parse(bytes(path.join(dir,id+'.json')))
  need(digest===sha(json(item))&&item.record.id===id&&item.schema===1)
  validateCheckpoint(item.record,mode)
  return item
}
// Only a locally selected source can authorize reading a workspace. Absolute
// roots and the bookkeeping of that choice never travel with a checkpoint.
function binding(env,mode,task,create=false){
  need(modes.includes(mode)&&uuid(task))
  const dir=directory(home(env),['material-roots',mode],create)
  return dir&&path.join(dir,task+'.json')
}
export function bindMaterials(env,cwd,mode,task,roots){
  need(Array.isArray(roots)&&roots.every(x=>typeof x==='string'))
  const base=fs.realpathSync(cwd)
  for(const name of roots){
    const p=name==='.'?base:source(base,name)
    need(stat(p)?.isDirectory()||stat(p)?.isFile(),'请指定项目内已有的文件或目录。')
    if(stat(p).isDirectory()){
      for(const target of [home(env),path.join(primary(env,mode),'SLD'),path.join(bundleLocation(env,mode).location?.path||primary(env,mode),'SLD','资料库')]){
        need(![p,target].some((v,i)=>{const r=path.relative(v,i?p:target);return !r||(!path.isAbsolute(r)&&!r.startsWith('..'))}),
          '资料目录不可与保存位置重叠。')
      }
    }
  }
  const file=binding(env,mode,task,true),tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,json({base,roots}),{flag:'wx',mode:0o600})
  fs.renameSync(tmp,file)
  return {task,roots}
}
function workspace(env,mode,task,receive){
  const file=binding(env,mode,task)
  if(!file||!stat(file))return false
  const {base,roots}=JSON.parse(bytes(file))
  need(fs.realpathSync(base)===base,'原项目路径已变化，请重新绑定。')
  const walk=name=>{
    const p=name==='.'?base:source(base,name),s=stat(p)
    need(s&&!s.isSymbolicLink(),'资料缺失或包含符号链接，请检查 '+name)
    if(s.isDirectory()){
      for(const entry of names(p)){
        if(['.git','.DS_Store'].includes(entry))continue
        walk(name==='.'?entry:name+'/'+entry)
      }
    }else{
      need(s.isFile()&&!/^(?:\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|.*\.(pem|p12|key))$/i.test(path.basename(p)),
        '请排除凭据或特殊文件再保存 '+name)
      receive(name,bytes(p))
    }
  }
  for(const name of roots)walk(name)
  return true
}
export function snapshotMaterials(env,r,localFiles){
  const {mode,task}=r,files=new Map(),missing=[]
  const previous=r.parents.length?loadSnapshot(env,mode,r.parents.at(-1)):null
  // Track only paths originally selected on this device. Received paths are never opened.
  const local=binding(env,mode,task,true)+'.sources'
  const selected=new Map(stat(local)?JSON.parse(bytes(local)):[])
  if(localFiles?.cwd){
    for(const name of localFiles.keys())selected.set(name,localFiles.cwd)
    const tmp=local+'.'+randomUUID()
    fs.writeFileSync(tmp,json([...selected]),{flag:'wx',mode:0o600})
    fs.renameSync(tmp,local)
  }
  const added=workspace(env,mode,task,(name,data)=>files.set(name,saveObject(env,mode,name,data)))
  if(!added)for(const f of previous?.files||[])if(!f.prior)files.set(f.path,f)
  for(const [name,base] of selected){
    if(localFiles?.has(name)||!r.relay?.files?.some(f=>f.path===name))continue
    if(!stat(base)||fs.realpathSync(base)!==base){missing.push(name);continue}
    const file=source(base,name)
    if(!stat(file)){missing.push(name);continue}
    files.set(name,saveObject(env,mode,name,bytes(file)))
  }
  for(const ref of r.relay?.files||[]){
    let file=files.get(ref.path)
    const supplied=localFiles?.get(ref.path)
    if(supplied){
      need(matches(supplied,ref),'引用内容已变化。')
      file=saveObject(env,mode,ref.path,supplied)
      files.set(ref.path,file)
    }
    if(!file||!matches(object(env,mode,file),ref)){
      file=previous?.files.find(f=>f.path===ref.path&&f.reference===ref.sha256)
    }
    if(!file&&previous){
      const match=previous.files.find(f=>f.path===ref.path&&matches(object(env,mode,f),ref))
      if(match)file=match
    }
    if(!file){missing.push(ref.path);continue}
    if(files.has(ref.path)&&files.get(ref.path).digest!==file.digest){
      files.set('reference:'+ref.path,{...file,reference:ref.sha256,prior:true})
    }else files.set(ref.path,{...file,reference:ref.sha256})
  }
  const db=bindingLedger(env,mode)
  const localId=db.tasks.get(task)
  const row=localId?undefined:sharedProjects(env,mode).find(x=>x.task===task)
  const inherited=previous?.project&&!db.last.has(previous.project)?previous.project:null
  const project=localId||row?.projectId||inherited||task
  const name=db.projects.get(project)?.name||row?.name||(inherited?previous.name:null)||r.product
  // The original identity survives a lost local cache. A later binding or
  // undo is authoritative over this immutable, historical observation.
  const origin=previous?.origin||(!r.parents.length?{id:project,name}:null)
  const item={schema:1,project,name,...(origin?{origin}:{}),record:r,files:[...files.values()],missing}
  put(recordDir(env,mode,true),r.id+'.json',json({...item,digest:sha(json(item))}))
  return missing
}
export function materialBindings(env,mode,heads,warnings){
  const dir=recordDir(env,mode)
  if(!dir)return []
  const files=new Set(names(dir)),rows=[]
  for(const h of heads){
    const id=[h.id,...h.parents.slice().reverse()].find(v=>files.has(v+'.json'))
    if(!id)continue
    try{
      const data=loadSnapshot(env,mode,id)
      need(data.record.task===h.task&&uuid(data.project))
      const original=data.origin??(data.project!==h.task?{id:data.project,name:data.name}:null)
      if(!original)continue
      need(uuid(original.id)&&typeof original.name==='string')
      rows.push({mode,task:h.task,projectId:original.id,name:original.name,source:'manifest'})
    }catch{warnings.push(mode+' 归属凭据未同步或已损坏。')}
  }
  return rows
}
export function materialHistory(env,mode,tasks){
  const dir=recordDir(env,mode)
  const result=[]
  for(const n of names(dir)){
    if(!/^[a-f0-9]{64}\.json$/.test(n))continue
    const item=JSON.parse(bytes(path.join(dir,n)))
    if(tasks.has(item.record?.task))result.push(loadSnapshot(env,mode,n.slice(0,-5)).record)
  }
  return result
}

// Build the portable retrospective from confirmed project membership. No
// session grants, absolute workspace paths or cleanup tickets are exported.
export function archivePlan(env,history,approved){
  const versions=[],missing=[],ids=new Set(history.map(r=>r.id))
  for(const record of history){
    const snapshot=loadSnapshot(env,record.mode,record.id)
    const files=[...(snapshot?.files||[])]
    for(const name of snapshot?.missing||[]){
      const ref=record.relay?.files?.find(x=>x.path===name)
      if(!ref||!approved.some(f=>f.sha256===ref.sha256))missing.push(record.id.slice(0,12)+' '+name)
    }
    for(const parent of record.parents)if(!ids.has(parent))missing.push('历史版本 '+parent)
    for(const ref of record.relay?.files||[]){
      if(files.some(f=>f.path===ref.path&&f.reference===ref.sha256))continue
      const replacement=approved.find(f=>f.sha256===ref.sha256)
      if(!replacement)missing.push(record.id.slice(0,12)+' '+ref.path)
      else files.push({path:ref.path,reference:ref.sha256,attachment:replacement.sha256})
    }
    versions.push({id:record.id,mode:record.mode,files})
  }
  return {versions,missing:[...new Set(missing)]}
}
const archiveRoot=(root,id,create=false)=>{
  need(hex(id))
  return vault(root,['归档',id],create)
}
function metadata(dir,id){
  const {digest,...e}=JSON.parse(bytes(path.join(dir,'index.json')))
  need(e.schema===2&&digest===sha(json(e))&&id===e.id&&hex(e.head)&&uuid(e.project)&&
    modes.includes(e.workflow)&&hex(e.reportHash)&&hex(e.recordHash)&&hex(e.inventoryHash)&&
    Array.isArray(e.covered)&&e.covered.every(hex)&&typeof e.title==='string'&&typeof e.at==='string')
  need(e.covered.includes(e.head)&&Number.isFinite(Date.parse(e.at))&&Number.isSafeInteger(e.version))
  const flag=path.join(dir,'restored.json')
  if(stat(flag)){
    const undo=JSON.parse(bytes(flag))
    need(undo.id===id&&undo.digest===digest&&Number.isFinite(Date.parse(undo.at)))
    e.undo=undo.at
  }
  return {...e,packaged:true,sharedOnly:true}
}
export function packageIndex(env,warnings=[],only){
  const items=[]
  const roots=only?deliveryRoots(env,only).slice(0,-1):deliveryRoots(env)
  for(const root of roots)try{
    const dir=vault(root,['归档'])
    for(const name of names(dir).filter(hex))try{
      const folder=archiveRoot(root,name)
      if(!stat(path.join(folder,'index.json')))continue
      const info=metadata(folder,name)
      if(primary(env,info.workflow)!==root)continue
      const record=JSON.parse(bytes(path.join(folder,'record.json'),info.recordHash))
      const ids=new Set(record.history.map(r=>r.id))
      need(info.covered.every(id=>ids.has(id))&&info.head===record.head.id)
      items.push(info)
    }catch{warnings.push('归档清单未就绪 '+name.slice(0,12))}
  }catch{warnings.push('归档资料库不可用。')}
  return items
}
export function packArchive(env,e,record,md,attachment){
  need(e.covered.length&&!record.materials.missing.length)
  const {id,workflow,project,version,at,title,summary,release,head,covered,links,gaps}=e
  const root=primary(env,workflow),dir=archiveRoot(root,id,true)
  const attachments=e.files.map(f=>{
    const data=attachment(f)
    need(sha(data)===f.sha256)
    return {...saveObject(env,workflow,f.path,data),purpose:f.purpose}
  })
  const inventory=record.materials.versions.map(v=>({id:v.id,files:v.files.map(f=>{
    if(f.attachment){
      const a=attachments.find(x=>x.digest===f.attachment)
      need(a)
      return {...a,path:f.path,reference:f.reference}
    }
    const data=object(env,v.mode,f)
    return {...f,...saveObject(env,workflow,f.path,data)}
  })}))
  const materials=json({inventory,attachments})
  const raw=json(record)
  put(dir,'report.md',Buffer.from(md))
  put(dir,'record.json',raw)
  put(dir,'materials.json',materials)
  const index={schema:2,id,project,workflow,version,at,title,summary,release,head,covered,links,gaps,
    inventoryHash:sha(materials),recordHash:sha(raw),reportHash:sha(md)}
  // Publish this last. Incomplete transfers cannot hide an active project.
  put(dir,'index.json',json({...index,digest:sha(json(index))}))
  return metadata(dir,id)
}
export function openPackage(env,e){
  const root=primary(env,e.workflow),dir=archiveRoot(root,e.id)
  need(dir,'归档尚未同步完成。')
  const info=metadata(dir,e.id)
  const report=path.join(dir,'report.md'),record=path.join(dir,'record.json')
  bytes(report,info.reportHash)
  const data=JSON.parse(bytes(record,info.recordHash))
  const {inventory,attachments}=JSON.parse(bytes(path.join(dir,'materials.json'),info.inventoryHash))
  need(data.head.id===info.head&&inventory.length===data.history.length)
  for(const r of data.history){
    validateCheckpoint(r,r.mode)
    need(modes.includes(r.mode)&&inventory.some(v=>v.id===r.id))
  }
  return {dir,info,report,record,data,inventory,attachments}
}
export function packageDetail(env,e){
  const {info,report,record,attachments,inventory}=openPackage(env,e)
  return {...info,report,record,available:true,attachments,versions:inventory.length,
    files:inventory.reduce((sum,v)=>sum+v.files.length,0)}
}
function extract(cwd,id,run){
  const base=fs.realpathSync(cwd)
  const out=fs.mkdtempSync(path.join(base,'SLD-'+id.slice(0,12)+'-'))
  const emit=(name,data)=>{
    const parts=refName(name).split('/'),file=parts.pop()
    const dest=directory(out,parts,true)
    fs.writeFileSync(path.join(dest,file),data,{mode:0o600,flag:'wx'})
  }
  try{run(emit);return {output:out,id}}
  catch(err){fs.rmSync(out,{recursive:true,force:true});throw err}
}
function unpack(env,mode,r,files,emit,prefix){
  emit(prefix+'checkpoint.json',json(r))
  emit(prefix+'handoff.md',checkpointText(r))
  for(const f of files)emit(prefix+(f.prior?'references/':'files/')+f.path,object(env,mode,f))
}
export function restoreCheckpoint(env,cwd,mode,id){
  const item=loadSnapshot(env,mode,id)
  need(item,'未找到该版本的工程快照。')
  need(!item.missing.length,'尚缺 '+item.missing.join('、'))
  const absent=[]
  const result=extract(cwd,id,emit=>{
    emit('project.json',json({projectId:item.project,name:item.name,task:item.record.task,mode,id}))
    unpack(env,mode,item.record,item.files,emit,'')
    for(const parent of item.record.parents){
      const old=loadSnapshot(env,mode,parent)
      if(!old){absent.push(parent);continue}
      need(old.record.task===item.record.task)
      if(old.missing.length)absent.push(parent)
      unpack(env,mode,old.record,old.files,emit,'history/'+parent+'/')
    }
  })
  return {...result,project:item.project,incompleteHistory:absent}
}
export function restoreArchive(env,cwd,e,reactivate,extractFiles=true){
  const {dir,info,record,report,data,inventory,attachments}=openPackage(env,e)
  if(reactivate)need(!info.undo,'已恢复此项目。')
  const result=!extractFiles?{id:e.id}:extract(cwd,e.id,emit=>{
    emit('report.md',bytes(report,info.reportHash))
    emit('record.json',bytes(record,info.recordHash))
    emit('index.json',bytes(path.join(dir,'index.json')))
    for(const item of data.mainDocuments||[]){
      need(modes.includes(item.mode))
      emit('main/'+item.mode+'.md',item.markdown)
      emit('main/'+item.mode+'.json',json(item.manifest))
    }
    emit('materials.json',bytes(path.join(dir,'materials.json'),info.inventoryHash))
    for(const r of data.history){
      const v=inventory.find(x=>x.id===r.id)
      unpack(env,info.workflow,r,v.files,emit,r.mode+'/'+r.task+'/'+r.id+'/')
    }
    for(const f of attachments)emit('attachments/'+f.path,object(env,info.workflow,f))
  })
  if(reactivate){
    const {digest}=JSON.parse(bytes(path.join(dir,'index.json')))
    put(dir,'restored.json',json({id:e.id,digest,at:new Date().toISOString()}))
  }
  return {...result,project:info.project,reactivated:!!reactivate,versions:inventory.length}
}

export function restoredHistory(env,only,warnings=[],primaryOnly=false){
  const rows=[]
  for(const e of packageIndex(env,warnings,primaryOnly?only:undefined))if(e.undo)try{
    const {data}=openPackage(env,e)
    for(const record of data.history)if(!only||record.mode===only)
      rows.push({record,projectId:e.project,name:e.title})
  }catch{warnings.push('已恢复的项目资料尚未同步完成。')}
  return rows
}
