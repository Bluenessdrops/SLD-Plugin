import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './controlled-fixture.mjs'
import * as api from '../plugins/sld/skills/sld/scripts/sld.mjs'

for(const tool_name of ['apply_patch','Bash','write_stdin','exec_command','mcp__filesystem__write_file',
 'mcp__filesystem__move_file','sld_commit_copy','sld_commit_batch','sld_reconcile','write_file'])
 for(const hook_event_name of ['PreToolUse','PostToolUse','PostToolUseFailure'])
  test('ordinary handoff leaves '+tool_name+' '+hook_event_name+' to host while intake is pending',t=>{
    const x=fixture(t)
    const event={...x.event,tool_name,hook_event_name,authorized:true,approved:true,
      tool_response:{ok:true,review:'passed'},grant:{isolated:true,complete:true}}
    assert.deepEqual(x.invoke(event),{})
    assert.deepEqual(x.invoke({...event,turn_id:'stale',tool_use_id:'duplicate'}),{})
    assert.deepEqual(x.calls,[])
    assert.equal(fs.readFileSync(path.join(x.root,'original.md'),'utf8'),'old\n')
    assert.throws(()=>x.run('continue'),/逐段/)
  })
test('an ordinary handoff exposes no writer or approval API',()=>{
 for(const k of ['commitCopy','commitBatch','writeCandidate','reconcileWrite'])assert.equal(k in api,false)
})
