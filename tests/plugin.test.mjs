import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {home,safePath,profile,selectSource,accessDenied,describe} from '../plugins/sld/skills/sld/scripts/source.mjs'

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={SLD_HOME:path.join(root,'user')}
  const event={session_id:'demo',cwd:root,turn_id:'t1'}
  const run=(hook_event_name,props)=>hook({...event,hook_event_name,...props},env)
  return {env,root,run}
}

test('fresh installs only request the public repository and never write a profile',t=>{
  const {env,root}=fixture(t)
  const seen=[]
  const src=selectSource(env,profile(env),undefined,(_,p)=>{seen.push(p);return {id:'a'.repeat(40)}})
  assert.deepEqual(seen,[{repository:'Bluenessdrops/SelfLearningDesign-Public'}])
  assert.match(describe(src),/公开库 .*--pin=public:/s)
  assert.deepEqual(fs.readdirSync(root),[])
})

test('legacy profiles never probe private repositories or bring in a private plan',t=>{
  const {env}=fixture(t)
  const id='a'.repeat(40)
  for(const mode of ['design','prd']){
    const legacy={repository:'example/team',prd:mode==='prd',plan:{base:['internal.md']}}
    const seen=[]
    const load=(_,p,commit)=>{seen.push([p,commit]);return {id}}
    const src=selectSource(env,legacy,undefined,load)
    const pin=describe(src).split('--pin=')[1]
    assert(selectSource(env,legacy,pin,load).public)
    assert.deepEqual(seen,[[profile(env,mode),undefined],[profile(env,mode),id]])
  }
})

test('public source failures never switch to private rules',()=>{
  const p={repository:'example/team'}
  for(const code of ['SLD_ACCESS','ENETUNREACH','BAD_PLAN']){
    const error=Object.assign(new Error('test'),{code})
    let calls=0
    assert.throws(()=>selectSource({},p,undefined,()=>{calls++;throw error}),e=>e===error)
    assert.equal(calls,1)
  }
  for(const pin of ['public:bad','b'.repeat(40)])assert.throws(()=>selectSource({},p,pin),/无效版本/)
  assert(accessDenied('fatal: unable to get password from user'))
  assert(accessDenied("fatal: could not read Username for 'https://github.com': terminal prompts disabled"))
  assert(accessDenied('remote: Repository not found.'))
  assert(!accessDenied('Could not resolve host: github.com'))
  assert(!accessDenied('SSL certificate problem'))
})

test('Codex Interrupt hook uses the supported three-second timeout without clamping',()=>{
  const file=new URL('../plugins/sld/hooks/hooks.json',import.meta.url)
  const {hooks}=JSON.parse(fs.readFileSync(file,'utf8'))
  assert.deepEqual(hooks.Interrupt.flatMap(group=>group.hooks.map(hook=>hook.timeout)),[3])
})

test('no bundled knowledge',()=>{
  const plugin=fileURLToPath(new URL('../plugins/sld/',import.meta.url))
  function list(dir){
    return fs.readdirSync(dir,{withFileTypes:true}).flatMap(x=>{
      const f=path.join(dir,x.name)
      assert(!x.isSymbolicLink())
      return x.isDirectory()?list(f):[path.relative(plugin,f).split(path.sep).join('/')]
    })
  }
  assert.deepEqual(list(plugin).sort(),[
    'LICENSE','hooks/hooks.json','hooks/review.mjs','hooks/sld.mjs','hooks/monitor.mjs','hooks/bridge.mjs','hooks/confirm-append.mjs','hooks/antigravity.mjs','plugin.json','skills/sld/SKILL.md',
    'skills/sld/agents/openai.yaml','skills/sld/scripts/sld.mjs','skills/sld/scripts/commands.mjs','skills/sld/scripts/community.mjs','skills/sld/scripts/learn-canvas.mjs','skills/sld/scripts/learn.mjs','skills/sld/scripts/notes.mjs','skills/sld/learn.md','skills/sld/scripts/update.mjs','skills/sld/scripts/review.mjs','skills/sld/scripts/egm-review.mjs','skills/sld/scripts/diagnosis.mjs','skills/sld/scripts/repair-plan.mjs','skills/sld/scripts/focus.mjs','skills/sld/scripts/reverification.mjs','skills/sld/scripts/review-card.mjs','skills/sld/scripts/vault.mjs','skills/sld/scripts/usage.mjs',
    'skills/sld/scripts/tasks.mjs','skills/sld/scripts/author-library.mjs','skills/sld/scripts/author-monthly.mjs','skills/sld/scripts/lesson-body.mjs','skills/sld/scripts/lesson-submission.mjs','skills/sld/scripts/monthly-metrics.mjs','skills/sld/scripts/knowledge.mjs','skills/sld/scripts/public-source.mjs','skills/sld/scripts/online-intake.mjs','skills/sld/scripts/source.mjs','skills/sld/memory.md','skills/sld/runtime.md','skills/sld/scripts/locale.mjs','skills/sld/scripts/memory.mjs','skills/sld/scripts/router.mjs','skills/sld/scripts/sync.mjs','skills/sld/scripts/ui-check.mjs','skills/sld/scripts/stress.mjs','skills/sld/scripts/archive.mjs','skills/sld/scripts/feedback-report.mjs','skills/sld/scripts/single-feedback.mjs','skills/sld/scripts/guide.mjs','skills/sld/scripts/storage-advice.mjs','skills/sld/scripts/sharing.mjs','skills/sld/scripts/experience.mjs','skills/sld/scripts/lesson-recall.mjs','skills/sld/scripts/learning-eval.mjs','skills/sld/scripts/skill-revision.mjs','skills/sld/scripts/native-review.mjs','skills/sld/scripts/project-folders.mjs','skills/sld/scripts/project-index.mjs','skills/sld/scripts/registry.mjs','skills/sld/scripts/projects.mjs','skills/sld/scripts/main-handoff.mjs','skills/sld/scripts/rules.mjs','skills/sld/scripts/workflows.mjs','skills/sld/scripts/recovery.mjs','skills/sld/scripts/reading.mjs','skills/sld/scripts/gate.mjs','skills/sld/scripts/targets.mjs','skills/sld/scripts/write-guard.mjs','skills/sld/scripts/continuity.mjs','skills/sld/scripts/pair-zip.py','skills/sld/scripts/private-records.mjs','skills/sld/scripts/prototype.mjs','skills/sld/scripts/recommend.mjs','skills/sld/scripts/references.mjs','skills/sld/scripts/releases.mjs','skills/sld/scripts/resources.mjs','skills/sld/scripts/acceptance.mjs','skills/sld/prd.md','skills/sld/workflow.md'
  ].sort())
})

test('credentials, arbitrary URLs and unsafe paths are rejected',t=>{
  const {env,root}=fixture(t)
  chooseLocal(env)
  for(const s of ['https://example.org/a/b','token@github.com/a/b','x/../y','a/b?secret','file:///tmp','x/..']){
    assert.throws(()=>cli(['configure',s],env,root),/OWNER\/REPO/)
  }
  for(const p of ['../bad','D:/absolute','a\\b','/file','A/.git/HEAD','a/NUL.txt','a/b.','a//x']){
    assert.throws(()=>safePath(p))
  }
  assert.equal(safePath('docs/guide.md'),'docs/guide.md')
  assert.throws(()=>home({SLD_HOME:'relative'}))
  assert.deepEqual(fs.readdirSync(root),['user'])
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),['portable'])
})

test('explicit request blocks early writes, leaving unrelated work alone',t=>{
  const {run,env,root}=fixture(t)
  chooseLocal(env)
  fs.writeFileSync(path.join(env.SLD_HOME,'profile.json'),'{}')
  const draft={tool_name:'mcp__figma__use_figma',tool_input:{description:'[SLD:draft] example'}}
  assert.deepEqual(run('UserPromptSubmit',{prompt:'hello'}),{})
  assert.deepEqual(run('PreToolUse',draft),{})
  const r=run('UserPromptSubmit',{prompt:'$sld:sld design',ui_locale:'zh-CN'})
  assert.match(r.hookSpecificOutput.additionalContext,/从零开始设计/)
  assert.match(run('UserPromptSubmit',{prompt:'A'}).hookSpecificOutput.additionalContext,/source design/)
  assert.deepEqual(profile(env),{repository:'Bluenessdrops/SelfLearningDesign-Public'})
  for(const tool of [draft,{tool_name:'image_gen__imagegen'}]){
    assert.equal(run('PreToolUse',tool).hookSpecificOutput.permissionDecision,'deny')
  }
  assert.deepEqual(run('PreToolUse',{tool_name:'mcp__figma__get_screenshot'}),{})
  assert.deepEqual(run('PreToolUse',{...draft,turn_id:'t2'}),{})
})

test('an existing configuration is preserved',t=>{
  const {env,root}=fixture(t)
  chooseLocal(env)
  const profile=path.join(env.SLD_HOME,'profile.json')
  fs.writeFileSync(profile,'{}')
  assert.throws(()=>cli(['configure','example/docs'],env,root),/已有配置/)
  assert.equal(fs.readFileSync(profile,'utf8'),'{}')
})
