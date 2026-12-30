// Explicit check only. Never install, mutate a checkout, or send task data.
import fs from 'node:fs'
import path from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'

const repo='Bluenessdrops/SLD-Plugin'
const here=path.dirname(fileURLToPath(import.meta.url))
const codex=process.env.CODEX_HOME||path.join(homedir(),'.codex')
const cache=path.join(codex,'plugins/cache/selflearning-design/sld')
const version=/^\d+\.\d+\.\d+$/
const sha=/^[a-f0-9]{40}$/
function read(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch{return {}}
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
  const info=read(path.join(codex,'.tmp/marketplaces/selflearning-design/.codex-marketplace-install.json'))
  if(info.source==='https://github.com/'+repo+'.git'&&sha.test(info.revision))return info.revision
}
function command(bin,args){
  const r=spawnSync(bin,args,{encoding:'utf8',timeout:15000,maxBuffer:256*1024,windowsHide:true,
    env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}})
  if(r.status!==0||r.error)throw Error('未能核实 GitHub 插件版本，请检查网络、Git 和 curl。未执行安装。')
  return r.stdout.trim()
}
function fetchManifestViaGit(head,run){
  const dir=fs.mkdtempSync(path.join(tmpdir(),'sld-upd-'))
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
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(checkUpdate())}catch(e){console.error('SLD · '+e.message);process.exitCode=1}
}
