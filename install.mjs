// Doubao exports public snapshots. Other installers run offline.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {randomUUID,createHash} from 'node:crypto'
import {filesFor} from './adapters/build.mjs'
import {exportDoubao} from './adapters/doubao.mjs'

const base=path.dirname(fileURLToPath(import.meta.url))
const source=path.join(base,'plugins','sld')
const read=p=>fs.readFileSync(p,'utf8')
const plugin=JSON.parse(read(path.join(source,'plugin.json')))
const marker='.sld-install.json'
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const docs=['SKILL.md','prd.md','workflow.md','memory.md','learn.md','runtime.md','scripts/tasks.mjs','scripts/author-library.mjs','scripts/author-monthly.mjs','scripts/lesson-body.mjs','scripts/lesson-submission.mjs','scripts/monthly-metrics.mjs','scripts/knowledge.mjs','scripts/public-source.mjs','scripts/commands.mjs','scripts/community.mjs','scripts/learn-canvas.mjs','scripts/learn.mjs','scripts/notes.mjs','scripts/locale.mjs','scripts/memory.mjs','scripts/source.mjs','scripts/sld.mjs','scripts/router.mjs','scripts/update.mjs','scripts/review.mjs','scripts/egm-review.mjs','scripts/diagnosis.mjs','scripts/repair-plan.mjs','scripts/focus.mjs','scripts/reverification.mjs','scripts/review-card.mjs','scripts/usage.mjs','scripts/sync.mjs','scripts/ui-check.mjs','scripts/stress.mjs','scripts/archive.mjs','scripts/vault.mjs','scripts/feedback-report.mjs','scripts/single-feedback.mjs','scripts/online-intake.mjs','scripts/guide.mjs','scripts/storage-advice.mjs','scripts/sharing.mjs','scripts/experience.mjs','scripts/lesson-recall.mjs','scripts/learning-eval.mjs','scripts/skill-revision.mjs','scripts/native-review.mjs','scripts/project-folders.mjs','scripts/project-index.mjs','scripts/registry.mjs','scripts/projects.mjs','scripts/main-handoff.mjs','scripts/rules.mjs','scripts/workflows.mjs','scripts/recovery.mjs','scripts/reading.mjs','scripts/gate.mjs','scripts/targets.mjs','scripts/write-guard.mjs','scripts/continuity.mjs','scripts/pair-zip.py','scripts/private-records.mjs','scripts/prototype.mjs','scripts/recommend.mjs','scripts/references.mjs','scripts/releases.mjs','scripts/resources.mjs','scripts/acceptance.mjs']
const fail=message=>{throw new Error(message)}

export function destinations(home=os.homedir(),env=process.env){
  return {
    agy:path.join(home,'.gemini','config','plugins'),
    cursor:path.join(home,'.cursor','plugins','local'),
    'dsh-skill':path.join(env.DSH_HOME||path.join(home,'.dsh'),'skills'),
    copilot:path.join(env.COPILOT_HOME||path.join(home,'.copilot'),'skills'),
    opencode:path.join(env.XDG_CONFIG_HOME||path.join(home,'.config'),'opencode','skills'),
    cline:path.join(home,'.cline','skills'),
    kiro:path.join(home,'.kiro','skills'),
    qwen:path.join(home,'.qwen','skills'),
    openclaw:path.join(env.OPENCLAW_STATE_DIR||path.join(home,'.openclaw'),'skills'),
    devin:path.join(home,'.config','devin','skills'),
    windsurf:path.join(home,'.codeium','windsurf','skills')
  }
}

function contents(client){
  const result=new Map()
  const add=(name,file)=>result.set(name,fs.readFileSync(file))
  add('LICENSE',path.join(source,'LICENSE'))
  for(const f of docs)add((client==='agy'?'skills/sld/':'')+f,path.join(source,'skills','sld',f))
  if(client==='agy'){
    // [AGY-ONLY] Antigravity-dedicated hooks, rule priority guard, and read-only reviewer subagent.
    add('hooks.json',path.join(base,'adapters','antigravity','hooks.json'))
    add('hooks/antigravity.mjs',path.join(source,'hooks','antigravity.mjs'))
    add('rules/AGENTS.md',path.join(base,'adapters','antigravity','AGENTS.md'))
    add('agents/sld-reviewer.md',path.join(base,'adapters','antigravity','sld-reviewer.md'))
    add('README.md',path.join(base,'adapters','antigravity','README.md'))
    const {name,version,author,repository,license}=plugin
    result.set('plugin.json',Buffer.from(JSON.stringify({
      $schema:'https://antigravity.google/schemas/v1/plugin.json',
      name,version,author,repository,license,
      homepage:'https://github.com/Bluenessdrops/SLD-Plugin',
      displayName:'SLD · SelfLearningDesign',
      description:'按交付物分流需求原型和正式 UI，分别读取与验收。',
      suggestedPrompts:[
        '@sld help',
        '请用 SLD 根据原型先做一张代表稿，确认后再延展',
        '请用 SLD 梳理这个功能的关键需求规则与异常状态'
      ]
    },null,2)+'\n'))
  }
  return result
}

function existing(target,client){
  const check=fs.lstatSync(target,{throwIfNoEntry:false})
  if(!check)return null
  const refuse=()=>fail('已有同名文件、链接或手动修改。请先核对，原文件未改动。')
  if(!check.isDirectory()||check.isSymbolicLink())refuse()
  const inventory={}
  function visit(folder){
    for(const e of fs.readdirSync(folder,{withFileTypes:true})){
      const f=path.join(folder,e.name)
      const name=path.relative(target,f).split(path.sep).join('/')
      if(e.isSymbolicLink())refuse()
      if(e.isDirectory())visit(f)
      else if(!e.isFile())refuse()
      else if(name!==marker)inventory[name]=digest(fs.readFileSync(f))
    }
  }
  visit(target)
  const m=path.join(target,marker)
  if(!fs.existsSync(m))refuse()
  const prev=JSON.parse(read(m))
  if(prev.client!==client||!prev.files||Object.keys(prev.files).length!==Object.keys(inventory).length||
     Object.entries(inventory).some(([n,h])=>prev.files[n]!==h))refuse()
  return prev
}

export function hookStatus(target){
  const file=['hooks/hooks.json','hooks.json','.cursor/hooks.json'].map(f=>path.join(target,f)).find(f=>fs.existsSync(f))
  if(!file)return {declared:0,trust:'not-applicable'}
  const data=JSON.parse(read(file)),groups=data.hooks||data['sld-design']||{}
  const declared=Object.values(groups).flat().reduce((n,row)=>n+(row.hooks?.length??(row.command?1:0)),0)
  return {declared,trust:'unverified'}
}
export function install(client,destination){
  if(client==='doubao')return exportDoubao(destination)
  const dirs=destinations()
  if(!Object.hasOwn(dirs,client))fail('node install.mjs <doubao|'+Object.keys(dirs).join('|')+'> [--output DIR]')
  const parent=destination?path.resolve(destination):dirs[client]
  if(!path.isAbsolute(parent))fail('目标目录必须为绝对路径。')
  const target=path.join(parent,'sld')
  const files=['agy','dsh-skill'].includes(client)?contents(client):filesFor(client,target)
  const inventory=Object.fromEntries([...files].map(([n,b])=>[n,digest(b)]))
  const prev=existing(target,client)
  if(prev&&prev.version===plugin.version&&JSON.stringify(prev.files)===JSON.stringify(inventory))
    return {target,version:prev.version,unchanged:true,hooks:hookStatus(target)}
  // Stage next to the plugins directory, so partial installs and backups are never discovered.
  const id=randomUUID()
  const stage=path.join(parent,'..','.sld-stage-'+id)
  const backup=path.join(parent,'..','.sld-backup-'+id)
  fs.mkdirSync(parent,{recursive:true})
  fs.mkdirSync(stage)
  for(const [name,data] of files){
    const f=path.join(stage,name)
    fs.mkdirSync(path.dirname(f),{recursive:true})
    fs.writeFileSync(f,data,{flag:'wx'})
  }
  fs.writeFileSync(path.join(stage,marker),JSON.stringify({client,version:plugin.version,files:inventory})+'\n',{flag:'wx'})
  if(prev)fs.renameSync(target,backup)
  try{fs.renameSync(stage,target)}
  catch(error){
    if(prev&&!fs.existsSync(target))fs.renameSync(backup,target)
    throw error
  }
  return {target,version:plugin.version,hooks:hookStatus(target),backup:prev?backup:undefined}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [target,...args]=process.argv.slice(2)
    if(args.length&&(args.length!==2||args[0]!=='--output'||!args[1]))fail('可选参数为 --output <上级目录>。')
    const result=install(target,args[1])
    if(!args.length&&target!=='doubao'){
      console.log('SLD '+result.version+' · '+target+' · 新会话输入 @SLD')
      if(result.hooks?.declared)console.log('⚠ 请在客户端核对 '+result.hooks.declared+' 项 Hooks 的启用与信任状态。')
    }else console.log(JSON.stringify(result,null,2))
    if(args.length||target==='doubao')console.log(target==='doubao'?'已生成个人插件工程。请核对内容后在工程目录运行 dbx upload。尚未上传。':
      args.length?'已生成本地目录。':['agy','cursor'].includes(target)?'请在客户端中检查插件和钩子，再开新会话。':'仅安装了技能。请手动执行阅读与验收流程。')
  }catch(e){console.error('SLD · '+e.message);process.exitCode=1}
}
