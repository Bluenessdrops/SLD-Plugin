// Child process for the release tests. Only the test directory holds "installed"
// metadata. This host has no package manager, network access or installer.
import fs from 'node:fs'
import path from 'node:path'
import {updater} from '../plugins/sld/skills/sld/scripts/releases.mjs'
import {release} from './release-fixture.mjs'
import {read,save} from '../plugins/sld/skills/sld/scripts/notes.mjs'

const [root,op]=process.argv.slice(2)
const file=path.join(root,'fake-install.json')
const initial=read(file)
const hold=async step=>{
  if(!op.endsWith('-'+step))return
  process.send({paused:step})
  await new Promise(resolve=>process.once('message',resolve))
}
const transition=async r=>{
  await hold('before')
  save(file,r)
  await hold('after')
}
const host={installation:'fixture',channel:'stable',client:'codex',locale:'en',
  inspect:()=>({installed:read(file),loaded:initial.version,official:true,modified:false,
    permission:true,rollback:true,isolated:true,noPrompt:true,stable:true,idle:!op.includes('busy')}),
  exclusive:fn=>fn(),lookup:async()=>release(2,true),prepare:async r=>({...r,integrity:true}),
  verifyPrepared:async()=>true,activate:transition,restore:transition,
  verify:async r=>!op.includes('fail')&&r.revision===read(file).revision}
const u=updater({SLD_HOME:root},host)
let result
switch(op.split('-')[0]){
  case 'upgrade':{
    const check=await u.check({manual:true})
    result=check.view?.offer?await u.request('now',check.view.offer):check
    break
  }
  case 'rollback':result=await u.request('rollback');break
  case 'apply':result=await u.apply();break
  case 'recover':result=await u.recover();break
  case 'query':result=await u.check({manual:true});break
  default:throw Error('Unknown test request')
}
process.send({state:result.state,version:read(file).version,offer:!!result.view?.offer})
