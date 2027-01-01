import {chooseLocal} from './storage-fixture.mjs'
// A real selected handoff, with a host that must never receive tool traffic.
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
export function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-host-only-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const env={HOME:root,SLD_HOME:path.join(root,'state'),SLD_SESSION_ID:'session',SLD_NO_UPDATE_CHECK:'1'}
 chooseLocal(env)
 const run=(...args)=>cli(args,env,root)
 const pack={goal:'普通交接',constraints:'原件只读',refs:'已登记',done:'记录',next:'待办'}
 const first=run('relay','standard',JSON.stringify(pack)).match(/版本 ([a-f0-9]{64})/)[1]
 run('resume',first)
 fs.writeFileSync(path.join(root,'original.md'),'old\n')
 const event={session_id:'session',turn_id:'turn',tool_use_id:'call',cwd:root,hook_event_name:'PreToolUse',
  tool_name:'apply_patch',tool_input:{command:'*** Begin Patch\n*** Update File: original.md\n@@\n-old\n+new\n*** End Patch\n'}}
 const calls=[]
 const generalHost=new Proxy({},{get:(_,key)=>{calls.push(key);throw Error('unexpected host operation')}})
 const invoke=e=>hook(e,env,{client:'codex',generalHost})
 return {env,root,event,invoke,calls,run,pack,first}
}
