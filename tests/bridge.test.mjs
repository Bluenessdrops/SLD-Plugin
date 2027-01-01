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
