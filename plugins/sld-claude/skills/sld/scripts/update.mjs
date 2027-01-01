// Manual checks verify a pinned release. Automatic discovery is read-only.
import {home,localCache} from './source.mjs'
import {hash,save} from './notes.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync,spawn} from 'node:child_process'

const repo='Bluenessdrops/SLD-Plugin'
const here=path.dirname(fileURLToPath(import.meta.url))
const codex=process.env.CODEX_HOME||path.join(homedir(),'.codex')
const cache=path.join(codex,'plugins/cache/selflearning-design/sld')
const version=/^\d+\.\d+\.\d+$/
const sha=/^[a-f0-9]{40}$/
function read(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch{return {}}
}
// A marker belongs to this installation only. Never ship it in a release.
export function trialInstall(){
  return fs.existsSync(path.resolve(here,'../../../.sld-local-trial'))
}
export function localVersion(){
  if(path.basename(here)==='tools'){
    const entries=fs.existsSync(cache)?fs.readdirSync(cache).filter(x=>version.test(x)):[]
    if(entries.length===1)return read(path.join(cache,entries[0],'plugin.json')).version
    return
  }
  const root=path.resolve(here,'../../..')
  for(const file of ['plugin.json','.claude-plugin/plugin.json','.cursor-plugin/plugin.json']){
    const info=read(path.join(root,file))
    if(info.name==='sld'&&version.test(info.version))return info.version
  }
  const installed=read(path.resolve(here,'../.sld-install.json'))
  if(version.test(installed.version))return installed.version
  const pkg=read(path.resolve(here,'../../../../package.json'))
  if(pkg.name==='dsh-selflearning-design'&&version.test(pkg.version))return pkg.version
}
function marketplaceRevision(){
  if(path.basename(here)!=='tools'&&!here.startsWith(cache+path.sep))return
  try{
    const info=marketplaceOrigin(path.join(codex,'.tmp/marketplaces/selflearning-design'))
    if(info.source==='https://github.com/'+repo+'.git'&&sha.test(info.revision))return info.revision
  }catch{}
}
function command(bin,args){
  const r=spawnSync(bin,args,{encoding:'utf8',timeout:15000,maxBuffer:256*1024,windowsHide:true,
    env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}})
  if(r.status!==0||r.error)throw Error('未能核实 GitHub 插件版本，请检查网络、Git 和 curl。未执行安装。')
  return r.stdout.trim()
}
function fetchManifestViaGit(head,run){
  const dir=fs.mkdtempSync(path.join(localCache(process.env),'sld-upd-'))
  try{
    run('git',['-C',dir,'init','--bare','-q'])
    run('git',['-C',dir,'-c','credential.interactive=false','fetch','--no-tags','--no-write-fetch-head','--depth=1','--filter=blob:none',
      'https://github.com/'+repo+'.git',head])
    return run('git',['-C',dir,'show',head+':plugins/sld/plugin.json'])
  }finally{
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
export function readRelease(run=command){
  let lsOut
  try{
    lsOut=run('git',['-c','credential.interactive=false','ls-remote','--exit-code',
      'https://github.com/'+repo+'.git','refs/heads/main'])
  }catch{
    lsOut=run('git',['-c','credential.helper=','-c','http.extraHeader=','ls-remote','--exit-code',
      'https://github.com/'+repo+'.git','refs/heads/main'])
  }
  const head=lsOut.split(/\s+/)[0]
  if(!sha.test(head))throw Error('未能核实插件 main 提交。')
  let manifest
  try{
    manifest=run('curl',['-q','--fail','--silent','--max-time','12',
      'https://raw.githubusercontent.com/'+repo+'/'+head+'/plugins/sld/plugin.json'])
  }catch{
    manifest=fetchManifestViaGit(head,run)
  }
  let upstream
  try{upstream=JSON.parse(manifest)}catch{}
  if(upstream?.name!=='sld'||!version.test(upstream.version))throw Error('无法核实插件清单。')
  if(upstream.repository&&upstream.repository!=='https://github.com/'+repo)throw Error('插件来源不匹配。')
  return {version:upstream.version,revision:head,source:repo,summary:upstream.release?.summary,important:upstream.release?.important===true}
}
export function checkUpdate(local=localVersion(),run=command){
  const {version:latest,revision:head}=readRelease(run)
  const known=version.test(local)
  let status='本机插件版本未核实。'
  if(known){
    const current=local.split('.').map(Number)
    const delta=latest.split('.').map((v,i)=>Number(v)-current[i]).find(n=>n!==0)
    status=delta>0?'有新版本。':delta<0?'本地版本较高。':'版本号一致，同版本的代码差异需另核对。'
  }
  const revision=marketplaceRevision()
  if(revision&&known&&latest===local)status=revision===head?'本机市场提交与 main 一致。':'版本号一致，本机市场与 main 的提交不同。'
  return 'SLD · 本地 '+(known?local:'未知')+' · GitHub '+latest+' · main '+head+
    (revision?'\n本机市场 '+revision:'')+'\n'+status+'仅检查，未安装。'
}
// Git-marketplace installations only. No client data is sent. The worker has
// no install capability and cannot activate plugins, change trust or restart Codex.
// Recent Git marketplace clones may omit the older install JSON. Inspect the
// local checkout only, without invoking Git, following includes or running hooks.
function marketplaceOrigin(dir){
  const marker=path.join(dir,'.codex-marketplace-install.json')
  if(fs.existsSync(marker))return read(marker)
  const git=path.join(dir,'.git')
  const config=fs.readFileSync(path.join(git,'config'),'utf8')
  const sources=[]
  let origin=false
  for(const line of config.split(/\r?\n/)){
    if(/^\s*\[/.test(line))origin=/^\s*\[remote "origin"\]\s*$/.test(line)
    else if(origin&&/^\s*url\s*=/.test(line))sources.push(line.slice(line.indexOf('=')+1).trim())
  }
  if(sources.length!==1||sources[0]!=='https://github.com/'+repo+'.git')return {}
  let revision=fs.readFileSync(path.join(git,'HEAD'),'utf8').trim()
  if(revision==='ref: refs/heads/main'){
    const ref=path.join(git,'refs/heads/main')
    revision=fs.existsSync(ref)?fs.readFileSync(ref,'utf8').trim():
      /^([0-9a-f]{40}) refs\/heads\/main\r?$/m.exec(fs.readFileSync(path.join(git,'packed-refs'),'utf8'))?.[1]
  }
  return {source:sources[0],revision}
}
export function codexInstall(root=path.resolve(here,'../../..'),base=codex){
  try{
    const info=read(path.join(root,'plugin.json'))
    const official='https://github.com/'+repo
    if(info.name!=='sld'||info.repository!==official||!version.test(info.version)||
      path.resolve(root)!==path.resolve(base,'plugins/cache/selflearning-design/sld',info.version))return
    const dir=path.join(base,'.tmp/marketplaces/selflearning-design')
    const origin=marketplaceOrigin(dir)
    if(origin.source!==official+'.git'||!sha.test(origin.revision))return
    return {info,revision:origin.revision,matching:read(path.join(dir,'plugins/sld/plugin.json')).version===info.version,
      root,key:path.resolve(base)}
  }catch{}
}
function statePath(env,install,name){
  const folder=path.join(home(env),'updates','codex-'+hash(install.key))
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  return path.join(folder,name+'.json')
}
export function receiptFor(env,install=codexInstall()){
  if(!install||!install.matching)return
  try{
    const r=read(statePath(env,install,'installed'))
    if(r.version===install.info.version&&r.revision===install.revision&&Number.isSafeInteger(r.at))return r
  }catch{}
}
// The installer calls this only after byte comparison against the pinned package
// and a fresh native plugin listing. A query or first use never invents a date.
export function recordInstall(env,revision,install=codexInstall()){
  if(!install?.matching||install.revision!==revision)throw Error('Unverified SLD installation')
  const file=statePath(env,install,'installed')
  const receipt={at:Date.now(),revision,version:install.info.version,summary:install.info.release?.summary}
  save(file,receipt)
  return receipt
}
export function noteManualCheck(env,latest,install=codexInstall()){
  if(!install)return
  try{save(statePath(env,install,'checked'),{at:Date.now(),version:latest.version})}catch{}
}
export function backgroundCheck(env,install=codexInstall(),start=spawn,now=Date.now()){
  if(trialInstall()||!install||env.SLD_NO_UPDATE_CHECK==='1')return
  let fd,lock
  try{
    const file=statePath(env,install,'checked')
    const due=()=>{const t=read(file).at;return !Number.isSafeInteger(t)||now<t||now-t>=3600000}
    if(!due())return
    lock=file+'.lock'
    fd=fs.openSync(lock,'wx',0o600)
    if(!due())return
    save(file,{at:now})
    const child=start(process.execPath,[fileURLToPath(import.meta.url),'--discover',String(now)],{
      cwd:install.root,stdio:'ignore',windowsHide:true,detached:true,
      env:{HOME:env.HOME,USERPROFILE:env.USERPROFILE,SystemRoot:env.SystemRoot,SLD_HOME:home(env),
        ...(env.SLD_CLIENT_CACHE_DIR?{SLD_CLIENT_CACHE_DIR:env.SLD_CLIENT_CACHE_DIR}:{}),
        CODEX_HOME:install.key,PATH:process.platform==='win32'?env.PATH:'/usr/bin:/bin'}})
    child.on('error',()=>{})
    child.unref()
  }catch{/* Optional discovery cannot affect user work. */}
  finally{if(fd!==undefined){fs.closeSync(fd);try{fs.unlinkSync(lock)}catch{}}}
}
export function discoverPublic(env,at,install=codexInstall(),run=command){
  if(trialInstall()||!install||!Number.isSafeInteger(at))return
  const file=statePath(env,install,'checked')
  if(read(file).at!==at)return
  const url='https://raw.githubusercontent.com/'+repo+'/main/plugins/sld/plugin.json'
  const data=JSON.parse(run('curl',['-q','--fail','--silent','--max-time','6',url]))
  if(data.name!=='sld'||data.repository!=='https://github.com/'+repo||!version.test(data.version))return
  if(read(file).at===at)save(file,{at,version:data.version})
}

if(process.argv[1]&&fs.existsSync(process.argv[1])&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv[2]==='--discover'){
    try{discoverPublic(process.env,Number(process.argv[3]))}catch{}
  }else
  try{console.log(checkUpdate())}catch(e){console.error('SLD · '+e.message);process.exitCode=1}
}
