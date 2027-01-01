import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {runChecked,incidents} from '../plugins/sld/skills/sld/scripts/gate.mjs'
function fixture(t){
  const root=fs.mkdtempSync(path.join(tmpdir(),'checked-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=path.join(root,'copy')
  fs.writeFileSync(file,'v1')
  const env={HOME:root,SLD_HOME:path.join(root,'state')}
  const a={account:'a',project:'p',session:'s',target:'copy',baseline:'v1',version:'doc-1',rules:'rules1',
    expected:'v2',operation:'op',action:'write'}
  let count=0,applied
  const host={snapshot:()=>({source:'host',authorized:true,isolated:true,complete:true,reviewed:true,
    cancelled:false,action:structuredClone(a)}),
    inspect:()=>({...a,version:fs.readFileSync(file,'utf8'),operation:applied,complete:true,pending:false}),
    apply:op=>{count++;applied=op.operation;fs.writeFileSync(file,op.expected);throw Error('lost reply')}}
  return {a,host,file,count:()=>count,run:(patch={})=>runChecked(env,{...a,...patch},host),logs:()=>incidents(env,a)}
}
test('lost reply followed by fresh read back and retry has only one effect',t=>{
  const x=fixture(t)
  assert.equal(x.run().status,'verified')
  assert.equal(x.run().status,'verified')
  assert.equal(x.count(),1)
  fs.writeFileSync(x.file,'human changed')
  assert.equal(x.run().status,'partial')
  assert.equal(x.count(),1)
  assert.throws(()=>x.run({expected:'other'}),/operation_collision/)
})
test('a missing reply and unknown result never trigger another send',t=>{
  const x=fixture(t)
  let count=0
  x.host.apply=()=>{count++;throw Error('unavailable')}
  assert.equal(x.run().status,'unknown')
  assert.equal(x.run().status,'unknown')
  assert.equal(count,1)
})
for(const k of ['authorized','isolated','reviewed','complete']){
  test('missing '+k+' does not touch target',t=>{
    const x=fixture(t),snap=x.host.snapshot
    x.host.snapshot=()=>({...snap(),[k]:false})
    assert.equal(x.run().status,'blocked')
    assert.equal(x.count(),0)
    assert.equal(x.logs().length,1)
  })
}
test('late revocation and manual edits keep originals untouched',t=>{
  const x=fixture(t),snap=x.host.snapshot
  let i=0
  x.host.snapshot=()=>({...snap(),cancelled:++i===2})
  assert.equal(x.run().reason,'authorization_changed')
  fs.writeFileSync(x.file,'hand edit')
  assert.equal(x.run().reason,'baseline_changed')
  assert.equal(x.count(),0)
})
test('unexpected target and wrong standard never pass the gate',t=>{
  const x=fixture(t)
  for(const c of [{target:'other'},{rules:'changed'},{expected:'wrong'},{session:'old'}])
    assert.equal(x.run(c).status,'blocked')
  assert.equal(x.count(),0)
})
