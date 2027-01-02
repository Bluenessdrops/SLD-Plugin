import test from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import {intake} from './intake-fixture.mjs'
import {privateHost,createPrivateIntake} from '../plugins/sld/skills/sld/scripts/online-intake.mjs'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
test('v4 host only sends authorized reports, no account on wire, verified receipt and offline stop',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sld-v4-'))
 const service=intake()
 const calls=[]
 const mock=t.mock.method(cp,'spawnSync',(_,args,options)=>{
  const url=new URL(args.at(-1))
  assert.equal(url.origin,'https://sld-feedback-v4.dylan-bc-winchester.chatgpt.site')
  assert(!options.input.includes('private-account'))
  calls.push(url.pathname)
  const data=options.input?JSON.parse(options.input):{}
  const output=url.pathname==='/api/capability'?service.capability():url.pathname==='/api/status'?service.status(data.id):service.enqueue(data)
  return {status:0,stdout:JSON.stringify(output)}
 })
 syncBuiltinESMExports()
 t.after(()=>{mock.mock.restore();syncBuiltinESMExports();fs.rmSync(temp,{recursive:true,force:true})})
 assert.equal(createPrivateIntake(''),undefined)
 const replies=[]
 const h=privateHost({SLD_HOME:temp},'private-account',{receive:r=>replies.push(r)})
 const event={id:randomUUID(),project:'sample',kind:'review',round:randomUUID(),delivered:true,requested:true,started:Date.now()-1500,completed:Date.now(),locale:'zh-CN',state:{mode:'extend'}}
 const offer=h.feedback('deliver',event)
 assert.equal(offer.state,'offer')
 assert.equal(h.feedback('answer',{ticket:offer.ticket,choice:'yes'}).state,'stale')
 assert.equal(calls.length,1)
 h.feedback('shown',{ticket:offer.ticket})
 h.receive(h.feedback('answer',{ticket:offer.ticket,choice:'yes'}))
 assert.equal(replies.at(-1).state,'queued')
 const id=replies.at(-1).id
 service.store(id)
 assert.equal(h.feedback('poll',{id}).state,'archived')
 h.feedback('off')
 assert.equal(h.feedback('send',{id}).state,'blocked')
 assert.deepEqual(calls,['/api/capability','/api/submit','/api/status'])
})
