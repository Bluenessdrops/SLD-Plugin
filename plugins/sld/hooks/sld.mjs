import fs from 'node:fs'
import {dispatch} from './bridge.mjs'
let e
try{
  e=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''))
  console.log(JSON.stringify(await dispatch(e,process.env)))
}catch(error){
  const msg='SLD 无法核对任务。'+error.message
  console.log(JSON.stringify(e?.hook_event_name==='PreToolUse'?
    {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:msg}}:
    {systemMessage:msg}))
}
