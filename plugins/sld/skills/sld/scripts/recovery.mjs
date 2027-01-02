// Authorized local directory adapter. All paths refer to a host-selected root.
// Only a complete immutable manifest can win a head slot. No delete or prune API.
import fs from 'node:fs'
import path from 'node:path'
import {localCache} from './source.mjs'
import {spawnSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {bundleLocation,deliveryRoots} from './sync.mjs'
import {fileURLToPath} from 'node:url'
import {github,repository,checkedBlob} from './memory.mjs'
import {flags} from './focus.mjs'
import {sealFiles} from './references.mjs'
const blockSize=1024*1024
const sha=x=>createHash('sha256').update(x).digest('hex')
const key=x=>sha(JSON.stringify(x))
const valid=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)
const bytes=x=>Number.isSafeInteger(x)&&x>=0
const ident=x=>typeof x==='string'&&/^[\p{L}\p{N}._-]+$/u.test(x)&&x!=='.'&&x!=='..'
const need=(ok,why)=>{if(!ok)throw Error(why)}
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const summary=(status,extra={})=>({...flags('D'),status,...extra,writePermission:false})
function address(x){
  need(['general','design','prd'].includes(x.mode)&&['handoff','archive'].includes(x.kind)&&
    ident(x.account)&&ident(x.project),'invalid_identity')
  return {account:x.account,mode:x.mode,project:x.project,kind:x.kind}
}
// Explicitly approved build metadata must survive a clean restart. Other
// hidden files, including environment files and login directories, stay blocked.
function filename(name){
  need(typeof name==='string'&&name.normalize('NFC')===name&&name.split('/').every((s,i,parts)=>
    s&&s.trim()===s&&(!s.startsWith('.')||(
      i===parts.length-1?s==='.gitignore':
      s==='.cache'||s==='.pytest_cache'||s==='.claude-plugin'&&/^(?:plugin|marketplace)\.json$/.test(parts.slice(i+1).join('/'))||
      s==='.agents'&&parts.slice(i+1).join('/')==='plugins/marketplace.json'))&&!s.endsWith('.')&&!/[\\:*?"<>|\p{Cc}\p{Cf}]/u.test(s)&&
    !/^(?:aux|con|prn|nul|com\d|lpt\d|credentials|cookies|id_rsa|id_ed25519|secrets?|tokens?|auth|login)(?:\.|$)/i.test(s)&&
    !/\.(?:key|pem|p12|pfx|kdbx|session)$/i.test(s)),'unsafe_name')
  return name
}
function directory(root,parts,create=false){
  need(path.isAbsolute(root)&&stat(root)?.isDirectory(),'invalid_root')
  let dir=fs.realpathSync(root)
  for(const part of parts){
    dir=path.join(dir,part)
    if(create)fs.mkdirSync(dir,{recursive:true,mode:0o700})
    need(stat(dir),'folder_missing')
    need(stat(dir).isDirectory(),'unsafe_directory')
  }
  return dir
}
function fileAt(root,name,create=false){
  const parts=filename(name).split('/'),leaf=parts.pop()
  return path.join(directory(root,parts,create),leaf)
}
function read(file){
  need(stat(file),'missing_file')
  need(stat(file).isFile(),'unsafe_file')
  return fs.readFileSync(file)
}
function chunks(file,visit){
  const st=stat(file)
  need(st,'missing_file')
  need(st.isFile(),'unsafe_file')
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  const hash=createHash('sha256'),parts=[]
  try{
    let count=0
    while(count<st.size){
      const b=Buffer.alloc(Math.min(blockSize,st.size-count))
      let n=0
      while(n<b.length){
        const got=fs.readSync(fd,b,n,b.length-n,null)
        need(got>0,'changed_file')
        n+=got
      }
      count+=b.length
      hash.update(b)
      const part={hash:sha(b),size:b.length}
      parts.push(part)
      visit?.(part,b)
    }
    const end=fs.fstatSync(fd),current=stat(file)
    need([end,current].every(s=>s&&s.ino===st.ino&&s.dev===st.dev&&s.size===st.size&&s.mtimeMs===st.mtimeMs),
      'changed_file')
    return {size:count,hash:hash.digest('hex'),parts}
  }finally{fs.closeSync(fd)}
}
function checkedFiles(files){
  need(Array.isArray(files)&&files.filter(f=>f.role==='brief').length===1,'one_brief_required')
  checkPaths(files)
}
function checkPaths(files){
  const names=new Set()
  for(const f of files){
    const name=filename(f.path).toLowerCase()
    need(!names.has(name)&&['brief','requirement','project','asset','lock','report'].includes(f.role),'ambiguous_material')
    names.add(name)
  }
  for(const n of names){
    const a=n.split('/')
    while(a.length>1){a.pop();need(!names.has(a.join('/')),'path_collision')}
  }
}
function location(store,scope,create=false){
  return directory(store,['SLD-bundles-v1',key(address(scope))],create)
}
function inspect(file,hash){
  if(!stat(file))return false
  need(sha(read(file))===hash,'corrupt_block')
  return true
}
// Some SMB mounts allow ordinary files but not hard links. Keep create-only
// semantics on both paths. The caller verifies bytes before advertising a
// version, and accepts another writer's file only if it is identical.
function publishOnce(source,target){
  try{fs.linkSync(source,target)}
  catch(e){
    if(!['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV','EINVAL'].includes(e.code))throw e
    fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL)
  }
}
function put(file,raw){
  const tmp=path.join(path.dirname(file),'.tmp-'+randomUUID())
  const fd=fs.openSync(tmp,'wx',0o600)
  try{
    try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd)}
    finally{fs.closeSync(fd)}
    try{publishOnce(tmp,file)}
    catch(e){if(e.code!=='EEXIST')throw e;need(same(read(file),raw),'conflict')}
  }finally{fs.unlinkSync(tmp)}
  need(same(read(file),raw),'failed_readback')
}
const slot=n=>String(n).padStart(12,'0')+'.json'
function head(dir){
  const entries=fs.readdirSync(dir).filter(n=>!n.startsWith('.tmp-')).sort()
  let version=null
  for(const [i,name] of entries.entries()){
    need(name===slot(i+1),'gap_in_history')
    const data=JSON.parse(read(path.join(dir,name)))
    need(valid(data.version)&&data.previous===version&&data.digest===key([i+1,version,data.version]),'bad_pointer')
    version=data.version
  }
  return {version,n:entries.length}
}
export function transferPlan({total,send,receive,unpack,capacity,free,reserve,share,speed,wait,network,
  persistent=false,reusable=false}){
  need([total,send,receive,unpack].every(bytes)&&typeof network==='boolean','invalid_size')
  const safe=bytes(free)&&bytes(reserve)?Math.max(0,free-reserve):null
  const fraction=bytes(capacity)&&Number.isFinite(share)&&share>0&&share<=1?Math.floor(capacity*share):null
  const timed=network&&Number.isFinite(speed)&&speed>=0&&Number.isFinite(wait)&&wait>0?Math.floor(speed*wait):null
  const known=[safe,fraction,timed].filter(x=>x!==null)
  const limit=known.length?Math.min(...known):null
  const full=bytes(free)&&send>free
  const blocked=full||safe!==null&&send>safe
  const slow=limit!==null&&send>limit
  const extension=!!send&&!reusable&&(blocked||fraction!==null&&send>fraction||persistent&&slow)
  const reasons=[]
  if(full)reasons.push('insufficient_space')
  else if(safe!==null&&send>safe)reasons.push('reserve')
  if(fraction!==null&&send>fraction)reasons.push('quota_share')
  if(timed!==null&&send>timed)reasons.push('speed')
  const recommendation=!send||reusable?'reuse':extension?'consider_secondary':slow?'allow_more_time':
    safe===null||network&&timed===null?'unknown':'keep_current'
  const message={
    reuse:'已有同版可复用时无需重传。',
    consider_secondary:full?'当前可用空间不足，建议释放空间或另选工程位置。':'可考虑将工程文件放在另一个位置，交接文档仍留在主位置。',
    allow_more_time:'本次增量可能需要较长时间，可等待同步或另选工程位置。',
    unknown:'可用信息有限，不推测配额或速度。',
    keep_current:'本次增量在已知建议范围内，可沿用当前设置。'
  }[recommendation]
  return summary('advice',{total,send,receive,unpack,safe,fraction,timed,limit,extension,reasons,
    recommendation,message,advisoryOnly:true,canChangeSettings:false})
}
// The host supplies an approved inventory, never a directory to crawl. Each
// unresolved operation can pin the minimum data required to resume or diagnose it.
export function projectMaterials(request){
  const all=request.files,ops=request.operations??[]
  need(Array.isArray(all)&&Array.isArray(ops),'invalid_inventory')
  const pins=new Map(),ids=new Set(),names=new Set()
  for(const op of ops){
    need(ident(op?.id)&&!ids.has(op.id)&&['pending','unknown','confirmed'].includes(op.state)&&
      (op.requires===undefined||Array.isArray(op.requires)),'invalid_environment')
    ids.add(op.id)
    if(op.state==='confirmed')continue
    for(const name of op.requires??[]){
      filename(name)
      if(!pins.has(name))pins.set(name,[])
      need(!pins.get(name).includes(op.id),'duplicate_dependency')
      pins.get(name).push(op.id)
    }
  }
  const missingDependencies=ops.some(op=>op.state!=='confirmed'&&op.requires===undefined)
  const files=[],pendingFiles=[],retained=[]
  for(const f of all){
    need(typeof f?.path==='string'&&['brief','requirement','report','project','asset','lock'].includes(f.role),'invalid_material')
    const k=f.path.normalize('NFC').toLowerCase()
    need(!names.has(k),'ambiguous_material')
    names.add(k)
    const pinned=pins.get(f.path)
    const label=f.retention
    need(label===undefined||['source','rebuildable','temporary','failure','unique','costly'].includes(label),'invalid_retention')
    const fixed=['brief','requirement','lock'].includes(f.role)
    const essential=fixed||['source','failure','unique','costly'].includes(label)
    const transient=['temporary','rebuildable'].includes(label)
    need(!(fixed&&transient),'required_material_mislabeled')
    const generated=/(^|\/)(tmp|temp|cache|\.cache|\.pytest_cache|__pycache__|\.mypy_cache|\.ruff_cache|\.nyc_output|test-results|playwright-report|coverage|swift-cache)\/|(^|\/)(\.ds_store|thumbs\.db)$|\.(pyc|pyo|tmp|temp)$/i.test(k)
    if(missingDependencies&&generated&&!pinned&&!label&&!fixed)throw Error('resume_dependencies_unchecked')
    if(!pinned&&!essential&&(transient||generated))continue
    if(pinned){
      pendingFiles.push({path:f.path,operations:pinned})
      pins.delete(f.path)
    }
    if(pinned||['unique','costly','failure'].includes(label)){
      // Preserve a snapshot instead of depending on a mutable working directory.
      retained.push(f.path)
      files.push({...f,reuse:false})
    }else files.push(f)
  }
  need(!pins.size,'missing_resume_material')
  checkedFiles(files)
  return {files,omitted:all.length-files.length,pendingFiles,retained}
}
export function inventory(source,request,reuseRoot){
  const selected=projectMaterials(request)
  const scope=address(request)
  need(request.base===null||valid(request.base),'invalid_base')
  const operations=request.operations||[],dependencies=request.dependencies||[]
  need(Array.isArray(operations)&&Array.isArray(dependencies)&&dependencies.every(ident)&&
    operations.every(e=>ident(e.id)&&['pending','unknown','confirmed'].includes(e.state)),'invalid_environment')
  const files=selected.files.map(f=>{
    const file=fileAt(source,f.path)
    const content=chunks(file)
    if(f.role==='brief'||f.role==='requirement')need(content.size>0,'empty_text')
    let external=false
    if(scope.kind==='handoff'&&f.reuse===true&&f.role!=='brief'&&reuseRoot){
      try{external=same(chunks(fileAt(reuseRoot,f.path)),content)}catch{ /* copy the local delta */ }
    }
    return {path:f.path,role:f.role,external,...content}
  })
  const manifest={schema:1,...scope,base:request.base,files,dependencies:[...dependencies],
    operations:operations.map(({id,state})=>({id,state}))}
  if(selected.pendingFiles.length)manifest.resume=selected.pendingFiles
  if(request.checkpoint!==undefined||request.briefHash!==undefined){
    need(valid(request.checkpoint)&&files.find(f=>f.role==='brief').hash===request.briefHash,'wrong_checkpoint')
    manifest.checkpoint=request.checkpoint
  }
  return {manifest,version:key(manifest)}
}
const engineering=f=>['project','asset','lock'].includes(f.role)
const gitRef=commit=>typeof commit==='string'&&/^[0-9a-f]{40}$/.test(commit)
function publicLocation(target,commit){
  if(!target)return null
  if(target.type==='folder')return {type:'folder',id:target.id}
  need(target.type==='github'&&gitRef(commit),'pinned_commit_required')
  return {type:'github',id:target.id,commit}
}
// Verify an existing, private, pinned tree. No commit, push, or fallback upload.
function gitFiles(target,commit,host,approved){
  const api=host.github||github
  need(approved(),'authority_changed')
  repository(target.binding,api)
  return f=>{
    need(approved(),'authority_changed')
    const repo=target.binding.repository
    let data
    if(host.readProjectFile)data=host.readProjectFile({repository:repo,id:target.binding.id,commit,path:f.path})
    else{
      const entry=api('repos/'+repo+'/contents/'+f.path.split('/').map(encodeURIComponent).join('/')+'?ref='+commit)
      need(entry,'unpublished_changes')
      if(f.size<=blockSize)data=checkedBlob(entry,f.path)
      else{
        // GitHub Contents may omit the body above 1 MiB. Resolve the path at
        // the pinned commit first, then fetch only that repository's verified
        // object. A bounded CLI response avoids buffering arbitrarily large files.
        need(entry.type==='file'&&entry.path===f.path&&entry.size===f.size&&gitRef(entry.sha),'unpublished_changes')
        need(f.size<=16*blockSize,'large_file_reader_required')
        need(approved(),'authority_changed')
        const blob=api('repos/'+repo+'/git/blobs/'+entry.sha)
        need(blob?.sha===entry.sha&&blob.size===f.size&&blob.encoding==='base64'&&typeof blob.content==='string','private_blob_unavailable')
        data=Buffer.from(blob.content,'base64')
        need(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')===entry.sha,'wrong_git_blob')
      }
    }
    need(approved(),'authority_changed')
    need(Buffer.isBuffer(data)&&data.length===f.size&&sha(data)===f.hash,'unpublished_changes')
    return data
  }
}
function routed(target,scope,blocks,create,commit,host,approved){
  if(!target)return ()=>({blocks})
  const second=target.type==='github'?{remote:gitFiles(target,commit,host,approved)}:
    {blocks:directory(location(target.path,scope,create),['blocks'],create)}
  return f=>engineering(f)?second:{blocks}
}
function selectedVersion(store,scope,version){
  need(valid(version),'explicit_version_required')
  const root=location(store,scope),heads=directory(root,['heads'])
  const current=head(heads)
  const selected=scope.kind==='archive'?version:current.version
  need(current.n&&valid(selected),'no_verified_head')
  let seen=false
  for(let i=1;i<=current.n;i++){
    if(JSON.parse(read(path.join(heads,slot(i)))).version===version)seen=true
  }
  need(seen,'unknown_version')
  const manifest=JSON.parse(read(path.join(directory(root,['versions']),selected+'.json')))
  need(key(manifest)===selected&&same(address(manifest),scope)&&
    (manifest.schema===1&&!Object.hasOwn(manifest,'engineering')||
      manifest.schema===2&&typeof manifest.engineering?.id==='string'),'wrong_manifest')
  checkedFiles(manifest.files)
  return {heads,current,selected,manifest}
}
// A trusted host binds the selected paths and version to the existing inventory
// check. No path or repo name in a portable document can authorize a destination.
export function bundlePreview(env,args,action='publish'){
  const {source,destination,request,reuseRoot,once,version}=args
  const scope=address(request)
  need(['publish','restore','export'].includes(action),'invalid_action')
  if(action==='restore'){
    need(once===undefined,'restore_uses_original_location')
    const primary=bundleLocation(env,scope.mode,undefined,null)
    // An authorized restore can read an earlier primary without changing
    // the active configuration or draining an old queue into a new store.
    const store=args.originalStore===undefined?primary.store:directory(args.originalStore,[])
    const {selected,manifest}=selectedVersion(store,scope,version)
    const place=manifest.engineering??null
    const setting={...bundleLocation(env,scope.mode,undefined,place?.id??null),store}
    need(same(place,publicLocation(setting.location,place?.commit)),'location_changed')
    return {scope,store,destination,reuseRoot:reuseRoot??null,version,selection:{...setting,selected,place}}
  }
  const selected=projectMaterials(request)
  const setting=bundleLocation(env,scope.mode,once,selected.files.some(engineering)?undefined:null)
  const place=publicLocation(setting.location,args.commit)
  const reuse=action==='export'||setting.location||once!==undefined?null:reuseRoot??null
  return {...(action==='export'?{action}:{}),request:structuredClone(request),source,store:setting.store,reuseRoot:reuse,
    selection:{...setting,once:once??null,place}}
}
// Each operation owns references, never a copy of the user's data. A
// confirmed operation releases only its own references at the next export.
function progressIndex(meta,resolve){
  const jobs=new Map(),seen=new Set()
  for(const {id,state} of meta.operations){
    need(ident(id)&&!jobs.has(id)&&['confirmed','pending','unknown'].includes(state),'invalid_operation')
    jobs.set(id,{id,state,next:state==='unknown'?'inspect':state==='pending'?'resume_after_review':'none',files:[]})
  }
  for(const ref of meta.resume??[]){
    need(!seen.has(ref.path)&&Array.isArray(ref.operations)&&ref.operations.length&&
      new Set(ref.operations).size===ref.operations.length,'unknown_progress')
    seen.add(ref.path)
    const record=resolve(filename(ref.path))
    need(record&&valid(record.hash)&&bytes(record.size),'missing_resume_material')
    for(const op of ref.operations){
      const job=jobs.get(op)
      need(job&&job.state!=='confirmed','unknown_progress')
      job.files.push({path:ref.path,hash:record.hash,size:record.size,brief:record.brief===true})
    }
  }
  return [...jobs.values()].filter(x=>x.state!=='confirmed')
}
export function resumeProgress(pair){
  const jobs=structuredClone(pair.jobs??[])
  need(same(pair.pending,jobs.map(j=>j.id)),'missing_resume_material')
  for(const j of jobs){
    for(const f of j.files){
      const file=f.brief&&pair.digest?fileAt(pair.output,'guide.md'):fileAt(pair.project||pair.output,f.path)
      const actual=chunks(file)
      need(actual.hash===f.hash&&actual.size===f.size,'progress_changed')
      f.file=file
    }
  }
  return {version:pair.version,jobs,writePermission:false}
}
// Distinct missing blocks determine transfer size. Staging space is local
// and cannot be paid for by free space on a different provider.
export function projectFootprint(manifest,{stored=[],received=[],archiveBytes}={}){
  const present=new Set(stored),local=new Set(received)
  need([...present,...local].every(valid),'invalid_inventory')
  const blocks=new Map()
  let unpack=0,content=0
  for(const file of manifest.files){
    need(bytes(file.size)&&file.parts.every(p=>valid(p.hash)&&bytes(p.size))&&
      file.parts.reduce((s,p)=>s+p.size,0)===file.size,'invalid_size')
    unpack+=file.size
    if(file.role!=='brief')content+=file.size
    if(file.external)continue
    for(const p of file.parts){
      need(!blocks.has(p.hash)||blocks.get(p.hash)===p.size,'invalid_size')
      blocks.set(p.hash,p.size)
    }
  }
  const missing=set=>[...blocks].reduce((s,[k,n])=>s+(set.has(k)?0:n),0)
  const send=missing(present),receive=missing(local)
  const estimate=content?Math.max(content,archiveBytes??content)+
    Math.max(content+2048*manifest.files.length+10240,archiveBytes??content):0
  need([unpack,send,receive,estimate].every(bytes),'invalid_size')
  return {send,receive,unpack,temporaryEstimate:estimate}
}
export function stagingPreview(env,host={}){
  const cache=localCache(env,{client:host.client,clientCacheDir:host.clientCacheDir,exclude:host.exclude??[]})
  const candidates=[]
  if(stat(cache)?.isDirectory())for(const entry of fs.readdirSync(cache,{withFileTypes:true})){
    if(!entry.isDirectory()||!/^sld-pair-[a-zA-Z0-9]{6}$/.test(entry.name))continue
    const dir=path.join(cache,entry.name)
    try{
      const marker=JSON.parse(read(path.join(dir,'stage.json')))
      if(marker.format!==1||marker.id!==entry.name||!valid(marker.inventory)||
         !Number.isSafeInteger(marker.pid)||marker.pid<=0)continue
      try{process.kill(marker.pid,0);continue}catch(e){if(e.code!=='ESRCH')continue}
      const names=fs.readdirSync(dir)
      if(names.some(x=>!['project','verify','project.zip','input.tar','stage.json'].includes(x)))continue
      candidates.push({id:entry.name,inventory:marker.inventory,files:names.filter(x=>x!=='stage.json')})
    }catch{ /* Unrecognized data never becomes a cleanup candidate. */ }
  }
  return {candidates,previewOnly:true,writePermission:false}
}
function configured(env,args,host,action){
  const input=structuredClone({...args,env:undefined})
  const preview=bundlePreview(env,input,action)
  const publish=action==='publish'
  const expected={...preview,authorized:true,...(publish?{complete:true,sensitiveChecked:true}:{})}
  const {selection,store,reuseRoot}=preview
  const checked=()=>!host?.readOnly&&same(host?.snapshot?.(),expected)&&same(bundlePreview(env,input,action),preview)
  need(checked(),'target_unconfirmed')
  const scoped={...input,store,reuseRoot}
  const binding={selection,checked}
  return publish?publishInternal(scoped,host,binding):restoreInternal(scoped,host,binding)
}
export const publishConfigured=(env,input,host)=>configured(env,input,host,'publish')
export function restoreConfigured(env,input,host){
  try{return configured(env,input,host,'restore')}
  catch(e){return unavailable(e,host)}
}
function unavailable(e,host){
  const waiting=(['no_verified_head','unknown_version','missing_file','folder_missing','gap_in_history'].includes(e.message)||e.code==='ENOENT')&&
    host?.transferState?.()==='in_transit'
  return waiting?summary('syncing',{message:'同步中'}):summary('needs_review',{reason:e.code||e.message})
}

function verifyFile(f,{blocks,remote},reuseRoot,fd){
  const hash=createHash('sha256')
  let size=0
  const accept=(part,raw)=>{
    need(valid(part.hash)&&part.size===raw.length&&sha(raw)===part.hash,'corrupt_block')
    hash.update(raw)
    size+=raw.length
    if(fd!==undefined)fs.writeFileSync(fd,raw)
  }
  if(remote){
    const data=remote(f)
    for(const p of f.parts)accept(p,data.subarray(size,size+p.size))
  }else if(f.external){
    need(reuseRoot,'missing_workspace')
    const current=chunks(fileAt(reuseRoot,f.path),accept)
    need(same(current.parts,f.parts),'workspace_changed')
  }else for(const part of f.parts){
    need(valid(part.hash),'invalid_block')
    accept(part,read(path.join(blocks,part.hash)))
  }
  need(hash.digest('hex')===f.hash&&size===f.size,'wrong_content')
}
export const publishBundle=(args,host)=>publishInternal(args,host)
function publishInternal({source,store,reuseRoot,request},host,binding){
  const input=structuredClone(request)
  const scope=address(input)
  const checked=binding?.checked??(()=>same(host?.snapshot?.(),{request:input,source,store,reuseRoot:reuseRoot??null,
    authorized:true,complete:true,sensitiveChecked:true}))
  need(checked(),'inventory_unconfirmed')
  const draft=inventory(source,input,reuseRoot)
  const {location:target,place,local}=binding?.selection??{}
  const manifest=place?{...draft.manifest,schema:2,engineering:place}:draft.manifest
  const version=key(manifest)
  if(local)fs.mkdirSync(store,{recursive:true,mode:0o700})
  const root=location(store,scope,true)
  const blocks=directory(root,['blocks'],true),versions=directory(root,['versions'],true),heads=directory(root,['heads'],true)
  const prior=head(heads)
  need(prior.version===input.base||prior.version===version,'base_changed')
  const route=routed(target,scope,blocks,true,place?.commit,host,checked)
  let total=0,sent=0,reused=0
  const data=Buffer.from(JSON.stringify(manifest))
  const required=new Map()
  for(const f of manifest.files){
    const pathFor=route(f).blocks
    if(!pathFor||f.external)continue
    if(!required.has(pathFor))required.set(pathFor,new Map())
    for(const p of f.parts)if(!stat(path.join(pathFor,p.hash)))required.get(pathFor).set(p.hash,p.size)
  }
  if(!required.has(blocks))required.set(blocks,new Map())
  for(const [dir,parts] of required){
    const add=dir===blocks&&prior.version!==version?data.length+Buffer.byteLength(JSON.stringify({
      version,previous:input.base,digest:key([prior.n+1,input.base,version])})):0
    const needed=[...parts.values()].reduce((a,b)=>a+b,add)
    const where=dir===blocks?'primary':'secondary'
    const free=host.availableBytes?.(where)
    if(bytes(free)&&free<needed)return summary('insufficient_space',{where,needed})
  }
  for(const f of manifest.files){
    total+=f.size
    const destRoot=route(f)
    if(destRoot.remote){verifyFile(f,destRoot,reuseRoot);reused+=f.size;continue}
    if(f.external){reused+=f.size;continue}
    const observed=chunks(fileAt(source,f.path),(part,raw)=>{
      const dest=path.join(destRoot.blocks,part.hash)
      if(inspect(dest,part.hash)){reused+=part.size;return}
      need(f.parts.some(x=>same(x,part))&&checked(),'transfer_changed')
      put(dest,raw)
      sent+=raw.length
      host.progress?.({sent,version})
    })
    need(observed.hash===f.hash,'source_changed')
  }
  need(checked()&&same(inventory(source,input,reuseRoot),draft),'source_changed')
  for(const f of manifest.files)if(!route(f).remote)verifyFile(f,route(f),reuseRoot)
  need(checked(),'authority_changed')
  put(path.join(versions,version+'.json'),data)
  need(checked(),'authority_changed')
  const current=head(heads)
  if(current.version!==version){
    need(same(current,prior),'concurrent_change')
    const n=current.n+1
    put(path.join(heads,slot(n)),Buffer.from(JSON.stringify({version,previous:input.base,digest:key([n,input.base,version])})))
  }
  need(head(heads).version===version,'pointer_changed')
  return summary('published',{omitted:input.files.length-manifest.files.length,filesTarget:target?'secondary':'primary',version,total,sent,reused,manifestBytes:data.length,remoteVerified:false})
}

export const restoreBundle=(args,host)=>restoreInternal(args,host)
function restoreInternal({store,request,destination,reuseRoot,version,installed=[],availableBytes},host,binding){
  const scope=address(request)
  need(valid(version),'explicit_version_required')
  const approved=binding?.checked??(()=>same(host?.snapshot?.(),{scope,store,destination,reuseRoot:reuseRoot??null,version,authorized:true}))
  need(approved(),'restore_unconfirmed')
  let staging
  try{
    const root=location(store,scope)
    const {heads,current,selected,manifest}=selectedVersion(store,scope,version)
    const pinned=scope.kind==='archive'
    const {location:target,place}=binding?.selection??{}
    need(same(place??null,manifest.engineering??null)&&(!place||binding.selection.selected===selected),'location_required')
    const route=routed(target,scope,directory(root,['blocks']),false,place?.commit,host,approved)
    const pending=manifest.operations.filter(x=>x.state!=='confirmed').map(x=>x.id)
    const needs=manifest.dependencies.filter(x=>!installed.includes(x))
    const unpack=manifest.files.reduce((n,x)=>n+x.size,0)
    const receive=new Map()
    for(const f of manifest.files){
      need(!(pinned||place)||!f.external,'archive_not_pinned')
      for(const p of f.parts)if(!f.external)receive.set(p.hash,p.size)
      if(!route(f).remote)verifyFile(f,route(f),reuseRoot)
    }
    const sizes={unpack,blockBytes:[...receive.values()].reduce((n,x)=>n+x,0)}
    if(bytes(availableBytes)&&availableBytes<unpack)return summary('insufficient_space',sizes)
    need(approved(),'restore_unconfirmed')
    const dir=directory(destination,[])
    staging=fs.mkdtempSync(path.join(dir,'.staging-'))
    for(const f of manifest.files){
      const file=fileAt(staging,f.path,true)
      const fd=fs.openSync(file,'wx',0o600)
      try{verifyFile(f,route(f),reuseRoot,fd);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
      need(chunks(file).hash===f.hash,'failed_readback')
    }
    need(approved()&&(pinned||same(head(heads),current)),'head_changed')
    const jobs=progressIndex(manifest,name=>manifest.files.find(f=>f.path===name))
    const output=path.join(dir,'recovered-'+randomUUID())
    fs.renameSync(staging,output)
    staging=null
    return summary(pending.length||needs.length?'inspect':'restored',{output,version:selected,pending,needs,jobs,resume:manifest.resume??[],...sizes})
  }catch(e){
    return unavailable(e,host)
  }finally{if(staging)fs.rmSync(staging,{recursive:true,force:true})}
}
export async function waitForBundle(input,host,signal){
  for(;;){
    if(signal?.aborted)return summary('cancelled')
    const result=input.env?restoreConfigured(input.env,input,host):restoreBundle(input,host)
    if(result.status!=='syncing'||typeof host.nextEvent!=='function')return result
    const wake=await host.nextEvent({signal})
    if(!wake)return result
  }
}

// A user-facing portable copy. The incremental store is a separate workflow.
// Place the archive first and the readable brief last. A failed run may never
// replace a previous pair. The signed-off inventory, never a glob, defines it.
function archiveTool(args,cwd,input){
  const r=spawnSync('/usr/bin/bsdtar',args,{cwd,input,
    env:{COPYFILE_DISABLE:'1',TZ:'UTC',LC_ALL:'en_US.UTF-8'},stdio:['pipe','ignore','pipe']})
  need(!r.error&&r.status===0,'archive_tool_failed')
}
function copyOnce(from,to,digest){
  const temp=path.join(path.dirname(to),'.tmp-'+randomUUID())
  try{
    if(!stat(to)){
      fs.copyFileSync(from,temp,fs.constants.COPYFILE_EXCL)
      need(chunks(temp).hash===digest,'archive_copy_failed')
      try{publishOnce(temp,to)}catch(e){if(e.code!=='EEXIST')throw e}
    }
    need(chunks(to).hash===digest,'different_archive')
  }finally{if(stat(temp))fs.unlinkSync(temp)}
}
export function exportProjectPair(env,args,host){
  const input=structuredClone(args)
  const preview=bundlePreview(env,input,'export')
  const {request,source,selection,store}=preview
  const approved=()=>!host?.readOnly&&same(host?.snapshot?.(),{...preview,authorized:true,complete:true,sensitiveChecked:true})&&
    same(bundlePreview(env,input,'export'),preview)
  need(approved(),'export_unconfirmed')
  const draft=inventory(source,request,null)
  const {manifest}=draft
  const brief=manifest.files.find(f=>f.role==='brief')
  const content=manifest.files.filter(f=>f!==brief)
  const remote=selection.location?.type==='github'
  // A secondary location is only approved for engineering files.
  need(!selection.location||content.every(engineering),'fold_text_into_brief_before_export')
  const place=selection.place
  const scope=key(address(request))
  const cache=localCache(env,{client:host?.client,clientCacheDir:host?.clientCacheDir,
    exclude:[source,store,selection.location?.path]})
  const footprint=projectFootprint(manifest)
  const space=fs.statfsSync?.(cache)
  const limit=host.temporaryBytes?.()??(space&&space.bavail*space.bsize)
  if(!remote&&bytes(limit)&&footprint.temporaryEstimate>limit)
    return summary('insufficient_space',{where:'temporary',needed:footprint.temporaryEstimate})
  const base=fs.mkdtempSync(path.join(cache,'sld-pair-'))
  try{
    fs.writeFileSync(path.join(base,'stage.json'),JSON.stringify({format:1,id:path.basename(base),
      pid:process.pid,inventory:key(manifest)}),{flag:'wx',mode:0o600})
    const raw=read(fileAt(source,brief.path))
    need(sha(raw)===brief.hash&&!raw.includes(0),'invalid_brief')
    new TextDecoder('utf-8',{fatal:true}).decode(raw)
    let zip=null,info=null
    if(remote){
      const fetch=gitFiles(selection.location,place.commit,host,approved)
      for(const f of content)fetch(f)
    }else if(content.length){
      const staged=directory(base,['project'],true)
      for(const f of content){
        need(approved(),'authority_changed')
        const target=fileAt(staged,f.path,true)
        fs.copyFileSync(fileAt(source,f.path),target,fs.constants.COPYFILE_EXCL)
        need(chunks(target).hash===f.hash,'source_changed')
        fs.utimesSync(target,946684800,946684800)
      }
      zip=path.join(base,'project.zip')
      // Strip volatile birth/change timestamps before writing ZIP. Re-export
      // of an unchanged version must not conflict with itself. Never recurse.
      const normalized=path.join(base,'input.tar')
      archiveTool(['-c','--format','gnutar','--no-recursion','--no-mac-metadata','--no-xattrs','--no-fflags','--no-acls',
        '-f',normalized,'--null','-T','-'],staged,Buffer.from(content.map(f=>'./'+f.path+'\0').join('')))
      fs.rmSync(staged,{recursive:true})
      archiveTool(['-c','--format','zip','-f',zip,'@'+normalized],base)
      fs.unlinkSync(normalized)
      const verify=directory(base,['verify'],true)
      archiveTool(['-xf',zip,'-C',verify],base)
      for(const f of content)need(chunks(fileAt(verify,f.path)).hash===f.hash,'archive_readback_failed')
      info=chunks(zip)
    }
    // The portable index binds the original brief, ZIP, declared reading list
    // and opaque project scope without exposing the local account or paths.
    const data={scope,identity:key([manifest.account,manifest.mode,manifest.project]),checkpoint:manifest.checkpoint??null,label:manifest.project,mode:manifest.mode,kind:manifest.kind,
      manifest:key(manifest),brief:brief.hash,bytes:content.reduce((n,f)=>n+f.size,0),
      required:content.filter(f=>f.role==='requirement').map(f=>f.path),
      location:place,project:remote?selection.location.binding.repository:zip?'project.zip':null,
      sha256:info?.hash??null,files:content.length,operations:manifest.operations,
      resume:manifest.resume??[],briefName:brief.path,dependencies:manifest.dependencies}
    const version=key({format:'pair-v2',data})
    const meta={version,...data}
    const parts=['SLD','delivery',scope,version]
    const footer=Buffer.from('\n\n<!-- SLD-pair-v2 '+JSON.stringify(meta).replaceAll('--', '\\u002d\\u002d')+' -->\n')
    const where=selection.location?'secondary':'primary'
    const required={primary:raw.length+footer.length,secondary:0}
    required[where]+=info?.size??0
    for(const k of Object.keys(required)){
      const free=required[k]&&host.availableBytes?.(k)
      if(bytes(free)&&free<required[k])return summary('insufficient_space',{where:k,needed:required[k]})
    }
    need(approved()&&same(inventory(source,request,null),draft),'source_changed')
    if(selection.local)fs.mkdirSync(store,{recursive:true,mode:0o700})
    let project=null
    if(zip){
      const target=selection.location?.path??store
      project=path.join(directory(target,parts,true),'project.zip')
      copyOnce(zip,project,info.hash)
    }
    need(approved()&&same(inventory(source,request,null),draft),'authority_changed')
    const guide=path.join(directory(store,parts,true),'guide.md')
    put(guide,Buffer.concat([raw,footer]))
    return summary('published',{version,guide,project,filesTarget:where,remoteVerified:false,
      footprint:{...footprint,portableBytes:required.primary+required.secondary},
      included:content.length,omitted:request.files.length-manifest.files.length})
  }finally{fs.rmSync(base,{recursive:true,force:true})}
}

// Listing is read-only. Probe the working directory and the exact two-level
// layout written by exportProjectPair. Never walk arbitrary user subtrees.
const marker=Buffer.from('\n\n<!-- SLD-pair-v')
const endMarker=Buffer.from(' -->\n')
function portableBrief(dir,group,expected,full=false){
  const file=path.join(dir,'guide.md'),st=stat(file)
  if(!st)return null
  need(st.isFile(),'unsafe_guide')
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try{
    const readAt=(pos,size)=>{
      const buf=Buffer.alloc(size)
      need(fs.readSync(fd,buf,0,size,pos)===size,'brief_changed')
      return buf
    }
    // Headers for older exports lack the name. Read only a title and the
    // trailing index while listing, even with a long handoff.
    let n=Math.min(st.size,8192),tail=readAt(st.size-n,n)
    if(!tail.subarray(-endMarker.length).equals(endMarker)){
      need(!tail.includes(marker)&&!expected,'invalid_brief')
      return null
    }
    while(!tail.includes(marker)&&n<st.size&&n<4*1024*1024){
      n=Math.min(n*2,st.size)
      tail=readAt(st.size-n,n)
    }
    const i=tail.lastIndexOf(marker)
    if(i<0){need(!expected,'invalid_brief');return null}
    const size=st.size-n+i
    const raw=readAt(0,full?size:Math.min(size,1024))
    const tag=tail.subarray(i+marker.length,-endMarker.length).toString('utf8')
    need(/^[12] \{/.test(tag)&&size,'invalid_brief')
    const meta=JSON.parse(tag.slice(2))
    const {version,...data}=meta
    need(valid(version)&&(!expected||expected===version)&&bytes(data.files)&&
      Array.isArray(data.resume)&&Array.isArray(data.dependencies)&&data.dependencies.every(ident)&&
      Array.isArray(data.operations)&&data.operations.every(o=>ident(o.id)&&['pending','unknown','confirmed'].includes(o.state)),
      'invalid_index')
    const old=tag[0]==='1'
    if(!old){
      need(key({format:'pair-v2',data})===version&&valid(data.scope)&&valid(data.manifest)&&
        (data.identity===undefined||valid(data.identity))&&
        (data.checkpoint==null||valid(data.checkpoint))&&valid(data.brief)&&ident(data.label)&&(!group||data.scope===group)&&bytes(data.bytes)&&
        ['general','design','prd'].includes(data.mode)&&['handoff','archive'].includes(data.kind)&&
        Array.isArray(data.required)&&data.required.every(p=>filename(p)),'wrong_version')
      if(full)need(sha(raw)===data.brief,'wrong_brief')
    }
    if(data.location)need(['folder','github'].includes(data.location.type)&&ident(data.location.id),'invalid_location')
    if(data.location?.type!=='github'){
      need(data.files?data.project==='project.zip'&&valid(data.sha256):data.project===null&&data.sha256===null,'invalid_index')
    }
    if(full){
      need(!raw.includes(0)&&new TextDecoder('utf8',{fatal:true}).decode(raw).trim(),'invalid_brief')
      need(stat(file)?.ino===st.ino&&fs.fstatSync(fd).mtimeMs===st.mtimeMs,'brief_changed')
    }
    const title=raw.toString('utf8').split(/\r?\n/).find(s=>s.trim())?.replace(/^#+\s*/,'')
    const label=old?(title||'交接文档').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,' ').slice(0,90):data.label
    return {dir,version,group:old?group||version:data.scope,label,old,meta,...(full?{raw}:{})}
  }finally{fs.closeSync(fd)}
}
function slots(dir){
  if(!stat(dir)?.isDirectory())return []
  return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()&&valid(e.name)).map(e=>e.name).sort()
}
export function portableMenu(env,cwd,mode,host,selectedRoots){
  const rows=[],warnings=[],visited=new Set()
  function probe(dir,group,version){
    if(visited.has(dir))return
    visited.add(dir)
    try{
      const row=portableBrief(dir,group,version)
      if(row&&(!mode||row.old||row.meta.mode===mode))rows.push(row)
      if(!row&&!stat(path.join(dir,'guide.md'))&&stat(path.join(dir,'project.zip'))?.isFile())
        warnings.push(host?.transferState?.()==='in_transit'?'同步中':'发现 project.zip，缺少 guide.md，请核对交接文件。')
    }catch{warnings.push('交接文档或版本信息异常，请核对 guide.md。')}
  }
  const roots=new Set(selectedRoots)
  // Some clients supply a prospective workspace before creating it.
  if(!selectedRoots)try{roots.add(fs.realpathSync(cwd))}catch(e){
    if(e.code!=='ENOENT')warnings.push('当前工作目录暂不可读。')
  }
  if(!selectedRoots)try{for(const dir of deliveryRoots(env,mode))roots.add(dir)}catch{warnings.push('请核对交接位置设置。')}
  for(const root of roots){
    try{
      if(!stat(root)?.isDirectory()||fs.realpathSync(root)!==root)continue
      const group=path.basename(path.dirname(root)),version=path.basename(root)
      if(['delivery','SLD-delivery'].includes(path.basename(path.dirname(path.dirname(root))))&&valid(group)&&valid(version))
        probe(root,group,version)
      else probe(root)
      // Legacy siblings are read-only. Never create them while discovering a project.
      for(const parts of [['SLD','delivery'],['SLD-delivery']]){
        if(!stat(path.join(root,...parts)))continue
        const base=directory(root,parts)
        for(const group of slots(base)){
          const scope=path.join(base,group)
          for(const v of slots(scope))probe(path.join(scope,v),group,v)
        }
      }
    }catch{warnings.push('一个交接目录暂不可读。')}
  }
  return {rows,warnings:[...new Set(warnings)],text:renderPairs(rows,warnings)}
}
export function renderPairs(rows,warnings=[]){
  const projects=new Map()
  for(const row of rows){
    const identity=row.meta.identity??row.group
    if(!projects.has(identity))projects.set(identity,new Map())
    projects.get(identity).set(row.version,row)
  }
  const lines=[]
  for(const versions of projects.values()){
    const entries=[...versions.values()]
    lines.push('交接包 · '+entries[0].label)
    for(const {version,meta} of entries)lines.push('  '+(meta.kind==='archive'?'归档':meta.files?'工程':'纯文字')+' · resume pair '+version)
  }
  return [...lines,...new Set(warnings)].join('\n')
}

// Use the system's isolated ZIP reader, never the project's interpreter,
// modules or executable scripts. The helper emits only numbered regular files.
function unpackProject(zip,meta,output,host){
  need(stat(zip)?.isFile(),stat(zip)?'unsafe_file':'missing_file')
  const fd=fs.openSync(zip,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  const scratch=fs.mkdtempSync(path.join(output,'.incoming-'))
  const unpack=options=>{
    const tool=fileURLToPath(new URL('./pair-zip.py',import.meta.url))
    const result=spawnSync('/usr/bin/python3',['-I','-S',tool],{
      input:JSON.stringify(options),cwd:scratch,env:{PATH:'/usr/bin:/bin',LC_ALL:'en_US.UTF-8'},
      stdio:['pipe','pipe','pipe',fd],maxBuffer:32*1024*1024,timeout:300000})
    need(result.error?.code!=='ENOENT','zip_reader_missing')
    need(!result.error&&result.status===0,'invalid_archive')
    return JSON.parse(result.stdout)
  }
  try{
    const before=fs.fstatSync(fd)
    const check=()=>{
      const now=stat(zip)
      need(now?.ino===before.ino&&now.dev===before.dev&&now.size===before.size&&now.mtimeMs===before.mtimeMs&&
        chunks(zip).hash===meta.sha256,'wrong_archive')
    }
    check()
    const options={files:meta.files,bytes:meta.bytes}
    const index=unpack(options)
    const files=index.map(([name,size])=>({path:filename(name),size,role:'project'}))
    // Reuse the exporter's path, duplicate and parent/child collision rules.
    need(files.length===meta.files&&files.length>0&&files.every(f=>bytes(f.size)),'invalid_archive')
    checkPaths(files)
    const size=files.reduce((n,f)=>n+f.size,0)
    const disk=fs.statfsSync?.(scratch)
    const limit=host?.availableBytes?.('restore')
    need(bytes(size)&&(!disk||size<=disk.bavail*disk.bsize)&&(!bytes(limit)||size<=limit),'insufficient_space')
    const hashes=unpack({...options,index})
    check()
    const project=directory(output,['project'],true)
    for(const [i,f] of files.entries()){
      const target=fileAt(project,f.path,true)
      const source=path.join(scratch,String(i))
      try{fs.linkSync(source,target)}catch(e){
        if(!['EPERM','ENOTSUP','EOPNOTSUPP','EXDEV'].includes(e.code))throw e
        fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL)
      }
      const actual=chunks(target)
      need(actual.size===f.size&&actual.hash===hashes[i],'failed_readback')
    }
    return project
  }finally{
    fs.closeSync(fd)
    fs.rmSync(scratch,{recursive:true,force:true})
  }
}
function projectZip(env,row){
  const {meta,dir,group,version}=row
  if(!meta.location)return path.join(dir,'project.zip')
  need(meta.location.type==='folder','repository_required')
  let cfg
  try{cfg=bundleLocation(env,meta.mode||'general',undefined,meta.location.id).location}
  catch{throw Error('location_required')}
  need(cfg?.type==='folder','location_required')
  const parts=['SLD','delivery',group,version]
  if(!stat(path.join(cfg.path,...parts)))parts.splice(0,2,'SLD-delivery')
  return path.join(directory(cfg.path,parts),'project.zip')
}
export function restorePair(env,cwd,version,host,menu,prior){
  need(valid(version)&&!host?.readOnly,'无法还原，请核对版本和当前工作目录的权限。')
  const choices=menu.rows.filter(r=>r.version===version)
  need(choices.length,'未找到此交接版本，请核对当前目录或已设置的交接位置。')
  let output
  try{
    const [row,...others]=choices.map(r=>portableBrief(r.dir,r.group,version,true))
    need(row&&others.every(other=>other&&same(row.meta,other.meta)&&same(row.raw,other.raw)),'duplicate_version')
    const {meta,raw,old}=row
    need(meta.location?.type!=='github','repository_required')
    const zip=meta.files?projectZip(env,row):null
    if(zip)need(stat(zip),'missing_file')
    const parent=directory(fs.realpathSync(host?.restoreRoot||cwd),[])
    if(prior){
      need(prior.version===version&&prior.digest===sha(raw)&&prior.archive===meta.sha256&&
        path.dirname(prior.output)===parent&&stat(prior.output)?.isDirectory()&&
        (!prior.project||stat(prior.project)?.isDirectory()),'prior_changed')
      pairText(prior)
      resumeProgress(prior)
      if(zip)need(chunks(zip).hash===meta.sha256,'wrong_archive')
      return prior
    }
    output=fs.mkdtempSync(path.join(parent,'recovered-'+version.slice(0,10)+'-'))
    const project=zip?unpackProject(zip,meta,output,host):null
    const body=path.join(output,'guide.md')
    fs.writeFileSync(body,raw,{flag:'wx',mode:0o600})
    const digest=sha(raw)
    need(chunks(body).hash===digest,'failed_readback')
    const jobs=progressIndex(meta,name=>{
      if(name===(meta.briefName??'guide.md'))return {hash:digest,size:raw.length,brief:true}
      return project&&chunks(fileAt(project,name))
    })
    const fresh=portableBrief(row.dir,row.group,version,true)
    need(fresh&&same(fresh.meta,meta)&&same(fresh.raw,raw),'brief_changed')
    const required=old?[]:meta.required
    need(!required.length||project&&new Set(required).size===required.length,'invalid_requirements')
    const references=required.map(name=>sealFiles(project,{files:[
      {path:name,role:'requirement',purpose:'交接必读原文'}
    ]}).files[0])
    const saved={output,project,digest,version,jobs,mode:meta.mode,checkpoint:meta.checkpoint??null,archive:meta.sha256,old,references,
      dependencies:meta.dependencies,pending:meta.operations.filter(x=>x.state!=='confirmed').map(x=>x.id)}
    output=null
    return saved
  }catch(e){
    if(['missing_file','folder_missing'].includes(e.message)&&host?.transferState?.()==='in_transit')return {syncing:true}
    const reason={
      missing_file:'所选版本缺少 project.zip，请核对同步或原文件。',
      folder_missing:'工程位置缺少该版本，请核对同步或原文件。',
      location_required:'请先核对并绑定原工程位置。',
      repository_required:'工程在独立私库，请先核对原仓库和固定版本。',
      insufficient_space:'本机可用空间不足。',zip_reader_missing:'当前系统缺少可用的 Python 3 ZIP 读取器。',
      missing_resume_material:'中断任务所需的文件不全，请核对进度材料。',
      progress_changed:'任务进度文件已被修改，请先核实当前进度。',
      prior_changed:'已还原的目录或版本发生变化。请先核对原工作副本。',
      wrong_archive:'project.zip 与交接文档的校验值不符。',wrong_brief:'交接正文已变化。'
    }[e.message]
    throw Error(reason||'交接版本、材料或工程路径无法核实，未覆盖已有文件。')
  }finally{if(output)fs.rmSync(output,{recursive:true,force:true})}
}
export function pairText(pair){
  const body=read(fileAt(pair.output,'guide.md'))
  need(sha(body)===pair.digest,'交接正文已变化，请重新核对原版本。')
  return body.toString('utf8')
}
