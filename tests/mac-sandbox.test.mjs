// Capability probe only, not an installer or a general-purpose sandbox.
// A fixed shell script touches two synthetic files. Never run untrusted commands.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'

test('Mac permission boundary protects a fixture even with no plugin process',t=>{
 if(process.platform!=='darwin'||!fs.existsSync('/usr/bin/sandbox-exec'))return t.skip('Mac sandbox unavailable')
 const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'mac-probe-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const dir=path.join(root,'draft'),original=path.join(root,'original.md')
 fs.mkdirSync(dir);fs.writeFileSync(original,'old')
 const profile='(version 1) (allow default) (deny network*) (deny file-write*) (allow file-write* (subpath '+JSON.stringify(dir)+'))'
 const result=spawnSync('/usr/bin/sandbox-exec',['-p',profile,'/bin/sh','-c',
  'printf draft > draft/copy.md || exit 3; if printf changed > original.md; then exit 4; fi; exit 0'],
  {encoding:'utf8',cwd:root,env:{PATH:'/usr/bin:/bin',HOME:root,TMPDIR:dir},timeout:3500})
 if(/sandbox_apply: Operation not permitted/.test(result.stderr)&&!process.env.SLD_REQUIRE_SOCKET)return t.skip('cannot nest sandbox')
 assert.equal(result.status,0,result.stderr)
 assert.equal(fs.readFileSync(original,'utf8'),'old')
 assert.equal(fs.readFileSync(path.join(dir,'copy.md'),'utf8'),'draft')
})
