import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {localCache} from '../plugins/sld/skills/sld/scripts/source.mjs'
function fixture(t){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sld-client-cache-')))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const at=x=>path.join(base,x)
 const env={HOME:base,USERPROFILE:base,LOCALAPPDATA:at('Local'),XDG_CACHE_HOME:at('OSCache'),
  TMPDIR:at('temporary'),SLD_HOME:at('state'),CODEX_HOME:at('codex')}
 return {base,at,env}
}
test('the host cache has priority over environment, Codex and system cache roots',t=>{
 const {env,at}=fixture(t)
 env.SLD_CLIENT_CACHE_DIR=at('client-cache')
 assert.equal(localCache(env,{clientCacheDir:at('ChatGPT Cache')}),at('ChatGPT Cache/SelfLearningDesign'))
 assert.equal(localCache(env),at('client-cache/SelfLearningDesign'))
 delete env.SLD_CLIENT_CACHE_DIR
 assert.equal(localCache(env),at('codex/cache/SelfLearningDesign'))
 assert(!fs.existsSync(env.SLD_HOME))
})
test('without a known client root, temporary data goes to the local OS cache',t=>{
 const {env,base}=fixture(t)
 delete env.CODEX_HOME
 const dir=localCache(env)
 assert.equal(path.basename(dir),'SelfLearningDesign')
 assert(dir.startsWith(base+path.sep))
 assert(!fs.existsSync(env.SLD_HOME))
 if(process.platform!=='win32')assert.equal(fs.statSync(dir).mode&0o077,0)
})
test('cache declines project, handoff, known synced and state paths and their aliases',t=>{
 const {env,at}=fixture(t)
 const exclude=[at('project'),at('checkpoint')]
 for(const root of [...exclude,env.SLD_HOME,at('OneDrive'),at('Library/CloudStorage'),at('Library/Mobile Documents')]){
   assert.equal(localCache(env,{clientCacheDir:root,exclude}),at('codex/cache/SelfLearningDesign'))
   assert(!fs.existsSync(root))
 }
 if(process.platform!=='win32'){
   fs.mkdirSync(exclude[1])
   fs.symlinkSync(exclude[1],at('alias'))
   assert.equal(localCache(env,{clientCacheDir:at('alias'),exclude}),at('codex/cache/SelfLearningDesign'))
   assert.deepEqual(fs.readdirSync(exclude[1]),[])
 }
})
