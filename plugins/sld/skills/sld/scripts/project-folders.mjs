// Shared file stores. A title is for humans only. All placement decisions use
// the exact workflow/task and a verified layout or project journal.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {registry,workflows,slot,digest,cmp} from './registry.mjs'

const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const need=(ok,msg='项目目录异常，请核对同步状态。')=>{if(!ok)throw Error(msg)}
const uid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
const hash=b=>createHash('sha256').update(b).digest('hex')
const bytes=p=>{
  const st=stat(p)
  need(st?.isFile()&&st.size<=1024*1024&&fs.realpathSync(p).normalize('NFC')===p.normalize('NFC'),'断点文件类型、位置或大小异常。')
  return fs.readFileSync(p)
}
const read=p=>JSON.parse(bytes(p))
const names=p=>fs.readdirSync(p).filter(n=>!n.startsWith('.')).sort()
const label=s=>typeof s==='string'&&s.trim()&&s.length<=256&&!/[\p{Cc}\p{Cf}\p{Zp}\p{Zl}]/u.test(s)
const base=store=>path.join(store,'SLD')
const lock=store=>path.join(base(store),'.project-folders.busy')
function directory(p,create=false){
  if(create&&!stat(p))try{fs.mkdirSync(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
  need(stat(p)?.isDirectory()&&fs.realpathSync(p).normalize('NFC')===p.normalize('NFC'))
  return p
}
function stem(name,id){
  const part=name.normalize('NFC').replace(/[<>:"/\\|?*]/g,' ').replace(/\s+/g,' ').trim()
  let leaf=[...part].slice(0,24).join('').replace(/[. ]+$/,'')||'项目'
  if(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(leaf))leaf='_'+leaf
  return leaf+' ['+id.slice(0,6)+id.slice(-6)+']'
}
export function treeRoot(cfg,create=false){
  if(!cfg.path)return
  const parent=base(cfg.path)
  if(!create&&!stat(parent))return
  directory(cfg.path)
  directory(parent,create)
  need(!stat(lock(cfg.path)),'项目文件正在整理，请稍后刷新。')
  const root=path.join(parent,'项目')
  if(!create&&!stat(root))return
  const init=!stat(root)
  directory(root,create)
  const layout=path.join(root,'layout.json')
  if(create&&init)try{fs.writeFileSync(layout,'{"schema":1}',{mode:0o600,flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}
  need(read(layout).schema===1,'项目布局待核对。')
  return root
}
function projects(root){
  const all=new Map()
  if(root)for(const leaf of names(root)){
    if(leaf==='layout.json')continue
    const dir=directory(path.join(root,leaf))
    const file=path.join(dir,'project.json'),p=read(file)
    need(p.schema===1&&uid(p.projectId)&&label(p.name)&&!all.has(p.projectId),'项目编号或名称异常。')
    all.set(p.projectId,{dir,file,p})
  }
  return all
}
function entries(all,m){
  const rows=[],tasks=new Set()
  for(const {dir,p} of all.values()){
    const scope=path.join(dir,m)
    if(!stat(scope))continue
    directory(scope)
    for(const task of names(scope)){
      need(uid(task)&&!tasks.has(task),'子断点重复或目录异常。')
      tasks.add(task)
      rows.push({folder:directory(path.join(scope,task)),task,projectId:p.projectId,name:p.name,unbound:p.unbound===true})
    }
  }
  return rows
}
export const treeEntries=(root,mode)=>entries(projects(root),mode)
export function outputFolder(cfg,mode,r,create){
  const root=treeRoot(cfg,create),all=projects(root)
  const row=entries(all,mode).find(x=>x.task===r.task)
  need(uid(r.task)&&workflows.includes(mode),'断点归属异常。')
  const db=registry(cfg.path),id=db.tasks.get(slot({...r,mode}))||row?.projectId||r.task
  if(row){
    need(row.projectId===id,'项目归属与文件夹不一致，暂停同步。')
    return row.folder
  }
  const name=db.projects.get(id)?.name||all.get(id)?.p.name||
    r.product.split(/[｜\n]/)[0].replace(/[\p{Cc}\p{Cf}\p{Zp}\p{Zl}]/gu,' ').trim().slice(0,100).trim()||mode
  const dir=all.get(id)?.dir||path.join(root||path.join(base(cfg.path),'项目'),stem(name,id))
  const dest=path.join(dir,mode,r.task)
  if(create){
    directory(dir,true)
    const file=path.join(dir,'project.json')
    if(!stat(file))fs.writeFileSync(file,JSON.stringify({schema:1,projectId:id,name}),{flag:'wx',mode:0o600})
    need(read(file).projectId===id,'项目编号冲突。')
    directory(path.join(dir,mode),true)
    directory(dest,true)
  }
  return dest
}

// A read-only plan lists ONLY the selected task lineages. Validate all their
// versions, including inactive ancestors and both sides of a fork. A changed
// markdown companion invalidates approval even when the JSON still matches.
export function planFolders(store,groups,validate){
  const root=treeRoot({path:store}),all=projects(root),selected=new Map(),dirs=[],files=[],old=new Map()
  const targetRoot=path.join(base(store),'项目')
  for(const {id,name,tasks,unbound} of groups){
    need(uid(id)&&label(name)&&tasks.length&&!dirs.some(d=>d.id===id))
    const prior=all.get(id),dest=path.join(targetRoot,stem(name,id))
    const dir=prior?.dir||dest
    if(prior&&dest!==dir){
      need(names(dir).every(n=>n==='project.json'||workflows.includes(n)),'项目文件夹含未登记文件，先核对后更名。')
    }
    need(dest===prior?.dir||!stat(dest),'目标项目目录已被占用。')
    need(!dirs.some(d=>d.dest.toLowerCase()===dest.toLowerCase()),'项目目录重名。')
    const meta={...prior?.p,schema:1,projectId:id,name}
    if(unbound)meta.unbound=true
    else delete meta.unbound
    dirs.push({id,dir,dest,meta,was:prior?hash(bytes(prior.file)):null})
    for(const {mode,task} of tasks){
      const key=slot({mode,task})
      need(workflows.includes(mode)&&uid(task)&&!selected.has(key),'无效或重复的任务归属。')
      selected.set(key,{dir,id,task,mode})
    }
  }
  const counted=new Set(),targets=new Set()
  function add(src,to,mode,id,patch){
    need(!targets.has(to)&&(!stat(to)||src===to),'存在多个版本副本或目标已占用，请核对。')
    targets.add(to)
    files.push({src,to,mode,id,sha:hash(bytes(src)),patch})
  }
  function collect(folder,mode,row){
    let archives
    for(const n of names(folder)){
      if(n==='archives'){archives=directory(path.join(folder,n));continue}
      if(!/^[a-f0-9]{64}\.json$/.test(n))continue
      const file=path.join(folder,n),r=validate(read(file),mode)
      need(n===r.id+'.json'&&(!row||row.task===r.task),'版本与目录不一致。')
      const group=selected.get(slot(r))
      if(!group)continue
      const dest=path.join(group.dir,mode,r.task)
      counted.add(slot(r))
      add(file,path.join(dest,n),mode,r.id)
      const md=path.join(folder,r.id+'.md')
      if(stat(md))add(md,path.join(dest,r.id+'.md'),mode,r.id)
    }
    if(archives)for(const n of names(archives)){
      need(/^[a-f0-9]{64}\.json$/.test(n),'存在未知归档标记。')
      const src=path.join(archives,n),entry=read(src)
      const group=selected.get(slot({mode,task:entry.task}))
      if(!group)continue
      need(entry.id+'.json'===n&&entry.workflow===mode&&entry.project===(row?.projectId||entry.task)&&
        (!row||row.task===entry.task)&&/^[a-f0-9]{64}$/.test(entry.head)&&
        read(path.join(folder,entry.head+'.json')).task===entry.task,'归档标记需要核对。')
      add(src,path.join(group.dir,mode,entry.task,'archives',n),mode,entry.head,
        group.id===entry.project?undefined:group.id)
    }
  }
  for(const mode of workflows){
    if(![...selected.values()].some(x=>x.mode===mode))continue
    const flat=path.join(base(store),mode,'history')
    if(stat(flat))collect(directory(flat),mode)
    for(const row of entries(all,mode))if(selected.has(slot({...row,mode}))){
      collect(row.folder,mode,row)
      old.set(row.folder,all.get(row.projectId))
    }
  }
  need(counted.size===selected.size,'待整理的任务仍缺少原始版本。')
  files.sort((a,b)=>cmp(a.src,b.src))
  const plan={store,groups,dirs,files,old:[...old],journal:registry(store).previous}
  return {...plan,fingerprint:digest(plan)}
}

export function applyFolders(plan,validate,authorize,publish){
  const {store,groups,fingerprint}=structuredClone(plan)
  need(typeof authorize==='function'&&authorize(structuredClone(plan))===true,'缺少本次文件整理授权。')
  const fresh=planFolders(store,groups,validate)
  need(fingerprint===fresh.fingerprint&&digest({...plan,fingerprint:undefined})===fingerprint,'文件已变化，请重新预览。')
  const {dirs,files,old}=fresh
  const root=treeRoot({path:store},true),undo=[],gate=lock(store)
  fs.writeFileSync(gate,fingerprint,{flag:'wx',mode:0o600})
  function mkdir(dir){
    if(!stat(dir)){
      fs.mkdirSync(dir,{mode:0o700})
      undo.push(()=>fs.rmdirSync(dir))
    }
    directory(dir)
  }
  function put(file,data){
    const key=hash(data)
    fs.writeFileSync(file,data,{flag:'wx',mode:0o600})
    undo.push(()=>{need(hash(bytes(file))===key);fs.unlinkSync(file)})
    need(hash(bytes(file))===key,'新文件回读失败，原件保留。')
  }
  function remove(file,expected){
    const data=bytes(file)
    need(hash(data)===expected,'整理期间原件变化，保留原件。')
    fs.unlinkSync(file)
    undo.push(()=>fs.writeFileSync(file,data,{flag:'wx',mode:0o600}))
  }
  function empty(dir){
    if(stat(dir)&&!fs.readdirSync(directory(dir)).length){
      fs.rmdirSync(dir)
      undo.push(()=>fs.mkdirSync(dir,{mode:0o700}))
    }
  }
  let clear=true
  try{
    need(registry(store).previous===fresh.journal,'项目记录已变化。')
    for(const {dir,was,meta} of dirs){
      mkdir(dir)
      const file=path.join(dir,'project.json'),data=Buffer.from(JSON.stringify(meta))
      if(was!==hash(data)){
        if(was)remove(file,was)
        put(file,data)
      }
    }
    // Copy and verify the entire set before retiring any original version.
    for(const {src,to,sha,patch} of files){
      const data=bytes(src)
      need(hash(data)===sha,'整理期间原件变化。')
      if(src===to){need(!patch);continue}
      let parent=root
      for(const part of path.relative(root,path.dirname(to)).split(path.sep)){
        need(part&&part!=='..')
        parent=path.join(parent,part)
        mkdir(parent)
      }
      put(to,patch?Buffer.from(JSON.stringify({...JSON.parse(data),project:patch})):data)
    }
    for(const {src,to,sha} of files)if(src!==to)remove(src,sha)
    for(const [folder,{dir,file,p}] of old){
      empty(path.join(folder,'archives'))
      empty(folder)
      empty(path.dirname(folder))
      if(!dirs.some(d=>d.dir===dir)&&stat(dir)&&fs.readdirSync(dir).join()==='project.json'&&digest(read(file))===digest(p)){
        remove(file,hash(bytes(file)))
        empty(dir)
      }
    }
    for(const {dir,dest} of dirs)if(dir!==dest){
      need(!stat(dest),'目标项目目录已存在。')
      fs.renameSync(dir,dest)
      undo.push(()=>{need(!stat(dir));fs.renameSync(dest,dir)})
    }
    const targetsWithText=new Set(files.filter(f=>f.src.endsWith('.md')).map(f=>f.id))
    const versions=files.filter(f=>path.basename(f.src)===f.id+'.json')
      .map(f=>[f.mode,f.id,targetsWithText.has(f.id)]).sort((a,b)=>cmp(a[1],b[1]))
    const inventory=path.join(root,'.inventory')
    mkdir(inventory)
    const body=Buffer.from(JSON.stringify(versions)),record=path.join(inventory,hash(body)+'.json')
    if(!stat(record))put(record,body)
    else need(hash(bytes(record))===hash(body))
    publish?.()
    return {projects:dirs.length,versions:versions.length,files:files.length,fingerprint}
  }catch(e){
    for(const revert of undo.reverse())try{revert()}catch{clear=false}
    if(!clear)throw Error('整理中断，副本和锁已保留，请核对原件和新目录。')
    throw e
  }finally{if(clear&&bytes(gate).toString()===fingerprint)fs.unlinkSync(gate)}
}

export function checkInventory(root,mode,ids,companions){
  const dir=path.join(root,'.inventory')
  if(!stat(dir))return
  for(const name of names(directory(dir))){
    const raw=bytes(path.join(dir,name))
    need(hash(raw)+'.json'===name,'项目清单需要重新同步。')
    for(const [m,id,paired] of JSON.parse(raw))if(m===mode)need(ids.has(id)&&(!paired||companions.has(id)),'项目版本尚未全部到达，请等待同步完成。')
  }
}
