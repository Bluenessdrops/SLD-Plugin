import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {updater} from '../plugins/sld/skills/sld/scripts/releases.mjs'
export function release(n,important=false){
  return {version:'0.7.'+n,revision:String(n).repeat(40),source:'Bluenessdrops/SLD-Plugin',important,
    summary:{'zh-CN':important?'新增断点分组。':'修复了保存进度时的显示问题。',en:important?'Checkpoint groups added.':'Fixed progress display when saving.'}}
}
export function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-release-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={SLD_HOME:path.join(root,'profile'),HOME:root}
  const live={installed:release(1),loaded:'0.7.1',official:true,modified:false,permission:true,
    rollback:true,isolated:true,noPrompt:true,idle:true,stable:true,hooks:'unknown'}
  const cfg={now:Date.UTC(2026,11,30,6),latest:release(2),calls:[],messages:[],work:[]}
  const host={client:'codex',installation:'fake-A',channel:'stable',locale:'zh-CN',
    now:()=>cfg.now,inspect:()=>structuredClone(live),lookup:async()=>{
      cfg.calls.push('lookup')
      if(cfg.offline)throw Error('offline')
      return structuredClone(cfg.latest)
    },
    background:true,enqueue:(id,fn)=>cfg.work.push(fn),exclusive:async fn=>fn(),
    prepare:async r=>{cfg.calls.push('prepare');return {...r,integrity:true}},
    verifyPrepared:async()=>true,
    activate:async r=>{cfg.calls.push('activate');live.installed=r},
    restore:async r=>{cfg.calls.push('restore');live.installed=r},
    verify:async r=>{cfg.calls.push('verify');return r.version!==cfg.fail},
    present:text=>{cfg.messages.push(text);return true}}
  const u=updater(env,host)
  async function install(){
    const result=await u.check({manual:true})
    const r=await u.choose('now',result.view.offer)
    if(r.state!=='queued')throw Error('Failed to queue')
    return u.apply()
  }
  return {root,env,host,cfg,live,u,install}
}
