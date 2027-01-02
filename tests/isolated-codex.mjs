// Manual hosted-runner test only. Use real Codex plugin commands, independent
// app-server launches and fixed, synthetic input. No model requests, no account,
// no hook approvals and no changes to a person's plugin or data directories.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'

const ci=process.env
assert.ok(ci.GITHUB_ACTIONS==='true'&&ci.RUNNER_ENVIRONMENT==='github-hosted'&&
  ci.GITHUB_EVENT_NAME==='workflow_dispatch'&&ci.GITHUB_REF==='refs/heads/main'&&ci.RUNNER_TEMP,
  'Use the manual isolated client workflow on a disposable GitHub-hosted runner')
const root=fs.mkdtempSync(path.join(ci.RUNNER_TEMP,'sld-native-')).replace(/^\\\\\?\\(?=[A-Z]:\\)/i,'')
const packageRoot=path.join(ci.RUNNER_TEMP,'sld-cli','node_modules','@openai')
const native=fs.readdirSync(packageRoot,{recursive:true}).filter(p=>path.basename(p)===(process.platform==='win32'?'codex.exe':'codex')&&
  p.split(path.sep).includes('vendor')&&fs.statSync(path.join(packageRoot,p)).isFile())
assert.equal(native.length,1,'Expected a single platform Codex executable')
const binary=path.join(packageRoot,native[0])
function mkdir(name){
  const dir=path.join(root,name)
  fs.mkdirSync(dir,{recursive:true})
  return dir
}
const home=mkdir('home'),client=mkdir('client'),profile=mkdir('profile'),cwd=mkdir('empty-work'),tmp=mkdir('scratch')
const env={HOME:home,USERPROFILE:home,CODEX_HOME:client,SLD_HOME:profile,SLD_NO_UPDATE_CHECK:'1',
  TMPDIR:tmp,TEMP:tmp,TMP:tmp,NO_COLOR:'1',GIT_TERMINAL_PROMPT:'0',CI:'1'}
for(const key of ['PATH','SystemRoot','WINDIR','ComSpec','PATHEXT','APPDATA','LOCALAPPDATA','LANG'])
  if(ci[key])env[key]=ci[key]
const run=(file,args,folder=cwd,input)=>{
  const r=spawnSync(file,args,{cwd:folder,env,input,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:3000000})
  if(r.status!==0)throw Error(path.basename(file)+' '+args.slice(0,3).join(' ')+' '+String(r.error||r.stderr||r.stdout).slice(-1300))
  return r.stdout.trim()
}
const codex=(...args)=>run(binary,args)
const plugin=(...args)=>codex('plugin',...args)
const pkg='sld@selflearning-design'
const manifest='plugins/sld/plugin.json'
const git=(...args)=>run('git',args,ci.GITHUB_WORKSPACE)
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const digest=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const previous='6706f0e4a9e32f3416d995692a4eb6fbd8e66fd9'
const market=path.join(root,'market')
function materialize(sha,stage){
  const dest=mkdir(stage),tar=path.join(tmp,stage+'.tar')
  git('archive','--format=tar','--output='+path.relative(ci.GITHUB_WORKSPACE,tar).split(path.sep).join('/'),sha,'.agents/plugins/marketplace.json','plugins/sld')
  run('tar',['-xf',path.basename(tar),'-C',dest],tmp)
  assert.equal(read(path.join(dest,manifest)).repository,'https://github.com/Bluenessdrops/SLD-Plugin')
  return dest
}
// Each inspection starts a new real app server and reads only its local catalog.
// No thread, generation, third-party model, or plugin trust changes are needed.
async function inspect(){
  const p=spawn(binary,['app-server'],{cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']})
  const closed=once(p,'close')
  let error='',seq=0
  p.stderr.on('data',b=>{error=(error+String(b)).slice(-500)})
  const requests=new Map()
  const reader=createInterface({input:p.stdout})
  reader.on('line',line=>{
    let data
    try{data=JSON.parse(line)}catch{return}
    const r=requests.get(data.id)
    if(!r)return
    requests.delete(data.id)
    clearTimeout(r.timer)
    if(data.error)r.reject(Error(r.method+' '+data.error.message))
    else r.resolve(data.result)
  })
  const send=data=>p.stdin.write(JSON.stringify(data)+'\n')
  const request=(method,params)=>new Promise((resolve,reject)=>{
    const id=++seq
    requests.set(id,{method,resolve,reject,timer:setTimeout(()=>reject(Error('Timeout '+method+' '+error)),30000)})
    send({method,params,id})
  })
  try{
    await request('initialize',{clientInfo:{name:'sld_test',title:'Isolated client',version:'1.0.0'},capabilities:{experimentalApi:true}})
    send({method:'initialized'})
    const list=await request('plugin/list',{cwds:[cwd],marketplaceKinds:['local'],forceRefetch:false})
    const row=list.marketplaces.flatMap(m=>m.plugins).find(v=>v.id===pkg)
    assert.ok(row?.installed&&row.enabled,'Expected enabled local plugin in fresh app server')
    const skills=(await request('skills/list',{cwds:[cwd],forceReload:true})).data.flatMap(v=>v.skills)
    const skill=skills.find(v=>v.pluginId===pkg||v.name==='sld'||v.name==='sld:sld')
    const result=await request('hooks/list',{cwds:[cwd]})
    const hooks=result.data.flatMap(v=>v.hooks).filter(h=>h.pluginId===pkg||String(h.sourcePath).includes('selflearning-design'))
    console.log('catalog',JSON.stringify({version:row.localVersion,skill:skill?.name,skillEnabled:skill?.enabled,
      hooks:hooks.map(h=>[h.eventName,h.trustStatus]),errors:result.data.flatMap(v=>v.errors).length}))
    assert.ok(skill?.enabled,'Fresh process did not discover SLD skill')
    return {skill:skill.path,hooks,version:row.localVersion}
  }finally{
    for(const r of requests.values())clearTimeout(r.timer)
    p.stdin.end()
    const timer=setTimeout(()=>p.kill(),3000)
    await closed
    clearTimeout(timer)
    reader.close()
  }
}
function verifyPackage(install,source){
  const expected=path.join(source,'plugins','sld')
  let count=0
  for(const relative of fs.readdirSync(expected,{recursive:true})){
    const file=path.join(expected,relative)
    if(!fs.statSync(file).isFile())continue
    assert.equal(digest(path.join(install,relative)),digest(file),relative)
    count++
  }
  // A downgrade must remove new modules even if the skill layout is unchanged.
  for(const file of fs.readdirSync(path.join(install,'skills/sld/scripts')))
    assert.ok(fs.existsSync(path.join(expected,'skills/sld/scripts',file)),file)
  return count
}
const stored=path.join(profile,'portable/defaults.json')
const disabled=path.join(profile,'feedback/private-stop')
const marker=path.join(profile,'keep.txt')
const personal=()=>[stored,disabled,marker].map(digest)
let checkpoint
async function cycle(stage,source,snapshot){
  const version=read(path.join(source,manifest)).version
  console.log('begin',stage,version)
  fs.renameSync(source,market)
  if(stage==='baseline')plugin('marketplace','add',market)
  plugin('add',pkg)
  const listing=JSON.parse(plugin('list','-m','selflearning-design','--json'))
  assert.ok(JSON.stringify(listing).includes('sld'))
  const fresh=await inspect()
  const install=fs.realpathSync(path.resolve(path.dirname(fresh.skill),'../..'))
  assert.ok(install.startsWith(fs.realpathSync(client)+path.sep),'Expected the private plugin cache')
  assert.equal(read(path.join(install,'plugin.json')).version,version)
  if(fresh.version)assert.equal(fresh.version,version)
  const verified=verifyPackage(install,market)
  const expected=Object.keys(read(path.join(install,'hooks/hooks.json')).hooks).map(k=>k[0].toLowerCase()+k.slice(1)).sort()
  assert.deepEqual(fresh.hooks.map(h=>h.eventName).sort(),expected)
  assert.ok(fresh.hooks.every(h=>h.handlerType==='command'&&h.command.includes('sld.mjs')))
  const cli=(...args)=>run(process.execPath,[path.join(install,'skills/sld/scripts/sld.mjs'),...args])
  const prompt=(text,ui_locale='en')=>{
    const input=JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:'native-'+stage,ui_locale,cwd,prompt:text})
    return JSON.parse(run(process.execPath,[path.join(install,'hooks/sld.mjs')],cwd,input)).hookSpecificOutput?.additionalContext||''
  }
  if(!snapshot){
    assert.match(prompt('@SLD'),/Where should SLD save/)
    assert.equal(fs.existsSync(stored),false)
    assert.match(prompt('local'),/What would you like/)
    assert.match(prompt('C'),/Full command/)
    assert.equal(JSON.parse(cli('feedback','off')).state,'disabled')
    const text=cli('relay','standard',JSON.stringify({goal:'Isolated handoff',done:'Saved on old release',
      next:'Continue from the same checkpoint',constraints:'Synthetic test only',refs:'Fixture'}))
    checkpoint=text.match(/版本 ([a-f0-9]{64})/)?.[1]
    assert.ok(checkpoint,'Missing initial checkpoint version')
    fs.writeFileSync(marker,'synthetic content')
    snapshot=personal()
  }
  assert.deepEqual(personal(),snapshot)
  const memory=JSON.parse(cli('mem','01'))
  assert.equal(memory.command,'resume '+checkpoint)
  assert.equal(memory.versions[0].remaining,'Continue from the same checkpoint')
  assert.equal(cli('list','res'),cli('resume','index'))
  assert.match(prompt('@SLD help','zh-CN'),/精简指令/)
  assert.match(prompt('@SLD help','en'),/Full command/)
  assert.match(prompt('@SLD feedback'),/OFF/)
  const help=cli('help')
  assert.doesNotMatch(help,/undefined/)
  assert.equal(help.match(/^### /gm).length,5)
  assert.equal(help.split('\n').filter(row=>row.startsWith('| \x60@SLD')).length,16)
  if(stage==='upgrade'){
    assert.match(prompt('@SLD storage'),/Silent checks/)
    assert.match(prompt('@SLD off'),/paused/)
    assert.equal(prompt('@help'),'')
    assert.match(prompt('@SLD','zh-CN'),/你想做什么/)
    assert.match(prompt('取消','zh-CN'),/已取消/)
  }
  assert.deepEqual(personal(),snapshot)
  console.log('verified',JSON.stringify({stage,version,files:verified,events:expected.length,settings:'preserved',consent:'off',checkpoint:'same',commands:16}))
  fs.renameSync(market,source)
  return snapshot
}
try{
  console.log('client',codex('--version'),process.platform)
  const old=materialize(previous,'old')
  const current=materialize(ci.GITHUB_SHA,'current')
  const saved=await cycle('baseline',old)
  await cycle('upgrade',current,saved)
  await cycle('rollback',old,saved)
  // Keep the local market available until uninstall completes.
  fs.renameSync(old,market)
  plugin('remove',pkg)
  assert.deepEqual(personal(),saved)
  console.log('PASS native version round trip and cleanup')
}finally{fs.rmSync(root,{force:true,recursive:true,maxRetries:4,retryDelay:250})}
