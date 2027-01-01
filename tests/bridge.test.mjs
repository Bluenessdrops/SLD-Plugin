import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {startBridge} from '../plugins/sld/hooks/bridge.mjs'
import {fixture,update} from './controlled-fixture.mjs'

const script=fileURLToPath(new URL('../plugins/sld/hooks/sld.mjs',import.meta.url))
function dispatch(x,e){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[script],{cwd:x.root,env:x.env,stdio:['pipe','pipe','pipe'],timeout:6500})
  let result='',error=''
  child.stdout.on('data',s=>result+=s)
  child.stderr.on('data',s=>error+=s)
  child.once('error',reject)
  child.once('close',code=>{
   try{assert.equal(code,0,error);resolve(JSON.parse(result))}catch(err){reject(err)}
  })
  child.stdin.end(JSON.stringify(e))
 })
}
test('unavailable controller never grants a write',async t=>{
 const x=await fixture(t)
 x.env.SLD_WRITE_SOCKET=x.file('missing')
 const out=await dispatch(x,x.event)
 assert.equal(out.hookSpecificOutput.permissionDecision,'deny')
})
test('real entry processes with a temporary local controller and simulated review',async t=>{
 if(process.platform==='win32')return t.skip('POSIX only')
 const x=await fixture(t)
 const short=process.platform==='darwin'?'/private/tmp':'/tmp'
 const dir=fs.mkdtempSync(path.join(short,'sld-g-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const address=path.join(dir,'control.sock')
 let event
 x.host.toolEvent=()=>event
 let close
 try{close=await startBridge(address,x.env,'s1',x.host)}catch(err){
  if(['EPERM','EACCES'].includes(err.code)&&!process.env.SLD_REQUIRE_SOCKET)return t.skip('local sockets unavailable')
  throw err
 }
 x.env.SLD_WRITE_SOCKET=address
 try{
  event={...x.event,tool_input:{command:update('copy.md','original.md')}}
  assert.equal((await dispatch(x,event)).hookSpecificOutput.permissionDecision,'deny')
  event=x.event
  const tamper={...event,tool_input:{command:update('original.md')}}
  assert.equal((await dispatch(x,tamper)).hookSpecificOutput.permissionDecision,'deny')
  assert.deepEqual(await dispatch(x,event),{})
  assert.equal(fs.readFileSync(x.file('copy.md'),'utf8'),'old\n')
  fs.writeFileSync(x.file('copy.md'),'new\n')
  assert.equal((await dispatch(x,event)).hookSpecificOutput.permissionDecision,'deny')
  event={...event,hook_event_name:'PostToolUse'}
  assert.deepEqual(await dispatch(x,event),{})
  assert.equal(fs.readFileSync(x.file('original.md'),'utf8'),'old\n')
 }finally{await close()}
})
