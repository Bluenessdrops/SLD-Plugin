import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {classify,describe,digest} from '../plugins/sld/skills/sld/scripts/targets.mjs'
function prep(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'sld-path-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 fs.mkdirSync(path.join(root,'save'));fs.mkdirSync(path.join(root,'meta'))
 fs.writeFileSync(path.join(root,'a b'),'before')
 fs.writeFileSync(path.join(root,'save','origin'),'before')
 fs.symlinkSync('save',path.join(root,'link'))
 fs.symlinkSync('a b',path.join(root,'alias'))
 const targets=(...lines)=>describe({tool_name:'apply_patch',tool_input:{command:['*** Begin Patch',...lines,'*** End Patch',''].join('\r\n')}},root,path.join(root,'meta'))
 return {root,targets}
}
test('CRLF, whitespace, move endpoints and per-file baselines are retained',t=>{
 const {targets}=prep(t)
 const r=targets('*** Update File: a b','*** Move to: save/renamed','@@','-test','+text',
  '*** Delete File: save/origin','*** Add File: new','+new')
 assert.deepEqual(r.map(x=>[x.action,x.name,x.before]),[
  ['move-from','a b',digest('before')],['move-to','save/renamed',null],['delete','save/origin',digest('before')],['create','new',null]])
})
for(const s of ['*** Update File: ../outside','*** Delete File: save/../a b','*** Update File: /etc/hosts',
 '*** Update File: alias','*** Update File: link/origin','*** Add File: new/unknown','*** Add File: meta/settings',
 '*** Update File: a b ','*** Move to: new','*** Add File: a b','*** Delete File: missing','*** Foo: save/new',
 '*** Update File: a b\n *** Delete File: save/origin','*** Add File: New\n*** Add File: new'])
 test('reject ambiguous target '+JSON.stringify(s),t=>assert.throws(()=>prep(t).targets(s)))
test('refuse hard links',t=>{
 const {root,targets}=prep(t)
 fs.linkSync(path.join(root,'a b'),path.join(root,'copy'))
 assert.throws(()=>targets('*** Update File: copy'))
})
for(const command of ['cat a | tee b','cat a\nrm b','ls; touch b','head $(pwd)','cat a > b','node something.js','cat a && true'])
 test('shell has no grant '+JSON.stringify(command),()=>assert.equal(classify({tool_name:'Bash',tool_input:{command}}),'opaque'))
