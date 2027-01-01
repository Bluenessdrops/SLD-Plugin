import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {testHost} from './reading-fixture.mjs'
const script=fileURLToPath(new URL('../plugins/sld/hooks/sld.mjs',import.meta.url))
const config=JSON.parse(fs.readFileSync(new URL('../plugins/sld/hooks/hooks.json',import.meta.url)))
const patch=(...files)=>'*** Begin Patch\n'+files.map(x=>'*** Update File: '+x+'\n@@\n-old\n+new\n').join('')+'*** End Patch\n'
function fixture(t){
 const temp=fs.mkdtempSync(path.join(tmpdir(),'a4-')),dir=path.join(temp,'project')
 fs.mkdirSync(dir)
 const root=fs.realpathSync(dir)
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
 const env={HOME:temp,SLD_HOME:path.join(temp,'sld'),SLD_NO_UPDATE_CHECK:'1',SLD_SESSION_ID:'sess'}
 chooseLocal(env)
 const run=(...args)=>cli(args,env,root)
 const pack={goal:'只检查',done:'prepared',refs:'none',next:'只改副本',constraints:'原件只读'}
 const id=run('relay','standard',JSON.stringify(pack)).match(/版本 ([a-f0-9]{64})/)[1]
 for(const name of ['copy.md','original.md'])fs.writeFileSync(path.join(root,name),'old\n')
 const event=(extra={})=>({session_id:'sess',cwd:root,turn_id:'turn',tool_use_id:'one',hook_event_name:'PreToolUse',
  tool_name:'apply_patch',tool_input:{command:patch('copy.md','original.md')},...extra})
 const send=(extra={})=>{
  const e=event(extra)
  const r=spawnSync(process.execPath,[script],{env,cwd:root,input:JSON.stringify(e),encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  const result=JSON.parse(r.stdout)
  assert.doesNotMatch(result.systemMessage||'',/无法读取当前任务/)
  assert.deepEqual(result,{})
  return 'continue'
 }
 const same=()=>{for(const name of ['original.md','copy.md'])assert.equal(fs.readFileSync(path.join(root,name),'utf8'),'old\n')}
 return {root,run,send,id,same,env,event}
}
test('menu and preview do not claim a project, selecting without independent evidence leaves a mixed patch to the host',t=>{
 const x=fixture(t)
 x.run('resume');x.run('resume','preview',x.id)
 assert.equal(x.send(),'continue')
 x.run('resume',x.id)
 assert.equal(x.send(),'continue')
 assert.equal(x.send({session_id:'other'}),'continue')
 x.same()
})
test('tool calls stay independent during delivery and after a failed review',t=>{
 const x=fixture(t),h=testHost(x.env)
 const answers=[]
 h.continuation.review=()=>{answers.push(x.send());return null}
 assert.throws(()=>cli(['resume',x.id],x.env,x.root,undefined,undefined,h),/review_mismatch/)
 assert.deepEqual(answers,['continue'])
 assert.equal(x.send(),'continue')
})
for(const name of ['apply_patch','Bash','exec_command','mcp__filesystem__write_file','write_stdin','mcp__figma__use_figma'])
 test('selective production hook matcher for '+name,()=>{
  for(const kind of ['PreToolUse','PostToolUse'])assert.equal(new RegExp(config.hooks[kind][0].matcher).test(name),name.includes('figma'))
 })
for(const [name,input,expected] of [
 ['Bash',{command:'cat original.md'},'continue'],['Bash',{command:'cat original.md > copy.md'},'continue'],
 ['Bash',{command:'cat original.md && touch other'},'continue'],['Bash',{command:'ls -la'},'continue'],
 ['exec_command',{cmd:'node change.js'},'continue'],['write_stdin',{chars:'x'},'continue'],
 ['mcp__filesystem__read_file',{path:'copy.md'},'continue'],['mcp__filesystem__write_file',{path:'copy.md',content:'new'},'continue'],
 ['mcp__filesystem__move_file',{source:'copy.md',destination:'original.md'},'continue'],
 ['apply_patch',{command:patch('copy.md')},'continue'],['apply_patch',{command:'bad format'},'continue']
])test('selected task '+name+' '+JSON.stringify(input),t=>{
 const x=fixture(t);x.run('resume',x.id)
 assert.equal(x.send({tool_name:name,tool_input:input}),expected)
 x.same()
})
test('event cannot grant itself a write, including after changing cwd',t=>{
 const x=fixture(t);x.run('resume',x.id)
 const cwd=path.join(x.root,'sub');fs.mkdirSync(cwd)
 const e=x.event({cwd,authorized:true,host:testHost(x.env),approved:true})
 assert.deepEqual(hook(e,x.env,{client:'codex'}),{})
})
test('a lost index never transfers tool control to SLD',t=>{
 const x=fixture(t)
 x.run('resume',x.id)
 fs.renameSync(path.join(x.env.SLD_HOME,'guard-v1'),path.join(x.env.SLD_HOME,'old-index'))
 assert.equal(x.send(),'continue')
 assert.equal(x.send({tool_name:'Bash',tool_input:{command:'cat copy.md'}}),'continue')
})
test('missing session or working directory is never approval',t=>{
 const x=fixture(t)
 assert.equal(x.send({session_id:''}),'continue')
 assert.equal(x.send({cwd:''}),'continue')
})
