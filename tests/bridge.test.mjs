import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {fixture} from './controlled-fixture.mjs'
import * as bridge from '../plugins/sld/hooks/bridge.mjs'
const script=fileURLToPath(new URL('../plugins/sld/hooks/sld.mjs',import.meta.url))
for(const legacy of [false,true])test('installed entry ignores ordinary writes with legacy socket '+legacy,t=>{
 const x=fixture(t)
 if(legacy)x.env.SLD_WRITE_SOCKET=x.root+'/missing'
 assert.equal('startBridge' in bridge,false)
 const result=spawnSync(process.execPath,[script],{cwd:x.root,env:x.env,input:JSON.stringify(x.event),encoding:'utf8'})
 assert.equal(result.status,0,result.stderr)
 assert.deepEqual(JSON.parse(result.stdout),{})
 assert.throws(()=>x.run('continue'),/逐段/)
})

import fs from 'node:fs'
import path from 'node:path'
import {profile} from './index-fixture.mjs'
test('V01/V03 command bridge returns the shared list in new processes before and after a compact event',t=>{
 const x=fixture(t)
 const store=path.join(x.root,'shared')
 fs.mkdirSync(store)
 const a=profile(x.root,'one',store),b=profile(x.root,'two',store)
 const packet=JSON.stringify({goal:'Local drill',done:'initial',next:'verify',constraints:'only in copy',refs:'fixture'})
 a.run('relay','standard',packet)
 const listing=a.run('list','resume')
 const {hooks}=JSON.parse(fs.readFileSync(new URL('../plugins/sld/hooks/hooks.json',import.meta.url)))
 const send=(hook_event_name,data={})=>{
   const input={session_id:'fresh',hook_event_name,cwd:b.cwd,...data}
   const group=hooks[hook_event_name].find(g=>!g.matcher||new RegExp(g.matcher).test(input.source||input.tool_name))
   assert.equal(group.hooks[0].command,'node "${PLUGIN_ROOT}/hooks/sld.mjs"')
   const r=spawnSync(process.execPath,[script],{cwd:b.cwd,env:{...b.env,SLD_SESSION_ID:'fresh'},
     encoding:'utf8',input:JSON.stringify(input),timeout:group.hooks[0].timeout*1000})
   assert.equal(r.status,0,r.stderr)
   const out=JSON.parse(r.stdout)
   assert(!out.systemMessage?.includes('SLD 无法核对任务'))
   return out
 }
 for(const source of ['resume','compact']){
   send('SessionStart',{source})
   const out=send('UserPromptSubmit',{prompt:'@sld list resume'})
   assert(out.hookSpecificOutput.additionalContext.includes(listing))
 }
 for(const event of ['PreToolUse','PostToolUse'])send(event,{tool_name:'mcp__figma__get_metadata',tool_input:{},tool_response:{}})
 send('Stop')
 send('Interrupt')
 assert.equal(listing,b.run('list','res'))
})
