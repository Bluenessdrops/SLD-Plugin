import {confirmAppend} from './confirm-append.mjs'
// Optional POSIX transport for a separate trusted local controller. The launcher
// owns the isolated environment, the private socket and the user's actual
// decisions. No listener starts on install. No raw commands cross the socket.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {hook} from '../skills/sld/scripts/sld.mjs'
import {guardStore} from '../skills/sld/scripts/write-guard.mjs'
import {classify} from '../skills/sld/scripts/targets.mjs'
const fail=()=>{throw Error('SLD 独立核对通道不可用。')}
function privateEndpoint(file,exists){
 if(process.platform==='win32'||!path.isAbsolute(file)||Buffer.byteLength(file)>100)fail()
 const dir=path.dirname(file),st=fs.lstatSync(dir)
 if(fs.realpathSync(dir)!==dir||!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077))fail()
 if(exists){
  const socket=fs.lstatSync(file)
  if(!socket.isSocket()||socket.uid!==st.uid)fail()
 }
}
function request(e){
 const {session_id:session,turn_id:turn,tool_use_id:call,hook_event_name:phase}=e
 if(![session,turn,call].every(v=>typeof v==='string'&&v.length>0&&v.length<512)||
    !['PreToolUse','PostToolUse'].includes(phase)||classify(e)!=='file')fail()
 const fingerprint=createHash('sha256').update(JSON.stringify([e.cwd,e.tool_name,e.tool_input])).digest('hex')
 return {session,turn,call,phase,fingerprint}
}
function receive(socket){
 return new Promise((resolve,reject)=>{
  let buf=''
  const bad=()=>{socket.destroy();reject(Error('SLD 独立核对通道无有效回复。'))}
  socket.setEncoding('utf8')
  socket.setTimeout(4500,bad)
  socket.once('error',bad)
  socket.once('close',()=>reject(Error('SLD 通道已关闭。')))
  socket.on('data',data=>{
   buf+=data
   if(buf.length>8192)return bad()
   if(buf.endsWith('\n')){
    try{resolve(JSON.parse(buf))}catch{bad()}
   }
  })
 })
}
export async function startBridge(file,env,session,host){
 privateEndpoint(file,false)
 const server=net.createServer(async socket=>{
  try{
   const {id,query}=await receive(socket)
   if(!id||query.session!==session||!guardStore(env,session).read())fail()
   // Never construct a tool call from the plugin message. The controller
   // must observe it independently and return the original host event.
   const event=host.toolEvent({session,call:query.call,phase:query.phase,turn:query.turn})
   if(!same(query,request(event)))fail()
   const result=hook(event,env,{client:'codex',generalHost:host})
   socket.end(JSON.stringify({id,result})+'\n')
  }catch{socket.destroy()}
 })
 await new Promise((resolve,reject)=>{
  server.once('error',reject)
  server.listen(file,resolve)
 })
 return ()=>new Promise(resolve=>server.close(resolve))
}
// A trusted in-process launcher may supply its own continuation controller.
// Never obtain it from event JSON, a filename, or the environment.
export async function dispatch(e,env,generalHost){
 const file=env.SLD_WRITE_SOCKET
 if(!file||!['PreToolUse','PostToolUse'].includes(e.hook_event_name)||!e.session_id||
   classify(e)!=='file'||!guardStore(env,e.session_id).read())return hook(e,env,{
     client:'codex',generalHost,confirmAppend:file||generalHost?undefined:confirmAppend
   })
 privateEndpoint(file,true)
 const id=randomUUID(),query=request(e),socket=net.createConnection(file)
 try{
  const answer=receive(socket)
  socket.write(JSON.stringify({id,query})+'\n')
  const response=await answer
  if(response.id!==id||!response.result||typeof response.result!=='object'||Array.isArray(response.result))fail()
  return response.result
 }finally{socket.destroy()}
}
