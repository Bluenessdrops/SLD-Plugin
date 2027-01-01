import {chooseLocal} from './storage-fixture.mjs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {lookup,projectHeads,appendTasks,generalRelay,relay} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {dispatch} from '../plugins/sld/hooks/bridge.mjs'
import {reviewText,macChoice,windowsLaunch} from '../plugins/sld/hooks/confirm-append.mjs'
import {testHost} from './reading-fixture.mjs'

// Test-only stand-in at the native presentation boundary. No real desktop
// approval, account, profile, network or synchronization service is used.
const accept=({challenge,digest})=>({challenge,digest})
test('macOS accepts the string return codes observed from AppKit only with a checked, complete view',()=>{
 for(const button of ['1001',1001]){
  for(const on of ['1',1])assert.equal(macChoice(button,on,true),'confirmed')
  for(const off of ['0',0,undefined,-1])assert.equal(macChoice(button,off,true),'unchecked')
  assert.equal(macChoice(button,'1',false),'changed')
 }
 for(const button of ['1000',1000])assert.equal(macChoice(button,1,true),'cancel')
 for(const code of ['1001x','',-1,null,undefined])assert.equal(macChoice(code,1,true),'unknown')
})
test('Windows uses a visible STA host and one line of data independent of pipe EOF',()=>{
 const sample=JSON.stringify({title:'窗口',text:'第一行\n🔴 待办\n'.repeat(1000)})
 const {exe,args,windowsHide,input}=windowsLaunch('C:\\Windows',sample)
 assert.equal(exe,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
 assert.equal(windowsHide,false)
 assert(args.includes('-STA'))
 assert.equal(args[args.indexOf('-WindowStyle')+1],'Normal')
 assert.equal(input,Buffer.from(sample).toString('base64')+'\n')
 const script=Buffer.from(args.at(-1),'base64').toString('utf16le')
 assert(!script.includes(sample))
 assert(script.includes('[Console]::In.ReadLine()'))
 assert(!script.includes('ReadToEnd'))
 assert(script.includes('$form.Add_Shown'))
 assert(script.includes('$form.ShowInTaskbar=$true'))
})
const request='@sld hf 追加\n01 位置\n02 阅读\n03 续存'
function fixture(t,{attachment=false,folder=false,read=true}={}){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-owner-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const env={HOME:root,SLD_HOME:path.join(root,'data'),SLD_SESSION_ID:'one',SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const run=(...args)=>cli(args,env,root)
 const target=path.join(root,'drive')
 if(folder){
  fs.mkdirSync(target)
  run('sync','set','general','folder',target)
 }else run('sync','set','general','local')
 const raw={goal:'测试项目',done:'原文保持',next:'- [ ] 🔴 A\n- [ ] 🔴 B\n- [ ] 🔴 C\n- [x] D',
   constraints:'不可替换',refs:'仅核对清单',attempts:'失败记录',reasons:'旧决定'}
 const doc=path.join(root,'材料.md')
 if(attachment){
   fs.writeFileSync(doc,'材料'.repeat(1800)+'末尾纠正')
   raw.files=[{path:'材料.md',role:'requirement',purpose:'测试'}]
 }
 const id=run('relay','full',JSON.stringify(raw)).match(/版本 ([a-f0-9]{64})/)[1]
 const parent=lookup(env,'general',id,true)
 let body=run('res',id)
 const verify=(...args)=>run('verify','--from='+id,...args)
 if(read){
   if(attachment)verify('R1','材料.md')
   for(let i=0;i<10;i++){
    const token=body.match(/【尾码】.* read ([a-f0-9]{10})/)?.[1]
    if(!token)break
    body=verify('read',token)
   }
   assert(JSON.parse(verify('--status-json')).covered)
 }
 const entry={hook_event_name:'UserPromptSubmit',cwd:root,session_id:'one',turn_id:'now',prompt:request}
 const send=(confirmAppend,extra={},opts={})=>hook({...entry,...extra},env,
   {client:'codex',confirmAppend,...opts}).hookSpecificOutput?.additionalContext||''
 const heads=()=>projectHeads(env,'general').heads.map(h=>h.id)
 return {root,env,run,raw,parent,id,entry,send,heads,doc,target,verify}
}
test('explicit user review binds session, original, exact delta, references and folder; one successor only',t=>{
 const x=fixture(t,{attachment:true,folder:true})
 let called=0
 const result=x.send(q=>{
  called++
  const text=reviewText(q)
  for(const line of [x.target,x.id,x.parent.task,'原文保持','末尾纠正','不可替换','旧决定','材料.md','03 续存'])assert(text.includes(line),line)
  assert.deepEqual(q.additions,['01 位置','02 阅读','03 续存'].map(a=>'- [ ] 🔴 '+a))
  return accept(q)
 },{prompt:request+'\nA\n- [ ] 🔴 03 续存\nD'})
 assert.match(result,/已追加 3 项/)
 assert.equal(called,1)
 const id=result.match(/\n版本 ([a-f0-9]{64})/)[1]
 const saved=lookup(x.env,'general',id,true)
 assert.deepEqual(saved.parents,[x.id])
 assert.equal(saved.task,x.parent.task)
 assert.deepEqual(saved.relay,{...x.parent.relay,data:{...x.parent.relay.data,
   next:'- [ ] 🔴 01 位置\n- [ ] 🔴 02 阅读\n- [ ] 🔴 03 续存\n'+x.raw.next}})
 assert.deepEqual(lookup(x.env,'general',x.id),x.parent)
 assert.match(x.send(()=>{called++;return null}),/未重复写入/)
 assert.deepEqual(x.heads(),[id])
 assert.equal(called,1)
 const peer={...x.env,SLD_HOME:path.join(x.root,'peer')}
 cli(['sync','set','general','folder',x.target],peer,x.root)
 assert.deepEqual(lookup(peer,'general',id,true),saved)
 const patch=hook({...x.entry,hook_event_name:'PreToolUse',tool_name:'exec_command',tool_input:{cmd:'echo hi > out'}},x.env,{client:'codex'})
 assert.deepEqual(patch,{})
})
test('a normal save does not require an owner dialog or grant event permissions',t=>{
 const x=fixture(t)
 assert.match(x.send(undefined,{approved:true,confirmAppend:accept,host:{readOnly:false}}),/未连接系统确认/)
 assert.equal(JSON.parse(x.verify('--status-json')).covered,true)
 const id=x.run('hf','full',JSON.stringify(x.raw)).match(/版本 ([a-f0-9]{64})/)[1]
 assert.deepEqual(lookup(x.env,'general',id,true).parents,[x.id])
 assert.deepEqual(x.heads(),[id])
})
test('a missing receipt blocks the dialog',t=>{
 const x=fixture(t,{read:false})
 let asked=false
 assert.match(x.send(()=>{asked=true}),/未读完/)
 assert(!asked)
 assert.deepEqual(x.heads(),[x.id])
})
for(const [name,decision] of [
 ['cancel',()=>null],['reject stale confirmation',q=>({...accept(q),challenge:'old'})],
 ['reject altered payload',q=>({...accept(q),digest:'changed'})],
 ['no desktop',()=>{throw Error('no desktop')}],['review timeout',()=>{throw Error('系统确认窗口超时')}],['event reply only',()=>true]
])test(name+' leaves the selected parent intact',t=>{
 const x=fixture(t)
 const result=x.send(decision)
 assert.doesNotMatch(result,/已追加/)
 assert.equal(result.startsWith('已取消本次追加'),name==='cancel')
 assert.deepEqual(x.heads(),[x.id])
 assert.match(x.send(accept),/已追加 3 项/)
})
for(const [name,change] of [
 ['interrupt',x=>hook({...x.entry,hook_event_name:'Interrupt'},x.env,{client:'codex'})],
 ['another turn',x=>hook({...x.entry,prompt:'stop',turn_id:'other'},x.env,{client:'codex'})],
 ['changed folder',x=>x.run('sync','set','general','local')],
 ['changed source',x=>fs.writeFileSync(x.doc,'已替换')],
 ['missing source',x=>fs.unlinkSync(x.doc)]
])test('recheck after review blocks '+name,t=>{
 const x=fixture(t,{attachment:true,folder:true})
 let called=false
 const result=x.send(q=>{called=true;change(x);return accept(q)})
 assert(called)
 assert.doesNotMatch(result,/已追加/)
 assert.deepEqual(x.heads(),[x.id])
})
test('a new sibling saved by another device during confirmation wins',t=>{
 const x=fixture(t,{folder:true})
 const peer={...x.env,SLD_HOME:path.join(x.root,'another'),SLD_SESSION_ID:'two'}
 cli(['sync','set','general','folder',x.target],peer,x.root)
 let newer
 const result=x.send(q=>{
  newer=cli(['hf','full',JSON.stringify({...x.raw,done:'peer'}),'--from='+x.id],peer,x.root,undefined,undefined,testHost(peer))
  return accept(q)
 })
 assert.match(result,/版本已变化/)
 assert.deepEqual(x.heads(),[newer.match(/版本 ([a-f0-9]{64})/)[1]])
})
test('other sessions, stale selections, subagents and readonly hooks cannot prompt',t=>{
 const x=fixture(t)
 let called=0
 fs.mkdirSync(x.target)
 for(const e of [{session_id:'two'},{cwd:x.target},{agent_type:'subagent'},{prompt:'@sld hf 追加'},{prompt:'@sld hf 追加 text'}])
   x.send(()=>called++,e)
 x.send(()=>called++,{},{readOnly:true})
 x.send(()=>called++,{},{viaSkill:true})
 assert.equal(called,0)
 assert.deepEqual(x.heads(),[x.id])
})
test('no credential, hidden control, checked-off or oversized rows',t=>{
 const x=fixture(t)
 for(const v of ['- [x] done','token=example','hidden\u202ehello','x'.repeat(12000)])
   assert.throws(()=>appendTasks(x.parent.relay,[v]))
 assert.equal(appendTasks(x.parent.relay,['A','B','D']),null)
})

test('in-process controller uses the live continuation gate, with no downgrade on rejection',async t=>{
 const x=fixture(t,{attachment:true})
 const host=testHost(x.env)
 const before=host.continuation.snapshot
 const send=async()=> (await dispatch(x.entry,x.env,host)).hookSpecificOutput.additionalContext
 host.continuation.snapshot=q=>({...before(q),approved:{action:'relay',payload:{changed:true}}})
 assert.match(await send(),/action_denied/)
 assert.deepEqual(x.heads(),[x.id])
 host.continuation.snapshot=q=>({...before(q),retained:undefined})
 assert.match(await send(),/retention_unknown/)
 assert.deepEqual(x.heads(),[x.id])
 host.continuation.snapshot=before
 assert.match(await send(),/宿主核准后已追加 3 项/)
 assert.match(host.chunks.map(x=>x.text).join(''),/末尾纠正/)
 assert.deepEqual(lookup(x.env,'general',x.heads()[0]).relay.files,x.parent.relay.files)
})
test('a managed socket does not fall back to a standalone dialog',async t=>{
 const x=fixture(t)
 const result=await dispatch({...x.entry,generalHost:{approved:true}},{...x.env,SLD_WRITE_SOCKET:'unavailable'})
 assert.match(result.hookSpecificOutput.additionalContext,/未连接系统确认/)
 assert.deepEqual(x.heads(),[x.id])
})

test('a later turn invalidates a managed review even if the provider retains the old context',async t=>{
 const x=fixture(t)
 const host=testHost(x.env),review=host.continuation.review
 host.continuation.review=q=>{
  hook({...x.entry,hook_event_name:'Interrupt'},x.env,{client:'codex'})
  return review(q)
 }
 const out=await dispatch(x.entry,x.env,host)
 assert.match(out.hookSpecificOutput.additionalContext,/会话已变化/)
 assert.deepEqual(x.heads(),[x.id])
})
test('the append does not publish another queued handoff',t=>{
 const x=fixture(t,{folder:true})
 const history=path.join(x.target,'SLD','general','history')
 // Stage a valid pending handoff without running the CLI's automatic flush.
 const pack=relay('standard',{goal:'private',done:'a',next:'b',refs:'c',constraints:'d'})
 const other=generalRelay(x.env,pack).match(/版本 ([a-f0-9]{64})/)[1]
 assert.match(x.send(accept),/已追加 3 项/)
 assert(!fs.existsSync(path.join(history,other+'.json')))
 assert(!fs.existsSync(path.join(history,other+'.md')))
})
test('a changed selection during confirmation cannot borrow this approval',t=>{
 const x=fixture(t)
 const other=cli(['relay','standard',JSON.stringify({goal:'other',done:'a',next:'b',refs:'c',constraints:'d'})],
   {...x.env,SLD_SESSION_ID:'other'},x.root).match(/版本 ([a-f0-9]{64})/)[1]
 const result=x.send(q=>{x.run('res',other);return accept(q)})
 assert.match(result,/会话已变化/)
 assert.deepEqual(new Set(x.heads()),new Set([x.id,other]))
})

test('serialized hard breaks trigger exactly one owner dialog, preserving paths',t=>{
 const x=fixture(t)
 const prompt=['@sld hf 追加\\','\\','读取 C:\\work\\','第二项'].join('\r\n')
 let calls=0
 const out=x.send(q=>{
  calls++
  assert.deepEqual(q.additions,['- [ ] 🔴 读取 C:\\work\\','- [ ] 🔴 第二项'])
  return accept(q)
 },{prompt})
 assert.match(out,/已追加 2 项/)
 assert.equal(calls,1)
})
test('pinned standalone save preserves tasks and attachments without claiming a read or granting edits',t=>{
 const x=fixture(t,{folder:true,read:false,attachment:true})
 const data={...x.parent.relay.data,next:'- [ ] 新工作',done:'本轮进度'}
 const args=['relay','full',JSON.stringify(data),'--from='+x.id]
 assert.equal(JSON.parse(x.verify('--status-json')).covered,false)
 const result=x.run(...args)
 const id=result.match(/版本 ([a-f0-9]{64})/)[1]
 const saved=lookup(x.env,'general',id,true)
 assert.deepEqual(saved.parents,[x.id])
 assert.equal(saved.task,x.parent.task)
 assert.deepEqual(saved.relay.files,x.parent.relay.files)
 assert.match(saved.relay.data.next,/新工作[\s\S]*🔴 A[\s\S]*🔴 B[\s\S]*🔴 C/)
 assert.equal(saved.relay.data.done,data.done)
 assert.equal(x.run(...args),result)
 assert.deepEqual(x.heads(),[id])
 const peer={...x.env,SLD_HOME:path.join(x.root,'other')}
 cli(['sync','set','general','folder',x.target],peer,x.root)
 assert.deepEqual(lookup(peer,'general',id,true),saved)
 const stop=hook({...x.entry,hook_event_name:'Stop'},x.env,{client:'codex'})
 assert.deepEqual(stop,{})
 assert.throws(()=>x.run('continue'),new RegExp(x.id))
 assert.equal(JSON.parse(x.verify('--status-json')).covered,false)
 const state=JSON.parse(x.run('verify','--from='+id,'--status-json'))
 assert.equal(state.covered,false)
 assert(!('writePermission' in state))
 const denied=hook({...x.entry,hook_event_name:'PreToolUse',tool_name:'exec_command',tool_input:{cmd:'echo hi > out'}},x.env,{client:'codex'})
 assert.deepEqual(denied,{})
})
test('standalone save validates the current parent and rejects sensitive fields',t=>{
 const x=fixture(t)
 const save=(env=x.env,host,data=x.raw,id=x.id)=>cli(['relay','full',JSON.stringify(data),'--from='+id],env,x.root,undefined,undefined,host)
 assert.throws(()=>save(x.env,{readOnly:true}))
 assert.throws(()=>save(x.env,undefined,{...x.raw,done:'password=example'}))
 assert.throws(()=>save(x.env,undefined,x.raw,'0'.repeat(64)))
 assert.deepEqual(x.heads(),[x.id])
 save()
 assert.throws(()=>save(x.env,undefined,{...x.raw,done:'stale'}))
})

test('a successor retains omitted historical constraints separately from current decisions',t=>{
 const x=fixture(t,{folder:true,read:false})
 const data={...x.parent.relay.data,constraints:'新增约束',reasons:'新决定'}
 const id=x.run('relay','full',JSON.stringify(data),'--from='+x.id).match(/版本 ([a-f0-9]{64})/)[1]
 const incoming=x.run('resume',id,'--session=next')
 assert.match(incoming,/历史需求与纠正/)
 assert.match(incoming,/不可替换/)
 assert.match(incoming,/旧决定/)
 assert.match(incoming,/新决定/)
 assert.throws(()=>x.run('relay','full',JSON.stringify({...data,done:'迟到'}),'--from='+x.id))
 assert.deepEqual(x.heads(),[id])
})

test('finishing a pinned parent after saving satisfies the reading check without changing the head',t=>{
 const x=fixture(t,{folder:true,read:false})
 const result=x.run('relay','full',JSON.stringify({...x.parent.relay.data,done:'进展'}),'--from='+x.id)
 const id=result.match(/版本 ([a-f0-9]{64})/)[1]
 const stop=()=>hook({...x.entry,hook_event_name:'Stop'},x.env,{client:'codex'})
 assert.deepEqual(stop(),{})
 assert.throws(()=>x.run('continue'),/必须逐段/)
 let page=x.verify('read')
 for(let i=0;i<10&&page.includes('【尾码】');i++)page=x.verify('read',page.match(/read ([a-f0-9]{10})/)[1])
 assert.deepEqual(stop(),{})
 assert.match(x.run('continue'),/可以续做/)
 assert.deepEqual(x.heads(),[id])
})

test('an unbound session can save independently but cannot advance another session’s head',t=>{
 const x=fixture(t,{folder:true})
 const save=()=>x.run('relay','full',JSON.stringify(x.raw),'--from='+x.id,'--session=elsewhere')
 const saved=save()
 assert.match(saved,/另存本机独立断点/)
 assert.equal(save(),saved)
 const fork=lookup(x.env,'general',saved.match(/版本 ([a-f0-9]{64})/)[1],true)
 assert.deepEqual(fork.parents,[])
 assert.notEqual(fork.task,x.parent.task)
 assert.deepEqual(lookup(x.env,'general',x.id,true),x.parent)
 assert(!fs.existsSync(path.join(x.target,'SLD','general','history',fork.id+'.md')))
})
for(const upgrade of ['restart','missing-index','legacy-waiting'])test('save-only after '+upgrade+' never requires intake or old tool permissions',t=>{
 const x=fixture(t,{folder:true,read:false})
 const dir=path.join(x.env.SLD_HOME,'guard-v1')
 const file=path.join(dir,fs.readdirSync(dir)[0],'state.json')
 if(upgrade==='missing-index')fs.unlinkSync(file)
 if(upgrade==='legacy-waiting')fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file)),waiting:true}))
 hook({...x.entry,hook_event_name:'SessionStart',source:'resume'},x.env,{client:'codex'})
 const result=cli(['relay','full',JSON.stringify({...x.raw,done:'completed before update'})],
   {...x.env,SLD_WRITE_SOCKET:'old-install'},x.root)
 const id=result.match(/版本 ([a-f0-9]{64})/)[1]
 assert.deepEqual(lookup(x.env,'general',id,true).parents,[x.id])
 assert.equal(JSON.parse(x.verify('--status-json')).covered,false)
 assert.throws(()=>x.run('continue'),/逐段/)
 assert.deepEqual(hook({...x.entry,hook_event_name:'Stop'},x.env,{client:'codex'}),{})
})
