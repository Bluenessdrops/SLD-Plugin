// Offline acceptance exercise. An optional OS dialog requires a real person.
// No existing SLD user directory, service or model is used.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {lookup,projectHeads} from '../plugins/sld/skills/sld/scripts/sync.mjs'

const review=process.argv.slice(2).includes('--review')
const entry=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const hook=fileURLToPath(new URL('../plugins/sld/hooks/sld.mjs',import.meta.url))
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sld-demo-')))
const home=path.join(root,'reader'),drive=path.join(home,'iCloudDrive')
const env={HOME:home,USERPROFILE:home,SLD_HOME:path.join(root,'reader-state'),
 SLD_NO_UPDATE_CHECK:'1',SLD_SESSION_ID:'demo',PATH:process.env.PATH}
for(const k of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL','__CF_USER_TEXT_ENCODING'])
 if(process.env[k])env[k]=process.env[k]
const writer={...env,SLD_HOME:path.join(root,'writer-state')}
function node(script,args,profile=env,input=''){
 const stages=review&&script===hook&&process.platform==='win32'
 const r=spawnSync(process.execPath,[script,...args],{env:profile,cwd:root,input,encoding:'utf8',timeout:195000,
   stdio:['pipe','pipe',stages?'inherit':'pipe']})
 if(r.error)throw r.error
 assert.equal(r.status,0,r.stderr)
 return r.stdout
}
function event(data){
 const e={cwd:root,session_id:'demo',turn_id:'t',ui_locale:'zh-CN',...data}
 const out=JSON.parse(node(hook,[],env,JSON.stringify(e)))
 assert(!out.systemMessage,out.systemMessage)
 if(data.hook_event_name==='Stop')return out
 return out.hookSpecificOutput||{}
}
const ask=prompt=>event({hook_event_name:'UserPromptSubmit',prompt}).additionalContext
const stop=()=>event({hook_event_name:'Stop'})
try{
 fs.mkdirSync(drive,{recursive:true})
 console.log('SLD 0.19.2 · 验收包 2 · 临时目录模拟两个设备，不使用个人项目和真实云盘。')
 node(entry,['sync','set','general','folder',drive],writer)
 const raw={goal:'SLD 临时验收样本',done:'保留原文',next:'- [ ] 🔴 原待办 A\n- [ ] 🔴 原待办 B\n- [ ] 🔴 原待办 C',
   constraints:'仅修改这份临时样本。',refs:'无外部引用'}
 const id=node(entry,['relay','standard','-'],writer,JSON.stringify(raw)).match(/版本 ([a-f0-9]{64})/)[1]
 assert.match(ask('@sld res'),/iCloud Drive/)
 const listing=ask('A')
 assert(listing.includes('| 01 | '+raw.goal+' | 1 |'),listing)
 assert.deepEqual(projectHeads(env,'general').heads.map(h=>h.id),[id])
 console.log('✓ 选择保存位置后自动列出已有交接。')
 let body=node(entry,['resume',id])
 const verify=(...args)=>node(entry,['verify','--from='+id,...args,'--session=demo'])
 const pending=stop()
 assert.equal(pending.decision,'block')
 assert(pending.reason.includes(id))
 // A shell tool event alone cannot acknowledge reading the selected handoff.
 event({hook_event_name:'PreToolUse',tool_name:'exec_command',tool_use_id:'one',
   tool_input:{cmd:'node "'+entry+'" verify --from='+id+' --session=other',workdir:root}})
 assert.equal(JSON.parse(verify('--status-json')).covered,false)
 for(let i=0;i<12;i++){
   const token=body.match(/【尾码】.* read ([a-f0-9]{10})/)?.[1]
   if(!token)break
   body=verify('read',token)
 }
 assert(JSON.parse(verify('--status-json')).covered)
 assert.deepEqual(stop(),{})
 console.log('✓ 已逐段核对。未读完时 Stop 钩子要求继续阅读，普通命令事件不能代替核对。')
 if(review){
   if(process.platform==='win32')console.log('Windows 窗口启动共 4 步。若没有弹窗，请记下最后一步和提示。')
   console.log('请核对弹窗中的三条新增待办。勾选后点「确认追加」测试保存，点「取消」测试放弃。')
   const prompt='@sld hf 追加\n01 保存位置\n02 Windows 阅读\n03 续存确认'
   const result=ask(prompt)
   if(result.startsWith('已取消本次追加')){
     assert.deepEqual(projectHeads(env,'general').heads.map(h=>h.id),[id])
     console.log('✓ 已取消，原版本未变。重新运行可测试确认。')
   }else if(result.startsWith('人工追加未确认成功')){
     assert.deepEqual(projectHeads(env,'general').heads.map(h=>h.id),[id])
     console.log('未完成人工验收，原版本未变。'+result)
     process.exitCode=2
   }else{
     assert.match(result,/已追加 3 项/,result)
     const next=result.match(/\n版本 ([a-f0-9]{64})/)[1]
     const published=lookup(writer,'general',next,true)
     assert.equal(published.parents.at(-1),id)
     assert.deepEqual(published.relay.data,{...raw,next:'- [ ] 🔴 01 保存位置\n- [ ] 🔴 02 Windows 阅读\n- [ ] 🔴 03 续存确认\n'+raw.next})
     assert.match(ask(prompt),/未重复写入/)
     assert.deepEqual(projectHeads(env,'general').heads.map(h=>h.id),[next])
     console.log('✓ 已核对父版本、原文、待办排序、另一配置回读和重复提交。')
   }
 }else console.log('未请求人工操作。加 --review 可测试本机确认窗口。')
}finally{
 fs.rmSync(root,{recursive:true,force:true})
 console.log('临时样本已清理。')
}
