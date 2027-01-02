import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID,createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'

const assert=(v,why)=>{if(!v)throw new Error(why)}
const read=p=>fs.readFileSync(p,'utf8')
const sha=/^[a-f0-9]{40}$/
const digest=x=>createHash('sha256').update(x).digest('hex')
const validName=/^[a-z0-9](?:[a-z0-9-]{0,38})\/[a-z0-9_][a-z0-9_.-]{0,99}$/i
const publicRepo='Bluenessdrops/SelfLearningDesign-Public'
const publicPrd='Bluenessdrops/PRD-VisualizedSkills-Public'
const publicProfile=Object.freeze({repository:publicRepo})
const isPublic=p=>p.repository.toLowerCase()===(p.prd?publicPrd:publicRepo).toLowerCase()
const entry=p=>p.prd?'SKILL.md':'AGENTS.md'

// Only links from the public repository's AGENTS.md. Its own plan takes precedence.
const publicPlan={
  products:'设计档案/产品',records:['产品档案.md','当前交接.md'],
  base:['设计档案/协作偏好.md','设计档案/产品索引.md'],
  packs:{
    concept:['设计规范/UI产品定调指南.md','设计理论/UI美感理论.md'],
    extend:['设计规范/UI设计一致性与延展规范.md'],
    platform:['设计规范/UI设计一致性与延展规范.md'],
    ui:['设计规范/UI基础设计检查.md'],
    figma:['平台/Figma执行与复核.md'],
    component:['设计规范/设计变量与Token规范.md','设计规范/项目专属设计规范生成指南.md'],
    assets:['设计规范/素材复用与资产管理规范.md','设计规范/平面素材生成与应用规范.md'],
    interaction:['设计理论/UI交互设计理论.md'],
    review:['设计规范/设计自省与批判性评审规范.md','设计规范/UI交付验收规范.md']
  }
}

export function home(env){
  const base=env.SLD_HOME||(process.platform==='win32'
    ?path.join(os.homedir(),'Documents','Codex','SLD-User')
    :path.join(os.homedir(),'.local','share','selflearningdesign'))
  assert(path.isAbsolute(base),'SLD_HOME 必须为用户私有目录的绝对路径。')
  return path.resolve(base)
}
// A host may provide the client's private local cache root. Do not infer a
// ChatGPT sandbox path from an app name or put these files in plugin installs.
export function localCache(env=process.env,options={}){
  const base=env.HOME||env.USERPROFILE||os.homedir()
  const codex=env.CODEX_HOME||(options.client==='codex'?path.join(base,'.codex'):null)
  const system=process.platform==='darwin'?path.join(base,'Library','Caches'):
    process.platform==='win32'?env.LOCALAPPDATA:env.XDG_CACHE_HOME||path.join(base,'.cache')
  const roots=[options.clientCacheDir,env.SLD_CLIENT_CACHE_DIR,
    codex&&path.join(codex,'cache'),system,env.TMPDIR||os.tmpdir()]
  const separated=(x,y)=>{
    const r=path.relative(x,y)
    return path.isAbsolute(r)||r==='..'||r.startsWith('..'+path.sep)
  }
  const blocked=[home(env),...(options.exclude||[]),env.OneDrive,env.OneDriveCommercial,
    path.join(base,'Library','CloudStorage'),path.join(base,'Library','Mobile Documents'),
    path.join(base,'Library','Mobile Documents','com~apple~CloudDocs','Documents')].filter(Boolean)
    .map(p=>fs.existsSync(p)?fs.realpathSync(p):path.resolve(p))
  const safe=p=>!/^[/\\]{2}/.test(p)&&!/(^|[/\\])(CloudStorage|Mobile Documents|OneDrive(?: - [^/\\]+)?|Dropbox|iCloudDrive|SLD-bundles-v1|SLD-delivery|SLD[/\\]delivery)([/\\]|$)/i.test(p)&&
    blocked.every(b=>separated(b,p)&&separated(p,b))
  for(const root of roots){
    if(typeof root!=='string'||!path.isAbsolute(root))continue
    try{
      const sub='SelfLearningDesign'
      const dir=path.resolve(root,sub)
      if(!safe(dir))continue
      let existing=root
      while(!fs.existsSync(existing)&&existing!==path.dirname(existing))existing=path.dirname(existing)
      const canonical=path.resolve(fs.realpathSync(existing),path.relative(existing,dir))
      if(!safe(canonical))continue
      mkdir(dir)
      if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==canonical)continue
      if(process.getuid&&fs.statSync(dir).uid!==process.getuid())continue
      if(process.platform!=='win32'&&(fs.statSync(dir).mode&0o077))continue
      fs.accessSync(dir,fs.constants.W_OK)
      return canonical
    }catch{ /* Try the next local cache root. Never redirect into project storage. */ }
  }
  throw Error('找不到可用的本机缓存目录，已保留原件。')
}
export function profile(env,mode='design'){
  assert(['design','prd'].includes(mode),'请选择 prd 或 design。')
  // Legacy profiles can name private repositories. Never use them as rule sources.
  return mode==='prd'?{repository:publicPrd,prd:true}:publicProfile
}

function mkdir(p){ fs.mkdirSync(p,{recursive:true,mode:0o700}) }
function storage(env,p){
  // A change to the selected source or the private reading plan creates a new cache namespace.
  const key=p.prd?['prd',p]:isPublic(p)?[p,publicPlan]:p
  return path.join(home(env),'sources',digest(JSON.stringify(key)))
}
export function configure(env,repository,mode='design'){
  assert(['design','prd'].includes(mode),'请选择 prd 或 design。')
  assert(typeof repository==='string'&&validName.test(repository),'请提供 GitHub 的 OWNER/REPO，不能填写 URL 或访问令牌。')
  throw new Error('已有配置文件保留。正式规则固定使用公开库，绑定私有资料请用 memory '+mode+' configure OWNER/REPO。')
}

export function accessDenied(message){
  return /authentication failed|repository not found|unable to get password from user|could not read (username|password).*terminal prompts disabled|requested URL returned error: (401|403|404)\b|access denied|permission to .* denied/i.test(message)
}
function git(cwd,args,input,anonymous=false){
  const env={...process.env,LC_ALL:'C',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_OPTIONAL_LOCKS:'0'}
  for(const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_COMMON_DIR','GIT_ASKPASS','SSH_ASKPASS'])delete env[k]
  const auth=anonymous?['-c','credential.helper=','-c','http.extraHeader=']:[]
  if(process.platform==='win32')auth.push('-c','core.longpaths=true')
  const r=spawnSync('git',['-c','core.hooksPath='+path.join(cwd,'disabled-hooks'),'-c','protocol.allow=never','-c','protocol.https.allow=always','-c','credential.interactive=false',...auth,...args],{cwd,env,windowsHide:true,input,timeout:18000,maxBuffer:128*1024*1024})
  if(r.error||r.status!==0){
    // Avoid reproducing stderr: Git and local helpers can print private URLs.
    const err=new Error(r.error?.code==='ENOENT'?'找不到 Git。':'无法核实知识库访问权限或版本。请检查自己的 Git 登录、仓库权限和网络。本次未使用缓存。')
    if(!r.error && accessDenied(r.stderr?.toString('utf8')))err.code='SLD_ACCESS'
    throw err
  }
  return r.stdout
}
function gitRemote(cwd,args,input,fallbackAnonymous=false){
  try{return git(cwd,args,input,false)}
  catch(err){
    if(!fallbackAnonymous||err.code!=='SLD_ACCESS')throw err
    return git(cwd,args,input,true)
  }
}
export function safePath(n){
  assert(typeof n==='string'&&n.length>0&&!/[\\:\x00-\x1f]/.test(n)&&
    n.split('/').every(s=>s&&!s.startsWith('.')&&!/[. ]$/.test(s)&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)),'资料路径不兼容。')
  return n
}
const modules=['concept','extend','platform','ui','figma','component','assets','interaction','review']
// Fenced examples are part of their surrounding section. Their headings are data.
export function sections(raw){
  const out=['']
  let fence
  for(const line of raw.replace(/\r\n?/g,'\n').match(/[^\n]*\n|[^\n]+$/g)||[]){
    const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line.trimEnd())
    if(fence){
      if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=null
    }else if(marker)fence=marker[1]
    else if(/^ {0,3}##[ \t]+/.test(line))out.push('')
    out[out.length-1]+=line
  }
  return out
}
export function selectChapters(raw,keep){
  const parts=sections(raw)
  if(!keep)return raw
  const selected=new Set()
  for(const key of keep){
    const hits=parts.flatMap((part,i)=>{
      const number=/^\s*##\s+(\d+)(?:[.、·\t ]|$)/.exec(part)?.[1]
      return number&&Number(number)===key?[i]:[]
    })
    const index=typeof key==='string'&&/^@\d+$/.test(key)?Number(key.slice(1)):hits[0]??key
    assert(hits.length<=1&&Number.isInteger(index)&&index>0&&index<parts.length,'章节编号不存在或不唯一，请检查标题或用 @序号')
    selected.add(index)
  }
  return parts.filter((_,i)=>i===0||selected.has(i)).join('')
}
const guides={board:'references/05-原型绘制与图文连线.md',review:'references/07-交付与验收检查.md'}
function requireGuides(root,packs){
  // Support already cached public snapshots without modifying them.
  for(const [module,file] of Object.entries(guides)){
    if(!packs[module].length&&fs.existsSync(path.join(root,file)))packs[module]=[file]
  }
  return packs
}
export function planFor(root,p){
  const file=path.join(root,'sld-plan.json')
  const data=p.plan??(fs.existsSync(file)?JSON.parse(read(file)):!p.prd&&isPublic(p)?publicPlan:{})
  const base=[entry(p),...(data.base||[])]
  const keys=p.prd?['board','document','review']:modules
  const packs=Object.fromEntries(keys.map(key=>[key,data.packs?.[key]||[]]))
  if(p.prd&&isPublic(p))requireGuides(root,packs)
  for(const group of [base,...Object.values(packs)]){
    assert(Array.isArray(group),'清单中的模块必须是数组。')
    for(const item of group){
      const [name,parts]=Array.isArray(item)?item:[item]
      assert(safePath(name).endsWith('.md'),'阅读清单只接收 Markdown。')
      const target=path.join(root,name)
      assert(fs.existsSync(target)&&fs.lstatSync(target).isFile()&&fs.statSync(target).size,'所选版本缺少必读文档。')
      if(parts!==undefined){
        assert(Array.isArray(parts)&&parts.length&&parts.every(x=>Number.isInteger(x)&&x>0),'清单章节编号已失效。')
        assert(Math.max(...parts)<sections(read(target)).length,'清单章节编号已失效。')
      }
    }
  }
  if(p.prd)return {base,packs}
  const products=safePath(data.products||'products')
  const notes=safePath(data.notes||'notes')
  const records=data.records||['profile.md','visual.md']
  const extras={assets:data.assets||[],interaction:data.interaction||[]}
  for(const set of [records,...Object.values(extras)]){
    assert(Array.isArray(set)&&set.every(x=>safePath(x).endsWith('.md')),'产品文档清单无效。')
  }
  return {base,packs,products,notes,records,extras}
}
export function plan(root){
  const data=JSON.parse(read(path.join(root,'.plan.json')))
  if(data.base.includes('SKILL.md')&&data.packs.board&&data.packs.review)requireGuides(root,data.packs)
  return data
}
function snapshot(dir,id,p){
  assert(sha.test(id),'无效版本。')
  const root=path.join(dir,id)
  assert(fs.existsSync(path.join(root,'.plan.json'))&&fs.existsSync(path.join(root,entry(p))),'本机没有该知识库的完整版本。')
  return {id,root}
}
function fetchDocs(dir,url,id,p,env){
  const cache=path.join(localCache(env),'git-'+digest(JSON.stringify([home(env),url])))
  mkdir(cache)
  assert(fs.lstatSync(cache).isDirectory()&&fs.realpathSync(cache)===cache,'资料缓存目录不可用。')
  // Keep GIT_DIR relative to the cache cwd even with long Windows workspace names.
  const db='objects.git'
  if(!fs.existsSync(path.join(cache,db,'HEAD')))git(cache,['init','--bare',db])
  const cmd=(args,input)=>git(cache,['--git-dir='+db,...args],input,false)
  gitRemote(cache,['--git-dir='+db,'fetch','--no-tags','--no-write-fetch-head','--depth=1','--no-recurse-submodules',url,id],undefined,isPublic(p))
  const listing=cmd(['ls-tree','-rz','-l',id]).toString('utf8')
  const items=[],names=new Set()
  let total=0
  for(const entry of listing.split('\0').filter(Boolean)){
    const m=/^100(?:644|755) blob ([0-9a-f]{40})\s+(\d+)\t(.+)$/u.exec(entry)
    if(!m)continue
    const [,oid,size,name]=m
    if(!/\.(md|json|csv|png|jpg|jpeg|webp|gif|txt|pdf)$/i.test(name)&&!/(^|\/)LICENSE$/.test(name))continue
    if(name.startsWith('SLD-Memory/'))continue
    if(name.split('/').some(s=>s.startsWith('.')||['node_modules','hooks','scripts'].includes(s)))continue
    safePath(name)
    assert(!names.has(name.toLowerCase()),'存在重复的文件名。')
    names.add(name.toLowerCase())
    total+=Number(size)
    assert(total<=100*1024*1024&&items.length<5000,'资料包超出本地上限。')
    items.push({oid,size:Number(size),name})
  }
  assert(items.some(x=>x.name===entry(p)&&x.size),'知识库根目录需要非空的 '+entry(p)+'。')
  const raw=cmd(['cat-file','--batch'],items.map(x=>x.oid).join('\n')+'\n')
  const tmp=path.join(dir,'tmp-'+randomUUID())
  mkdir(tmp)
  try{
    let pos=0
    for(const {oid,size,name} of items){
      const end=raw.indexOf(10,pos)
      assert(end>=0&&raw.toString('ascii',pos,end)===oid+' blob '+size&&end+1+size<raw.length,'Git 数据不完整。')
      const target=path.resolve(tmp,name)
      assert(target.startsWith(tmp+path.sep),'资料路径越界。')
      mkdir(path.dirname(target))
      fs.writeFileSync(target,raw.subarray(end+1,end+1+size),{flag:'wx',mode:0o600})
      pos=end+2+size
    }
    fs.writeFileSync(path.join(tmp,'.plan.json'),JSON.stringify(planFor(tmp,p)),{flag:'wx',mode:0o600})
    const dest=path.join(dir,id)
    assert(path.dirname(dest)===dir&&path.dirname(tmp)===dir,'版本路径错误。')
    fs.renameSync(tmp,dest)
  }finally{if(fs.existsSync(tmp))fs.rmSync(tmp,{recursive:true,force:true})}
}
function refresh(env,p,pin){
  const dir=storage(env,p)
  const url='https://github.com/'+p.repository+'.git'
  mkdir(dir)
  const lock=path.join(dir,'sync.lock')
  if(fs.existsSync(lock)&&Date.now()-fs.statSync(lock).mtimeMs>120000)fs.unlinkSync(lock)
  const fd=fs.openSync(lock,'wx',0o600)
  try{
    const head=gitRemote(dir,['ls-remote','--exit-code',url,'HEAD'],undefined,isPublic(p)).toString('utf8').trim().split(/\s+/)[0]
    assert(sha.test(head),'未取得默认分支提交号。')
    const id=pin||head
    assert(sha.test(id),'无效版本。')
    if(id===head&&!fs.existsSync(path.join(dir,id)))fetchDocs(dir,url,id,p,env)
    return {...snapshot(dir,id,p),mode:pin?'pinned':'online'}
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
// Reconstruct the rule profile so even a legacy caller cannot inject a
// private repository or its reading plan into a new task.
export function selectSource(env,p,pin,load=refresh){
  const rules=profile(env,p.prd?'prd':'design')
  if(rules.prd){
    assert(pin===undefined||/^prd:[a-f0-9]{40}$/.test(pin),'PRD 任务需要本库的 --pin=prd:版本。')
    return {...load(env,rules,pin?.slice(4)),prd:true,public:true}
  }
  assert(pin===undefined||/^public:[a-f0-9]{40}$/.test(pin),'无效版本。请从公开设计库重新取得 --pin=public:版本。')
  return {...load(env,rules,pin?.slice(7)),public:true}
}
export function resolveSource(env,pin,mode='design'){return selectSource(env,profile(env,mode),pin)}
export function describe(src){
  const label=src.prd?(src.public?'PRD 公开库 '+publicPrd:'PRD 本机配置库'):
    src.public?(src.fallback?'已切换到公开库 ':'公开库 ')+publicRepo:'本机配置库'
  const pin=(src.prd?'prd:':src.public?'public:':'')+src.id
  return 'SLD · '+label+' · '+(src.mode==='online'?'已核对 GitHub 默认分支':'本任务锁定版本')+' · '+src.id.slice(0,10)+'\n资料根目录 '+src.root+'\n--pin='+pin
}
