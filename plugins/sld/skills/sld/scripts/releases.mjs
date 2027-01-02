// Installation is a capability of a trusted host, never a shell command or JSON input.
// A client that cannot isolate operations can still report versions without switching.
import fs from 'node:fs'
import path from 'node:path'
import {hash,read,save} from './notes.mjs'
import {home} from './source.mjs'
import {displayLocale} from './locale.mjs'
import {trialInstall,localVersion,readRelease,receiptFor,noteManualCheck} from './update.mjs'

const repo='Bluenessdrops/SLD-Plugin'
const hour=3600000
const version=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(v)
const valid=r=>r?.source===repo&&version(r.version)&&typeof r.revision==='string'&&/^[a-f0-9]{40}$/.test(r.revision)
const newer=(a,b)=>version(a)&&version(b)&&(a.split('.').map((n,i)=>Number(n)-Number(b.split('.')[i])).find(x=>x)||0)>0
const same=(a,b)=>valid(a)&&valid(b)&&a.version===b.version&&a.revision===b.revision
function release(r){
  if(!valid(r))throw Error('Unverified release')
  const clean=t=>typeof t==='string'&&t.length<=240&&!/[\x00-\x1f<>]/.test(t)?t.trim():''
  return {source:repo,version:r.version,revision:r.revision,important:r.important===true,
    summary:{en:clean(r.summary?.en),'zh-CN':clean(r.summary?.['zh-CN'])}}
}
function strings(locale){
  return (zh,en)=>displayLocale(locale)==='zh-CN'?zh:en
}
// Use the documented Settings link. An unsupported subpage also opens Settings.
// A pending hook cannot present its own review prompt. The installer or the
// trusted update host supplies this action alongside the text equivalent.
export function hookReviewNotice(locale='zh-CN'){
  const l=strings(locale)
  const action={type:'link',label:l('打开设置','Open settings'),url:'codex://settings'}
  const link='['+action.label+']('+action.url+')'
  const text=l('SLD 钩子待审阅。'+link+'，在 Hooks（钩子）中找到 SLD，检查后自行决定是否信任。也可点输入框旁的“审阅钩子”，或在终端用 /hooks。',
    'SLD hooks need review. '+link+' and choose Hooks → SLD. Review before trusting. You can also use Review hooks in the composer or /hooks in the CLI.')
  return {text,actions:[action]}
}
export function versionView({loaded,installed,receipt,latest,offline,progress,blocked,only,restricted,locale}){
  const l=strings(locale),lang=displayLocale(locale)
  const unknown=l('未核实','Unverified')
  const live=version(loaded)?loaded:unknown
  let label=live
  if(version(installed)&&installed!==loaded)label=l('当前会话 ','Session ')+live+l(' · 已安装 ',' · Installed ')+installed
  const found=version(installed)&&newer(latest?.version,installed)
  if(offline)label+=l(' · 暂时无法核实远端版本',' · Remote version unavailable')
  else if(found)label+=l(' · 可用版本 ',' · Available ')+latest.version
  if(progress)label+=l(' · 已安排，等待安全切换',' · Scheduled, waiting for a safe switch')
  if(blocked)label+=l(' · 已暂停自动重装',' · Automatic reinstall paused')
  if(restricted&&found&&!progress)label+=l(' · 请通过当前客户端核对更新权限和回退能力',' · Check update and rollback support in this client')
  const r=receipt?.version===installed&&Number.isSafeInteger(receipt.at)&&Number.isFinite(new Date(receipt.at).getTime())?receipt:null
  const when=r?new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short'}).format(r.at):l('暂无记录','No record')
  const summary=r?.summary?.[lang]||l('暂无更新摘要','No release notes available')
  const scope=installed&&installed!==loaded?installed+' · ':''
  const lines=[l('当前版本','Current version')+'  '+label,
    l('本机更新时间','Last updated on this device')+'  '+scope+(r?.rollback?l('已回退 · ','Rolled back · '):'')+when,
    l('更新摘要','What changed')+'  '+scope+summary]
  const offer=!only&&!offline&&found&&!progress&&!restricted?{
    version:latest.version,revision:latest.revision,summary:latest.summary?.[lang]||l('暂无更新摘要','No release notes available'),
    labels:[blocked?l('重试更新','Retry update'):l('现在更新','Update now'),l('稍后再说','Later')],defaultChoice:null}:null
  return {lines,offer}
}
export function formatVersion(view){
  const o=view.offer
  return [...view.lines,...(o?[o.version+' · '+o.summary+'  '+o.labels.join(' / ')]:[])].join('\n')
}
// The standalone command cannot infer installation time, permissions or a loaded
// session from a manifest. The native client owns installation and confirmation.
export function queryVersion(locale,only=false,local=localVersion(),lookup=readRelease,env=process.env){
  let latest
  try{latest=release(lookup());noteManualCheck(env,latest)}catch{}
  if(trialInstall())return 'SLD · 本地试用版（自动安装已暂停）\n'+formatVersion(versionView({loaded:local,installed:local,latest,offline:!latest,locale,only:true}))
  return formatVersion(versionView({loaded:local,installed:local,receipt:receiptFor(env),latest,offline:!latest,locale,only}))
}
function allowed(host,live){
  return !trialInstall()&&host.client==='codex'&&live?.official===true&&valid(live.installed)&&live.modified===false&&
    live.permission===true&&live.rollback===true&&live.isolated===true&&live.noPrompt===true&&
    ['prepare','verifyPrepared','activate','verify','restore','exclusive'].every(k=>typeof host[k]==='function')
}
function safe(live){
  return live.idle===true&&live.stable===true&&!live.newWork&&!live.pendingWrite
}
export function updater(env,host){
  if(!host||typeof host.installation!=='string'||!host.installation.trim()||!host.client||host.channel!=='stable')
    throw Error('Invalid host installation identity')
  const now=()=>host.now?.()??Date.now()
  const id=hash([host.client,host.installation,host.channel])
  const dir=path.join(home(env),'updates',id)
  const file=path.join(dir,'state.json'),lock=path.join(dir,'lock')
  function load(){
    if(!fs.existsSync(file))return {notices:[]}
    if(!fs.lstatSync(file).isFile())throw Error('Invalid update state')
    const s=read(file)
    const job=r=>r&&valid(r.base)&&valid(r.target)&&r.base.revision!==r.target.revision&&
      (r.rollback===true?newer(r.base.version,r.target.version):
        (r.rollback===false||r.rollback===undefined)&&newer(r.target.version,r.base.version))
    if(!Array.isArray(s?.notices)||!s.notices.every(v=>typeof v==='string')||
      ['latest','receipt','blocked','previous','prepared'].some(k=>k in s&&!valid(s[k]))||
      'recovery' in s&&typeof s.recovery!=='boolean'||
      'request' in s&&(!job(s.request)||s.request.rollback===true&&
        (!same(s.previous,s.request.target)||!same(s.receipt,s.request.base)))||
      'switching' in s&&(!s.recovery||!job(s.switching)||s.request&&
        (!same(s.request.target,s.switching.target)||!same(s.request.base,s.switching.base))))
      throw Error('Invalid update state')
    return s
  }
  const state=()=>host.inspect()
  // No waiting for another process. The host also holds an operation lease
  // while switching, covering edits and sessions outside this SLD process.
  async function locked(fn){
    let fd
    try{
      fs.mkdirSync(dir,{recursive:true,mode:0o700})
      fd=fs.openSync(lock,'wx',0o600)
      fs.writeFileSync(fd,JSON.stringify({pid:process.pid,installation:id,at:now()}))
      fs.fsyncSync(fd)
      const s=load()
      const result=await fn(s)
      save(file,s)
      return result
    }catch(e){return {state:e.code==='EEXIST'?'busy':'unverified'}}
    finally{
      if(fd!==undefined){
        const own=fs.fstatSync(fd)
        fs.closeSync(fd)
        const actual=fs.lstatSync(lock,{throwIfNoEntry:false})
        if(actual?.dev===own.dev&&actual.ino===own.ino)fs.unlinkSync(lock)
      }
    }
  }
  const pending=(s,live)=>s.request&&same(s.request.base,live.installed)
  function view(s,live,only=false){
    const receipt=same(s.receipt,live.installed)?s.receipt:null
    const latest=s.offline?null:s.latest
    const report=versionView({loaded:live.loaded,installed:live.installed?.version,receipt,latest,offline:s.offline,
      progress:!!pending(s,live),blocked:same(s.blocked,latest),only,restricted:!allowed(host,live)||!!s.recovery,locale:host.locale})
    if(report.offer)Object.assign(report.offer,{installation:id,base:live.installed.revision})
    if(s.recovery)report.lines[0]+=strings(host.locale)(' · 恢复结果未核实，已暂停切换',' · Recovery unverified. Switching paused.')
    return report
  }
  async function probe(s,manual){
    const start=now()
    if(!manual&&s.checked!=null&&start>=s.checked&&start-s.checked<hour)return 'cached'
    if(!manual)s.checked=start
    try{
      s.latest=release(await host.lookup())
      s.checked=start;s.offline=false
      return 'checked'
    }catch{s.offline=true;return 'offline'}
  }
  const check=({manual=false,only=false}={})=>locked(async s=>{
    const status=await probe(s,manual)
    const live=state()
    if(s.request&&!pending(s,live))delete s.request
    if(!manual&&!s.offline&&!s.recovery&&!s.request&&allowed(host,live)&&newer(s.latest?.version,live.installed.version)&&
       !same(s.blocked,s.latest))s.request={base:release(live.installed),target:s.latest,automatic:true}
    return {state:status,view:view(s,live,only),checked:s.checked}
  })
  const choose=(action,offer)=>locked(async s=>{
    if(action==='later')return {state:'unchanged'}
    if(s.recovery)return {state:'recovery-unverified'}
    const live=state()
    if(!allowed(host,live))return {state:'unsupported'}
    const back=action==='rollback'
    if(!back&&action!=='now'&&action!=='retry')return {state:'ignored'}
    const target=back?s.previous:s.latest
    if(!valid(target))return {state:'unavailable'}
    if(back){
      if(!same(s.receipt,live.installed)||!newer(live.installed.version,target.version))return {state:'stale'}
    }else{
      if(s.offline||!newer(target.version,live.installed.version)||offer?.revision!==target.revision||
         offer.version!==target.version||offer.installation!==id||
         offer.base!==live.installed.revision)return {state:'stale'}
      if(same(s.blocked,target)&&action!=='retry')return {state:'paused'}
    }
    if(pending(s,live)&&same(s.request.target,target))return {state:'queued'}
    if(action==='retry')delete s.blocked
    s.request={base:release(live.installed),target,rollback:back,automatic:false}
    return {state:'queued'}
  })
  // An adapter must provide independent verification and atomic restore.
  const apply=(fresh=null)=>locked(async s=>{
    if(s.recovery)return {state:'recovery-unverified'}
    const job=s.request
    if(!job)return {state:'idle'}
    const {base,target,rollback}=job
    const before=state()
    if(!pending(s,before)){delete s.request;return {state:'stale'}}
    if(!allowed(host,before)){delete s.request;return {state:'unsupported'}}
    if(!safe(before))return {state:'deferred'}
    if(!rollback){
      if(!newer(target.version,base.version)||same(s.blocked,target)){delete s.request;return {state:'paused'}}
      let current
      try{current=fresh&&fresh===s.checked&&now()>=fresh&&now()-fresh<1000?s.latest:release(await host.lookup())}
      catch{return {state:'offline'}}
      if(!same(current,target)){delete s.request;return {state:'stale'}}
      if(!same(s.prepared,target)){
        const ready=await host.prepare(structuredClone(target))
        if(!same(ready,target)||ready.integrity!==true){delete s.request;return {state:'invalid'}}
        s.prepared=target
      }
    }
    return await host.exclusive(async()=>{
      const live=state()
      if(!same(base,live.installed)){delete s.request;return {state:'stale'}}
      if(!allowed(host,live)){delete s.request;return {state:'unsupported'}}
      if(!safe(live))return {state:'deferred'}
      if(!rollback&&await host.verifyPrepared(structuredClone(target))!==true){
        delete s.prepared;delete s.request;return {state:'invalid'}
      }
      const last=state()
      if(!same(base,last.installed)||!allowed(host,last)){delete s.request;return {state:'stale'}}
      if(!safe(last))return {state:'deferred'}
      const previous=same(s.receipt,base)?s.receipt:base
      const verify=async r=>same(state().installed,r)&&await host.verify(structuredClone(r))===true&&same(state().installed,r)
      // Persist intent before activation. A killed process cannot cause
      // the next launch to blindly repeat an installation or rollback.
      s.recovery=true
      s.switching={base,target,rollback:!!rollback}
      save(file,s)
      try{
        if(rollback)await host.restore(structuredClone(target))
        else await host.activate(structuredClone(target))
        if(!await verify(target))throw Error()
      }catch{
        delete s.request;delete s.prepared
        if(!rollback)s.blocked=target
        s.recovery=true
        try{
          const actual=state().installed
          if(valid(actual)&&!same(actual,target)&&!same(actual,base))return {state:'recovery-unverified'}
          const restore=!same(actual,base)
          if(restore)await host.restore(structuredClone(base))
          if(!await verify(base))return {state:'recovery-unverified'}
          if(restore)s.receipt={...previous,rollback:true,at:now()}
        }catch{return {state:'recovery-unverified'}}
        delete s.recovery;delete s.switching
        return {state:'retained'}
      }
      delete s.recovery;delete s.switching
      s.receipt={...target,at:now(),rollback:!!rollback}
      if(rollback){s.blocked=base;delete s.previous}
      else{s.previous=previous;delete s.blocked}
      delete s.request;delete s.prepared
      return {state:rollback?'rolled-back':'installed',version:target.version}
    })
  })
  const notify=event=>locked(async s=>{
    if(!event?.delivered||!event.saved||event.busy||event.important||event.invitation)return {state:'deferred'}
    const live=state(),r=s.receipt
    if(!safe(live)||!same(live.installed,r))return {state:'silent'}
    const l=strings(host.locale),lang=displayLocale(host.locale)
    const rows=[]
    if(live.needsSession===true&&version(live.loaded)&&live.loaded!==r.version)
      rows.push(['session',l('当前工作可继续，新开会话即可使用新版。','Keep working here. Start a new session when convenient to use the update.')])
    if(live.hooks==='approval-required'&&host.client==='codex')
      rows.push(['hooks',hookReviewNotice(host.locale).text])
    if(!r.rollback&&r.important&&r.summary[lang])rows.push(['feature',r.summary[lang]])
    const unseen=rows.filter(([k])=>!s.notices.includes(r.revision+k))
    if(!unseen.length)return {state:'silent'}
    const text=unseen.map(([,v])=>v).join(' ')
    const ui=unseen.some(([k])=>k==='hooks')?{actions:hookReviewNotice(host.locale).actions}:{}
    if(await host.present?.(text,ui)!==true)return {state:'deferred'}
    s.notices.push(...unseen.map(([k])=>r.revision+k))
    return {state:'shown',text,...ui}
  })
  // Defer the entire operation to a trusted host worker. Never poll or run
  // install code from an SLD hook that lacks this capability.
  function schedule(event={}){
    if(trialInstall()||event.readOnly||host.background!==true||typeof host.enqueue!=='function')return
    try{host.enqueue(id,async()=>{
      const r=await check()
      if(!['busy','unverified','offline'].includes(r.state))await apply(r.state==='checked'?r.checked:null)
    })}catch{}
  }
  async function request(action,offer){
    const r=await choose(action,offer)
    if(r.state!=='queued')return r
    const result=await apply()
    return result.state==='deferred'?r:result
  }
  // Only a trusted, exclusive host can recover a known dead owner. Never
  // clear an unknown lock by age or switch versions during recovery.
  const recover=async()=>{
    if(!allowed(host,state())||!safe(state()))return {state:'deferred'}
    return host.exclusive(async()=>{
      try{
        const stat=fs.lstatSync(lock,{throwIfNoEntry:false})
        if(stat){
          if(!stat.isFile()||stat.nlink!==1)return {state:'unverified'}
          const owner=read(lock)
          if(owner.installation!==id||!Number.isSafeInteger(owner.pid)||owner.pid<=0)return {state:'unverified'}
          try{process.kill(owner.pid,0);return {state:'busy'}}catch(e){if(e.code!=='ESRCH')return {state:'busy'}}
          const live=fs.lstatSync(lock)
          if(live.ino!==stat.ino||live.dev!==stat.dev||live.ctimeMs!==stat.ctimeMs)return {state:'busy'}
          fs.unlinkSync(lock)
        }
        return locked(async s=>{
          if(!s.recovery&&!stat)return {state:'idle'}
          s.recovery=true
          const live=state(),pending=s.switching??s.request
          if(!allowed(host,live)||!safe(live)||!pending||
             ![pending.base,pending.target].some(r=>same(r,live.installed))||
             await host.verify(structuredClone(live.installed))!==true||!same(live.installed,state().installed))
            return {state:'recovery-unverified'}
          const after=state()
          if(!allowed(host,after)||!safe(after)||!same(live.installed,after.installed))return {state:'recovery-unverified'}
          if(same(live.installed,pending.target)){
            // Only a persisted switch can account for the new installation. A
            // verified recovery time is not evidence of the installation time.
            if(!s.switching)return {state:'recovery-unverified'}
            const {base,target,rollback}=s.switching
            if(rollback){s.blocked=base;delete s.previous}
            else{s.previous=same(s.receipt,base)?s.receipt:base;delete s.blocked}
            s.receipt={...release(target),rollback:!!rollback,verifiedAt:now()}
          }else if(!pending.rollback)s.blocked=pending.target
          delete s.recovery;delete s.switching;delete s.request;delete s.prepared
          return {state:'recovered',version:live.installed.version}
        })
      }catch{return {state:'recovery-unverified'}}
    })
  }
  return {check,choose,request,apply:()=>apply(),notify,schedule,recover}
}
