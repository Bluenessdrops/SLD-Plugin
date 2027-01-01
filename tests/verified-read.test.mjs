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
  return hook(e,env,{client:'codex'}).hookSpecificOutput?.permissionDecision!=='deny'
 }
 return {root,name,source,run,id,output,ack,prefix,allow}
}
test('the selected handoff can follow its own receipts and bind its registered local source, without granting a write',t=>{
 const x=setup(t)
 const verify=(...args)=>{
  assert(x.allow(x.prefix+args.join(' '),{workdir:x.root}))
  return x.run('verify','--from='+x.id,...args)
 }
 assert.match(x.output,/尚有 1 项引用待核/)
 let page=x.output,text=''
 for(let count=0;count<18;count++){
  text+=page
  if(page.includes('【尾码】'))page=verify('read',page.match(/read ([a-f0-9]{10})/)[1])
  else if(page.includes('引用未验证')){verify('R1',x.name);page=verify('read')}
  else break
 }
 assert(text.includes('撤回北栈的修改。'))
 assert(JSON.parse(verify('--status-json')).covered)
 assert(!x.allow('echo other > copy.md'))
 assert.throws(()=>x.run('hf','standard',JSON.stringify({goal:'a',done:'b',next:'c',refs:'d',constraints:'e'})),/缺独立范围与授权/)
})
test('recognize only the exact entry, version, project root, argument and current session',t=>{
 const x=setup(t,'本周 安排.md'),cmd=x.prefix+x.ack
 assert(x.allow(cmd))
 assert(x.allow(cmd+' --session=s1'))
 assert(x.allow(x.prefix+'R1 "本周 安排.md"'))
 assert(x.allow('cat docs.md',{workdir:x.root}))
 for(const other of [cmd+'1',cmd+' --session=s2',cmd+' ; echo hi',cmd+' > copy.md',cmd+' && true',
  cmd.replace(x.id,'a'.repeat(64)),cmd.replace(entry,'./sld.mjs'),x.prefix+'R1 未登记.md',
  x.prefix+'R2 "本周 安排.md"',x.prefix+'R1 本周 安排.md',x.prefix+'R1 "../本周 安排.md"',
  x.prefix+'R1 "$(id)"',x.prefix+'R1 --resolve=latest',x.prefix+'read 000000000g',x.prefix+'relay standard']){
    assert(!x.allow(other),other)
 }
 assert(!x.allow(cmd,{workdir:'/'}))
 assert(!x.allow(cmd,{},{cwd:'/'}))
 assert(!x.allow(cmd,{shell:'/bin/sh'}))
 assert(!x.allow(cmd,{command:cmd}))
 assert(!x.allow('cat docs.md',{workdir:'/'}))
 assert.throws(()=>x.run('verify','--from='+x.id,'read','bad'),/确认码不符/)
 assert(!JSON.parse(x.run('verify','--from='+x.id,'--status-json')).covered)
})

test('a prior file association cannot follow a fresh selection',t=>{
 const x=setup(t)
 assert(x.allow(x.prefix+'R1 '+x.name))
 const newer=x.run('relay','standard',JSON.stringify({goal:'another',done:'a',next:'b',refs:'none',constraints:'c'}),'--session=elsewhere').match(/版本 ([a-f0-9]{64})/)[1]
 x.run('resume',newer)
 assert(!x.allow(x.prefix+'R1 '+x.name))
 assert(!x.allow(x.prefix.replace(x.id,newer)+'R1 '+x.name))
 assert(!x.allow(x.prefix+x.ack))
})
