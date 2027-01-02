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

test('V02 real shell and text editor obey the same independent boundary after revocation',t=>{
 if(process.platform!=='darwin'||!fs.existsSync('/usr/bin/sandbox-exec'))return t.skip('Mac sandbox unavailable')
 const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-permissions-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const work=path.join(root,'copy')
 fs.mkdirSync(work)
 const base='(version 1) (allow default) (deny network*) (deny file-write*)'
 const allow=base+' (allow file-write* (subpath '+JSON.stringify(work)+'))'
 const execute=(sandbox,cmd,args)=>spawnSync('/usr/bin/sandbox-exec',['-p',sandbox,cmd,...args],
   {encoding:'utf8',cwd:root,env:{PATH:'/usr/bin:/bin',HOME:root,TMPDIR:work},timeout:5000})
 const tools=[
   target=>['/bin/sh',['-c','printf "+one" >> "$1"','sh',target]],
   target=>['/usr/bin/sed',['-i','','s/$/+one/',target]]
 ]
 for(const [i,tool] of tools.entries()){
   const name=path.join(root,'original'+i),copy=path.join(work,'copy'+i)
   fs.writeFileSync(name,'base');fs.writeFileSync(copy,'base')
   const observe=file=>fs.readFileSync(file,'utf8').trimEnd()
   const denied=execute(allow,...tool(name))
   if(/sandbox_apply: Operation not permitted/.test(denied.stderr)&&!process.env.SLD_REQUIRE_SOCKET)return t.skip('cannot nest sandbox')
   assert.notEqual(denied.status,0)
   assert.equal(observe(name),'base')
   const wrote=execute(allow,...tool(copy))
   assert.equal(wrote.status,0,wrote.stderr)
   assert.equal(observe(copy),'base+one')
   fs.writeFileSync(copy,'manual')
   assert.notEqual(execute(base,...tool(copy)).status,0)
   assert.equal(observe(copy),'manual')
   assert.equal(observe(name),'base')
 }
})
