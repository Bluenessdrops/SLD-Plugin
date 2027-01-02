import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
const entry=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
function setup(t,name='当班安排.md'){
 const home=fs.mkdtempSync(path.join(tmpdir(),'sld-check-'))
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
 const root=fs.realpathSync(home),env={HOME:home,SLD_HOME:path.join(home,'store'),SLD_SESSION_ID:'s1',SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const source='工单'.repeat(2600)+'撤回北栈的修改。'
 fs.writeFileSync(path.join(root,name),source)
 const pack={goal:'交班',done:'校对',next:'核对草稿',refs:name,constraints:'约束。'.repeat(1468),
   files:[{path:name,purpose:'本次范围',role:'requirement'}]}
 const run=(...args)=>cli(args,env,root)
 const id=run('relay','standard',JSON.stringify(pack)).match(/版本 ([a-f0-9]{64})/)[1]
 const output=run('resume',id)
 const ack=output.match(/read [a-f0-9]{10}/)[0]
 const prefix='node "'+entry+'" verify --from='+id+' '
 const allow=(cmd,input={},extra={})=>{
  const e={cwd:root,session_id:'s1',hook_event_name:'PreToolUse',tool_name:'exec_command',tool_input:{cmd,...input},...extra}
  assert.deepEqual(hook(e,env,{client:'codex'}),{})
  assert.deepEqual(hook({...e,hook_event_name:'PostToolUse',tool_response:{error:'test'}},env,{client:'codex'}),{})
  return true
 }
 const stop=()=>hook({cwd:root,session_id:'s1',hook_event_name:'Stop'},env,{client:'codex'})
 const prompt=(prompt='继续执行')=>hook({cwd:root,session_id:'s1',hook_event_name:'UserPromptSubmit',prompt},env,{client:'codex'})
 return {root,name,source,run,id,output,ack,prefix,allow,stop,prompt}
}
test('the selected handoff can follow its own receipts and bind its registered local source, without granting a write',t=>{
 const x=setup(t)
 const verify=(...args)=>{
  assert(x.allow(x.prefix+args.join(' '),{workdir:x.root}))
  return x.run('verify','--from='+x.id,...args)
 }
 assert.equal(x.stop().decision,'block')
 assert.match(x.prompt().hookSpecificOutput.additionalContext,/接手前必须逐段/)
 assert.throws(()=>x.run('start','prd','test','local','document','--pin=prd:'+'a'.repeat(40)),/先完成阅读/)
 assert.throws(()=>x.run('continue'),/先完成阅读/)
 assert.match(x.output,/尚有 1 项引用待核/)
 let page=x.output,text=''
 for(let count=0;count<18;count++){
  text+=page
  if(page.includes('【尾码】')){
    assert.throws(()=>x.run('continue'),/先完成阅读/)
    assert.match(x.prompt().hookSpecificOutput.additionalContext,new RegExp(x.id))
    page=verify('read',page.match(/read ([a-f0-9]{10})/)[1])
  }
  else if(page.includes('引用未验证')){verify('R1',x.name);page=verify('read')}
  else break
 }
 assert(text.includes('撤回北栈的修改。'))
 assert(JSON.parse(verify('--status-json')).covered)
 assert.deepEqual(x.stop(),{})
 assert(x.allow('echo other > copy.md'))
 assert.match(x.run('continue'),/可以续做/)
 fs.writeFileSync(path.join(x.root,x.name),'不同的需求')
 assert.throws(()=>x.run('continue'),/必读原文/)
 fs.writeFileSync(path.join(x.root,x.name),x.source)
 assert.match(x.run('hf','standard',JSON.stringify({goal:'a',done:'b',next:'c',refs:'d',constraints:'e'})),/普通交接已保存/)
})
test('tool variants are ignored while bad reading receipts still fail',t=>{
 const x=setup(t,'本周 安排.md'),cmd=x.prefix+x.ack
 assert(x.allow(cmd))
 assert(x.allow(cmd+' --session=s1'))
 assert(x.allow(x.prefix+'R1 "本周 安排.md"'))
 assert(x.allow('cat docs.md',{workdir:x.root}))
 for(const other of [cmd+'1',cmd+' --session=s2',cmd+' ; echo hi',cmd+' > copy.md',cmd+' && true',
  cmd.replace(x.id,'a'.repeat(64)),cmd.replace(entry,'./sld.mjs'),x.prefix+'R1 未登记.md',
  x.prefix+'R2 "本周 安排.md"',x.prefix+'R1 本周 安排.md',x.prefix+'R1 "../本周 安排.md"',
  x.prefix+'R1 "$(id)"',x.prefix+'R1 --resolve=latest',x.prefix+'read 000000000g',x.prefix+'relay standard']){
    assert(x.allow(other),other)
 }
 assert(x.allow(cmd,{workdir:'/'}))
 assert(x.allow(cmd,{},{cwd:'/'}))
 assert(x.allow(cmd,{shell:'/bin/sh'}))
 assert(x.allow(cmd,{command:cmd}))
 assert(x.allow('cat docs.md',{workdir:'/'}))
 assert.throws(()=>x.run('verify','--from='+x.id,'read','bad'),/确认码不符/)
 assert(!JSON.parse(x.run('verify','--from='+x.id,'--status-json')).covered)
})

test('tool events cannot acknowledge a new selection',t=>{
 const x=setup(t)
 assert(x.allow(x.prefix+'R1 '+x.name))
 const newer=x.run('relay','standard',JSON.stringify({goal:'another',done:'a',next:'b',refs:'none',constraints:'c'}),'--session=elsewhere').match(/版本 ([a-f0-9]{64})/)[1]
 x.run('resume',newer)
 assert(x.stop().reason.includes(newer))
 assert(x.allow(x.prefix+'R1 '+x.name))
 assert(x.allow(x.prefix.replace(x.id,newer)+'R1 '+x.name))
 assert(x.allow(x.prefix+x.ack))
})

test('checkpoint command text is never policed by the hook', {skip:process.platform==='win32'}, t=>{
 const x=setup(t)
 const payload={goal:'项目',done:'进展',constraints:'规则',next:'下一步',refs:'资料'}
 const header='node "'+entry+'" relay standard - --from='+x.id+" --session=s1 <<'SLD_HANDOFF'"
 const cmd=header+'\n'+JSON.stringify(payload)+'\nSLD_HANDOFF'
 assert(x.allow(cmd))
 for(const bad of [cmd+'\nother',cmd.replace('s1 ','s2 '),cmd.replace(x.id,'f'.repeat(64)),
    cmd.replaceAll("'",""),cmd.replace('relay standard','start prd'),cmd.replace(entry,entry+'2'),
    cmd.replace('进展','\nSLD_HANDOFF\nother'),header+'\n{"files":[]}\nSLD_HANDOFF']){
  assert.equal(x.allow(bad),true,bad)
 }
 assert.equal(x.allow(cmd,{shell:'other'}),true)
 assert.equal(x.allow(cmd,{workdir:'/'}),true)
 assert.equal(x.allow(cmd,{}, {agent_type:'subagent'}),true)
})

test('V03 carry a middle correction and a late attachment change across processes without sharing a read receipt',t=>{
 const base=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-long-')))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const env={HOME:base,SLD_HOME:path.join(base,'profile'),SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const {execFileSync}=processTools
 const call=(session,...args)=>execFileSync(process.execPath,[entry,...args],{
   env:{...env,SLD_SESSION_ID:session},cwd:base,encoding:'utf8',stdio:['pipe','pipe','pipe']})
 const input={goal:'核对排班',done:'甲组记录。'.repeat(850)+'中段改口：甲组暂缓，转乙组。'+'乙组记录。'.repeat(850),
   next:'检查例外',constraints:'只读',refs:'轮值.md',files:[{path:'轮值.md',purpose:'限制',role:'requirement'}]}
 fs.writeFileSync(path.join(base,input.refs),'时间记录。'.repeat(1700)+'附件修订：乙组周日也暂缓。')
 const id=call('send','relay','standard',JSON.stringify(input)).match(/版本 ([a-f0-9]{64})/)[1]
 const check=(...args)=>call('read','verify','--from='+id,...args)
 let page=call('read','resume',id),all=''
 for(let i=0;i<48;i++){
   all+=page
   const mark=page.match(/read ([a-f0-9]{10})/)
   if(page.includes('【尾码】'))page=check('read',mark[1])
   else if(page.includes('引用未验证')){check('R1',input.refs);page=check('read')}
   else break
 }
 assert(all.includes('中段改口：甲组暂缓，转乙组。')&&all.includes('附件修订：乙组周日也暂缓。'))
 assert.equal(JSON.parse(check('--status-json')).covered,true)
 assert.match(call('fresh','resume',id),/【尾码】/)
 assert.equal(JSON.parse(call('fresh','verify','--from='+id,'--status-json')).covered,false)
})
import * as processTools from 'node:child_process'
